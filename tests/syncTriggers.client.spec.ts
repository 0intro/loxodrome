/* When a pass runs (state/syncTriggers.svelte.ts, docs/accounts-sync.md
 * "When sync runs"). The first pass waits for the workspace restore, a
 * return to the page and a page going away each ask the engine for one,
 * and a change of the synced stores asks for one 3 s after the last change
 * of a burst, at once for a flight recorded here, and at once when the page
 * leaves the screen with a change waiting. The clock asks a page in view
 * for one 2 min after the last pass ended, whatever started it, waiting
 * longer after failures, never while hidden or while any tab records. The
 * window brought to the front asks for one when none ended within 30 s,
 * and a return and a focus arriving together make one pass. The engine is
 * a stand-in playing a pass on the real sync state, both effects run as
 * SyncHost runs them, and the timers are faked. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from './helpers/storage';

const engine = vi.hoisted(() => {
	let restored: () => void = () => {};
	return {
		/** What syncRefusal answers. */
		refusal: null as string | null,
		/** Whether the passes the stand-in plays get through. */
		ok: true,
		/** A recording held by some tab. */
		recording: false,
		/** How long a played pass runs. */
		passMs: 100,
		passes: 0,
		checks: 0,
		/** The pass the stand-in is playing, and whether a call during it
		 *  asked for one more, as the engine's queue does. */
		running: null as Promise<void> | null,
		queued: false,
		restore: () => restored(),
		whenRoutesRestored: () => new Promise<void>((r) => (restored = r)),
	};
});

vi.mock('leaflet', () => ({ default: {} }));
vi.mock('$lib/sync/recordingLock', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/sync/recordingLock')>()),
	recordingInAnyTab: () => Promise.resolve(engine.recording),
}));
vi.mock('$lib/state/routePersist', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/state/routePersist')>()),
	whenRoutesRestored: engine.whenRoutesRestored,
}));
vi.mock('$lib/state/sync.svelte', async (importOriginal) => {
	const real = await importOriginal<typeof import('$lib/state/sync.svelte')>();
	return {
		...real,
		syncRefusal: () => engine.refusal,
		checkSharedExpiry: () => {
			engine.checks++;
			return Promise.resolve();
		},
		// A pass as the engine runs one: `syncing` set as it begins, the
		// settle stamped as it ends, and a call landing mid-pass running one
		// more after it.
		syncNow: () => {
			if (engine.refusal !== null) {
				return Promise.resolve();
			}
			if (engine.running) {
				engine.queued = true;
				return engine.running;
			}
			real.sync.syncing = true;
			engine.running = (async () => {
				do {
					engine.queued = false;
					engine.passes++;
					await new Promise((r) => setTimeout(r, engine.passMs));
				} while (engine.queued);
				engine.running = null;
				real.sync.syncing = false;
				real.sync.settled = { atMs: Date.now(), ok: engine.ok };
			})();
			return engine.running;
		},
	};
});

vi.stubGlobal(
	'localStorage',
	memoryStorage({
		'loxodrome:account': JSON.stringify({
			v: 1,
			token: 't',
			email: 'pilot@example.org',
			userId: 'u',
			mode: 'personal',
			status: 'active',
			signedInAtMs: 0,
		}),
	}),
);
const page: { visibilityState: 'visible' | 'hidden'; documentElement: { lang: string } } = {
	visibilityState: 'visible',
	documentElement: { lang: 'en' },
};
const doc = Object.assign(new EventTarget(), page);
vi.stubGlobal('document', doc);

const { flushSync } = await import('svelte');
const { createSyncTriggers, FOCUS_SPACING_MS, STORE_DEBOUNCE_MS, SYNC_POLL_MS } = await import(
	'$lib/state/syncTriggers.svelte'
);
const { flightPrep } = await import('$lib/state/flightPrep.svelte');
const { flightLibrary } = await import('$lib/state/flightLibrary.svelte');
const { nav } = await import('$lib/state/navRecording.svelte');
const { sync } = await import('$lib/state/sync.svelte');
const { mountEffect } = await import('./helpers/derivedHost.svelte');

const S = 1000;
const MIN = 60 * S;

/** Let `ms` pass, the promises and the effects settling on the way. */
async function pass(ms: number): Promise<void> {
	await vi.advanceTimersByTimeAsync(ms);
	flushSync();
	await vi.advanceTimersByTimeAsync(0);
	flushSync();
}

let stop: (() => void) | null = null;
let clockRuns: () => number = () => 0;

/** The triggers as SyncHost runs them: the store watch and the clock each
 *  from an effect (the clock alone with `watch` false). */
function start(watch = true) {
	const triggers = createSyncTriggers();
	const stores = watch ? mountEffect(() => triggers.stores()) : null;
	const clock = mountEffect(() => triggers.clock());
	clockRuns = clock.runs;
	flushSync();
	stop = () => {
		stores?.stop();
		clock.stop();
		triggers.stop();
	};
	return triggers;
}

/** The triggers started and the store watch's first pass played to its end,
 *  as at a boot: the clock counts from that pass, the counts from zero. */
async function begin() {
	const triggers = start();
	await pass(STORE_DEBOUNCE_MS + engine.passMs);
	engine.passes = 0;
	engine.checks = 0;
	return triggers;
}

/** A pass of the stand-in, played to its end: the clock now counts from it. */
async function settle(triggers: { pageHide(): void }): Promise<void> {
	triggers.pageHide();
	await pass(engine.passMs);
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
	engine.refusal = null;
	engine.ok = true;
	engine.recording = false;
	engine.passes = 0;
	engine.checks = 0;
	engine.running = null;
	engine.queued = false;
	doc.visibilityState = 'visible';
	sync.settled = null;
	sync.syncing = false;
});

afterEach(() => {
	stop?.();
	stop = null;
	vi.useRealTimers();
});

describe('the event triggers', () => {
	it('run the first pass behind the workspace restore', async () => {
		const triggers = start();
		triggers.mount();
		await pass(0);
		expect(engine.passes).toBe(0);
		engine.restore();
		await pass(0);
		expect(engine.checks).toBe(1);
		expect(engine.passes).toBe(1);
	});

	it('pass on a return to the page, after the shared cap is checked, and on pagehide', async () => {
		const triggers = start();
		triggers.visible();
		await pass(engine.passMs);
		expect(engine.checks).toBe(1);
		expect(engine.passes).toBe(1);
		triggers.pageHide();
		expect(engine.passes).toBe(2);
	});

	it('pass once, 3 s after the last change of a burst of store edits', async () => {
		start();
		await pass(STORE_DEBOUNCE_MS + engine.passMs);
		engine.passes = 0;
		flightPrep.dossier.pilot.name = 'A';
		await pass(2 * S);
		flightPrep.dossier.pilot.name = 'AB';
		await pass(2 * S);
		expect(engine.passes).toBe(0);
		await pass(1 * S);
		expect(engine.passes).toBe(1);
	});

	it('pass at once for a flight recorded here, once it is filed', async () => {
		await begin();
		flightLibrary.archivedMs = Date.now();
		await pass(0);
		expect(engine.passes).toBe(1);
	});

	it('send a waiting change at once when the page leaves the screen', async () => {
		const triggers = await begin();
		flightPrep.dossier.pilot.name = 'D';
		await pass(1 * S);
		doc.visibilityState = 'hidden';
		triggers.hidden();
		await pass(0);
		expect(engine.passes).toBe(1);
		// With nothing waiting, leaving the screen asks nothing.
		await pass(engine.passMs);
		triggers.hidden();
		await pass(STORE_DEBOUNCE_MS);
		expect(engine.passes).toBe(1);
	});

	it('drop a pending pass once stopped', async () => {
		const triggers = start();
		await pass(STORE_DEBOUNCE_MS + engine.passMs);
		engine.passes = 0;
		flightPrep.dossier.pilot.name = 'C';
		await pass(1 * S);
		triggers.stop();
		await pass(STORE_DEBOUNCE_MS);
		expect(engine.passes).toBe(0);
	});
});

describe('the clock', () => {
	it('waits for a first pass', async () => {
		start(false);
		await pass(10 * MIN);
		expect(engine.passes).toBe(0);
	});

	it('syncs 2 min after each pass ends', async () => {
		await begin();
		await pass(SYNC_POLL_MS - 1 * S);
		expect(engine.passes).toBe(0);
		await pass(1 * S);
		expect(engine.passes).toBe(1);
		// Its own pass ends, and the next one comes 2 min after that.
		await pass(engine.passMs + SYNC_POLL_MS - 1 * S);
		expect(engine.passes).toBe(1);
		await pass(1 * S);
		expect(engine.passes).toBe(2);
	});

	it('counts from a pass any trigger started', async () => {
		const triggers = await begin();
		await pass(1 * MIN);
		await settle(triggers);
		engine.passes = 0;
		await pass(SYNC_POLL_MS - 1 * S);
		expect(engine.passes).toBe(0);
		await pass(1 * S);
		expect(engine.passes).toBe(1);
	});

	it('stops while the page is hidden, and the return passes', async () => {
		const triggers = await begin();
		doc.visibilityState = 'hidden';
		triggers.hidden();
		engine.passes = 0;
		await pass(30 * MIN);
		expect(engine.passes).toBe(0);
		// Hidden as a pass ends: nothing is armed.
		await settle(triggers);
		expect(vi.getTimerCount()).toBe(0);
		engine.passes = 0;
		await pass(30 * MIN);
		expect(engine.passes).toBe(0);
		doc.visibilityState = 'visible';
		triggers.visible();
		await pass(engine.passMs);
		expect(engine.passes).toBe(1);
		await pass(SYNC_POLL_MS);
		expect(engine.passes).toBe(2);
	});

	it('waits 2, 4, 8, 16 and then 30 min after failed passes', async () => {
		const triggers = await begin();
		engine.ok = false;
		await settle(triggers);
		const at: number[] = [];
		let last = Date.now();
		for (let n = 0; n < 6; n++) {
			const before = engine.passes;
			while (engine.passes === before) {
				await pass(30 * S);
			}
			at.push(Math.round((Date.now() - last) / MIN));
			await pass(engine.passMs);
			last = Date.now();
		}
		expect(at).toEqual([4, 8, 16, 30, 30, 30]);
		engine.ok = true;
	});

	it('asks again a period on while this tab records or imports', async () => {
		await begin();
		engine.refusal = 'recording';
		await pass(SYNC_POLL_MS);
		expect(engine.passes).toBe(0);
		engine.refusal = null;
		await pass(SYNC_POLL_MS);
		expect(engine.passes).toBe(1);
	});

	it('holds while another tab records', async () => {
		await begin();
		engine.recording = true;
		await pass(SYNC_POLL_MS);
		expect(engine.passes).toBe(0);
		engine.recording = false;
		await pass(SYNC_POLL_MS);
		expect(engine.passes).toBe(1);
	});

	it('leaves the shared cap to the returns and the focus', async () => {
		await begin();
		await pass(SYNC_POLL_MS);
		expect(engine.passes).toBe(1);
		expect(engine.checks).toBe(0);
	});

	it('runs its effect apart from the flight', () => {
		start();
		const runs = clockRuns();
		nav.recording = true;
		flushSync();
		nav.recording = false;
		flushSync();
		expect(clockRuns()).toBe(runs);
	});
});

describe('the window brought to the front', () => {
	it('syncs when no pass ended within 30 s', async () => {
		const triggers = await begin();
		await pass(FOCUS_SPACING_MS - engine.passMs - 5 * S);
		triggers.focused();
		await pass(engine.passMs);
		expect(engine.passes).toBe(0);
		await pass(10 * S);
		triggers.focused();
		await pass(engine.passMs);
		expect(engine.passes).toBe(1);
	});

	it('and a return at the same moment make one pass', async () => {
		const triggers = await begin();
		await pass(1 * MIN);
		triggers.visible();
		triggers.focused();
		await pass(engine.passMs);
		expect(engine.passes).toBe(1);
	});
});
