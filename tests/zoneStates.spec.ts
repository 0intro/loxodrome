/* The states the map draws its zones in (state/zoneStates.svelte.ts): the
 * activation hatch marks a zone active over the viewed time, a dashed
 * outline one activated later in the viewing period, from the raw briefing
 * over the shipped French rows. R2724/26 activates LF-R 174 Monday to
 * Friday, LF-R 224 publishes 0800-1900 firm, LF-R 275 is in force at all
 * times. A supplement's zone takes the hatch when active, the layer's band
 * when it may be active and its dashed outline when either comes later
 * (ZRT 'BLOIS', 153/2026, activable from SR to SS-1HR, and ZRT MAGNAC
 * ALPHA, 154/2026, firm H24 on weekdays). The dashed outline marks a zone
 * inactive now: one that may be active now wears that look (LF-R 602). A
 * zone whose layer is off draws in the states "Always show zones" names. */

import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Airspace } from '$lib/data/airspaces';
import { Z0634_ROW } from './helpers/azbaProgramme';

vi.mock('$lib/state/data.svelte', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/state/data.svelte')>();
	const { rowToAirspace } = await import('$lib/data/airspaces');
	const { loadSupAip } = await import('$lib/data/supaip');
	const d = JSON.parse(readFileSync('public/data/fr-airspaces.json', 'utf8')) as { rows: unknown[][] };
	const rows = d.rows.map((r) => rowToAirspace(r, 'fr')).filter((a): a is Airspace => a !== null);
	// The shipped supplements, read through the app's own loader.
	const body = readFileSync('public/data/fr-supaip.json', 'utf8');
	const fetch = globalThis.fetch;
	globalThis.fetch = () =>
		Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'application/json' } }));
	const sups = await loadSupAip();
	globalThis.fetch = fetch;
	return {
		...actual,
		getAirspaces: () => rows,
		getSupaips: () => sups,
		dataState: { ...actual.dataState, airspacesLoaded: true, supaipLoaded: true },
	};
});

const { parseNotams } = await import('$lib/notam');
const { DEFAULT_REACH_H, DEFAULT_ZONE_SCOPE, DEFAULT_ZONE_SHOW, filter } = await import('$lib/state/filter.svelte');
const { notamState } = await import('$lib/state/notam.svelte');
const { airspaceActivations, airspaceFaint, airspaceLaterStarts, airspaceShown, notamStates, supComing, supStates } = await import('$lib/state/zoneStates.svelte');
const { supaipAt, supaipZonesAt, supHatchZones, supLayerZones, supSelectionZones, supShownZones, supZoneDrawn } = await import('$lib/state/supaip.svelte');
const { airspaceShownOnMap } = await import('$lib/state/profile.svelte');
const { getAirspaces, getSupaips } = await import('$lib/state/data.svelte');
const { layers } = await import('$lib/state/layers.svelte');

const R2724 = `R2724/26 NOTAMN
Q) LFEE/QRRCA/IV/BO/W/000/017/4755N00724E002
A) LFEE B) 2609280000 C) 2611272359
D) MON-FRI H24
E) RESTRICTED AREA LF-R 174 'MEYENHEIM' ACTIVE
F) SFC G) 1700FT AMSL`;

function at(iso: string, horizonH: number | null): void {
	vi.setSystemTime(Date.parse(iso));
	filter.window.mode = 'now';
	filter.window.horizonH = horizonH;
	notamState.tick++;
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	notamState.notams = parseNotams(R2724);
});

afterEach(() => {
	vi.useRealTimers();
	notamState.notams = [];
	filter.zoneShow = DEFAULT_ZONE_SHOW;
	filter.zoneScope = DEFAULT_ZONE_SCOPE;
});

describe('the activation hatch', () => {
	it('hatches a zone its NOTAM activates now, in the windows of its D)', () => {
		at('2026-11-20T10:00:00Z', 24); // a Friday
		const a = airspaceActivations();
		expect([a.active.has('LFR174'), a.later.has('LFR174')]).toEqual([true, false]);
	});

	it('outlines a zone its NOTAM activates later in the period, and drops it past the period', () => {
		// A Saturday, the period reaching Monday, the reach the whole period.
		filter.window.reachH = null;
		try {
			at('2026-11-21T10:00:00Z', 72);
			const a = airspaceActivations();
			expect([a.active.has('LFR174'), a.later.has('LFR174')]).toEqual([false, true]);
			at('2026-11-21T10:00:00Z', 12);
			const b = airspaceActivations();
			expect([b.active.has('LFR174'), b.later.has('LFR174')]).toEqual([false, false]);
		} finally {
			filter.window.reachH = DEFAULT_REACH_H;
		}
	});

	it('reaches as far as the pilot sets, the shorter of it and the look-ahead', () => {
		// R2724/26 activates LF-R 174 from Monday 00:00Z, 4 h away.
		try {
			at('2026-11-22T20:00:00Z', null);
			filter.window.reachH = 2;
			expect(airspaceActivations().later.has('LFR174')).toBe(false);
			filter.window.reachH = 6;
			expect(airspaceActivations().later.has('LFR174')).toBe(true);
			// 14 h away under a 48 h reach: a 6 h look-ahead bounds it.
			filter.window.reachH = 48;
			at('2026-11-22T10:00:00Z', 6);
			expect(airspaceActivations().later.has('LFR174')).toBe(false);
			at('2026-11-22T10:00:00Z', 24);
			expect(airspaceActivations().later.has('LFR174')).toBe(true);
		} finally {
			filter.window.reachH = DEFAULT_REACH_H;
		}
	});

	it('hatches a zone in its published timetable, a zone in force at all times never', () => {
		at('2026-11-23T10:00:00Z', 24);
		filter.zoneScope = 'all';
		const a = airspaceActivations();
		expect([a.active.has('LFR224'), a.active.has('LFR275'), a.later.has('LFR275')]).toEqual([true, false, false]);
		// Outside its hours it waits for its timetable, never outlined.
		at('2026-11-23T03:00:00Z', 24);
		const b = airspaceActivations();
		expect([b.active.has('LFR224'), b.later.has('LFR224')]).toEqual([false, false]);
	});

	it('draws faint a zone inactive on an authority, and only such a zone', () => {
		// Outside LF-R 224's hours, read whole.
		at('2026-11-23T03:00:00Z', 24);
		expect([airspaceFaint().has('LFR224'), airspaceFaint().has('LFR275')]).toEqual([true, false]);
		// The RTBA outside its published slots on a Sunday, before any
		// briefing, a timetable whose season takes Wednesday's slots off
		// (LF-R 45 C) among them.
		at('2026-11-22T10:00:00Z', 24);
		expect([airspaceFaint().has('LFR69'), airspaceFaint().has('LFR45C')]).toEqual([true, true]);
		// LF-R 174 on a Saturday, outside the days its hours publish, with
		// its NOTAM's Monday, 38 h away, drawn later over it under a 48 h
		// reach.
		filter.window.reachH = 48;
		try {
			at('2026-11-21T10:00:00Z', 72);
			expect([airspaceFaint().has('LFR174'), airspaceActivations().later.has('LFR174')]).toEqual([true, true]);
		} finally {
			filter.window.reachH = DEFAULT_REACH_H;
		}
	});

	it('keeps a zone that may be active now out of the later outline, drawn whatever its toggle', () => {
		// LF-R 602, "Possible activation H24 by NOTAM with PN 72HR": with no
		// briefing speaking for it, it may be active now, and a NOTAM
		// activates it tomorrow. Its panel's next change says so.
		notamState.notams = parseNotams(`R9602/26 NOTAMN
Q) LFFF/QRRCA/IV/BO/W/000/025/4830N00152E002
A) LFFF B) 2611241000 C) 2611241200
E) RESTRICTED AREA LF-R 602 ACTIVE
F) SFC G) 2500FT AMSL`);
		at('2026-11-23T19:00:00Z', 24);
		const a = airspaceActivations();
		expect([a.active.has('LFR602'), a.later.has('LFR602'), airspaceFaint().has('LFR602')]).toEqual([false, false, false]);
		// The painting draws it whatever its category's toggle, in its chart
		// look, beside its NOTAM's marker.
		expect(airspaceShown().has('LFR602')).toBe(true);
		// A zone that may be active with no NOTAM to come stays the
		// category's to draw.
		expect(airspaceShown().has('LFR151')).toBe(false);
	});

	it('reaches a day ahead for a zone its toggle hides, the look-ahead unbounded', () => {
		// R2724/26 activates LF-R 174 from Monday 00:00Z, 25 h away.
		at('2026-11-21T23:00:00Z', null);
		expect(airspaceActivations().later.has('LFR174')).toBe(false);
		layers.airspace.restricted = true;
		try {
			expect(airspaceActivations().later.has('LFR174')).toBe(true);
		} finally {
			layers.airspace.restricted = false;
		}
		at('2026-11-22T01:00:00Z', null);
		expect(airspaceActivations().later.has('LFR174')).toBe(true);
		// LF-R 602 may be active, and R9602/26 activates it on the 24th at
		// 10:00Z: drawn whatever its toggle from a day before.
		notamState.notams = parseNotams(`R9602/26 NOTAMN
Q) LFFF/QRRCA/IV/BO/W/000/025/4830N00152E002
A) LFFF B) 2611241000 C) 2611241200
E) RESTRICTED AREA LF-R 602 ACTIVE
F) SFC G) 2500FT AMSL`);
		at('2026-11-23T09:00:00Z', null);
		expect(airspaceShown().has('LFR602')).toBe(false);
		at('2026-11-23T11:00:00Z', null);
		expect(airspaceShown().has('LFR602')).toBe(true);
	});

	it("carries the levels its NOTAM's F) and G) state", async () => {
		const { activationPeriods } = await import('$lib/state/activity.svelte');
		const { fromNotamLimit } = await import('$lib/vertical/limits');
		const [p] = activationPeriods(notamState.notams, new Map(), null).get('LFR174') ?? [];
		expect(p?.levels).toEqual({ lower: fromNotamLimit('SFC'), upper: fromNotamLimit('1700FT AMSL') });
	});

	it('keeps the same sets across a tick that changes nothing', () => {
		// A minute in which every zone keeps its state.
		at('2026-11-20T10:20:00Z', 24);
		const a = airspaceActivations();
		at('2026-11-20T10:21:00Z', 24);
		expect(airspaceActivations()).toBe(a);
	});
});

describe("the supplements' zones", () => {
	const BLOIS = 'metropole-2026-153#0';
	const MAGNAC = 'metropole-2026-154#0';

	it('takes the state each zone is in over the viewed time', () => {
		at('2026-11-23T10:00:00Z', 24);
		expect([supStates().get(BLOIS), supStates().get(MAGNAC)]).toEqual(['may', 'active']);
		// A NOTAM activating the zone hatches it whatever the toggle.
		notamState.notams = parseNotams(`R0900/26 NOTAMN
Q) LFFF/QRTCA/IV/BO/W/000/055/4735N00125E005
A) LFFF B) 2611230800 C) 2611231200
E) AIP SUP 153/2026 ZRT 'BLOIS' ACTIVATED`);
		at('2026-11-23T10:00:00Z', 24);
		expect(supStates().get(BLOIS)).toBe('activated');
		notamState.notams = parseNotams(R2724);
		// Before sunrise its period begins later in the day.
		at('2026-11-23T03:00:00Z', 24);
		expect(supStates().get(BLOIS)).toBe('later');
	});

	it("takes the France-wide answer's activation, no briefing loaded", async () => {
		const { applyZoneAnswer, zoneNotamState } = await import('$lib/state/zoneNotams.svelte');
		const s = (iso: string) => Date.parse(iso) / 1000;
		// R0900/26 as the answer rows it: ZRT 'BLOIS' activated, the briefing empty.
		notamState.notams = [];
		applyZoneAnswer(Date.parse('2026-11-23T09:55:00Z'), [
			{
				series: 'R',
				number: 900,
				year: 26,
				code23: 'RT',
				code45: 'CA',
				itema: 'LFFF',
				iteme: "AIP SUP 153/2026 ZRT 'BLOIS' ACTIVATED",
				startvalidity: s('2026-11-23T08:00:00Z'),
				endvalidity: s('2026-11-23T12:00:00Z'),
				fir: 'LFFF',
				traffic: 'IV',
				purpose: 'BO',
				scope: 'W',
				lower: 0,
				upper: 55,
				lat: 47.58,
				lon: 1.42,
				radius: 5,
			},
		]);
		try {
			at('2026-11-23T10:00:00Z', 24);
			expect([supStates().get(BLOIS), supHatchZones().has(BLOIS)]).toEqual(['activated', true]);
		} finally {
			zoneNotamState.notams = [];
		}
	});

	it("reads the RTBA by the day's programme in the France-wide answer, outlined before its slot", async () => {
		const { applyZoneAnswer, zoneNotamState } = await import('$lib/state/zoneNotams.svelte');
		notamState.notams = [];
		applyZoneAnswer(Date.parse('2026-11-26T12:06:00Z'), [Z0634_ROW]);
		try {
			// In LF-R 45 A's published 1230-1330 slot, which the programme
			// leaves out: faint, its 16:35Z slot dashed.
			at('2026-11-26T12:45:00Z', 24);
			const a = airspaceActivations();
			expect([a.active.has('LFR45A'), a.later.has('LFR45A'), airspaceFaint().has('LFR45A'), airspaceShown().has('LFR45A')]).toEqual([
				false,
				true,
				true,
				false,
			]);
			// The caption under its label: that slot's start.
			expect(airspaceLaterStarts().get('LFR45A')).toBe(Date.parse('2026-11-26T16:35:00Z'));
			at('2026-11-26T17:00:00Z', 24);
			expect(airspaceActivations().active.has('LFR45A')).toBe(true);
			expect(airspaceLaterStarts().has('LFR45A')).toBe(false);
		} finally {
			zoneNotamState.notams = [];
			zoneNotamState.at = null;
		}
	});

	it('draws, the layer off, a zone active on its own period, and leaves one that may be active to the layer', () => {
		at('2026-11-23T10:00:00Z', 24);
		expect([supHatchZones().has(MAGNAC), supHatchZones().has(BLOIS)]).toEqual([false, false]);
		const state = (key: string) => supLayerZones().find((z) => `${z.sup.id}#${z.zoneIndex}` === key)?.state;
		expect([state(MAGNAC), state(BLOIS)]).toEqual(['active', 'may']);
		// A click reaches what is drawn: the zone active, the layer off as it
		// starts, both with it checked.
		expect(layers.supaip).toBe(false);
		expect([supZoneDrawn(MAGNAC), supZoneDrawn(BLOIS)]).toEqual([true, false]);
		layers.supaip = true;
		try {
			expect([supZoneDrawn(MAGNAC), supZoneDrawn(BLOIS)]).toEqual([true, true]);
		} finally {
			layers.supaip = false;
		}
	});

	it('draws, the layer off, a zone a NOTAM activates later, beside its marker', () => {
		// ZRT 'BLOIS' may be active now, and R0901/26 activates it tomorrow.
		notamState.notams = parseNotams(`R0901/26 NOTAMN
Q) LFFF/QRTCA/IV/BO/W/000/055/4735N00125E005
A) LFFF B) 2611240800 C) 2611241200
E) AIP SUP 153/2026 ZRT 'BLOIS' ACTIVATED`);
		at('2026-11-23T10:00:00Z', 48);
		expect([supStates().get(BLOIS), supComing().has(BLOIS), supComing().has(MAGNAC)]).toEqual(['may', true, false]);
		filter.zoneShow = 'coming';
		expect(supShownZones().map((z) => `${z.sup.id}#${z.zoneIndex}`)).toContain(BLOIS);
		// MAGNAC ALPHA is active on its own period: shown too.
		expect([supZoneDrawn(BLOIS), supZoneDrawn(MAGNAC)]).toEqual([true, true]);
	});

	it('draws, the layer off, a zone a NOTAM activates within a day, the look-ahead unbounded', () => {
		notamState.notams = parseNotams(`R0901/26 NOTAMN
Q) LFFF/QRTCA/IV/BO/W/000/055/4735N00125E005
A) LFFF B) 2611240800 C) 2611241200
E) AIP SUP 153/2026 ZRT 'BLOIS' ACTIVATED`);
		// 25 h before R0901/26: the layer keeps the zone, the toggle hides it.
		at('2026-11-23T07:00:00Z', null);
		const keys = () => supLayerZones().map((z) => `${z.sup.id}#${z.zoneIndex}`);
		expect([supComing().has(BLOIS), keys().includes(BLOIS)]).toEqual([false, true]);
		at('2026-11-23T09:00:00Z', null);
		expect(supComing().has(BLOIS)).toBe(true);
	});
});

describe('Always show zones', () => {
	const BLOIS = 'metropole-2026-153#0';
	const MAGNAC = 'metropole-2026-154#0';
	const key = (z: { sup: { id: string }; zoneIndex: number }) => `${z.sup.id}#${z.zoneIndex}`;
	const R0900 = `R0900/26 NOTAMN
Q) LFFF/QRTCA/IV/BO/W/000/055/4735N00125E005
A) LFFF B) 2611230800 C) 2611231200
E) AIP SUP 153/2026 ZRT 'BLOIS' ACTIVATED`;

	afterEach(() => {
		layers.airspace.restricted = false;
		layers.supaip = false;
	});

	it('shows the temporary zones alone by default, an activation but never what the chart prints', () => {
		// A Monday: R2724/26 activates LF-R 174, LF-R 224 is in its hours,
		// LF-R 275 and LF-P 23 are in force at all times.
		at('2026-11-23T10:00:00Z', 24);
		expect(filter.zoneScope).toBe('temporary');
		for (const [level, want] of [['none', false], ['active', true], ['coming', true], ['activable', true]] as const) {
			filter.zoneShow = level;
			const a = airspaceActivations();
			const shown = airspaceShown();
			expect([level, a.active.has('LFR174'), a.active.has('LFR224'), shown.has('LFR275'), shown.has('LFP23')]).toEqual([level, want, false, false, false]);
		}
		// A checked layer still draws its zones in every state.
		layers.airspace.restricted = true;
		expect(airspaceActivations().active.has('LFR224')).toBe(true);
	});

	it('hatches the zones active now from Active, and draws those in force at all times in their chart look', () => {
		// A Monday: R2724/26 activates LF-R 174, LF-R 224 is in its hours,
		// LF-R 275 and LF-P 23 are in force at all times.
		at('2026-11-23T10:00:00Z', 24);
		filter.zoneScope = 'all';
		for (const [level, want] of [['none', false], ['active', true], ['coming', true], ['activable', true]] as const) {
			filter.zoneShow = level;
			const a = airspaceActivations();
			const shown = airspaceShown();
			expect([level, a.active.has('LFR174'), a.active.has('LFR224'), shown.has('LFR275'), shown.has('LFP23')]).toEqual([level, want, want, want, want]);
			// A zone in force at all times keeps its chart symbol.
			expect([a.active.has('LFR275'), a.active.has('LFP23')]).toEqual([false, false]);
		}
	});

	it('leaves a checked layer every state whatever the level', () => {
		at('2026-11-23T10:00:00Z', 24);
		filter.zoneShow = 'none';
		layers.airspace.restricted = true;
		const a = airspaceActivations();
		expect([a.active.has('LFR174'), a.active.has('LFR224')]).toEqual([true, true]);
		// R2724/26 on a Saturday: its Monday outlined over the whole period.
		at('2026-11-21T10:00:00Z', 72);
		expect(airspaceActivations().later.has('LFR174')).toBe(true);
	});

	it('takes a zone the route filter draws as its layer on, the categories aside', async () => {
		const { setRouteOnlyAirspaces } = await import('$lib/state/routeAirspaces.svelte');
		at('2026-11-23T10:00:00Z', 24);
		filter.zoneShow = 'none';
		const r174 = getAirspaces()?.find((a) => a.id === 'LFR174');
		expect(r174).toBeDefined();
		setRouteOnlyAirspaces(new Set([r174?.key ?? '']));
		try {
			const a = airspaceActivations();
			expect([a.active.has('LFR174'), a.active.has('LFR224')]).toEqual([true, false]);
			// The filter draws the route's zones alone, a category ticked or not.
			layers.airspace.restricted = true;
			expect(airspaceActivations().active.has('LFR224')).toBe(false);
		} finally {
			setRouteOnlyAirspaces(null);
		}
		expect(airspaceActivations().active.has('LFR224')).toBe(true);
	});

	it('passes the hatch and the outline through the level band, the publisher box and the route filter', async () => {
		const { setRouteOnlyAirspaces } = await import('$lib/state/routeAirspaces.svelte');
		const prev = { ...filter.altitude };
		try {
			// LF-R 174, SFC to 1700 ft AMSL, activated by R2724/26.
			at('2026-11-23T10:00:00Z', 24);
			expect(airspaceActivations().active.has('LFR174')).toBe(true);
			filter.altitude = { enabled: true, floor: 5000, ceiling: 10000 };
			expect(airspaceActivations().active.has('LFR174')).toBe(false);
			// Its Monday, outlined from the Saturday, goes with it.
			filter.window.reachH = 48;
			at('2026-11-21T10:00:00Z', 72);
			expect(airspaceActivations().later.has('LFR174')).toBe(false);
			filter.altitude = { ...filter.altitude, enabled: false };
			expect(airspaceActivations().later.has('LFR174')).toBe(true);
			at('2026-11-23T10:00:00Z', 24);
			layers.publisher.fr = false;
			expect(airspaceActivations().active.has('LFR174')).toBe(false);
			layers.publisher.fr = true;
			// The route filter draws the routes' zones alone, at every level.
			const r174 = getAirspaces()?.find((a) => a.id === 'LFR174');
			setRouteOnlyAirspaces(new Set([r174?.key ?? '']));
			try {
				const a = airspaceActivations();
				expect([a.active.has('LFR174'), a.active.has('LFR224')]).toEqual([true, false]);
			} finally {
				setRouteOnlyAirspaces(null);
			}
		} finally {
			filter.altitude = prev;
			filter.window.reachH = DEFAULT_REACH_H;
			layers.publisher.fr = true;
		}
	});

	it('outlines a zone a NOTAM activates within the reach from Coming', () => {
		// R2724/26 activates LF-R 174 from Monday 00:00Z, 4 h away.
		at('2026-11-22T20:00:00Z', null);
		filter.zoneShow = 'active';
		expect(airspaceActivations().later.has('LFR174')).toBe(false);
		filter.zoneShow = 'coming';
		expect(airspaceActivations().later.has('LFR174')).toBe(true);
	});

	it('draws every zone that may be active at Activable, at home and abroad alike', () => {
		// LF-R 5 B, "Possible activation H24 MON 0700 to FRI 1200", on a
		// Tuesday with no NOTAM to come.
		at('2026-11-24T10:00:00Z', 24);
		filter.zoneScope = 'all';
		filter.zoneShow = 'coming';
		expect(airspaceShown().has('LFR5B')).toBe(false);
		filter.zoneShow = 'activable';
		expect(airspaceShown().has('LFR5B')).toBe(true);
		// Activable by its publication, so not a temporary zone.
		filter.zoneScope = 'temporary';
		expect(airspaceShown().has('LFR5B')).toBe(false);
		// Its Saturday is outside its hours: inactive, faint, and drawn by
		// no level.
		filter.zoneScope = 'all';
		at('2026-11-28T10:00:00Z', 24);
		expect([airspaceShown().has('LFR5B'), airspaceFaint().has('LFR5B')]).toEqual([false, true]);
	});

	it("hatches a zone the pilot's note makes active among the temporary ones", async () => {
		const { planScope } = await import('$lib/state/planScope.svelte');
		// LF-R 5 B on a Tuesday, activable by its publication, PARIS INFO
		// saying it is active.
		at('2026-11-24T10:00:00Z', 24);
		expect(airspaceActivations().active.has('LFR5B')).toBe(false);
		const note = { state: 'active' as const, notedAtMs: Date.parse('2026-11-24T09:50:00Z'), untilMs: Date.parse('2026-11-24T12:00:00Z'), unit: 'PARIS INFO', name: 'R 5 B' };
		const byZone: Record<string, typeof note> = { LFR5B: note };
		planScope.zoneNotes = { note: (id) => byZone[id] ?? null, all: () => byZone, set: () => {}, clear: () => {}, follow: () => {} };
		try {
			expect(airspaceActivations().active.has('LFR5B')).toBe(true);
		} finally {
			planScope.zoneNotes = null;
		}
	});

	it('draws a zone a NOTAM amends among the temporary ones at Activable', () => {
		// LF-R 5 B's Saturday, outside its hours, a NOTAM changing it.
		notamState.notams = parseNotams(`F9001/26 NOTAMN
Q) LFFF/QRRCH/IV/BO/W/000/100/4848N00148E010
A) LFFF B) 2611280000 C) 2611282359
E) LF-R 5 B : HOURS CHANGED.`);
		at('2026-11-28T10:00:00Z', 24);
		filter.zoneShow = 'activable';
		expect(airspaceShown().has('LFR5B')).toBe(true);
		filter.zoneShow = 'coming';
		expect(airspaceShown().has('LFR5B')).toBe(false);
	});

	it("hatches a supplement's activated zone and draws one active on its own period from Active, the layer off", () => {
		notamState.notams = parseNotams(R0900);
		at('2026-11-23T10:00:00Z', 24);
		layers.supaip = false;
		const drawn = () => [supHatchZones().has(BLOIS), supShownZones().map(key).includes(MAGNAC), supZoneDrawn(BLOIS), supZoneDrawn(MAGNAC)];
		filter.zoneShow = 'none';
		expect(drawn()).toEqual([false, false, false, false]);
		filter.zoneShow = 'active';
		expect(drawn()).toEqual([true, true, true, true]);
		// The layer on draws both at None.
		filter.zoneShow = 'none';
		layers.supaip = true;
		expect([supHatchZones().has(BLOIS), supZoneDrawn(MAGNAC)]).toEqual([true, true]);
	});

	it("hides a supplement's zones with its publisher's box, the menu listing them", async () => {
		notamState.notams = parseNotams(R0900);
		at('2026-11-23T10:00:00Z', 24);
		const drawn = () => [supHatchZones().has(BLOIS), supShownZones().map(key).includes(MAGNAC), supZoneDrawn(BLOIS), supZoneDrawn(MAGNAC)];
		// A point inside ZRT 'BLOIS'.
		const menu = () => supaipZonesAt(47.6, 1.15).map(key);
		expect([drawn(), menu().includes(BLOIS)]).toEqual([[true, true, true, true], true]);
		layers.publisher.fr = false;
		try {
			expect([drawn(), menu().includes(BLOIS)]).toEqual([[false, false, false, false], true]);
			layers.supaip = true;
			expect([supHatchZones().has(BLOIS), supLayerZones().map(key).includes(MAGNAC), supZoneDrawn(MAGNAC)]).toEqual([false, false, false]);
		} finally {
			layers.publisher.fr = true;
			layers.supaip = false;
		}
		// Each supplement's box is its file's publisher, overseas France's
		// with the metropole's.
		const { supaipPublisher } = await import('$lib/data/supaip');
		expect(['metropole', 'reunion', 'es', 'be'].map((region) => supaipPublisher({ region }))).toEqual(['fr', 'fr', 'es', 'be']);
	});

	it('draws the zones the route filter names alone, whatever the layer, the level, the band and the box', async () => {
		const { setRouteOnlyZones } = await import('$lib/state/routeAirspaces.svelte');
		notamState.notams = parseNotams(R0900);
		at('2026-11-23T10:00:00Z', 24);
		const drawn = () => [supHatchZones().has(BLOIS), supZoneDrawn(BLOIS), supLayerZones().map(key).includes(MAGNAC), supZoneDrawn(MAGNAC)];
		// A point inside ZRT 'BLOIS'.
		const menu = () => supaipZonesAt(47.6, 1.15).map(key);
		filter.zoneShow = 'none';
		layers.publisher.fr = false;
		const band = { ...filter.altitude };
		try {
			setRouteOnlyZones(new Set([BLOIS]), new Set());
			expect([drawn(), menu().includes(BLOIS)]).toEqual([[true, true, false, false], true]);
			// The menu lists a zone off the routes whatever they say, and a
			// click there finds nothing drawn.
			setRouteOnlyZones(new Set([MAGNAC]), new Set());
			expect([drawn(), menu().includes(BLOIS), supaipAt(47.6, 1.15)]).toEqual([[false, false, true, true], true, null]);
			// A band over both, FL 50 to FL 110 and the surface to 2200 ft.
			filter.altitude = { enabled: true, floor: 12000, ceiling: 15000 };
			setRouteOnlyZones(new Set([BLOIS, MAGNAC]), new Set());
			expect(drawn()).toEqual([true, true, true, true]);
			// Drawn, the zone takes its click, the band keeping it off the menu.
			const hit = supaipAt(47.6, 1.15);
			expect([hit ? key(hit) : null, menu().includes(BLOIS)]).toEqual([BLOIS, false]);
			// Cleared, the band and the box stand again.
			setRouteOnlyZones(null, null);
			expect(drawn()).toEqual([false, false, false, false]);
		} finally {
			setRouteOnlyZones(null, null);
			filter.altitude = band;
			layers.publisher.fr = true;
		}
	});

	it("counts a supplement's firm dated start as coming, never a window that comes round again", () => {
		// LFR1GA (234/2026), firm on 18 and 20 November from 09:00Z, at FL 115
		// to FL 195: above the default level band, lifted here.
		const GA = 'metropole-2026-234#0';
		filter.altitude.enabled = false;
		try {
			at('2026-11-19T12:00:00Z', null);
			expect([supStates().get(GA), supComing().has(GA)]).toEqual(['later', true]);
			layers.supaip = false;
			filter.zoneShow = 'active';
			expect(supShownZones().map(key).includes(GA)).toBe(false);
			filter.zoneShow = 'coming';
			expect([supShownZones().map(key).includes(GA), supZoneDrawn(GA)]).toEqual([true, true]);
			// 25 h ahead, beyond the day's reach.
			at('2026-11-19T08:00:00Z', null);
			expect(supComing().has(GA)).toBe(false);
		} finally {
			filter.altitude.enabled = true;
		}
		// ZRT MAGNAC ALPHA (154/2026), firm on weekdays from July to July: its
		// Monday comes round again.
		filter.window.reachH = 48;
		try {
			at('2026-11-21T10:00:00Z', 72);
			expect([supStates().get(MAGNAC), supComing().has(MAGNAC)]).toEqual(['later', false]);
		} finally {
			filter.window.reachH = DEFAULT_REACH_H;
		}
		// ZRT VILLACOUBLAY (241/2026) may be active each night from 26 November
		// at 22:00Z: the Activable level's, before its first night as after.
		const VILLA = 'metropole-2026-241#0';
		at('2026-11-26T10:00:00Z', null);
		expect([supStates().get(VILLA), supComing().has(VILLA)]).toEqual(['later', false]);
	});

	it('draws a supplement zone that may be active at Activable, the layer off', () => {
		// ZRT 204 L4 NEW in the day, no NOTAM to come.
		const L4 = 'metropole-2024-234#0';
		at('2026-11-23T12:00:00Z', 24);
		layers.supaip = false;
		filter.zoneShow = 'coming';
		expect([supStates().get(L4), supShownZones().map(key).includes(L4), supZoneDrawn(L4)]).toEqual(['may', false, false]);
		filter.zoneShow = 'activable';
		expect([supShownZones().map(key).includes(L4), supZoneDrawn(L4)]).toEqual([true, true]);
	});

	it("counts the zones it draws in the profiles' on-map scope", () => {
		at('2026-11-23T10:00:00Z', 24);
		const row = (id: string) => getAirspaces()?.find((a) => a.id === id);
		const r174 = row('LFR174');
		const p23 = row('LFP23');
		expect(r174 && p23).toBeTruthy();
		if (!r174 || !p23) {
			return;
		}
		filter.zoneShow = 'none';
		expect([airspaceShownOnMap(r174), airspaceShownOnMap(p23)]).toEqual([false, false]);
		filter.zoneShow = 'active';
		expect([airspaceShownOnMap(r174), airspaceShownOnMap(p23)]).toEqual([true, false]);
		filter.zoneScope = 'all';
		expect([airspaceShownOnMap(r174), airspaceShownOnMap(p23)]).toEqual([true, true]);
	});
});

/** A restricted area a NOTAM creates over the Somme, valid all week. */
const zone = (id: string, words: string, d?: string) =>
	`${id} NOTAMN
Q) LFFF/QRTCA/IV/BO/W/000/015/5013N00137E005
A) LFFF B) 2611230000 C) 2611292359
${d ? `D) ${d}\n` : ''}E) ZONE REGLEMENTEE TEMPORAIRE (ZRT) 'ZRT SOMME 2' :
${words}
LIMITES LATERALES :
501654N 0013537E
501457N 0014121E
501012N 0014150E
501040N 0013207E
501654N 0013537E
F) SFC G) 1500FT AMSL`;

describe('the zones NOTAMs create', () => {
	it('draws each by its state over the viewed time', () => {
		notamState.notams = parseNotams(
			[
				zone('R0001/26', 'ZRT ACTIVE'),
				zone('R0002/26', 'ZRT ACTIVABLE H24 AVEC UN PREAVIS DE 24 HEURES'),
				zone('R0003/26', 'ZRT ACTIVE', '1400-1600'),
				zone('R0004/26', 'ZRT ACTIVE', '0600-0800'),
			].join('\n\n'),
		);
		at('2026-11-23T10:00:00Z', 12);
		const s = notamStates();
		expect(['R0001/26', 'R0002/26', 'R0003/26', 'R0004/26'].map((id) => s.get(id))).toEqual([
			'active',
			'may',
			// Its window later in the day, and the morning's past for the
			// rest of a 12 h period.
			'later',
			'inactive',
		]);
	});
});

describe('the zones list', () => {
	it('lists the period zones by state, a NOTAM zone by the name its text quotes', async () => {
		const { otherSupplements, periodZones } = await import('$lib/state/zoneList.svelte');
		notamState.notams = parseNotams(zone('R0002/26', 'ZRT ACTIVABLE H24 AVEC UN PREAVIS DE 24 HEURES'));
		at('2026-11-23T10:00:00Z', 24);
		const listed = periodZones();
		const byKey = new Map(listed.map((z) => [z.key, z]));
		expect([byKey.get('sup:metropole-2026-153#0')?.state, byKey.get('sup:metropole-2026-154#0')?.state]).toEqual([
			'may',
			'active',
		]);
		expect(byKey.get('notam:R0002/26')).toMatchObject({ state: 'may', family: 'notam', name: 'ZRT SOMME 2' });
		// The supplements left to read are those no listed zone draws.
		expect(otherSupplements(listed).some((s) => s.id === 'metropole-2026-153')).toBe(false);
	});

	it('lists a zone the France-wide answer alone creates, as the map draws it, opening by its negative index', async () => {
		const { periodZones } = await import('$lib/state/zoneList.svelte');
		const { applyZoneAnswer, zoneNotamState } = await import('$lib/state/zoneNotams.svelte');
		notamState.notams = [];
		at('2026-11-23T10:00:00Z', 24);
		const t = Date.parse('2026-11-23T10:00:00Z') / 1000;
		// R3338/26 (LFFF, 2026-11-22), ZRT 'EXTEL 14', a zone its own text draws.
		applyZoneAnswer(t * 1000, [
			{
				series: 'R',
				number: 3338,
				year: 26,
				code23: 'RT',
				code45: 'CA',
				itema: 'LFFF',
				iteme: "TEMPORARY RESTRICTED AREA (ZRT) 'EXTEL 14' FOR MICRODRONE ACT :\n1/ LATERAL LIMITS :\n483527N 0041354E\n483819N 0042619E\n483207N 0043448E\n482512N 0041658E\n483527N 0041354E",
				startvalidity: t - 3600,
				endvalidity: t + 86_400,
				fir: 'LFFF',
				traffic: 'IV',
				purpose: 'BO',
				scope: 'W',
				lower: 0,
				upper: 15,
				lat: 48.5,
				lon: 4.4,
				radius: 9,
			},
		]);
		try {
			const z = periodZones().find((x) => x.key === 'notam:R3338/26');
			expect(z?.family).toBe('notam');
			expect(z?.opens.kind === 'notam' && z.opens.index < 0).toBe(true);
		} finally {
			zoneNotamState.notams = [];
			zoneNotamState.at = null;
		}
	});
});

describe("a supplement's selection", () => {
	it('adds the zone a click names alone, every zone of a supplement selected whole, each in its state', () => {
		at('2026-11-23T10:00:00Z', 24);
		const sups = getSupaips() ?? [];
		// 053/2026, 52 zones activated by NOTAM: a click on one of them.
		const sup = sups.find((x) => x.id === 'metropole-2026-053');
		const lift = sup?.zones.findIndex((z) => z.name === 'ZRT LIFT ÉVREUX') ?? -1;
		expect(sup && lift >= 0).toBe(true);
		if (!sup) {
			return;
		}
		expect(supSelectionZones(sup, lift, []).map((it) => it.zoneIndex)).toEqual([lift]);
		const whole = supSelectionZones(sup, undefined, []);
		expect(whole.length).toBe(sup.zones.filter((z) => z.geometry !== null).length);
		// A zone the layer draws stays the layer's.
		expect(supSelectionZones(sup, lift, whole)).toEqual([]);
		// Each comes in the state the map gives it: ZRT 'BLOIS' may be active.
		const blois = sups.find((x) => x.id === 'metropole-2026-153');
		expect(blois && supSelectionZones(blois, 0, [])).toEqual(blois && [{ sup: blois, zoneIndex: 0, zone: blois.zones[0], state: 'may' }]);
	});
});

describe("a zone's Activated by", () => {
	it("names the France-wide answer's NOTAM, under its negative index", async () => {
		const { applyZoneAnswer, zoneNotamState } = await import('$lib/state/zoneNotams.svelte');
		const { activatedAirspaceLinks } = await import('$lib/state/notamLinks.svelte');
		notamState.notams = [];
		at('2026-11-20T10:00:00Z', 24);
		const t = Date.parse('2026-11-20T10:00:00Z') / 1000;
		// R2724/26 as autorouter rows it, in the answer alone.
		applyZoneAnswer(t * 1000, [
			{
				series: 'R',
				number: 2724,
				year: 26,
				code23: 'RT',
				code45: 'CA',
				itema: 'LFEE',
				itemd: 'MON-FRI H24',
				iteme: "RESTRICTED AREA LF-R 174 'MEYENHEIM' ACTIVE",
				startvalidity: t - 86_400,
				endvalidity: t + 7 * 86_400,
				fir: 'LFEE',
				traffic: 'IV',
				purpose: 'BO',
				scope: 'W',
				lower: 0,
				upper: 17,
				lat: 47.92,
				lon: 7.4,
				radius: 2,
			},
		]);
		try {
			const items = activatedAirspaceLinks().get('LFR174') ?? [];
			expect(items.map((it) => [it.notam.id, it.index < 0])).toEqual([['R2724/26', true]]);
		} finally {
			zoneNotamState.notams = [];
			zoneNotamState.at = null;
		}
	});

	it("lists the answer's change NOTAM, which makes the zone read amended, beside the briefing's", async () => {
		const { applyZoneAnswer, zoneNotamState } = await import('$lib/state/zoneNotams.svelte');
		const { answerNotamsForAirspace, notamsForAirspace } = await import('$lib/state/notamLinks.svelte');
		notamState.notams = [];
		at('2026-11-20T10:00:00Z', 24);
		const t = Date.parse('2026-11-20T10:00:00Z') / 1000;
		applyZoneAnswer(t * 1000, [
			{
				series: 'R',
				number: 9174,
				year: 26,
				code23: 'RR',
				code45: 'CH',
				itema: 'LFEE',
				iteme: "RESTRICTED AREA LF-R 174 'MEYENHEIM' VERTICAL LIMITS AMENDED : SFC/2500FT AMSL",
				startvalidity: t - 86_400,
				endvalidity: t + 7 * 86_400,
				fir: 'LFEE',
				traffic: 'IV',
				purpose: 'BO',
				scope: 'W',
				lower: 0,
				upper: 25,
				lat: 47.92,
				lon: 7.4,
				radius: 2,
			},
		]);
		try {
			const r174 = getAirspaces()?.find((a) => a.id === 'LFR174');
			expect(r174).toBeDefined();
			if (!r174) {
				return;
			}
			expect(notamsForAirspace(r174)).toEqual([]);
			expect(answerNotamsForAirspace(r174).map((it) => [it.notam.id, it.index < 0])).toEqual([['R9174/26', true]]);
		} finally {
			zoneNotamState.notams = [];
			zoneNotamState.at = null;
		}
	});
});

