/* Reset application (state/reset.ts): the destructive sibling of Restore
 * default settings. Each stored key goes with the group its class in
 * state/storageKeys.ts names: briefing and aircraft with their own
 * checkboxes, every other key, one nobody registered included, with the
 * settings group, so clearing stays the default. The settings group also
 * takes the layers out of the URL before the reload, since a present #map=
 * wins over the stored seed at boot and would put the erased base map and
 * chart stack straight back. On a shared session the settings group ENDS
 * it, at the device's defaults whichever groups are kept (what its sign-in
 * found going back as found), the address included, and never under a
 * recording. The flights
 * library, the sync layer and the native recorder are outside the key sweep
 * and mocked here. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage, type MemoryStorage } from './helpers/storage';
import { KEEP_SEEDS, PREF_SEEDS } from './helpers/prefSeeds';
import { storageClassOf } from '$lib/state/storageKeys';
import { viewHashWithoutLayers } from '$lib/map/viewHash';

const lib = vi.hoisted(() => ({
	wipeFlights: vi.fn(() => Promise.resolve()),
	archiveCurrentOuting: vi.fn(() => Promise.resolve()),
	haltSync: vi.fn(() => Promise.resolve()),
	stopNativeRecorder: vi.fn(() => Promise.resolve()),
	clearNativeJournal: vi.fn(() => Promise.resolve()),
	wipeSessionIdb: vi.fn(
		(_end: { reg: { docs: Record<string, unknown> }; owed: boolean }, _untilMs: number) =>
			Promise.resolve(),
	),
	stampOwed: vi.fn(() => false),
	deleteStoredBriefing: vi.fn(() => Promise.resolve()),
	disarmBriefingStore: vi.fn(),
	recordingRefusal: vi.fn((): Promise<'recording' | 'recording-elsewhere' | null> => Promise.resolve(null)),
	sendRevoke: vi.fn((_token: string | null) => Promise.resolve()),
	briefly: vi.fn((_p: Promise<unknown>) => Promise.resolve()),
}));

vi.mock('$lib/state/sync.svelte', () => ({
	haltSync: lib.haltSync,
	stampOwed: lib.stampOwed,
	recordingRefusal: lib.recordingRefusal,
	sendRevoke: lib.sendRevoke,
	briefly: lib.briefly,
}));
vi.mock('$lib/sync/wipe', async (original) => ({
	...(await original<typeof import('$lib/sync/wipe')>()),
	wipeSessionIdb: lib.wipeSessionIdb,
}));
vi.mock('$lib/state/flightLibrary.svelte', async (original) => ({
	...(await original<typeof import('$lib/state/flightLibrary.svelte')>()),
	wipeFlights: lib.wipeFlights,
	archiveCurrentOuting: lib.archiveCurrentOuting,
}));
vi.mock('$lib/state/briefingStore', async (original) => ({
	...(await original<typeof import('$lib/state/briefingStore')>()),
	deleteStoredBriefing: lib.deleteStoredBriefing,
	disarmBriefingStore: lib.disarmBriefingStore,
}));
vi.mock('$lib/native/navRecorder', () => ({
	startNativeRecorder: vi.fn(() => Promise.resolve('ok')),
	stopNativeRecorder: lib.stopNativeRecorder,
	drainNativeAfter: vi.fn(() => Promise.resolve([])),
	getNativeRecorderState: vi.fn(() => Promise.resolve(null)),
	clearNativeJournal: lib.clearNativeJournal,
	setNativeAutoStop: vi.fn(() => Promise.resolve()),
	watchNativeFixes: vi.fn(() => Promise.resolve()),
	watchNativeStopped: vi.fn(() => Promise.resolve()),
	watchNativeProvider: vi.fn(() => Promise.resolve()),
	nativeBatteryStatus: vi.fn(() => Promise.resolve(null)),
	nativeOpenBatterySettings: vi.fn(() => Promise.resolve()),
}));

const HASH = '#map=6/48.00000/2.00000&layer=ign&charts=fr500';

let ls: MemoryStorage;
// A web tab's own store, holding the resume record (storageKeys.ts TAB_KEYS).
let ss: MemoryStorage;
let replaceState: ReturnType<typeof vi.fn>;
let reload: ReturnType<typeof vi.fn>;
let replace: ReturnType<typeof vi.fn>;
let pushState: ReturnType<typeof vi.fn>;

beforeEach(() => {
	vi.resetModules();
	for (const f of Object.values(lib)) {
		f.mockClear();
	}
	ls = memoryStorage({ ...PREF_SEEDS, ...KEEP_SEEDS, 'loxodrome:zzz': 'nobody registers me' });
	// The seeds hold one key of every class, the shared flag among them; a
	// device in a shared session is what seedAccount makes.
	ls.removeItem('loxodrome:shared-session');
	vi.stubGlobal('localStorage', ls);
	ss = memoryStorage({ 'loxodrome:resume': JSON.stringify({ page: null, pageSection: {}, activeTab: 'route', detail: null }) });
	vi.stubGlobal('sessionStorage', ss);
	vi.stubGlobal(
		'fetch',
		vi.fn(() => Promise.resolve(new Response('{}', { status: 404 }))),
	);
	reload = vi.fn();
	replace = vi.fn();
	replaceState = vi.fn();
	vi.stubGlobal('location', { pathname: '/', search: '', hash: HASH, reload, replace });
	pushState = vi.fn();
	vi.stubGlobal('history', { state: null, replaceState, pushState, back: vi.fn() });
});

afterEach(() => {
	vi.unstubAllGlobals();
});

type Group = 'briefing' | 'aircraft' | 'settings';

function groupOf(key: string): Group {
	const cls = storageClassOf(key);
	return cls === 'briefing' || cls === 'aircraft' ? cls : 'settings';
}

/** Reset with the given groups ticked, returning what was stored before it
 *  (the modules' own boot migrations done) and after it. */
async function reset(groups: Partial<Record<Group | 'flights', boolean>>) {
	const { resetApplication } = await import('$lib/state/reset');
	const before = ls.dump();
	await resetApplication({
		settings: groups.settings ?? false,
		briefing: groups.briefing ?? false,
		aircraft: groups.aircraft ?? false,
		flights: groups.flights ?? false,
	});
	return { before, after: ls.dump() };
}

/** A signed-in account whose registry lists a plan, an outing, one of the two
 *  planes stored, the tanked grades and the pilot block. */
async function seedAccount() {
	const reg = {
		v: 1,
		deviceId: 'd',
		lastSeq: 3,
		docs: {
			'plans/p1': { rev: 1, hash: 'h' },
			'outings/7': { rev: 1, hash: 'h' },
			'aircraft/F-OURS': { rev: 1, hash: 'h' },
			'acstate/tanked-fuel': { rev: 1, hash: 'h' },
			'pilot/pilot': { rev: 1, hash: 'h' },
		},
		tombstones: [],
		// The anonymous plane was on the device at the sign-in (the stamp);
		// F-MINE was added in the session and never synced.
		preexisting: ['aircraft/F-LEFT'],
	};
	ls.setItem('loxodrome:sync', JSON.stringify(reg));
	ls.setItem(
		'loxodrome:aircraft-user',
		JSON.stringify({ v: 1, planes: { 'F-OURS': {}, 'F-LEFT': {}, 'F-MINE': {} } }),
	);
	ls.setItem('loxodrome:shared-session', '1');
	return Promise.resolve(reg);
}

/** What a reset of these groups must leave: every key of the others. */
function kept(before: Record<string, string>, erased: Group[]): Record<string, string> {
	return Object.fromEntries(Object.entries(before).filter(([k]) => !erased.includes(groupOf(k))));
}

describe('Reset application', () => {
	it('erases the settings group, an unregistered key included, and keeps the rest', { timeout: 30_000 }, async () => {
		const { before, after } = await reset({ settings: true });
		expect(after).toEqual(kept(before, ['settings']));
		expect(after['loxodrome:zzz']).toBeUndefined();
		expect(after['loxodrome:routes']).toBe(before['loxodrome:routes']);
		expect(after['loxodrome:aircraft-user']).toBe(before['loxodrome:aircraft-user']);
		// The view stays in the address, its layers go.
		expect(replaceState).toHaveBeenCalledOnce();
		expect(replaceState.mock.calls[0]?.[2]).toBe(`/${viewHashWithoutLayers(HASH)}`);
		expect(viewHashWithoutLayers(HASH)).toBe('#map=6/48.00000/2.00000');
		expect(reload).toHaveBeenCalledOnce();
		expect(lib.haltSync).toHaveBeenCalledOnce();
		expect(lib.wipeFlights).not.toHaveBeenCalled();
		expect(lib.deleteStoredBriefing).not.toHaveBeenCalled();
		// The kept briefing stays, and so does a write it still owes.
		expect(lib.disarmBriefingStore).not.toHaveBeenCalled();
		// Sealed before the reload: a write the page still makes (PersistHost's
		// layers effect, re-run by the reset of the choices) lands nowhere.
		const { persistLayers, layers } = await import('$lib/state/layers.svelte');
		layers.baseLayer = 'ign';
		persistLayers();
		expect(ls.dump()).toEqual(after);
	});

	it('erases the briefing group alone, and leaves the address as it is', { timeout: 30_000 }, async () => {
		const { before, after } = await reset({ briefing: true });
		expect(after).toEqual(kept(before, ['briefing']));
		expect(after['loxodrome:routes']).toBeUndefined();
		expect(after['loxodrome:notam-briefing']).toBeUndefined();
		expect(after['loxodrome:layers']).toBe(before['loxodrome:layers']);
		// The kept NOTAM briefing's record goes with its key, its writes
		// stood down first.
		expect(lib.deleteStoredBriefing).toHaveBeenCalledOnce();
		expect(lib.disarmBriefingStore).toHaveBeenCalledOnce();
		expect(lib.disarmBriefingStore.mock.invocationCallOrder[0]).toBeLessThan(
			lib.deleteStoredBriefing.mock.invocationCallOrder[0] ?? 0,
		);
		expect(replaceState).not.toHaveBeenCalled();
		// The native journal would bring the erased trace back at next boot.
		expect(lib.stopNativeRecorder).toHaveBeenCalledOnce();
		expect(lib.clearNativeJournal).toHaveBeenCalledOnce();
		expect(reload).toHaveBeenCalledOnce();
	});

	it("erases a tab's own resume record with the settings group", { timeout: 30_000 }, async () => {
		await reset({ settings: true });
		expect(ss.getItem('loxodrome:resume')).toBeNull();
	});

	it("keeps a tab's own resume record while the settings group stays", { timeout: 30_000 }, async () => {
		await reset({ briefing: true, aircraft: true });
		expect(ss.getItem('loxodrome:resume')).not.toBeNull();
	});

	it('erases the aircraft group alone', { timeout: 30_000 }, async () => {
		const { before, after } = await reset({ aircraft: true });
		expect(after).toEqual(kept(before, ['aircraft']));
		expect(after['loxodrome:pilot']).toBeUndefined();
		expect(after['loxodrome:theme']).toBe(before['loxodrome:theme']);
	});

	it("ends a shared session's account data with the settings group, whatever is kept", { timeout: 30_000 }, async () => {
		const account = await seedAccount();
		const { after } = await reset({ settings: true });
		// The registry's plans and outings from IndexedDB with what the
		// session made, its plane, grades and pilot block entry by entry, and
		// the plane it added and never synced; the anonymous plane stays.
		expect(lib.wipeSessionIdb).toHaveBeenCalledOnce();
		expect(Object.keys(lib.wipeSessionIdb.mock.calls[0]?.[0].reg.docs ?? {})).toEqual(
			Object.keys(account.docs),
		);
		expect(lib.wipeSessionIdb.mock.calls[0]?.[0].owed).toBe(false);
		expect(JSON.parse(after['loxodrome:aircraft-user'] ?? '{}')).toEqual({ v: 1, planes: { 'F-LEFT': {} } });
		expect(after['loxodrome:pilot']).toBeUndefined();
		expect(after['loxodrome:aircraft-fuel']).toBeUndefined();
		// The session ends at the device's defaults whichever groups are kept:
		// its workspace, its trace and its preparation inputs go with it.
		expect(after['loxodrome:routes']).toBeUndefined();
		expect(after['loxodrome:nav-trace']).toBeUndefined();
		expect(after['loxodrome:flight-prep']).toBeUndefined();
		expect(after['loxodrome:shared-session']).toBeUndefined();
	});

	it("revokes the device's session with the settings group, before the page goes", { timeout: 30_000 }, async () => {
		ls.setItem('loxodrome:account', JSON.stringify({ v: 1, token: 'T', email: 'a@example.com', mode: 'personal' }));
		const order: string[] = [];
		lib.sendRevoke.mockImplementationOnce(() => {
			order.push('revoke');
			return Promise.resolve();
		});
		lib.briefly.mockImplementationOnce(() => {
			order.push('waited');
			return Promise.resolve();
		});
		reload.mockImplementationOnce(() => order.push('reload'));
		await reset({ settings: true });
		expect(lib.sendRevoke).toHaveBeenCalledExactlyOnceWith('T');
		expect(order).toEqual(['revoke', 'waited', 'reload']);
	});

	it('revokes nothing when the settings group stays', { timeout: 30_000 }, async () => {
		ls.setItem('loxodrome:account', JSON.stringify({ v: 1, token: 'T', email: 'a@example.com', mode: 'personal' }));
		await reset({ briefing: true, aircraft: true, flights: true });
		expect(lib.sendRevoke).not.toHaveBeenCalled();
	});

	it('wipes no shared session another tab ended during its waits', { timeout: 30_000 }, async () => {
		await seedAccount();
		// The end in another tab lands while this reset joins the running pass.
		lib.haltSync.mockImplementationOnce(() => {
			ls.removeItem('loxodrome:shared-session');
			ls.removeItem('loxodrome:sync');
			return Promise.resolve();
		});
		await reset({ settings: true });
		expect(lib.wipeSessionIdb).not.toHaveBeenCalled();
		// The plane the device held stays: no wipe read it as the session's.
		const planes = (JSON.parse(ls.getItem('loxodrome:aircraft-user') ?? '{}') as { planes: Record<string, unknown> }).planes;
		expect(planes['F-LEFT']).toEqual({});
	});

	it("leaves a shared session's end for the pathname alone, its file and its view dropped", { timeout: 30_000 }, async () => {
		await seedAccount();
		vi.stubGlobal('location', { pathname: '/', search: '?file=https://example.org/plan.yaml', hash: HASH, reload, replace });
		await reset({ settings: true });
		expect(replace).toHaveBeenCalledExactlyOnceWith('/');
		expect(reload).not.toHaveBeenCalled();
		// The walk pushes the pathname alone, and no view is written on the way.
		expect(pushState).toHaveBeenCalledWith(expect.anything(), '', '/');
		expect(replaceState.mock.calls.filter((c) => String(c[2]).includes('#map='))).toEqual([]);
	});

	it("keeps the device's own flight a shared session's sign-in found, the briefing kept", { timeout: 30_000 }, async () => {
		await seedAccount();
		const crash = JSON.stringify({ v: 1, recording: false, points: [{ lat: 48, lon: 2, timeMs: 5_000 }] });
		ls.setItem('loxodrome:nav-trace', crash);
		ls.setItem(
			'loxodrome:sync-found',
			JSON.stringify({ v: 1, userId: 'u', keys: ['outings/5000'], pilot: null, fuel: null, parked: false, planes: {}, trace: 5_000, listed: true, rows: false }),
		);
		const { after } = await reset({ settings: true });
		expect(after['loxodrome:nav-trace']).toBe(crash);
		// Ticked, the briefing group erases the device's own as well.
		ls.setItem('loxodrome:shared-session', '1');
		const ticked = await reset({ settings: true, briefing: true });
		expect(ticked.after['loxodrome:nav-trace']).toBeUndefined();
	});

	it('ends no shared session under a recording, in this tab or another', { timeout: 30_000 }, async () => {
		await seedAccount();
		lib.recordingRefusal.mockResolvedValueOnce('recording-elsewhere');
		const { resetApplication } = await import('$lib/state/reset');
		const before = ls.dump();
		expect(await resetApplication({ settings: true, briefing: true, aircraft: true, flights: true })).toBe(
			'recording-elsewhere',
		);
		expect(ls.dump()).toEqual(before);
		expect(lib.wipeSessionIdb).not.toHaveBeenCalled();
		expect(lib.wipeFlights).not.toHaveBeenCalled();
		expect(reload).not.toHaveBeenCalled();
		// A reset that ends no session is not held, nor asked: the briefing alone.
		await resetApplication({ settings: false, briefing: true, aircraft: false, flights: false });
		expect(lib.recordingRefusal).toHaveBeenCalledOnce();
		expect(reload).toHaveBeenCalled();
	});

	it('keeps what it cannot tell apart while the sign-in stamp is owed', { timeout: 30_000 }, async () => {
		await seedAccount();
		lib.stampOwed.mockReturnValue(true);
		const { after } = await reset({ settings: true });
		expect(lib.wipeSessionIdb.mock.calls[0]?.[0].owed).toBe(true);
		expect(JSON.parse(after['loxodrome:aircraft-user'] ?? '{}')).toEqual({
			v: 1,
			planes: { 'F-LEFT': {}, 'F-MINE': {} },
		});
		lib.stampOwed.mockReturnValue(false);
	});

	it("puts back what a shared session's sign-in found, whatever groups are kept", { timeout: 30_000 }, async () => {
		await seedAccount();
		// The club's F-LEFT was found and typed over in the session.
		ls.setItem(
			'loxodrome:sync-found',
			JSON.stringify({
				v: 1,
				userId: 'u',
				keys: ['aircraft/F-LEFT'],
				pilot: null,
				fuel: null,
				parked: false,
				planes: { 'F-LEFT': { sheet: 'orig' } },
				trace: null,
				rows: false,
			}),
		);
		ls.setItem(
			'loxodrome:aircraft-user',
			JSON.stringify({ v: 1, planes: { 'F-OURS': {}, 'F-LEFT': { sheet: 'edited' }, 'F-MINE': {} } }),
		);
		const { after } = await reset({ settings: true });
		expect(lib.wipeSessionIdb.mock.calls[0]?.[0]).toMatchObject({ found: { keys: ['aircraft/F-LEFT'] } });
		expect(JSON.parse(after['loxodrome:aircraft-user'] ?? '{}')).toEqual({
			v: 1,
			planes: { 'F-LEFT': { sheet: 'orig' } },
		});
		expect(after['loxodrome:sync-found']).toBeUndefined();
	});

	it("leaves a personal session's data to the groups ticked", { timeout: 30_000 }, async () => {
		await seedAccount();
		ls.removeItem('loxodrome:shared-session');
		const { before, after } = await reset({ settings: true });
		expect(lib.wipeSessionIdb).not.toHaveBeenCalled();
		// No session ends, so no recording holds it back.
		expect(lib.recordingRefusal).not.toHaveBeenCalled();
		expect(after['loxodrome:aircraft-user']).toBe(before['loxodrome:aircraft-user']);
		expect(after['loxodrome:pilot']).toBe(before['loxodrome:pilot']);
	});

	it('stops a kept trace claiming a row the flights wipe took', { timeout: 30_000 }, async () => {
		const t = Date.now() - 3_600_000;
		const points = [
			{ lat: 48, lon: 2, timeMs: t, altFt: 400, speedKt: 4 },
			{ lat: 48, lon: 2.001, timeMs: t + 1000, altFt: 400, speedKt: 4 },
		];
		ls.setItem(
			'loxodrome:nav-trace',
			JSON.stringify({ v: 1, altDatum: 'msl', recording: false, origin: 'recording', filed: [t, t + 1000], points }),
		);
		const { after } = await reset({ flights: true });
		const kept = JSON.parse(after['loxodrome:nav-trace'] ?? '{}') as Record<string, unknown>;
		expect(kept.points).toHaveLength(2);
		expect('filed' in kept).toBe(false);
	});

	/* A provenance naming an entry the wipe took read the kept plan as saved,
	 * so Open, New or an incoming file replaced it without the question. */
	it('detaches a kept workspace from the entry the flights wipe took', { timeout: 30_000 }, async () => {
		const source = { id: 'p1', savedAtMs: 1000, sig: 'abc', lossy: false };
		ls.setItem('loxodrome:routes', JSON.stringify({ v: 1, activeIndex: 0, yaml: 'version: 1', source }));
		const { after } = await reset({ flights: true });
		const kept = JSON.parse(after['loxodrome:routes'] ?? '{}') as Record<string, unknown>;
		expect(kept.yaml).toBe('version: 1');
		expect(kept.source).toBeNull();
	});

	it('waits for the flights library before it reloads', { timeout: 30_000 }, async () => {
		await reset({ flights: true });
		expect(lib.wipeFlights).toHaveBeenCalledOnce();
		expect(lib.wipeFlights.mock.invocationCallOrder[0]).toBeLessThan(
			reload.mock.invocationCallOrder[0] ?? 0,
		);
	});
});

/* A tab opened before a shared sign-in made in another tab stays signed out
 * in memory while the device's flag says the session is on. The dialog read
 * the tab's sign-in, the reset the flag: the reset refused under a recording
 * in another tab while the dialog showed nothing, so Reset did nothing
 * visible, and with no recording it ended the session the dialog never
 * said it would end. */
describe('the Reset dialog', () => {
	it('reads a shared session where the reset reads it, the device flag', async () => {
		const { endsSharedSession } = await import('$lib/state/reset');
		expect(endsSharedSession({ settings: true })).toBe(false);
		ls.setItem('loxodrome:shared-session', '1');
		expect(endsSharedSession({ settings: true })).toBe(true);
		expect(endsSharedSession({ settings: false })).toBe(false);
	});

	it('says the end and its refusal by that predicate, signed in here or not', () => {
		const dialog = readFileSync(
			join(new URL('..', import.meta.url).pathname, 'src/lib/components/ResetDialog.svelte'),
			'utf-8',
		);
		expect(dialog).toContain('const endsShared = $derived(endsSharedSession({ settings }));');
		expect(dialog).toMatch(/\{#if endsShared\}\s*<p class="fine signs-out">\{t\.account\.resetEndsShared\}/);
		expect(dialog).toMatch(/\{#if blocked\}\s*<p class="fine refused" role="alert">/);
	});
});
