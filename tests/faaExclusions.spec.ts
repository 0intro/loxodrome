/* The FAA's exclusion sub-areas (data/airspaces.ts attachExclusionHoles):
 * an exclusion row carries its parent's volume over a sub-area, and one
 * lying inside the parent's ring is a hole of the parent for every lateral
 * test (inAirspace): the route filter, the alerts, the right-click stack. */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NO_ENTRY } from '$lib/data/airspaceEntry';
import {
	airspacesOver,
	attachExclusionHoles,
	inAirspace,
	loadFaaAirspaces,
	type Airspace,
	type VerticalLimit,
} from '$lib/data/airspaces';
import { airspaceVolumes } from '$lib/nav/alertVolumes';
import { airspacesOnPath } from '$lib/route/pathVolumes';
import type { Waypoint } from '$lib/state/route.svelte';
import { fromTriple } from '$lib/vertical/limits';

/** A square row from (lat0, lon0) to (lat1, lon1). */
function row(id: string, name: string, lat0: number, lon0: number, lat1: number, lon1: number, lower: VerticalLimit, upper: VerticalLimit): Airspace {
	return {
		id,
		key: `${id}|${name}`,
		type: 'MOA',
		name,
		airClass: '',
		upper,
		lower,
		vUpper: fromTriple(upper),
		vLower: fromTriple(lower),
		workHr: '',
		rmkWorkHr: '',
		rmk: '',
		entry: NO_ENTRY,
		radio: [],
		ring: [
			[lat0, lon0],
			[lat0, lon1],
			[lat1, lon1],
			[lat1, lon0],
		],
		subtype: '',
		category: 'restricted',
		source: 'faa',
		area: (lat1 - lat0) * (lon1 - lon0),
		bbox: { minLat: lat0, minLon: lon0, maxLat: lat1, maxLon: lon1 },
	};
}

const SFC: VerticalLimit = ['SFC', '', ''];
const ft = (n: number): VerticalLimit => ['ALT', String(n), 'FT'];

describe('the exclusion rows', () => {
	it('cut a sub-area lying inside the parent out of it, and only such a one', () => {
		const parent = row('M', 'TEST MOA', 0, 0, 1, 1, ft(500), ft(10000));
		const inner = row('M', 'TEST MOA - EXCLUSION1 EXCLUDES SFC TO 3000 FT', 0.4, 0.4, 0.6, 0.6, ft(3000), ft(10000));
		// Cut out of the parent's ring already: beside it.
		const beside = row('M', 'TEST MOA - EXCLUSION2 EXCLUDES SFC TO 3000 FT', 0, 1, 1, 1.2, ft(3000), ft(10000));
		// A piece whose own name says what it leaves out names no parent.
		const piece = row('M', 'TEST MOA - AREA E EXCLUDES AREA A', 0.2, 0.2, 0.8, 0.8, SFC, ft(10000));
		const other = row('N', 'OTHER MOA', 0, 0, 1, 1, SFC, ft(10000));
		attachExclusionHoles([parent, inner, beside, piece, other]);
		expect(parent.holes).toEqual([inner.ring]);
		expect([inner.holes, beside.holes, piece.holes, other.holes]).toEqual([undefined, undefined, undefined, undefined]);
		// The parent yields over its hole; the exclusion row holds it.
		expect([inAirspace(parent, 0.5, 0.5), inAirspace(inner, 0.5, 0.5), inAirspace(parent, 0.2, 0.2)]).toEqual([false, true, true]);
		expect(airspacesOver([parent, inner, other], 0.5, 0.5).map((a) => a.name)).toEqual(['TEST MOA - EXCLUSION1 EXCLUDES SFC TO 3000 FT', 'OTHER MOA']);
	});

	it('take the hole out of the route filter and the alerts', () => {
		const parent = row('M', 'TEST MOA', -0.5, 0.1, 0.5, 0.9, ft(500), ft(10000));
		const inner = row('M', 'TEST MOA - EXCLUSION1 EXCLUDES SFC TO 3000 FT', -0.5, 0.4, 0.5, 0.6, ft(3000), ft(10000));
		attachExclusionHoles([parent, inner]);
		// A leg at 1000 ft along the equator: in the MOA before and after the
		// sub-area, under the exclusion's 3000 ft floor across it.
		const wp = (lon: number): Waypoint => ({ id: `w${lon}`, lat: 0, lon, kind: 'free', alt: 1000, altAuto: false });
		const keys = (route: Waypoint[]) => [...airspacesOnPath(route, [parent, inner], { terrain: [], airportElevFt: () => null })];
		expect(keys([wp(0.42), wp(0.58)])).toEqual([]);
		expect(keys([wp(0.2), wp(0.3)])).toEqual([parent.key]);
		// The alerts' volume carries the hole at all times.
		const [v] = airspaceVolumes([parent]);
		expect(v.holes).toEqual([{ rings: [inner.ring], circles: [], windows: null }]);
	});
});

describe('the shipped FAA data', () => {
	it('ties each exclusion lying inside its parent to it, and leaves the cut-out ones', async () => {
		const body = readFileSync('public/data/faa-airspaces.json', 'utf8');
		const fetch = globalThis.fetch;
		globalThis.fetch = () => Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'application/json' } }));
		let rows: Airspace[];
		try {
			rows = await loadFaaAirspaces();
		} finally {
			globalThis.fetch = fetch;
		}
		const holes = (name: string) => rows.filter((a) => a.name === name).map((a) => a.holes?.length ?? 0);
		// TYNDALL F MOA's first sub-area lies inside its ring, the second at
		// its edge, cut out by the FAA. BRADY LOW MOA's two are cut out.
		expect(holes('TYNDALL F MOA')).toEqual([1]);
		expect(holes('BRADY LOW MOA')).toEqual([0]);
		// ST LOUIS CLASS B's area E names what it leaves out: no parent of it.
		expect(rows.filter((a) => a.name.startsWith('ST LOUIS CLASS B - AREA ')).every((a) => !a.holes)).toBe(true);
		// 57 lie inside their parent's ring, WALKER LOW MOA's EXCLUSION4 in part.
		const tied = rows.reduce((n, a) => n + (a.holes?.length ?? 0), 0);
		expect(tied).toBe(58);
	});
});
