/* The rows a zone's hatch and outline draw (state/zoneStates.svelte.ts
 * airspaceActivations, `rows`): every row of its id the map's filters pass,
 * in dataset order, its parent first, as the painting draws a zone's rows.
 * LF-R 174, which R2724/26 activates on weekdays, is given two sibling rows
 * here, as EIR16 has six and an FAA MOA its exclusion rows: one beside it,
 * one above the level band. */

import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Airspace } from '$lib/data/airspaces';

vi.mock('$lib/state/data.svelte', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/state/data.svelte')>();
	const { rowToAirspace } = await import('$lib/data/airspaces');
	const { fromTriple } = await import('$lib/vertical/limits');
	const d = JSON.parse(readFileSync('public/data/fr-airspaces.json', 'utf8')) as { rows: unknown[][] };
	const rows = d.rows.map((r) => rowToAirspace(r, 'fr')).filter((a): a is Airspace => a !== null);
	const parent = rows.find((a) => a.id === 'LFR174');
	if (parent) {
		const north = (a: Airspace, dLat: number): Airspace => ({
			...a,
			ring: a.ring.map(([lat, lon]) => [lat + dLat, lon] as [number, number]),
			bbox: { ...a.bbox, minLat: a.bbox.minLat + dLat, maxLat: a.bbox.maxLat + dLat },
		});
		rows.push({ ...north(parent, 0.2), key: 'LFR174|beside' });
		rows.push({ ...north(parent, 0.4), key: 'LFR174|high', vLower: fromTriple(['STD', '200', 'FL']), vUpper: fromTriple(['STD', '300', 'FL']) });
	}
	const sups: never[] = [];
	return {
		...actual,
		getAirspaces: () => rows,
		getSupaips: () => sups,
		dataState: { ...actual.dataState, airspacesLoaded: true, supaipLoaded: true },
	};
});

const { parseNotams } = await import('$lib/notam');
const { DEFAULT_REACH_H, filter } = await import('$lib/state/filter.svelte');
const { notamState } = await import('$lib/state/notam.svelte');
const { setRouteOnlyAirspaces } = await import('$lib/state/routeAirspaces.svelte');
const { airspaceActivations } = await import('$lib/state/zoneStates.svelte');
const { getAirspaces } = await import('$lib/state/data.svelte');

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

const keys = (): string[] | undefined => airspaceActivations().rows.get('LFR174')?.map((a) => a.key);

afterEach(() => {
	vi.useRealTimers();
	notamState.notams = [];
	filter.altitude.enabled = true;
	filter.window.reachH = DEFAULT_REACH_H;
	setRouteOnlyAirspaces(null);
});

describe('the rows a zone draws', () => {
	it('are every row of its id the filters pass, its parent first, hatched or outlined', () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		notamState.notams = parseNotams(R2724);
		const parent = getAirspaces()?.find((a) => a.id === 'LFR174')?.key;
		expect(parent).toBeDefined();
		// A Monday, hatched: the row above the level band left out.
		at('2026-11-23T10:00:00Z', 24);
		expect([airspaceActivations().active.has('LFR174'), keys()]).toEqual([true, [parent, 'LFR174|beside']]);
		filter.altitude.enabled = false;
		expect(keys()).toEqual([parent, 'LFR174|beside', 'LFR174|high']);
		// The route filter draws the rows on a route alone, whatever the
		// level band says.
		setRouteOnlyAirspaces(new Set(['LFR174|beside']));
		expect(keys()).toEqual(['LFR174|beside']);
		filter.altitude.enabled = true;
		setRouteOnlyAirspaces(new Set(['LFR174|beside', 'LFR174|high']));
		expect(keys()).toEqual(['LFR174|beside', 'LFR174|high']);
		setRouteOnlyAirspaces(null);
		// The Saturday before, outlined on the same rows.
		filter.window.reachH = 48;
		at('2026-11-21T10:00:00Z', 72);
		expect([airspaceActivations().later.has('LFR174'), keys()]).toEqual([true, [parent, 'LFR174|beside']]);
		// Outside the reach, drawn nowhere.
		filter.window.reachH = 2;
		expect([airspaceActivations().later.has('LFR174'), keys()]).toEqual([false, undefined]);
	});
});
