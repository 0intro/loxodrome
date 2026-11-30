/* A zone's state as its panel reads it (state/activity.svelte.ts
 * zoneActivity), the alerts' own reading: 076/2026's ZRT VAUVILLE,
 * activable by NOTAM at 30 minutes' notice, may be active before any
 * briefing, reads inactive under a bulletin loaded ten minutes before, and
 * may be active again when the notice runs out. The supplement is the
 * shipped one. */

import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { rowToAirspace, type Airspace } from '$lib/data/airspaces';
import { loadSupAip, SUPAIP_URL, type SupAip } from '$lib/data/supaip';
import { R2724_ROW, Z0303_ROW, Z0634_ROW, Z0635_ROW } from './helpers/azbaProgramme';

let SUPS: SupAip[] = [];

// The French FIR rings: the bulletin's French NOTAMs cover the zones inside
// them (state/notam.svelte.ts handReach).
const FR_FIRS = ((): Airspace[] => {
	const d = JSON.parse(readFileSync('public/data/pruatlas-firs.json', 'utf8')) as { fields: string[]; rows: unknown[][] };
	return d.rows.flatMap((r) => {
		const a = String(r[d.fields.indexOf('id')]).startsWith('LF') ? rowToAirspace(r, 'pruatlas') : null;
		return a ? [a] : [];
	});
})();

// RTBA zones, the shipped rows.
const RTBA = ((): Map<string, Airspace> => {
	const d = JSON.parse(readFileSync('public/data/fr-airspaces.json', 'utf8')) as { fields: string[]; rows: unknown[][] };
	const out = new Map<string, Airspace>();
	for (const id of ['LFR45A', 'LFR45S1', 'LFR45NS', 'LFR45N5.2']) {
		const row = d.rows.find((r) => r[d.fields.indexOf('id')] === id);
		const a = row ? rowToAirspace(row, 'fr') : null;
		if (!a) {
			throw new Error(`fr-airspaces has no ${id}`);
		}
		out.set(id, a);
	}
	return out;
})();

vi.mock('$lib/state/data.svelte', () => ({
	dataState: { airspacesLoaded: true, airportsLoaded: false, supaipLoaded: true },
	getAirspaces: () => FR_FIRS,
	getSupaips: () => SUPS,
	supaipByRef: () => null,
	airspaceByKey: (key: string) => [...RTBA.values()].find((a) => a.key === key) ?? null,
	getAirports: () => [],
	getNavaids: () => [],
	airportByIdent: () => null,
	airportLookup: () => null,
	firIdentSet: () => new Set(),
	navaidById: () => null,
	ensureAirports: () => Promise.resolve([]),
	ensureAirspaces: () => Promise.resolve(null),
	ensureNavaids: () => Promise.resolve([]),
	ensureSupaip: () => Promise.resolve(SUPS),
}));

// Monday 23 November 2026 at 10:00 UTC.
const T = Date.parse('2026-11-23T10:00:00Z');
const MIN = 60_000;

// A bulletin by hand: one NOTAM far from the Cotentin.
const BULLETIN = `R2724/26
Q) LFEE/QRRCA/IV/BO/W/000/017/4755N00724E002
A) LFEE
B) 2609280000 C) 2611272359
D) MON-FRI H24
E) RESTRICTED AREA LF-R 174 'MEYENHEIM' ACTIVE
F) SFC
G) 1700FT AMSL
`;

async function vauville(bulletinAgoMin: number | null) {
	const { notamState, parseInput } = await import('$lib/state/notam.svelte');
	const { supZone, zoneActivity } = await import('$lib/state/activity.svelte');
	if (bulletinAgoMin !== null) {
		vi.setSystemTime(T - bulletinAgoMin * MIN);
		notamState.rawText = BULLETIN;
		parseInput();
	}
	vi.setSystemTime(T);
	const v = supZone(SUPS.find((s) => s.title === '076/2026') as SupAip, 4);
	return v ? zoneActivity(v, { fromMs: T, toMs: T }) : null;
}

// An RTBA zone on the panel and the strip, the France-wide zone answer made
// at `answerAt` holding `rows`, no briefing loaded.
async function rtbaZone(id: string, answerAt: string, rows: (typeof Z0634_ROW | typeof R2724_ROW)[], at: string, complete = true) {
	const { applyZoneAnswer } = await import('$lib/state/zoneNotams.svelte');
	const { airspaceZone, bandStates, zoneActivity } = await import('$lib/state/activity.svelte');
	const a = RTBA.get(id) as Airspace;
	vi.setSystemTime(Date.parse(answerAt));
	applyZoneAnswer(Date.parse(answerAt), rows, complete);
	const ms = Date.parse(at);
	vi.setSystemTime(ms);
	const v = airspaceZone(a);
	const range = { fromMs: ms, toMs: ms };
	return {
		zone: v ? zoneActivity(v, range) : null,
		band: bandStates([{ key: a.key }], range, { notam: true, rtba: true }).get(a.key),
	};
}

const r45a = (answerAt: string, rows: (typeof Z0634_ROW | typeof R2724_ROW)[], at: string) => rtbaZone('LFR45A', answerAt, rows, at);

describe('zoneActivity', () => {
	beforeAll(async () => {
		vi.stubGlobal('fetch', (url: string) =>
			Promise.resolve(
				new Response(readFileSync(new URL(`../public${url}`, import.meta.url), 'utf-8'), {
					headers: { 'content-type': 'application/json' },
				}),
			),
		);
		try {
			SUPS = (await loadSupAip(SUPAIP_URL)).filter((s) => ['076/2026', '153/2026'].includes(s.title) && s.region === 'metropole');
		} finally {
			vi.unstubAllGlobals();
		}
	});
	beforeEach(() => {
		vi.resetModules();
		vi.useFakeTimers({ toFake: ['Date'] });
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it('may be active before any briefing', async () => {
		expect(SUPS.find((s) => s.title === '076/2026')?.zones[4]?.name).toBe('ZRT VAUVILLE');
		const z = await vauville(null);
		expect([z?.answer.state, z?.answer.reason, z?.noticeMin]).toEqual(['activable', 'notam-unbriefed', 30]);
	});

	it('stays may be active under a France-wide zone answer silent on it, on the panel and the strip', async () => {
		// The answer holds what is filed under the five FIRs, and a third of
		// France's activation NOTAMs are filed under an aerodrome.
		vi.setSystemTime(T);
		const { applyZoneAnswer } = await import('$lib/state/zoneNotams.svelte');
		applyZoneAnswer(T, [R2724_ROW]);
		const z = await vauville(null);
		expect([z?.answer.state, z?.answer.reason]).toEqual(['activable', 'notam-unbriefed']);
		const { bandStates } = await import('$lib/state/activity.svelte');
		const key = 'sup:metropole-2026-076#4';
		const band = bandStates([{ key }], { fromMs: T, toMs: T }, { notam: true, rtba: true }).get(key);
		expect([band?.state, band?.reason]).toEqual(['activable', 'notam-unbriefed']);
	});

	it("reads an RTBA zone by the day's programme in the France-wide zone answer", async () => {
		// Thursday 12:45Z, in LF-R 45 A's published 1230-1330 slot, which the
		// day's programme leaves out: inactive, the answer named.
		const between = await r45a('2026-11-26T12:06:00Z', [Z0634_ROW], '2026-11-26T12:45:00Z');
		expect([between.zone?.answer.state, between.zone?.answer.reason, between.zone?.briefedBy, between.zone?.briefedAtMs]).toEqual([
			'inactive',
			'rtba-none',
			'zones',
			Date.parse('2026-11-26T12:06:00Z'),
		]);
		expect([between.zone?.next?.atMs, between.zone?.next?.answer.state]).toEqual([Date.parse('2026-11-26T16:35:00Z'), 'active']);
		expect([between.band?.state, between.band?.reason]).toEqual(['inactive', 'rtba-none']);
		const slot = await r45a('2026-11-26T09:50:00Z', [Z0634_ROW], '2026-11-26T10:00:00Z');
		expect([slot.zone?.answer.state, slot.zone?.answer.reason]).toEqual(['active', 'rtba']);
	});

	// Z0634/26 with LF-R 45 A's name on a line of its own reads in part,
	// LF-R 45 A left with no window.
	const split = { ...Z0634_ROW, iteme: Z0634_ROW.iteme.replace('ZONE R45A BOURGOGNE', 'ZONE R45A\nBOURGOGNE') };

	it("leaves the answer's copy of a programme to the bulletin's, read in part", async () => {
		// Pasted so beside an answer holding it whole: the confirmations read
		// the bulletin's copy, so the answer knows none of its days.
		const { rowToIcaoText } = await import('$lib/autorouter/client');
		const { notamState, parseInput } = await import('$lib/state/notam.svelte');
		vi.setSystemTime(Date.parse('2026-11-26T08:00:00Z'));
		notamState.rawText = rowToIcaoText(split);
		parseInput();
		const pasted = await r45a('2026-11-26T09:00:00Z', [Z0634_ROW], '2026-11-26T09:30:00Z');
		expect([pasted.zone?.answer.state, pasted.zone?.answer.reason]).toEqual(['activable', 'rtba-unbriefed']);
		expect([pasted.band?.state, pasted.band?.reason]).toEqual(['activable', 'rtba-unbriefed']);
	});

	it("judges a briefing's RTBA day on the answer's programmes too", async () => {
		// A briefing fetched after the release that lacks Z0634/26, beside an
		// answer holding it read in part: the briefing knows none of its days.
		const { commitBriefing } = await import('$lib/state/notam.svelte');
		vi.setSystemTime(Date.parse('2026-11-26T08:00:00Z'));
		commitBriefing(BULLETIN, {
			source: 'autorouter',
			kind: 'viewport',
			briefed: { from: Date.parse('2026-11-26T08:00:00Z'), to: Date.parse('2026-11-27T08:00:00Z') },
			asked: null,
		});
		const fetched = await r45a('2026-11-26T09:00:00Z', [split], '2026-11-26T09:30:00Z');
		expect([fetched.zone?.answer.state, fetched.zone?.answer.reason]).toEqual(['activable', 'rtba-unbriefed']);
	});

	it('asks the briefing every UTC day of the range for an RTBA zone', async () => {
		// A fetch of Tuesday 18:00Z knows Monday to Wednesday, Tuesday's
		// programme aside, which it holds read in part.
		const { rowToIcaoText } = await import('$lib/autorouter/client');
		const { commitBriefing } = await import('$lib/state/notam.svelte');
		const { airspaceZone, zoneActivity } = await import('$lib/state/activity.svelte');
		const tuesday = {
			...split,
			number: 630,
			startvalidity: Date.parse('2026-11-24T09:00:00Z') / 1000,
			endvalidity: Date.parse('2026-11-24T11:00:00Z') / 1000,
		};
		vi.setSystemTime(Date.parse('2026-11-24T18:00:00Z'));
		commitBriefing(rowToIcaoText(tuesday), {
			source: 'autorouter',
			kind: 'viewport',
			briefed: { from: Date.parse('2026-11-23T00:00:00Z'), to: Date.parse('2026-11-27T00:00:00Z') },
			asked: null,
		});
		const v = airspaceZone(RTBA.get('LFR45A') as Airspace);
		const day = v ? zoneActivity(v, { fromMs: Date.parse('2026-11-24T09:30:00Z'), toMs: Date.parse('2026-11-24T09:30:00Z') }) : null;
		expect([day?.answer.state, day?.answer.reason]).toEqual(['activable', 'rtba-unbriefed']);
		const days = v ? zoneActivity(v, { fromMs: Date.parse('2026-11-23T10:00:00Z'), toMs: Date.parse('2026-11-25T10:00:00Z') }) : null;
		expect([days?.answer.state, days?.answer.reason]).toEqual(['activable', 'rtba-unbriefed']);
	});

	it("walks the strip's next change no further than the days the answer knows", async () => {
		// An answer of Wednesday noon knows Wednesday, never Thursday, whose
		// programme comes out at 17:30Z: LF-R 45 A's Thursday slots may be
		// active, the raise the strip names after a Wednesday crossing.
		const { applyZoneAnswer } = await import('$lib/state/zoneNotams.svelte');
		const { bandNotes } = await import('$lib/state/activity.svelte');
		const a = RTBA.get('LFR45A') as Airspace;
		vi.setSystemTime(Date.parse('2026-11-25T12:00:00Z'));
		applyZoneAnswer(Date.parse('2026-11-25T12:00:00Z'), [R2724_ROW]);
		vi.setSystemTime(Date.parse('2026-11-25T13:45:00Z'));
		const range = { fromMs: Date.parse('2026-11-25T13:45:00Z'), toMs: Date.parse('2026-11-25T15:00:00Z') };
		const n = bandNotes([{ key: a.key }], range, { notam: true, rtba: true }, null, Date.parse('2026-11-26T12:00:00Z')).get(a.key);
		expect([n?.next?.answer.state, n?.next?.answer.reason]).toEqual(['activable', 'rtba-unbriefed']);
		expect(n?.next?.atMs).toBe(Date.parse('2026-11-26T09:00:00Z'));
	});

	it('names the activation that follows the end of a zone\'s hours, under an answer cut short', async () => {
		// Thursday 21:23Z: LF-R 45 N5.2's published 1230-2359 runs into
		// Friday's 0000-SR-30, and Friday's programme (Z0635/26) activates it
		// 0830-1100. A cut answer knows no day: may be active to SR-30, then
		// inactive where the hours end, then active at 08:30Z.
		const day = (iso: string) => Date.parse(iso);
		const cut = await rtbaZone('LFR45N5.2', '2026-11-26T21:10:00Z', [Z0634_ROW, Z0635_ROW], '2026-11-26T21:23:00Z', false);
		expect([cut.zone?.answer.state, cut.zone?.answer.reason]).toEqual(['activable', 'rtba-unbriefed']);
		expect([cut.zone?.next?.answer.state, cut.zone?.next?.answer.reason]).toEqual(['inactive', 'outside']);
		const sr = cut.zone?.next?.atMs ?? 0;
		expect(sr > day('2026-11-27T06:00:00Z') && sr < day('2026-11-27T07:00:00Z')).toBe(true);
		expect([cut.zone?.then?.atMs, cut.zone?.then?.answer.state]).toEqual([day('2026-11-27T08:30:00Z'), 'active']);
		// Read whole, the answer knows Thursday and Friday: inactive now, the
		// next change the activation itself.
		const whole = await rtbaZone('LFR45N5.2', '2026-11-26T21:10:00Z', [Z0634_ROW, Z0635_ROW], '2026-11-26T21:23:00Z');
		expect([whole.zone?.answer.state, whole.zone?.answer.reason, whole.zone?.next?.atMs, whole.zone?.next?.answer.state, whole.zone?.then]).toEqual([
			'inactive',
			'rtba-none',
			day('2026-11-27T08:30:00Z'),
			'active',
			null,
		]);
	});

	it("leaves an RTBA zone may be active under an answer made before the day's release", async () => {
		const early = await r45a('2026-11-25T16:00:00Z', [R2724_ROW], '2026-11-26T09:30:00Z');
		expect([early.zone?.answer.state, early.zone?.answer.reason, early.zone?.briefedBy]).toEqual(['activable', 'rtba-unbriefed', undefined]);
		expect([early.band?.state, early.band?.reason]).toEqual(['activable', 'rtba-unbriefed']);
	});

	it('reads a summer night slot on the UTC day it opens, which that day\'s programme covers', async () => {
		// Tuesday 9 June 2026: "WED: 0000-0059 (SUM : - 1HR)" opens on Tuesday
		// at 23:00Z, and Tuesday's programme (Z0303/26, out on Monday) lists
		// LF-R 45 NS to 23:59Z.
		const ns = await rtbaZone('LFR45NS', '2026-06-08T18:00:00Z', [Z0303_ROW], '2026-06-09T23:30:00Z');
		expect([ns.zone?.answer.state, ns.zone?.answer.reason]).toEqual(['active', 'rtba']);
		// LF-R 45 S1 holds the same slot and the programme leaves it out:
		// inactive, Tuesday's activity known since Monday's release.
		const s1 = await rtbaZone('LFR45S1', '2026-06-08T18:00:00Z', [Z0303_ROW], '2026-06-09T23:30:00Z');
		expect([s1.zone?.answer.state, s1.zone?.answer.reason]).toEqual(['inactive', 'rtba-none']);
		expect([s1.band?.state, s1.band?.reason]).toEqual(['inactive', 'rtba-none']);
		// An answer made before that release leaves it may be active.
		const early = await rtbaZone('LFR45S1', '2026-06-08T16:00:00Z', [R2724_ROW], '2026-06-09T23:30:00Z');
		expect([early.zone?.answer.state, early.zone?.answer.reason]).toEqual(['activable', 'rtba-unbriefed']);
	});

	it('reads a supplement band by its key for the crossings strip, under the route\'s briefing', async () => {
		vi.setSystemTime(T);
		const { bandStates } = await import('$lib/state/activity.svelte');
		const key = 'sup:metropole-2026-076#4';
		const at = { fromMs: T, toMs: T };
		// The briefing leaves the zones activated by NOTAM unknown: may be active.
		const open = bandStates([{ key }], at, { notam: true, rtba: true }).get(key);
		expect([open?.state, open?.reason]).toEqual(['activable', 'notam-unbriefed']);
		// It covers the flight: inactive.
		const shut = bandStates([{ key }], at, { notam: false, rtba: false }).get(key);
		expect([shut?.state, shut?.reason]).toEqual(['inactive', 'notam-none']);
	});

	it('judges a crossing at its own time rather than over the day', async () => {
		vi.setSystemTime(T);
		const { bandStates, crossingRanges } = await import('$lib/state/activity.svelte');
		// 153/2026's ZRT BLOIS, "Activable de SR à SS-1HR".
		const key = 'sup:metropole-2026-153#0';
		const day = { fromMs: Date.UTC(2026, 10, 23), toMs: Date.UTC(2026, 10, 23, 23, 59) };
		expect(bandStates([{ key }], day, null).get(key)?.state).toBe('activable');
		// Crossed at 02:00Z by a flight leaving at 01:00Z at 100 kt: before
		// sunrise, so inactive from 15 min before the entry to an hour after.
		const clock = (nm: number) => Date.UTC(2026, 10, 23, 1) + nm * 36_000;
		const ranges = crossingRanges([{ key, spans: [{ enterNM: 100, leaveNM: 110 }] }], clock);
		expect(ranges.get(key)).toEqual({ fromMs: Date.UTC(2026, 10, 23, 1, 45), toMs: Date.UTC(2026, 10, 23, 3, 6) });
		const at = bandStates([{ key }], day, null, ranges).get(key);
		expect([at?.state, at?.reason]).toEqual(['inactive', 'outside']);
	});

	// A note taken now covers a crossing about to begin: the 15 min lead
	// before the entry reaches back past the minute it was taken.
	it('judges a crossing under way from the current minute, so a fresh note covers it', async () => {
		vi.setSystemTime(T);
		const { bandStates, crossingRanges } = await import('$lib/state/activity.svelte');
		const { planScope } = await import('$lib/state/planScope.svelte');
		// 153/2026's ZRT BLOIS, activable by day, entered 5 min from now.
		const key = 'sup:metropole-2026-153#0';
		const clock = (nm: number) => T + 5 * MIN + nm * 36_000;
		const ranges = crossingRanges([{ key, spans: [{ enterNM: 0, leaveNM: 10 }] }], clock);
		expect(ranges.get(key)).toEqual({ fromMs: T, toMs: T + 71 * MIN });
		const was = planScope.zoneNotes;
		planScope.zoneNotes = {
			note: (id) =>
				id === 'metropole-2026-153#0'
					? { state: 'inactive', notedAtMs: T, untilMs: T + 3 * 60 * MIN, unit: 'BLOIS INFO', name: "ZRT 'BLOIS'" }
					: null,
			all: () => ({}),
			set: () => {},
			clear: () => {},
			follow: () => {},
		};
		try {
			const at = bandStates([{ key }], { fromMs: T, toMs: T + 2 * 60 * MIN }, null, ranges).get(key);
			expect([at?.state, at?.reason]).toEqual(['inactive', 'noted']);
		} finally {
			planScope.zoneNotes = was;
		}
	});

	it('notes who knows, and a later change only where it raises the state', async () => {
		vi.setSystemTime(T);
		const { bandNotes } = await import('$lib/state/activity.svelte');
		const key = 'sup:metropole-2026-153#0';
		const day = { fromMs: Date.UTC(2026, 10, 23), toMs: Date.UTC(2026, 10, 23, 23, 59) };
		const noon = Date.UTC(2026, 10, 23, 12);
		// Crossed at night: it may be active from sunrise, and BLOIS INFO knows.
		const night = new Map([[key, { fromMs: Date.UTC(2026, 10, 23, 1, 45), toMs: Date.UTC(2026, 10, 23, 3, 6) }]]);
		const n = bandNotes([{ key }], day, null, night, noon).get(key);
		expect(n?.known.map((k) => k.unit)).toContain('BLOIS INFO');
		expect(n?.next?.answer.state).toBe('activable');
		expect(n && n.next && n.next.atMs > Date.UTC(2026, 10, 23, 6, 30) && n.next.atMs < Date.UTC(2026, 10, 23, 8)).toBe(true);
		// Crossed at noon: the change an hour before sunset lowers it, unsaid.
		const midday = new Map([[key, { fromMs: noon - 15 * MIN, toMs: noon + 60 * MIN }]]);
		expect(bandNotes([{ key }], day, null, midday, day.toMs).get(key)?.next).toBeNull();
	});

	it('reads inactive under a fresh bulletin, may be active once its notice runs out', async () => {
		const z = await vauville(10);
		expect([z?.answer.state, z?.answer.reason, z?.briefedAtMs]).toEqual(['inactive', 'notam-none', T - 10 * MIN]);
		expect([z?.next?.atMs, z?.next?.answer.reason]).toEqual([T + 20 * MIN, 'notam-notice']);
	});
});
