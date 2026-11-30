/* The archive path and the dynamic-link cache over a real (faked)
 * IndexedDB: state/flightLibrary.svelte.ts and state/flightLinks.svelte.ts
 * (docs/flights-library.md). Both ran untested for want of a store.
 *
 * The pins here are the ones whose failure is INVISIBLE in the app: an
 * archive that refuses for the wrong reason, a listing that drops a row
 * it raced, a link cache that will not notice the catalog moved. */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import type { TrackPoint } from '$lib/nav/trace';
import { memoryStorage } from './helpers/storage';

const T0 = Date.UTC(2026, 6, 7, 9, 30);

beforeEach(() => {
	globalThis.indexedDB = new IDBFactory();
	vi.resetModules();
});

async function lib(): Promise<typeof import('$lib/state/flightLibrary.svelte')> {
	return import('$lib/state/flightLibrary.svelte');
}

/** A trace that taxis, flies a leg and lands: enough for the motion fold
 *  to commit a takeoff and a landing. One fix a second, moving east. */
function flightTrace(startMs = T0): TrackPoint[] {
	const pts: TrackPoint[] = [];
	const push = (i: number, lat: number, lon: number, speedKt: number): void => {
		pts.push({ lat, lon, timeMs: startMs + i * 1000, altFt: 1500, speedKt });
	};
	// Taxi, then a sustained 90 kt airborne run, then a stop.
	for (let i = 0; i < 30; i++) {
		push(i, 48, 2, 5);
	}
	for (let i = 30; i < 400; i++) {
		push(i, 48, 2 + (i - 30) * 0.0004, 90);
	}
	for (let i = 400; i < 500; i++) {
		push(i, 48, 2 + 370 * 0.0004, 0);
	}
	return pts;
}

describe('archiveOuting refuses for the RIGHT reason', () => {
	it('adds a trace that flew', async () => {
		const m = await lib();
		const out = await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: 'F-GORQ' });
		expect(out).toEqual({ kind: 'archived' });
		await m.refreshList();
		expect(m.flightLibrary.rows.map((r) => r.id)).toEqual([T0]);
	});

	it('reports a trace with NO WALL CLOCK as noClock, not as a store failure', async () => {
		const m = await lib();
		// parseGpx synthesises a 1 Hz clock from zero for a GPX with no
		// <time>. The importer's own takeoff gate cannot see this: the
		// synthetic clock reads as several hundred knots and commits one.
		// Only the archive knows, and calling it a database failure is what
		// it used to say.
		const out = await m.archiveOuting(flightTrace(0), { datum: 'msl', aircraftKey: null });
		expect(out).toEqual({ kind: 'noClock' });
		await m.refreshList();
		expect(m.flightLibrary.rows).toEqual([]);
	});

	it('reports a taxi-only trace as noTakeoff', async () => {
		const m = await lib();
		const taxi: TrackPoint[] = Array.from({ length: 60 }, (_, i) => ({
			lat: 48,
			lon: 2,
			altFt: null,
			timeMs: T0 + i * 1000,
			speedKt: 6,
		}));
		expect(await m.archiveOuting(taxi, { datum: 'msl', aircraftKey: null })).toEqual({
			kind: 'noTakeoff',
		});
	});

	it('reports an empty trace as noTakeoff', async () => {
		const m = await lib();
		expect(await m.archiveOuting([], { datum: 'msl', aircraftKey: null })).toEqual({
			kind: 'noTakeoff',
		});
	});

	it('surfaces a store failure and keeps it until it is dismissed', async () => {
		const m = await lib();
		const db = await import('$lib/state/flightsDb');
		vi.spyOn(db, 'putOuting').mockRejectedValue(new Error('QuotaExceededError'));
		const out = await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: null });
		expect(out).toEqual({ kind: 'failed', detail: 'QuotaExceededError' });
		// The flight was real and the store refused it: the one failure
		// nobody may swallow, so it stands in state for a banner to show.
		expect(m.flightLibrary.archiveError).toBe('QuotaExceededError');
		m.clearArchiveError();
		expect(m.flightLibrary.archiveError).toBeNull();
	});

	it('clears a standing failure once an archive succeeds', async () => {
		const m = await lib();
		const db = await import('$lib/state/flightsDb');
		const spy = vi.spyOn(db, 'putOuting').mockRejectedValueOnce(new Error('QuotaExceededError'));
		await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: null });
		expect(m.flightLibrary.archiveError).not.toBeNull();
		spy.mockRestore();
		await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: null });
		expect(m.flightLibrary.archiveError).toBeNull();
	});

	it('is an idempotent upsert on the outing id', async () => {
		const m = await lib();
		await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: null });
		// A resume or an add keeps the first fix, so the id is stable and the
		// second archive replaces rather than duplicates.
		await m.archiveOuting(flightTrace(), { datum: 'ellipsoid', aircraftKey: 'F-GIKP' });
		await m.refreshList();
		expect(m.flightLibrary.rows).toHaveLength(1);
		expect(m.flightLibrary.rows[0].datum).toBe('ellipsoid');
		expect(m.flightLibrary.rows[0].aircraftKey).toBe('F-GIKP');
	});
});

describe('refreshList', () => {
	it('does not drop a row archived while it was listing', async () => {
		const m = await lib();
		const db = await import('$lib/state/flightsDb');
		const realGetMetas = db.getMetas;
		let hold: () => void = () => undefined;
		vi.spyOn(db, 'getMetas').mockImplementationOnce(async () => {
			// A listing whose read is still in flight when an archive lands:
			// the assignment below is wholesale, so without the rerun the
			// fresh row is simply gone until something else re-lists.
			await new Promise<void>((r) => {
				hold = r;
			});
			return realGetMetas();
		});
		const listing = m.refreshList();
		await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: null });
		// The archive asked for a re-list while the first one was parked.
		void m.refreshList();
		hold();
		await listing;
		expect(m.flightLibrary.rows.map((r) => r.id)).toEqual([T0]);
	});

	it('lists newest first', async () => {
		const m = await lib();
		await m.archiveOuting(flightTrace(T0), { datum: 'msl', aircraftKey: null });
		await m.archiveOuting(flightTrace(T0 + 86_400_000), { datum: 'msl', aircraftKey: null });
		await m.refreshList();
		expect(m.flightLibrary.rows.map((r) => r.id)).toEqual([T0 + 86_400_000, T0]);
	});
});

describe('a summary derived without the airports', () => {
	it('is derived again once they land, at the next listing', async () => {
		const site = await import('./helpers/coverageSite');
		site.serveCoverageSite();
		site.serve('/data/airports.json', {
			...site.AIRPORT_HEADER,
			rows: [site.airport('AAAA', 48, 2, [site.runway('09', '27')]), site.airport('BBBB', 48, 2.148, [site.runway('09', '27')])],
		});
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const recover = site.failAlways('/data/airports.json', 503);
		const m = await lib();
		const retry = await import('$lib/state/dataRetry.svelte');
		try {
			await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: null });
			await m.refreshList();
			await new Promise((r) => setTimeout(r, 0));
			expect([m.flightLibrary.rows[0]?.derivedV, m.flightLibrary.rows[0]?.flights[0]?.depPlace]).toEqual([0, '']);
			recover();
			await retry.retryDataNow();
			await m.refreshList();
			await vi.waitFor(() => expect(m.flightLibrary.rows[0]?.derivedV).toBe(m.DERIVED_V));
			expect(m.flightLibrary.rows[0]?.flights[0]?.depPlace).toBe('AAAA');
		} finally {
			retry.resetDataRetryForTest();
			vi.unstubAllGlobals();
			vi.restoreAllMocks();
		}
	});
});

describe('the imported logbook row', () => {
	it('keeps its pilot-declared cells, which the export writes back', async () => {
		const m = await lib();
		const { parseLogbookCsv, buildLogbookCsv } = await import('$lib/nav/logbook');
		const { libraryLogbookRows } = await import('$lib/state/flightRows');
		const csv =
			'date,departure_place,departure_time,arrival_place,arrival_time,aircraft_make,' +
			'aircraft_model,aircraft_registration,sp_se,sp_me,mp_time,total_time,pic_name,' +
			'landings_day,landings_night,night_time,ifr_time,pic_time,copilot_time,dual_time,' +
			'instructor_time,fstd_date,fstd_type,fstd_time,remarks\r\n' +
			'2026-07-07,LFPL,09:30,LFFN,10:24,ROBIN,DR400,F-GORQ,0:54,,,0:54,DUPONT,1,0,,,' +
			'0:54,,,,,,,LFPL - LFFN\r\n';
		const parsed = parseLogbookCsv(csv);
		expect(parsed.rows).toHaveLength(1);
		await m.archiveLogbookFlights(parsed.rows);
		await m.refreshList();
		const rows = libraryLogbookRows(m.flightLibrary.rows, {
			make: () => 'SOMEONE ELSE',
			model: () => 'X',
			registration: (k) => k ?? '',
			// The current device's pilot: exactly what must NOT end up on an
			// imported row, which names whoever commanded THAT flight.
			picName: 'MARTIN',
			labelsFor: () => null,
		});
		const out = buildLogbookCsv(rows);
		const cells = out.split('\r\n')[1].split(',');
		const header = out.split('\r\n')[0].split(',');
		const at = (name: string): string => cells[header.indexOf(name)];
		expect(at('pic_name')).toBe('DUPONT');
		expect(at('sp_se')).toBe('0:54');
		expect(at('pic_time')).toBe('0:54');
		expect(at('remarks')).toBe('LFPL - LFFN');
	});

	it('a trace-derived row still gets the resolved pilot', async () => {
		const m = await lib();
		const { buildLogbookCsv } = await import('$lib/nav/logbook');
		const { libraryLogbookRows } = await import('$lib/state/flightRows');
		await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: 'F-GORQ' });
		await m.refreshList();
		const rows = libraryLogbookRows(m.flightLibrary.rows, {
			make: () => '',
			model: () => '',
			registration: (k) => k ?? '',
			picName: 'SELF',
			labelsFor: () => null,
		});
		const out = buildLogbookCsv(rows);
		const cells = out.split('\r\n')[1].split(',');
		const header = out.split('\r\n')[0].split(',');
		expect(cells[header.indexOf('pic_name')]).toBe('SELF');
		// Never derived, so never asserted.
		expect(cells[header.indexOf('pic_time')]).toBe('');
	});
});

describe('the dynamic link cache', () => {
	it('keys on the catalog CONTENT, not on when it was stored', async () => {
		const { catalogHash } = await import('$lib/state/flightLinks.svelte');
		const a = [
			{ id: 'p1', yaml: 'routes:\n  - a\n', savedAtMs: 1 },
			{ id: 'p2', yaml: 'routes:\n  - b\n', savedAtMs: 2 },
		];
		// A no-op re-store must not invalidate every link in the library.
		const restamped = a.map((p) => ({ ...p, savedAtMs: p.savedAtMs + 1000 }));
		expect(catalogHash(restamped)).toBe(catalogHash(a));
		// Listing order is not content either.
		expect(catalogHash([...a].reverse())).toBe(catalogHash(a));
		// An edit IS.
		expect(catalogHash([{ ...a[0], yaml: 'routes:\n  - c\n' }, a[1]])).not.toBe(catalogHash(a));
		// So is adding or removing an entry.
		expect(catalogHash([a[0]])).not.toBe(catalogHash(a));
	});

	it('prunes the link of an outing that no longer exists', async () => {
		const m = await lib();
		const links = await import('$lib/state/flightLinks.svelte');
		await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: null });
		await links.primeLink(T0, { planId: 'p1', labels: ['LFPL - LFFN'] }, links.linkDataStamp());
		expect(links.flightLinks.byOuting[T0]?.planId).toBe('p1');
		await m.removeOuting(T0);
		// The stored row went with the outing; the reactive twin goes on the
		// next pass, or the same trace re-added under the same id would wear
		// the old plan's labels.
		await links.ensureLinks();
		expect(links.flightLinks.byOuting[T0]).toBeUndefined();
	});

	it('folds a verdict reached without the airports again once they land, and only then', async () => {
		// The pass links against what has landed, and the key says what that
		// was: with the airports refused, the catalog plan's aerodromes
		// resolve to nothing and the verdict is stored under that key, served
		// while nothing moves (no pass folding every outing again for as long
		// as the read fails), and folded again once they land. Gated on the
		// data having landed instead, a failing read left every verdict
		// unstored and every listing re-folding.
		const site = await import('./helpers/coverageSite');
		site.serveCoverageSite();
		site.serve('/data/airports.json', {
			...site.AIRPORT_HEADER,
			rows: [site.airport('AAAA', 48, 2, [site.runway('09', '27')]), site.airport('BBBB', 48, 2.148, [site.runway('09', '27')])],
		});
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const recover = site.failAlways('/data/airports.json', 503);
		const m = await lib();
		const links = await import('$lib/state/flightLinks.svelte');
		const db = await import('$lib/state/flightsDb');
		const retry = await import('$lib/state/dataRetry.svelte');
		const pass = async (): Promise<void> => {
			await links.ensureLinks();
			await vi.waitFor(() => expect(links.flightLinks.computing).toBe(false));
		};
		await db.putStoredPlan({
			id: 'p1',
			yaml: ['version: 1', 'routes:', '  - waypoints:', '      - ident: AAAA', '      - ident: BBBB', ''].join('\n'),
			savedAtMs: 1,
		});
		await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: null });
		await pass();
		expect(links.flightLinks.byOuting[T0]).toEqual({ planId: null, labels: [] });
		const before = (await db.getStoredLinks()).map((l) => l.catalogHash);
		expect(before).toHaveLength(1);
		const folds = vi.spyOn(db, 'getPoints');
		await pass();
		expect(folds).not.toHaveBeenCalled();
		// Landed, the key moves and the next pass folds it again.
		recover();
		await retry.retryDataNow();
		await pass();
		expect(folds).toHaveBeenCalledTimes(1);
		expect((await db.getStoredLinks()).map((l) => l.catalogHash)).not.toEqual(before);
		retry.resetDataRetryForTest();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('serves a primed link from cache rather than re-folding', async () => {
		// The data the importer matched against has not moved since: its
		// verdict is stored under the current key (primeLink).
		const site = await import('./helpers/coverageSite');
		site.serveCoverageSite();
		const data = await import('$lib/state/data.svelte');
		await Promise.all([data.ensureAirports(), data.ensureNavaids()]);
		const m = await lib();
		const links = await import('$lib/state/flightLinks.svelte');
		const db = await import('$lib/state/flightsDb');
		await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: null });
		await links.primeLink(T0, { planId: null, labels: [] }, links.linkDataStamp());
		// A computed NO-match caches too, so an unmatched trace is not
		// re-folded every session.
		const spy = vi.spyOn(db, 'getPoints');
		await links.ensureLinks();
		expect(spy).not.toHaveBeenCalled();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});
});

/* The library CSV's Remarks carry each trace's flown route, read off the
 * dynamic link. The export read the reactive map the Flights surface's pass
 * fills, empty in a session that never opened it (the account's "Download
 * a copy of my data") and partial while the pass runs: every trace row's
 * Remarks came out blank. */
describe('the library CSV', () => {
	async function flown(): Promise<typeof import('$lib/state/flightLinks.svelte')> {
		const site = await import('./helpers/coverageSite');
		site.serveCoverageSite();
		site.serve('/data/airports.json', {
			...site.AIRPORT_HEADER,
			rows: [site.airport('AAAA', 48, 2, [site.runway('09', '27')]), site.airport('BBBB', 48, 2.148, [site.runway('09', '27')])],
		});
		const m = await lib();
		const db = await import('$lib/state/flightsDb');
		await db.putStoredPlan({
			id: 'p1',
			yaml: ['version: 1', 'routes:', '  - waypoints:', '      - ident: AAAA', '      - ident: BBBB', ''].join('\n'),
			savedAtMs: 1,
		});
		await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: null });
		return import('$lib/state/flightLinks.svelte');
	}

	async function remarks(): Promise<string> {
		const { buildLibraryCsv } = await import('$lib/state/flightExport');
		const out = (await buildLibraryCsv())?.text ?? '';
		const [header, row] = out.split('\r\n');
		return row.split(',')[header.split(',').indexOf('remarks')];
	}

	it('carries the route of a trace no pass has linked this session', async () => {
		const links = await flown();
		expect(links.flightLinks.byOuting[T0]).toBeUndefined();
		expect(await remarks()).toBe('AAAA → BBBB');
		vi.unstubAllGlobals();
	});

	it('waits for a pass already running', async () => {
		const links = await flown();
		void links.ensureLinks();
		expect(await remarks()).toBe('AAAA → BBBB');
		vi.unstubAllGlobals();
	});
});

/* The pristine source through the REAL archive path (docs/trace-files.md).
 * What is pinned is the three-state contract, because two of its states look
 * identical from the call site and mean opposite things to a stored file. */
describe('the archive and an imported trace\'s own file', () => {
	const SRC = {
		name: '2026-05-12_LFPL.gpx',
		format: 'gpx',
		bytes: new TextEncoder().encode('<gpx>original</gpx>'),
	} as const;

	it('files the bytes beside the points', async () => {
		const m = await lib();
		const db = await import('$lib/state/flightsDb');
		await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: null, source: { ...SRC } });
		expect(await db.getTraceSource(T0)).toEqual({ ...SRC });
	});

	/* The crash-copy restore re-files a DOWNSAMPLED trace under the same id
	 * and knows nothing about any file. If that dropped the source, a reload
	 * would silently turn an imported flight back into a re-synthesised one. */
	it('a re-archive with no opinion leaves them alone', async () => {
		const m = await lib();
		const db = await import('$lib/state/flightsDb');
		await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: null, source: { ...SRC } });
		await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: null });
		expect(await db.getTraceSource(T0)).not.toBeNull();
	});

	/* Extending the trace makes the file describe a prefix of the outing, so
	 * exporting it as this flight would be a lie. */
	it('a re-archive that says the points moved on drops them', async () => {
		const m = await lib();
		const db = await import('$lib/state/flightsDb');
		await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: null, source: { ...SRC } });
		await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: null, source: null });
		expect(await db.getTraceSource(T0)).toBeNull();
	});

	it('a recording has none, and asking for one is not an error', async () => {
		const m = await lib();
		const db = await import('$lib/state/flightsDb');
		await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: null });
		expect(await db.getTraceSource(T0)).toBeNull();
	});
});

/* An outing files itself; the plan it was flown with used to reach the
 * catalog only if the pilot remembered to Store it, and since the
 * trace->plan link is computed against the CATALOG, a plan that never got
 * there could never be linked to its own flight. Flying it is now the
 * second way in. */
describe('the flown plan reaches the catalog', () => {
	/** Put a two-waypoint route in the workspace, the way a plan sits there
	 *  while it is being flown. Free points need no dataset to resolve. */
	async function planWorkspace(): Promise<void> {
		const route = await import('$lib/state/route.svelte');
		route.addWaypoint(48.5, 2.5);
		route.addWaypoint(49, 3);
	}

	it('stores it when a recording settles', async () => {
		const m = await lib();
		const db = await import('$lib/state/flightsDb');
		await planWorkspace();
		const nav = await import('$lib/state/navRecording.svelte');
		nav.restoreOuting(flightTrace(), 'msl');

		expect(await m.archiveCurrentOuting('stop')).toEqual({ kind: 'archived' });
		await vi.waitFor(async () => {
			expect(await db.getStoredPlans()).toHaveLength(1);
		});
		const [kept] = await db.getStoredPlans();
		expect(kept.yaml).toContain('routes:');
	});

	/* A trace that arrived as a file says nothing about what is planned on
	 * screen, so importing one must not fork a catalog entry from it. */
	it('does not store it on an import settle', async () => {
		const m = await lib();
		const db = await import('$lib/state/flightsDb');
		await planWorkspace();
		const nav = await import('$lib/state/navRecording.svelte');
		nav.restoreOuting(flightTrace(), 'msl');

		expect(await m.archiveCurrentOuting('import')).toEqual({ kind: 'archived' });
		expect(await db.getStoredPlans()).toHaveLength(0);
	});

	/* Storing sets the provenance, and the provenance is what the store
	 * refuses to run over: the same plan flown again finds itself there. */
	it('stores it once, however often that plan is flown', async () => {
		const m = await lib();
		const db = await import('$lib/state/flightsDb');
		await planWorkspace();
		const nav = await import('$lib/state/navRecording.svelte');

		nav.restoreOuting(flightTrace(), 'msl');
		await m.archiveCurrentOuting('stop');
		await vi.waitFor(async () => {
			expect(await db.getStoredPlans()).toHaveLength(1);
		});
		// The provenance is the idempotence: the workspace now IS that entry.
		const { activePlan } = await import('$lib/state/activePlan.svelte');
		expect(activePlan.source).not.toBeNull();

		nav.restoreOuting(flightTrace(T0 + 86_400_000), 'msl');
		await m.archiveCurrentOuting('stop');
		expect(await db.getStoredPlans()).toHaveLength(1);
	});

	/* The sync triggers upload a flight recorded here at once, the plan it
	 * flew with it (state/syncTriggers.svelte.ts): the stamp comes once the
	 * plan is stored, and an import, batched at a desk, keeps the wait. */
	it('stamps a recording filed, after its plan, and leaves an import alone', async () => {
		const m = await lib();
		const db = await import('$lib/state/flightsDb');
		await planWorkspace();
		const nav = await import('$lib/state/navRecording.svelte');
		nav.restoreOuting(flightTrace(), 'msl');
		expect(m.flightLibrary.archivedMs).toBeNull();
		expect(await m.archiveCurrentOuting('stop')).toEqual({ kind: 'archived' });
		await vi.waitFor(() => expect(m.flightLibrary.archivedMs).not.toBeNull());
		expect(await db.getStoredPlans()).toHaveLength(1);

		const stamped = m.flightLibrary.archivedMs;
		nav.restoreOuting(flightTrace(T0 + 86_400_000), 'msl');
		expect(await m.archiveCurrentOuting('import')).toEqual({ kind: 'archived' });
		await new Promise((r) => setTimeout(r, 50));
		expect(m.flightLibrary.archivedMs).toBe(stamped);
	});

	it('stores nothing when no plan was on screen', async () => {
		const m = await lib();
		const db = await import('$lib/state/flightsDb');
		const nav = await import('$lib/state/navRecording.svelte');
		nav.restoreOuting(flightTrace(), 'msl');

		expect(await m.archiveCurrentOuting('stop')).toEqual({ kind: 'archived' });
		expect(await db.getStoredPlans()).toHaveLength(0);
	});

	/* On a shared computer, a flight the sign-in found on the device files as
	 * the device's (sync/found.ts): the workspace on screen is the signed-in
	 * pilot's, and stored beside that flight it would sync to their account. */
	it('stores nothing beside a flight a shared sign-in found on the device', async () => {
		const found = JSON.stringify({ v: 1, userId: 'u', keys: [`outings/${T0}`], planes: {}, listed: true });
		vi.stubGlobal('localStorage', memoryStorage({ 'loxodrome:sync-found': found }));
		try {
			const m = await lib();
			const db = await import('$lib/state/flightsDb');
			await planWorkspace();
			const nav = await import('$lib/state/navRecording.svelte');
			nav.restoreOuting(flightTrace(), 'msl');
			expect(await m.archiveCurrentOuting('stop')).toEqual({ kind: 'archived' });
			await new Promise((r) => setTimeout(r, 50));
			expect(await db.getStoredPlans()).toHaveLength(0);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it("files a found flight under its own aircraft, never the signed-in pilot's selection", async () => {
		const found = JSON.stringify({ v: 1, userId: 'u', keys: [`outings/${T0}`], planes: {}, listed: true });
		vi.stubGlobal('localStorage', memoryStorage({ 'loxodrome:sync-found': found }));
		try {
			const m = await lib();
			const db = await import('$lib/state/flightsDb');
			const ac = await import('$lib/state/aircraft.svelte');
			ac.selectAircraft('F-GORQ');
			const nav = await import('$lib/state/navRecording.svelte');
			nav.restoreOuting(flightTrace(), 'msl');
			// Unfiled until now: no aircraft of its own to keep.
			expect(await m.archiveCurrentOuting('stop')).toEqual({ kind: 'archived' });
			expect((await db.getMeta(T0))?.aircraftKey).toBeNull();
			// Filed already under the device's own: a refile keeps it.
			await db.putMeta({ ...(await db.getMeta(T0))!, aircraftKey: 'F-CLUB' });
			expect(await m.archiveCurrentOuting('refile')).toEqual({ kind: 'archived' });
			expect((await db.getMeta(T0))?.aircraftKey).toBe('F-CLUB');
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('nor beside one the next boot files from the outbox', async () => {
		const parked = JSON.stringify({ v: 1, recording: false, origin: 'recording', altDatum: 'msl', points: flightTrace() });
		const found = JSON.stringify({ v: 1, userId: 'u', keys: [`outings/${T0}`], planes: {}, listed: true });
		for (const keys of [[`outings/${T0}`], []]) {
			vi.resetModules();
			globalThis.indexedDB = new IDBFactory();
			vi.stubGlobal(
				'localStorage',
				memoryStorage({
					'loxodrome:nav-trace-parked': parked,
					'loxodrome:sync-found': JSON.stringify({ ...JSON.parse(found), keys }),
				}),
			);
			try {
				const m = await lib();
				const db = await import('$lib/state/flightsDb');
				await planWorkspace();
				const ac = await import('$lib/state/aircraft.svelte');
				ac.selectAircraft('F-GORQ');
				await m.bootArchive();
				expect((await db.getMetas()).map((r) => r.id)).toEqual([T0]);
				// Found: the device's flight, not flown in this pilot's selection.
				expect((await db.getMeta(T0))?.aircraftKey ?? null).toBe(keys.length === 0 ? 'F-GORQ' : null);
				await new Promise((r) => setTimeout(r, 50));
				// Found: nothing beside it; not found (the outbox of this
				// device's own recording): the plan it was flown with.
				expect(await db.getStoredPlans(), keys.join()).toHaveLength(keys.length === 0 ? 1 : 0);
			} finally {
				vi.unstubAllGlobals();
			}
		}
	});

	/* The boot archive re-upserting an ALREADY-FILED flight (a crash copy
	 * inside the outing window) says nothing about today's workspace: a
	 * 'refile' settle files the outing and never stores the plan, or a
	 * scratch draft on screen would be minted into the catalog by mere
	 * restarts. */
	it('does not store it on a boot refile of an already-filed flight', async () => {
		const m = await lib();
		const db = await import('$lib/state/flightsDb');
		await planWorkspace();
		const nav = await import('$lib/state/navRecording.svelte');
		nav.restoreOuting(flightTrace(), 'msl');

		expect(await m.archiveCurrentOuting('refile')).toEqual({ kind: 'archived' });
		expect(await db.getStoredPlans()).toHaveLength(0);
	});
});

/* A boot re-files the trace it restored, and inside the outing window (or
 * from the outbox) that trace is often a flight filed at its stop. The
 * copy is the crash copy, 20 000 fixes at most, and the boot is no choice
 * of the pilot's: the row keeps the aircraft it was filed under and its
 * points, unless the copy runs later than them (a crash after a resume). */
describe('a boot refile of a flight already filed', () => {
	async function filed(m: Awaited<ReturnType<typeof lib>>, points = flightTrace()) {
		const db = await import('$lib/state/flightsDb');
		expect(await m.archiveOuting(points, { datum: 'msl', aircraftKey: 'F-GORQ' })).toEqual({
			kind: 'archived',
		});
		const row = (await db.getMeta(T0))!;
		const ac = await import('$lib/state/aircraft.svelte');
		ac.selectAircraft('F-HPCP');
		return { db, row };
	}

	it('keeps the row of the adopted trace', async () => {
		const m = await lib();
		const { db, row } = await filed(m);
		const { downsample } = await import('$lib/nav/trace');
		const nav = await import('$lib/state/navRecording.svelte');
		nav.restoreOuting(downsample(flightTrace(), 100), 'msl');
		expect(await m.archiveCurrentOuting('refile')).toEqual({ kind: 'archived' });
		expect(await db.getMeta(T0)).toEqual(row);
		expect(await db.getPoints(T0)).toHaveLength(500);
	});

	it('keeps the row of the parked trace and lets the copy go', async () => {
		const { downsample } = await import('$lib/nav/trace');
		const parked = { v: 1, recording: false, origin: 'recording', altDatum: 'msl', points: downsample(flightTrace(), 100) };
		vi.stubGlobal('localStorage', memoryStorage({ 'loxodrome:nav-trace-parked': JSON.stringify(parked) }));
		try {
			const m = await lib();
			const { db, row } = await filed(m);
			const nav = await import('$lib/state/navRecording.svelte');
			await m.bootArchive();
			expect(await db.getMeta(T0)).toEqual(row);
			expect(await db.getPoints(T0)).toHaveLength(500);
			expect(nav.pendingRestoredTrace()).toBeNull();
			expect(localStorage.getItem('loxodrome:nav-trace-parked')).toBeNull();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('files the points a resume added under the aircraft of the row', async () => {
		const parked = { v: 1, recording: false, origin: 'recording', altDatum: 'msl', points: flightTrace() };
		vi.stubGlobal('localStorage', memoryStorage({ 'loxodrome:nav-trace-parked': JSON.stringify(parked) }));
		try {
			const m = await lib();
			const { db } = await filed(m, flightTrace().slice(0, 450));
			await m.bootArchive();
			expect((await db.getMeta(T0))?.aircraftKey).toBe('F-GORQ');
			expect(await db.getPoints(T0)).toHaveLength(500);
		} finally {
			vi.unstubAllGlobals();
		}
	});
});

/* A trace that files supersedes the logbook rows its span overlaps, a
 * trace being strictly better than the CSV row that described it. On a
 * shared computer the library also holds what the sign-in FOUND there,
 * another pilot's logbook among it, whose flight may overlap the signed-in
 * pilot's in time alone. Deleting it recorded no tombstone (it is
 * untracked), and the session's end restores only the found rows still
 * listed: the club computer lost it. */
describe('a logbook row a shared sign-in found', () => {
	const LB = T0 + 60_000;

	async function logbookRow(): Promise<typeof import('$lib/state/flightsDb')> {
		const db = await import('$lib/state/flightsDb');
		await db.putMeta({
			id: LB,
			savedAtMs: LB,
			datum: 'msl',
			aircraftKey: 'F-CLUB',
			remarks: '',
			source: 'logbook',
			derivedV: 1,
			flights: [
				{
					blockOffMs: LB,
					takeoffMs: LB + 60_000,
					landingMs: LB + 360_000,
					blockOnMs: LB + 420_000,
					distanceNM: 5,
					depPlace: 'LFPN',
					arrPlace: 'LFPN',
					landingsDay: 1,
					landingsNight: 0,
					nightMin: 0,
					touchPlaces: [],
				},
			],
		});
		return db;
	}

	function foundCopy(keys: string[]): void {
		vi.stubGlobal(
			'localStorage',
			memoryStorage({
				'loxodrome:sync-found': JSON.stringify({ v: 1, userId: 'u', keys, planes: {}, listed: true }),
			}),
		);
	}

	it('survives an overlapping trace the session files', async () => {
		foundCopy([`outings/${LB}`]);
		try {
			const m = await lib();
			const db = await logbookRow();
			expect(await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: 'F-GORQ' })).toEqual({
				kind: 'archived',
			});
			expect((await db.getMeta(LB))?.aircraftKey).toBe('F-CLUB');
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('goes before a trace found with it', async () => {
		foundCopy([`outings/${LB}`, `outings/${T0}`]);
		try {
			const m = await lib();
			const db = await logbookRow();
			await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: null });
			expect(await db.getMeta(LB)).toBeNull();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('is superseded as any other when nothing was found', async () => {
		const m = await lib();
		const db = await logbookRow();
		await m.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: 'F-GORQ' });
		expect(await db.getMeta(LB)).toBeNull();
	});
});

/* Reset with the flights group ticked under a recording stops it, which
 * fires the stop's archive, and then wipes the library. The archive's
 * write came after the clear in IndexedDB's order, so the flight the pilot
 * asked to erase, and the plan it was flown with, came back if it landed
 * before the reload. */
describe("the reset's wipe under a recording", () => {
	it("keeps the stop's archive out of the wiped library", async () => {
		const m = await lib();
		const db = await import('$lib/state/flightsDb');
		const route = await import('$lib/state/route.svelte');
		route.addWaypoint(48.5, 2.5);
		route.addWaypoint(49, 3);
		const nav = await import('$lib/state/navRecording.svelte');
		nav.restoreOuting(flightTrace(), 'msl');
		nav.nav.recording = true;
		nav.stopRecording();
		await m.wipeFlights();
		await new Promise((r) => setTimeout(r, 200));
		expect(await db.getMetas()).toEqual([]);
		expect(await db.getStoredPlans()).toEqual([]);
	});
});
