/* Terrain-aware vertical evaluation of the route walks: AGL/ASFC limits
 * resolve against the route's terrain samples when supplied (the shared
 * routeTerrain cache in the app) and fall back to the conservative
 * endpoints when not, so a zone is never missed for lack of terrain. */

import { describe, it, expect } from 'vitest';
import { NO_ENTRY } from '$lib/data/airspaceEntry';
import { computeAirspaceSchedule } from '$lib/route/airspaces';
import { airspacesOnPath } from '$lib/route/pathVolumes';
import type { Airspace, VerticalLimit } from '$lib/data/airspaces';
import { fromTriple, withAlt } from '$lib/vertical/limits';
import type { TerrainSample } from '$lib/map/terrain';
import type { Waypoint } from '$lib/state/route.svelte';

let nextId = 0;
function wp(lat: number, lon: number, alt: number): Waypoint {
	return { id: `t${nextId++}`, lat, lon, kind: 'free', alt, altAuto: false };
}

/** An axis-aligned box airspace on the equator (1 deg lon = 60 NM). */
function box(
	key: string,
	lonMin: number,
	lonMax: number,
	lower: VerticalLimit | null,
	upper: VerticalLimit | null,
): Airspace {
	const ring: [number, number][] = [
		[-0.5, lonMin],
		[-0.5, lonMax],
		[0.5, lonMax],
		[0.5, lonMin],
	];
	return {
		id: key,
		key,
		type: 'R',
		name: key,
		airClass: '',
		upper,
		lower,
		vUpper: fromTriple(upper, { legacyFl999Unl: true }),
		vLower: fromTriple(lower, { legacyFl999Unl: true }),
		workHr: '',
		rmkWorkHr: '',
		rmk: '',
		entry: NO_ENTRY,
		radio: [],
		ring,
		subtype: '',
		category: 'restricted',
		source: 'fr',
		area: 1,
		bbox: { minLat: -0.5, minLon: lonMin, maxLat: 0.5, maxLon: lonMax },
	};
}

// A 30 NM equator run; the zone occupies its middle third (6..24 NM).
const route = [wp(0, 0, 3000), wp(0, 0.5, 3000)];
// The RTBA shape: SFC to 800 ft ASFC (LFR45C's band).
const rtba = box('LFR45C', 0.1, 0.4, ['HEI', '0', 'FT'], ['HEI', '800', 'FT']);

const FLAT = (elevFt: number): TerrainSample[] => [
	{ distNM: 0, elevFt },
	{ distNM: 30, elevFt },
];

/** The route-only map's set over the route's drawn path. */
function keys(airspaces: Airspace[], terrain?: TerrainSample[] | null): string[] {
	return [...airspacesOnPath(route, airspaces, { terrain: terrain ?? [], airportElevFt: () => null })].sort();
}

describe('AGL zones in the route walks', () => {
	it('includes a terrain-hugging zone over high ground (the LFR45C case)', () => {
		// 3000 ft AMSL over 2500 ft terrain = 500 ft AGL: genuinely inside
		// the SFC..800 ft ASFC band.
		expect(keys([rtba], FLAT(2500))).toEqual(['LFR45C']);
		const schedule = computeAirspaceSchedule(route, [rtba], 100, 3000, FLAT(2500));
		expect(schedule.map((e) => `${e.kind}:${e.key}`)).toEqual([
			'enter:LFR45C',
			'leave:LFR45C',
		]);
	});

	it('excludes it over low ground where the flight is well above the band', () => {
		expect(keys([rtba], FLAT(0))).toEqual([]);
	});

	it('is conservative (included) without terrain', () => {
		expect(keys([rtba], null)).toEqual(['LFR45C']);
		expect(keys([rtba])).toEqual(['LFR45C']);
	});

	it('treats failed tiles (null elevations) conservatively', () => {
		const holes: TerrainSample[] = [
			{ distNM: 0, elevFt: null },
			{ distNM: 30, elevFt: null },
		];
		expect(keys([rtba], holes)).toEqual(['LFR45C']);
	});

	it('resolves an ASFC FLOOR against the lowest ground under the sample', () => {
		// The zone's floor sits 1200 ft above ground. The point under the
		// track reads 2500 ft, which would put the floor at 3700 ft and hide
		// the zone; the footprint's own low ground is 1500 ft, so the floor is
		// really at 2700 ft and the flight at 3000 ft is inside it.
		const shelf = box('SHELF', 0.1, 0.4, ['HEI', '1200', 'FT'], ['ALT', '9000', 'FT']);
		const band: TerrainSample[] = [
			{ distNM: 0, elevFt: 2500, minFt: 1500, maxFt: 2600 },
			{ distNM: 30, elevFt: 2500, minFt: 1500, maxFt: 2600 },
		];
		expect(keys([shelf], band)).toEqual(['SHELF']);
		expect(keys([shelf], FLAT(2500))).toEqual([]);
	});

	it('resolves an AGL CEILING against the highest ground under the sample', () => {
		// Mirror image: a 300 ft AGL roof over ground whose point reads
		// 2500 ft tops out at 2800 ft, below the flight; the ridge in the same
		// footprint reaches 2900 ft, so the roof really reaches 3200 ft.
		const lid = box('LID', 0.1, 0.4, ['SFC', '', ''], ['HEI', '300', 'FT']);
		const band: TerrainSample[] = [
			{ distNM: 0, elevFt: 2500, minFt: 2400, maxFt: 2900 },
			{ distNM: 30, elevFt: 2500, minFt: 2400, maxFt: 2900 },
		];
		expect(keys([lid], band)).toEqual(['LID']);
		expect(keys([lid], FLAT(2500))).toEqual([]);
	});

	it('tops a zone published twice at the higher value (CTR CLERMONT)', () => {
		// "2700 ft AMSL / 1000 ft ASFC": over 2200 ft of ground the ceiling
		// is 3200 ft and the flight at 3000 ft is inside, over 1000 ft of
		// ground it is the AMSL figure, under the flight.
		const ctr = box('LFLC', 0.1, 0.4, ['SFC', '', ''], ['ALT', '2700', 'FT']);
		ctr.vUpper = withAlt(ctr.vUpper, fromTriple(['HEI', '1000', 'FT']));
		expect(keys([ctr], FLAT(2200))).toEqual(['LFLC']);
		expect(keys([ctr], FLAT(1000))).toEqual([]);
		const schedule = computeAirspaceSchedule(route, [ctr], 100, 3000, FLAT(2200));
		expect(schedule.map((e) => `${e.kind}:${e.key}`)).toEqual(['enter:LFLC', 'leave:LFLC']);
	});

	it('maps walk samples to the NEAREST terrain sample (coarser profile)', () => {
		// Terrain known only at 0 / 15 / 30 NM; the middle of the route reads
		// the 2500 ft sample, so the zone appears there and only there.
		const coarse: TerrainSample[] = [
			{ distNM: 0, elevFt: 0 },
			{ distNM: 15, elevFt: 2500 },
			{ distNM: 30, elevFt: 0 },
		];
		const schedule = computeAirspaceSchedule(route, [rtba], null, 3000, coarse);
		expect(schedule).toHaveLength(2);
		expect(schedule[0].kind).toBe('enter');
		// Entered somewhere in the middle third, not at the lateral entry.
		expect(schedule[0].atNM).toBeGreaterThan(6);
		expect(schedule[1].atNM).toBeLessThanOrEqual(24);
	});
});

describe('bounded and unbounded limits in the walks', () => {
	it('keeps the strict floor: flying exactly at an AMSL floor is outside', () => {
		const tma = box('TMA', 0.1, 0.4, ['ALT', '3000', 'FT'], ['ALT', '5000', 'FT']);
		expect(keys([tma], FLAT(0))).toEqual([]);
	});

	it('excludes an FL195-UNL zone at a VFR altitude via its floor alone', () => {
		const upperR = box('LFR31H', 0.1, 0.4, ['STD', '195', 'FL'], ['STD', '999', 'FL']);
		expect(keys([upperR], FLAT(0))).toEqual([]);
		// Same with the ceiling missing entirely (legacy uk/es encoding):
		// the known floor now filters on its own.
		const nullTop = box('NULLTOP', 0.1, 0.4, ['STD', '195', 'FL'], null);
		expect(keys([nullTop], FLAT(0))).toEqual([]);
	});

	it('keeps a zone with no vertical data at all', () => {
		const bare = box('BARE', 0.1, 0.4, null, null);
		expect(keys([bare], FLAT(0))).toEqual(['BARE']);
	});
});

describe('the schedule at a shared level', () => {
	// AMC1 SERA.6001 gives a level two airspaces share to the less restrictive
	// class, UK AIP ENR 1.4-1 §1.2 the base of a control area and the upper
	// limit of a control zone over or under class G to class G. The walk flies
	// the leg flat at 3000 ft through the zones' middle third.
	function classed(key: string, cls: string, lower: VerticalLimit | null, upper: VerticalLimit | null): Airspace {
		return { ...box(key, 0.1, 0.4, lower, upper), type: 'CTR', airClass: cls, category: 'controlled' };
	}
	const scheduled = (airspaces: Airspace[]): string[] =>
		[...new Set(computeAirspaceSchedule(route, airspaces, null, 3000, FLAT(0)).map((e) => e.key))].sort();

	it('leaves a CTR whose ceiling it flies, class G above', () => {
		expect(scheduled([classed('CTR', 'D', ['SFC', '', ''], ['ALT', '3000', 'FT'])])).toEqual([]);
	});

	it('flies in both zones of one class sharing the level', () => {
		const ctr = classed('CTR', 'D', ['SFC', '', ''], ['ALT', '3000', 'FT']);
		const tma = classed('TMA', 'D', ['ALT', '3000', 'FT'], ['STD', '065', 'FL']);
		expect(scheduled([ctr, tma])).toEqual(['CTR', 'TMA']);
	});

	it('flies in the less restrictive of two classes, the more restrictive in the US', () => {
		const ctr = classed('CTR', 'D', ['SFC', '', ''], ['ALT', '3000', 'FT']);
		const tma = classed('TMA', 'C', ['ALT', '3000', 'FT'], ['STD', '065', 'FL']);
		expect(scheduled([ctr, tma])).toEqual(['CTR']);
		const us = (a: Airspace): Airspace => ({ ...a, source: 'faa' });
		expect(scheduled([us(ctr), us(tma)])).toEqual(['TMA']);
	});

	it('keeps an unclassed zone inside at its ceiling and outside at its floor', () => {
		const lid = box('LID', 0.1, 0.4, ['SFC', '', ''], ['ALT', '3000', 'FT']);
		const shelf = box('SHELF', 0.1, 0.4, ['ALT', '3000', 'FT'], ['ALT', '5000', 'FT']);
		expect(scheduled([lid, shelf])).toEqual(['LID']);
	});

	it('reads class G under a control area whatever the FIR around it is filed as', () => {
		// LONDON FIR is filed class C from the surface to FL 245, class C
		// holding above FL 195 alone (UK AIP ENR 1.4 2.3.1.1): its letter
		// would give the shared level to both sides.
		const fir: Airspace = {
			...box('LONDON', -1, 2, ['HEI', '0', 'FT'], ['STD', '245', 'FL']),
			type: 'FIR',
			airClass: 'C',
			category: 'fir',
		};
		const cta = classed('CTA', 'D', ['ALT', '3000', 'FT'], ['STD', '065', 'FL']);
		expect(scheduled([fir, cta])).toEqual([]);
	});
});

