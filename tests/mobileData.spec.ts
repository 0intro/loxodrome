/* Downloads on mobile data (docs/offline-maps.md, "Mobile data"): the
 * connection's reading (net/connection.svelte.ts), the one question before
 * a large download (state/mobileDataAsk.svelte.ts), and the queue holding
 * the packs and the terrain off Wi-Fi (state/offlineQueue.svelte.ts,
 * state/offlineNetwork.svelte.ts). The datasets never ask and never wait
 * for Wi-Fi. Every case takes fresh modules: the queue is module state. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from './helpers/storage';

const CHART = { kind: 'chart', id: 'fr500' } as const;
const BIG = { kind: 'chart', id: 'us500' } as const;
const DATA = { kind: 'data', id: 'datasets' } as const;
const DOC = { kind: 'doc', id: 'fr-vac' } as const;

/** A Network Information stand-in whose type the case moves. */
function connectionInfo(type: string): EventTarget & { type: string; move(t: string): void } {
	const info = Object.assign(new EventTarget(), {
		type,
		move(t: string) {
			info.type = t;
			info.dispatchEvent(new Event('change'));
		},
	});
	return info;
}

async function fresh() {
	vi.resetModules();
	vi.doMock('$lib/ui/wakeLock', () => ({ acquireWakeLock: () => undefined, releaseWakeLock: () => undefined }));
	const q = await import('../src/lib/state/offlineQueue.svelte');
	const net = await import('../src/lib/net/connection.svelte');
	const policy = await import('../src/lib/state/offlineNetwork.svelte');
	const ask = await import('../src/lib/state/mobileDataAsk.svelte');
	const display = await import('../src/lib/state/display.svelte');
	return { q, net, policy, ask, display };
}

/** A job held open until its signal aborts, then 'stopped', its part kept;
 *  or 'done' once released. */
function holdable(log: string[], name: string) {
	let release!: () => void;
	const done = new Promise<void>((r) => (release = r));
	return {
		release: () => release(),
		run: async (signal: AbortSignal, onProgress: (f: number) => void): Promise<'done' | 'stopped'> => {
			log.push(name);
			onProgress(0.3);
			const aborted = new Promise<'stopped'>((r) => signal.addEventListener('abort', () => r('stopped')));
			return Promise.race([done.then(() => 'done' as const), aborted]);
		},
	};
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('the connection', () => {
	it('reads the browser\'s type now and on each change, telling a listener of changes only', async () => {
		const info = connectionInfo('wifi');
		vi.stubGlobal('navigator', { connection: info });
		const { net } = await fresh();
		const heard: boolean[] = [];
		net.onMeteredChange((m) => heard.push(m));
		net.watchBrowserConnection();
		expect(net.connection.metered).toBe(false);
		info.move('cellular');
		info.move('cellular');
		info.move('wifi');
		expect(heard).toEqual([true, false]);
	});

	it('takes the shell\'s reading over the browser\'s from its first answer', async () => {
		// A phone hotspot: the browser says wifi, Android says metered.
		const info = connectionInfo('wifi');
		vi.stubGlobal('navigator', { connection: info });
		const { net } = await fresh();
		net.watchBrowserConnection();
		net.setNativeMetered(true);
		expect(net.connection.metered).toBe(true);
		info.move('cellular');
		info.move('wifi');
		expect(net.connection.metered).toBe(true);
		net.setNativeMetered(false);
		expect(net.connection.metered).toBe(false);
	});

	it('reads unmetered where the browser gives no type, as on a desktop', async () => {
		// A desktop Chromium's API carries no type, and a browser may have none.
		for (const nav of [{ connection: Object.assign(new EventTarget(), { effectiveType: '4g' }) }, {}]) {
			vi.stubGlobal('navigator', nav);
			const { net } = await fresh();
			net.watchBrowserConnection();
			expect(net.connection.metered).toBe(false);
		}
	});
});

describe('the question before a download', () => {
	it('is asked on mobile data at MOBILE_DATA_ASK_BYTES or more, or with no size known', async () => {
		const { q, net, ask } = await fresh();
		net.setMetered(true);
		const started: string[] = [];
		ask.askBeforeMobileData([CHART], ask.MOBILE_DATA_ASK_BYTES - 1, () => started.push('small'));
		expect(started).toEqual(['small']);
		// Too small to ask about, and allowed: it runs on mobile data.
		expect(q.meteredConsented(CHART)).toBe(true);
		ask.askBeforeMobileData([BIG], 1_600_000_000, () => started.push('us500'));
		expect(started).toEqual(['small']);
		expect(ask.mobileDataAsk.bytes).toBe(1_600_000_000);
		ask.answerMobileData(false);
		expect(started).toEqual(['small']);
		expect(q.meteredConsented(BIG)).toBe(false);
		ask.askBeforeMobileData([BIG], null, () => started.push('unsized'));
		expect(ask.mobileDataAsk.bytes).toBeNull();
		ask.answerMobileData(false);
	});

	it('is never asked on Wi-Fi or with the preference on', async () => {
		const { net, ask, display } = await fresh();
		const started: string[] = [];
		ask.askBeforeMobileData([CHART], 1_600_000_000, () => started.push('wifi'));
		net.setMetered(true);
		display.setDisplayFlag('offlineMobileData', true);
		ask.askBeforeMobileData([CHART], 1_600_000_000, () => started.push('allowed'));
		expect(started).toEqual(['wifi', 'allowed']);
		display.setDisplayFlag('offlineMobileData', false);
	});

	it('takes Download as a yes for the jobs it names, this run alone', async () => {
		const { q, net, ask } = await fresh();
		net.setMetered(true);
		const log: string[] = [];
		const a = holdable(log, 'fr500');
		ask.askBeforeMobileData([CHART], 1_600_000_000, () =>
			q.enqueueDownload(CHART, { sizeBytes: 1_600_000_000, localBytes: 0, run: a.run }),
		);
		ask.answerMobileData(true);
		expect(q.meteredConsented(CHART)).toBe(true);
		// Another large one asks again.
		const started: string[] = [];
		ask.askBeforeMobileData([BIG], 1_100_000_000, () => started.push('us500'));
		expect(started).toEqual([]);
		ask.answerMobileData(false);
		a.release();
		await q.whenDrained();
		expect(q.offlineQueue.busy).toBe(false);
		expect(q.meteredConsented(CHART)).toBe(false);
	});
});

describe('the queue off Wi-Fi', () => {
	it('holds a pack, while the datasets run through', async () => {
		const { q } = await fresh();
		q.setMeteredHold(() => true);
		const log: string[] = [];
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: holdable(log, 'fr500').run });
		await q.whenDrained();
		expect(log).toEqual([]);
		expect(q.offlineQueue.wait).toBe('metered');
		expect(q.isWaiting(CHART)).toBe(true);

		const data = holdable(log, 'datasets');
		q.enqueueDownload(DATA, { sizeBytes: 100, localBytes: 0, run: data.run }, { first: true });
		await vi.waitFor(() => expect(log).toEqual(['datasets']));
		data.release();
		await q.whenDrained();
		expect(q.offlineQueue.wait).toBe('metered');
		expect(q.offlineQueue.queue.map((j) => j.id)).toEqual(['fr500']);
	});

	it('stops a running pack when the phone leaves Wi-Fi, part kept at the head, and goes on with a yes', async () => {
		const { q } = await fresh();
		let hold = false;
		q.setMeteredHold((job) => hold && !q.meteredConsented(job));
		const log: string[] = [];
		const a = holdable(log, 'fr500');
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: a.run });
		await vi.waitFor(() => expect(q.isRunning(CHART)).toBe(true));
		hold = true;
		q.pauseForMetered();
		await q.whenDrained();
		expect(q.offlineQueue.wait).toBe('metered');
		expect(q.offlineQueue.queue).toEqual([{ kind: 'chart', id: 'fr500', sizeBytes: 1000, localBytes: 300 }]);
		expect(q.offlineQueue.drain.settled).toBe(0);

		q.consentMetered();
		await vi.waitFor(() => expect(log).toEqual(['fr500', 'fr500']));
		expect(q.offlineQueue.wait).toBeNull();
		a.release();
		await q.whenDrained();
	});
});

describe('the shell\'s rules, end to end', () => {
	it('pause on a move to mobile data and go on back on Wi-Fi', async () => {
		const info = connectionInfo('wifi');
		vi.stubGlobal('navigator', { connection: info });
		const { q, policy } = await fresh();
		policy.installOfflineNetwork();
		const log: string[] = [];
		const a = holdable(log, 'fr500');
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: a.run });
		await vi.waitFor(() => expect(q.isRunning(CHART)).toBe(true));
		info.move('cellular');
		await vi.waitFor(() => expect(q.offlineQueue.wait).toBe('metered'));
		info.move('wifi');
		await vi.waitFor(() => expect(log).toEqual(['fr500', 'fr500']));
		expect(q.offlineQueue.wait).toBeNull();
		a.release();
		await q.whenDrained();
	});
});

describe('a yes on mobile data, the shell\'s rules installed', () => {
	async function onMobileData() {
		const info = connectionInfo('cellular');
		vi.stubGlobal('navigator', { connection: info });
		const m = await fresh();
		m.policy.installOfflineNetwork();
		return { ...m, info };
	}

	it('starts only the job it names, never a large one held for Wi-Fi', async () => {
		const { q, ask } = await onMobileData();
		const log: string[] = [];
		const big = holdable(log, 'us500');
		q.enqueueDownload(BIG, { sizeBytes: 25_000_000_000, localBytes: 0, run: big.run });
		await q.whenDrained();
		expect(q.offlineQueue.wait).toBe('metered');
		const small = holdable(log, 'fr500');
		ask.askBeforeMobileData([CHART], 50_000_000, () =>
			q.enqueueDownload(CHART, { sizeBytes: 50_000_000, localBytes: 0, run: small.run }),
		);
		ask.answerMobileData(true);
		await vi.waitFor(() => expect(log).toEqual(['fr500']));
		small.release();
		await q.whenDrained();
		expect(log).toEqual(['fr500']);
		expect(q.offlineQueue.wait).toBe('metered');
		expect(q.offlineQueue.queue.map((j) => j.id)).toEqual(['us500']);
	});

	it('runs a press under the threshold on mobile data, unasked', async () => {
		const { q, ask } = await onMobileData();
		const log: string[] = [];
		const a = holdable(log, 'fr500');
		ask.askBeforeMobileData([CHART], 6_000_000, () => q.enqueueDownload(CHART, { sizeBytes: 6_000_000, localBytes: 0, run: a.run }));
		expect(ask.mobileDataAsk.start).toBeNull();
		await vi.waitFor(() => expect(log).toEqual(['fr500']));
		expect(q.offlineQueue.wait).toBeNull();
		a.release();
		await q.whenDrained();
	});

	it('lets Continue on mobile data run the jobs queued now, a later one asking again', async () => {
		const { q, ask, policy } = await onMobileData();
		const log: string[] = [];
		const big = holdable(log, 'us500');
		q.enqueueDownload(BIG, { sizeBytes: 25_000_000_000, localBytes: 0, run: big.run });
		await q.whenDrained();
		policy.continueOnMobileData();
		await vi.waitFor(() => expect(log).toEqual(['us500']));
		const started: string[] = [];
		ask.askBeforeMobileData([CHART], 1_600_000_000, () => started.push('fr500'));
		expect(started).toEqual([]);
		expect(ask.mobileDataAsk.start).not.toBeNull();
		ask.answerMobileData(false);
		big.release();
		await q.whenDrained();
	});

	it('stops a pack running on mobile data when Restore defaults turns the preference off', async () => {
		const info = connectionInfo('cellular');
		vi.stubGlobal('navigator', { connection: info, languages: ['en-GB'], language: 'en-GB' });
		vi.stubGlobal('localStorage', memoryStorage({}));
		vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{}', { status: 404 }))));
		const { q, display, policy } = await fresh();
		policy.installOfflineNetwork();
		display.setDisplayFlag('offlineMobileData', true);
		const log: string[] = [];
		const a = holdable(log, 'fr500');
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: a.run });
		await vi.waitFor(() => expect(q.isRunning(CHART)).toBe(true));
		const { restoreDefaultSettings } = await import('../src/lib/state/defaultSettings');
		expect(restoreDefaultSettings()).toBe(true);
		await q.whenDrained();
		expect(display.display.offlineMobileData).toBe(false);
		expect(q.offlineQueue.wait).toBe('metered');
	});

	it('lets Continue on mobile data and the preference turned on go on in flight', async () => {
		for (const press of ['continue', 'preference'] as const) {
			const { q, policy, display } = await onMobileData();
			q.setQueueGate(() => false);
			const log: string[] = [];
			const big = holdable(log, 'us500');
			q.enqueueDownload(BIG, { sizeBytes: 25_000_000_000, localBytes: 0, run: big.run });
			await q.whenDrained();
			expect(q.offlineQueue.wait, press).toBe('metered');
			if (press === 'continue') {
				policy.continueOnMobileData();
			} else {
				policy.setOfflineMobileData(true);
			}
			await vi.waitFor(() => expect(log, press).toEqual(['us500']));
			big.release();
			await q.whenDrained();
			display.setDisplayFlag('offlineMobileData', false);
		}
	});

	it('forgets the yes at Stop all, the stopped job still winding down', async () => {
		const { q, ask } = await onMobileData();
		const log: string[] = [];
		const a = holdable(log, 'fr500');
		ask.askBeforeMobileData([CHART], 1_600_000_000, () =>
			q.enqueueDownload(CHART, { sizeBytes: 1_600_000_000, localBytes: 0, run: a.run }),
		);
		ask.answerMobileData(true);
		await vi.waitFor(() => expect(q.isRunning(CHART)).toBe(true));
		q.stopOfflineQueue();
		expect(q.meteredConsented(CHART)).toBe(false);
		await q.whenDrained();
	});

	it('stops a pack running on mobile data when the preference is turned off', async () => {
		const { q, display, policy } = await onMobileData();
		display.setDisplayFlag('offlineMobileData', true);
		const log: string[] = [];
		const a = holdable(log, 'fr500');
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: a.run });
		await vi.waitFor(() => expect(q.isRunning(CHART)).toBe(true));
		policy.setOfflineMobileData(false);
		await q.whenDrained();
		expect(q.offlineQueue.wait).toBe('metered');
		expect(q.offlineQueue.queue.map((j) => j.id)).toEqual(['fr500']);
	});
});

describe('an automatic update, the shell\'s rules installed', () => {
	async function on(type: string) {
		const info = connectionInfo(type);
		vi.stubGlobal('navigator', { connection: info });
		const m = await fresh();
		m.policy.installOfflineNetwork();
		return { ...m, info };
	}

	it('never runs on mobile data, whatever the pilot allowed, and leaves the queue', async () => {
		const { q, display } = await on('cellular');
		display.setDisplayFlag('offlineMobileData', true);
		const log: string[] = [];
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: holdable(log, 'fr500').run, auto: true });
		await q.whenDrained();
		expect(log).toEqual([]);
		expect(q.offlineQueue.queue).toEqual([]);
		expect(q.offlineQueue.wait).toBeNull();
		expect(q.offlineQueue.busy).toBe(false);
		display.setDisplayFlag('offlineMobileData', false);
	});

	it('leaves the queue when the phone goes to mobile data, the pilot\'s job behind it held', async () => {
		const { q, info } = await on('wifi');
		const log: string[] = [];
		const auto = holdable(log, 'fr500');
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: auto.run, auto: true });
		q.enqueueDownload(BIG, { sizeBytes: 2000, localBytes: 0, run: holdable(log, 'us500').run });
		await vi.waitFor(() => expect(q.isRunning(CHART)).toBe(true));
		info.move('cellular');
		await q.whenDrained();
		expect(log).toEqual(['fr500']);
		expect(q.offlineQueue.queue.map((j) => j.id)).toEqual(['us500']);
		expect(q.offlineQueue.wait).toBe('metered');
		expect(q.autoDeclined(CHART)).toBe(false);
	});

	it('never starts in flight', async () => {
		const { q } = await on('wifi');
		q.setQueueGate(() => false);
		const log: string[] = [];
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: holdable(log, 'fr500').run, auto: true });
		await q.whenDrained();
		expect(log).toEqual([]);
		expect(q.offlineQueue.queue).toEqual([]);
	});

	it('is left to the pilot once paused or stopped by hand, until the pilot asks for it', async () => {
		const { q } = await on('wifi');
		const log: string[] = [];
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: holdable(log, 'fr500').run, auto: true });
		await vi.waitFor(() => expect(q.isRunning(CHART)).toBe(true));
		q.cancelDownload(CHART);
		await q.whenDrained();
		expect(q.autoDeclined(CHART)).toBe(true);
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 300, run: holdable(log, 'fr500').run });
		expect(q.autoDeclined(CHART)).toBe(false);
		await vi.waitFor(() => expect(q.isRunning(CHART)).toBe(true));
		// The pilot's own update, paused: the next return to the screen
		// leaves it paused.
		q.cancelDownload(CHART);
		await q.whenDrained();
		expect(q.autoDeclined(CHART)).toBe(true);
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 300, run: holdable(log, 'fr500').run });
		await vi.waitFor(() => expect(q.isRunning(CHART)).toBe(true));
		q.enqueueDownload(BIG, { sizeBytes: 2000, localBytes: 0, run: holdable(log, 'us500').run, auto: true });
		q.stopOfflineQueue();
		await q.whenDrained();
		expect(q.autoDeclined(BIG)).toBe(true);
		expect(q.autoDeclined(CHART)).toBe(true);
	});

	it('stands down at Restore defaults, the pilot\'s job going on', async () => {
		const info = connectionInfo('wifi');
		vi.stubGlobal('navigator', { connection: info, languages: ['en-GB'], language: 'en-GB' });
		vi.stubGlobal('localStorage', memoryStorage({}));
		vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('{}', { status: 404 }))));
		const { q, policy } = await fresh();
		policy.installOfflineNetwork();
		const log: string[] = [];
		const pilot = holdable(log, 'fr-vac');
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: holdable(log, 'fr500').run, auto: true });
		q.enqueueDownload(BIG, { sizeBytes: 2000, localBytes: 0, run: holdable(log, 'us500').run, auto: true });
		q.enqueueDownload(DOC, { sizeBytes: 100, localBytes: 0, run: pilot.run });
		await vi.waitFor(() => expect(q.isRunning(CHART)).toBe(true));
		const { restoreDefaultSettings } = await import('../src/lib/state/defaultSettings');
		expect(restoreDefaultSettings()).toBe(true);
		await vi.waitFor(() => expect(log).toEqual(['fr500', 'fr-vac']));
		expect(q.offlineQueue.queue).toEqual([]);
		// Stood down, never declined: the next Wi-Fi between flights asks.
		expect(q.autoDeclined(CHART)).toBe(false);
		pilot.release();
		await q.whenDrained();
	});

	it('never takes over a job the pilot queued', async () => {
		const { q } = await on('wifi');
		const log: string[] = [];
		const first = holdable(log, 'us500');
		q.enqueueDownload(BIG, { sizeBytes: 2000, localBytes: 0, run: first.run });
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: holdable(log, 'fr500').run });
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: holdable(log, 'fr500').run, auto: true });
		expect(q.offlineQueue.queue.find((j) => j.id === 'fr500')?.auto).toBeUndefined();
		q.stopOfflineQueue();
		await q.whenDrained();
	});
});
