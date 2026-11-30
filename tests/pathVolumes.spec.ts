/* The airspaces and the temporary zones a route's planned path enters
 * (route/pathVolumes.ts), the "Show only route airspaces" sets: the line the
 * route profile draws, the climb out of the departure and the descent into
 * the destination included, against each volume's exact stretches along the
 * route, placed on the route's terrain. */

import { describe, it, expect } from 'vitest';
import { NO_ENTRY } from '$lib/data/airspaceEntry';
import type { Airspace, VerticalLimit } from '$lib/data/airspaces';
import type { TerrainSample } from '$lib/map/terrain';
import { airspacesOnPath, volumesOnPath, volumesOnRoute, type PathMargin, type PathVolume } from '$lib/route/pathVolumes';
import { routeLegs, sampleRoute, stretchesNear } from '$lib/route/airspaces';
import { M_PER_DEG } from '$lib/notam/geometry';
import type { Waypoint } from '$lib/state/route.svelte';
import { fromTriple } from '$lib/vertical/limits';

let nextId = 0;
function wp(lon: number, alt: number): Waypoint {
	return { id: `p${nextId++}`, lat: 0, lon, kind: 'free', alt, altAuto: false };
}
/** An aerodrome at 300 ft, anchored as the route field anchors one. */
function field(lon: number, alt: number): Waypoint {
	return { ...wp(lon, alt), kind: 'airport', refId: 'LFXX', ident: 'LFXX' };
}
const elev = (ident: string): number | null => (ident === 'LFXX' ? 300 : null);

/** A box on the equator from lon0 to lon1 (1 degree is 60 NM). */
function box(
	key: string,
	lon0: number,
	lon1: number,
	lower: VerticalLimit | null,
	upper: VerticalLimit | null,
	over: Partial<Airspace> = {},
): Airspace {
	const ring: [number, number][] = [
		[-0.05, lon0],
		[-0.05, lon1],
		[0.05, lon1],
		[0.05, lon0],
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
		bbox: { minLat: -0.05, minLon: lon0, maxLat: 0.05, maxLon: lon1 },
		...over,
	};
}

const SFC: VerticalLimit = ['SFC', '', ''];
const ft = (n: number): VerticalLimit => ['ALT', String(n), 'FT'];
const fl = (n: string): VerticalLimit => ['STD', n, 'FL'];
const ctrOf = (key: string, lon0: number, lon1: number, top: VerticalLimit, cls = 'D'): Airspace =>
	box(key, lon0, lon1, SFC, top, { type: 'CTR', airClass: cls, category: 'controlled' });

function keys(waypoints: Waypoint[], airspaces: Airspace[], terrain: TerrainSample[] = []): string[] {
	return [...airspacesOnPath(waypoints, airspaces, { terrain, airportElevFt: elev })].sort();
}

describe('the climb and the descent', () => {
	// The 3-degree path climbs about 318 ft a NM: from the field's 300 ft it
	// reaches 1500 ft 3.8 NM out.
	const ctr = ctrOf('CTR', -0.1, 0.1, ft(1500));

	it('enters the departure CTR under a first leg flown above it', () => {
		expect(keys([field(0, 2500), wp(1, 2500)], [ctr])).toEqual(['CTR']);
	});

	it('enters the destination CTR in the descent', () => {
		const back = ctrOf('CTR', 0.9, 1.1, ft(1500));
		expect(keys([wp(0, 2500), field(1, 2500)], [back])).toEqual(['CTR']);
	});

	it('passes under a TMA beside the field the climb has not reached', () => {
		// From 1.2 to 3.6 NM out, its 2000 ft floor over a climb at 1445 ft.
		const tma = box('TMA', 0.02, 0.06, ft(2000), fl('065'), { type: 'TMA', airClass: 'D', category: 'controlled' });
		expect(keys([field(0, 2500), wp(1, 2500)], [tma])).toEqual([]);
	});

	it('enters a zone between two levels in the climb after a fix', () => {
		// 2500 to 3500 ft over the 2 NM after the fix at 30 NM: the climb from
		// 2000 to 4000 ft starts there and passes 2500 ft 1.6 NM on.
		const zone = box('STEP', 0.5, 0.5 + 2 / 60, ft(2500), ft(3500));
		expect(keys([wp(0, 2000), wp(0.5, 4000), wp(1, 4000)], [zone])).toEqual(['STEP']);
	});
});

describe("an alternate's first point", () => {
	// A Direct-To from the present position at 3000 ft over a CTR from the
	// surface to 1500 ft: flown from the air, it passes over the CTR. The
	// same line as a trip climbs out of the ground through it.
	const ctr = ctrOf('CTR', -0.05, 0.05, ft(1500));
	const route = [wp(0, 3000), wp(1, 3000)];
	const onPath = (alternate: boolean) =>
		[...airspacesOnPath(route, [ctr], { terrain: [], airportElevFt: elev, alternate })].sort();

	it('flies it at its level, where a trip climbs from the ground', () => {
		expect(onPath(true)).toEqual([]);
		expect(onPath(false)).toEqual(['CTR']);
	});
});

describe('the lateral reading', () => {
	it('keeps a zone narrower than a mile between two of the walk samples', () => {
		const samples = sampleRoute([wp(0, 2000), wp(1, 2000)], 0);
		const [a, b] = [samples[30].lon, samples[31].lon];
		const sliver = box('SLIVER', a + 0.2 * (b - a), a + 0.8 * (b - a), SFC, ft(5000));
		expect(keys([wp(0, 2000), wp(1, 2000)], [sliver])).toEqual(['SLIVER']);
		// Flown over: the level clears its ceiling where the line crosses it.
		expect(keys([wp(0, 6000), wp(1, 6000)], [sliver])).toEqual([]);
	});

	it('keeps every category but the FIR family, class G included', () => {
		const atz = box('ATZ', 0.4, 0.6, SFC, ft(2000), { type: 'ATZ', airClass: 'G', category: 'controlled', source: 'uk' });
		const glider = box('GLD', 0.4, 0.6, SFC, fl('100'), { type: 'GLIDER', category: 'activity' });
		const siv = box('SIV', 0.4, 0.6, SFC, fl('100'), { type: 'SIV', category: 'siv' });
		const fir = box('FIR', -5, 5, SFC, fl('195'), { type: 'FIR', category: 'fir', airClass: 'G' });
		expect(keys([wp(0, 1500), wp(1, 1500)], [atz, glider, siv, fir])).toEqual(['ATZ', 'GLD', 'SIV']);
	});

	it('passes under a zone above the level and enters one flown at its level', () => {
		// LOW from the surface to FL100, HIGH from FL195 to FL245, over the
		// middle of a 240 NM route.
		const low = box('LOW', 0, 2, SFC, fl('100'));
		const high = box('HIGH', 0, 2, fl('195'), fl('245'));
		expect(keys([wp(-1, 3000), wp(3, 3000)], [low, high])).toEqual(['LOW']);
		// At 20000 ft the climb passes FL100 before the zones begin.
		expect(keys([wp(-1, 20000), wp(3, 20000)], [low, high])).toEqual(['HIGH']);
	});

	it('keeps a zone with no vertical limits at any level', () => {
		expect(keys([wp(0, 9000), wp(1, 9000)], [box('OPEN', 0.4, 0.6, null, null)])).toEqual(['OPEN']);
	});

	it('reads a leg leaving through a corner of the zone', () => {
		// The field in the middle of a diamond CTR from the surface to
		// 1500 ft, the first leg leaving exactly through its east corner: the
		// climb is inside up to the corner.
		const diamond: [number, number][] = [
			[0.05, 0.1],
			[0, 0.15],
			[-0.05, 0.1],
			[0, 0.05],
		];
		const ctr = { ...ctrOf('CTR', 0.05, 0.15, ft(1500)), ring: diamond, bbox: { minLat: -0.05, maxLat: 0.05, minLon: 0.05, maxLon: 0.15 } };
		expect(keys([field(0.1, 3000), wp(1, 3000)], [ctr])).toEqual(['CTR']);
	});

	it('answers nothing for a route of one point', () => {
		expect(keys([wp(0, 2000)], [box('ANY', -1, 1, SFC, fl('100'))])).toEqual([]);
	});
});

describe('the vertical reading', () => {
	it('keeps a zone near a free end whose ground is unread, the line flown from it at its level too', () => {
		// An R zone from 7000 ft to FL 115, 2 to 10 NM out of a free start
		// at 8500 ft (60 NM a degree): over 6000 ft of ground the climb
		// enters it, over the sea it passes under, and over unread ground the
		// line may start anywhere up to its level.
		const r = box('R', 2 / 60, 10 / 60, ft(7000), fl('115'));
		const route = [wp(0, 8500), wp(1, 8500)];
		const ground = (elevFt: number): TerrainSample[] => [
			{ distNM: 0, elevFt },
			{ distNM: 60, elevFt },
		];
		expect(keys(route, [r], ground(6000))).toEqual(['R']);
		expect(keys(route, [r], ground(0))).toEqual([]);
		expect(keys(route, [r], [])).toEqual(['R']);
	});

	it('enters an ASFC ceiling over a ridge between two walk samples', () => {
		// SFC to 1000 ft ASFC over the middle of the route, the line at
		// 3000 ft: over 1500 ft of ground the ceiling is 2500 ft, over the
		// 2200 ft ridge at 30 NM it is 3200 ft. The walk's samples, about
		// 0.985 NM apart, sit at 29.56 and 30.54 NM, each nearer another
		// terrain sample than the ridge's.
		const lid = box('LID', 0.3, 0.7, SFC, ['HEI', '1000', 'FT']);
		const ground = (ridge: boolean): TerrainSample[] => {
			const out: TerrainSample[] = [];
			for (let d = 0; d <= 60.1; d += 0.5) {
				out.push({ distNM: d, elevFt: ridge && d === 30 ? 2200 : 1500 });
			}
			return out;
		};
		expect(keys([wp(0, 3000), wp(1, 3000)], [lid], ground(true))).toEqual(['LID']);
		expect(keys([wp(0, 3000), wp(1, 3000)], [lid], ground(false))).toEqual([]);
	});

	it('reads a level the line shares with an edge by the classes there', () => {
		// The line holds 3000 ft over the middle of the route, exactly the
		// CTR's ceiling. Class G above: the level is class G's. A class C TMA
		// above: the CTR, the less restrictive, holds it.
		const ctr = ctrOf('CTR', 0.4, 0.6, ft(3000));
		const tma = (cls: string) =>
			box('TMA', 0.4, 0.6, ft(3000), fl('065'), { type: 'TMA', airClass: cls, category: 'controlled' });
		const route = [wp(0, 3000), wp(1, 3000)];
		expect(keys(route, [ctr])).toEqual([]);
		expect(keys(route, [ctr, tma('C')])).toEqual(['CTR']);
		// One class on both sides: both hold it.
		expect(keys(route, [ctr, tma('D')])).toEqual(['CTR', 'TMA']);
		// The US gives it to the more restrictive class.
		const us = (a: Airspace): Airspace => ({ ...a, source: 'faa' });
		expect(keys(route, [us(ctr), us(tma('C'))])).toEqual(['TMA']);
		// A FIR's letter names an upper layer: LONDON FIR, filed class C from
		// the surface, leaves the CTR's ceiling class G's.
		const fir = box('FIR', -1, 2, ['HEI', '0', 'FT'], fl('245'), { type: 'FIR', airClass: 'C', category: 'fir' });
		expect(keys(route, [ctr, fir])).toEqual([]);
		expect(keys(route, [fir, tma('D')])).toEqual([]);
	});
});

describe('the margin', () => {
	// On the equator a degree of latitude is M_PER_DEG metres.
	const nm = (n: number): number => (n * 1852) / M_PER_DEG;
	const near = (key: string, southNM: number, over: Partial<Airspace> = {}): Airspace => {
		const ring: [number, number][] = [
			[nm(southNM), 0.4],
			[nm(southNM), 0.6],
			[nm(southNM + 3), 0.6],
			[nm(southNM + 3), 0.4],
		];
		return {
			...ctrOf(key, 0.4, 0.6, ft(1500)),
			ring,
			bbox: { minLat: nm(southNM), maxLat: nm(southNM + 3), minLon: 0.4, maxLon: 0.6 },
			...over,
		};
	};
	const onPath = (route: Waypoint[], airspaces: Airspace[], margin: { lateralNM: number; verticalFt: number }) =>
		[...airspacesOnPath(route, airspaces, { terrain: [], airportElevFt: elev }, margin)].sort();
	const low = [wp(0, 1000), wp(1, 1000)];

	it('keeps a CTR beside the track within the lateral margin', () => {
		// Its southern edge 0.5 NM north of the line, the line at 1000 ft.
		const ctr = near('CTR', 0.5);
		expect(onPath(low, [ctr], { lateralNM: 2, verticalFt: 0 })).toEqual(['CTR']);
		expect(onPath(low, [ctr], { lateralNM: 0.4, verticalFt: 0 })).toEqual([]);
		expect(onPath(low, [ctr], { lateralNM: 0, verticalFt: 0 })).toEqual([]);
	});

	it('keeps a TMA whose floor sits within the vertical margin over the level', () => {
		const tma = box('TMA', 0.4, 0.6, ft(3150), fl('065'), { type: 'TMA', airClass: 'D', category: 'controlled' });
		const route = [wp(0, 3000), wp(1, 3000)];
		expect(onPath(route, [tma], { lateralNM: 0, verticalFt: 200 })).toEqual(['TMA']);
		expect(onPath(route, [tma], { lateralNM: 0, verticalFt: 100 })).toEqual([]);
	});

	it('leaves a zone the line clears by the vertical margin exactly, whatever its class', () => {
		// "At least 200 FT" (UK AIP ENR 1.4-1 1.3): 200 ft is enough.
		const route = [wp(0, 3000), wp(1, 3000)];
		const over = (cls: string) => box(`F${cls}`, 0.4, 0.6, ft(3200), fl('065'), { airClass: cls, category: cls ? 'controlled' : 'restricted' });
		const under = (cls: string) => box(`C${cls}`, 0.4, 0.6, SFC, ft(2800), { airClass: cls, category: cls ? 'controlled' : 'restricted' });
		expect(onPath(route, [over('D'), over(''), under('D'), under('')], { lateralNM: 0, verticalFt: 200 })).toEqual([]);
		expect(onPath(route, [over('D'), under('')], { lateralNM: 0, verticalFt: 201 })).toEqual(['C', 'FD']);
	});

	it('grows a circle zone by the lateral margin', () => {
		// A 1 NM circle centred 2.5 NM north of the line: its edge 1.5 NM off.
		const disc: PathVolume = {
			key: 'DISC',
			rings: [],
			circles: [{ lat: nm(2.5), lon: 0.5, radiusM: 1852 }],
			bbox: { minLat: nm(1.5), maxLat: nm(3.5), minLon: 0.48, maxLon: 0.52 },
			vLower: fromTriple(SFC),
			vUpper: fromTriple(ft(5000)),
		};
		const level = [
			{ distNM: 0, altFt: 1000 },
			{ distNM: 60.1, altFt: 1000 },
		];
		const keys = (lateralNM: number) =>
			[...volumesOnPath(routeLegs(low), level, [], [disc], [], { lateralNM, verticalFt: 0 })];
		expect(keys(2)).toEqual(['DISC']);
		expect(keys(1)).toEqual([]);
	});

	it('reads the stretch beside a zone to the margin each side', () => {
		// The zone straddles the line from 0.4 to 0.6, a margin of 1 NM: the
		// stretch runs from 1 NM before it to 1 NM past it.
		const legs = routeLegs([wp(0, 1000), wp(1, 1000)]);
		const z = box('Z', 0.4, 0.6, SFC, ft(5000));
		const inside = (lat: number, lon: number) => lat >= -0.05 && lat <= 0.05 && lon >= 0.4 && lon <= 0.6;
		const [st] = stretchesNear(legs, { rings: [z.ring], circles: [], bbox: z.bbox }, inside, 1852);
		const perDeg = legs[0].lengthNM;
		expect(st.enterNM).toBeCloseTo(0.4 * perDeg - 1, 6);
		expect(st.leaveNM).toBeCloseTo(0.6 * perDeg + 1, 6);
	});
});

describe('the temporary zones', () => {
	// A supplement's zone or a raptor zone as the path test reads it: its
	// rings and its two limits.
	const zone = (key: string, lon0: number, lon1: number, lower: VerticalLimit, upper: VerticalLimit): PathVolume => {
		const a = box(key, lon0, lon1, lower, upper);
		return { key, rings: [a.ring], circles: [], bbox: a.bbox, vLower: a.vLower, vUpper: a.vUpper };
	};
	const on = (route: Waypoint[], zones: PathVolume[], margin: PathMargin) =>
		[...volumesOnRoute(route, zones, { terrain: [], airportElevFt: elev }, margin)].sort();
	const route = [wp(0, 3000), wp(1, 3000)];

	it('keeps the zones the line enters, and those it passes over within the vertical margin', () => {
		// A ZRT from FL 50 the line passes under, a raptor zone up to 2850 ft
		// it passes 150 ft over, a ZDT up to 3500 ft it enters.
		const zones = [zone('ZRT', 0.2, 0.3, fl('050'), fl('110')), zone('ZSM', 0.4, 0.5, SFC, ft(2850)), zone('ZDT', 0.6, 0.7, SFC, ft(3500))];
		expect(on(route, zones, { lateralNM: 0, verticalFt: 0 })).toEqual(['ZDT']);
		expect(on(route, zones, { lateralNM: 0, verticalFt: 200 })).toEqual(['ZDT', 'ZSM']);
	});

	it('keeps a zone beside the track within the lateral margin', () => {
		// Its southern edge 1.5 NM north of the line.
		const nm = (n: number): number => (n * 1852) / M_PER_DEG;
		const beside: PathVolume = {
			key: 'BESIDE',
			rings: [
				[
					[nm(1.5), 0.8],
					[nm(1.5), 0.9],
					[nm(3), 0.9],
					[nm(3), 0.8],
				],
			],
			circles: [],
			bbox: { minLat: nm(1.5), maxLat: nm(3), minLon: 0.8, maxLon: 0.9 },
			vLower: fromTriple(SFC),
			vUpper: fromTriple(ft(5000)),
		};
		expect(on(route, [beside], { lateralNM: 2, verticalFt: 0 })).toEqual(['BESIDE']);
		expect(on(route, [beside], { lateralNM: 1, verticalFt: 0 })).toEqual([]);
	});

	it('answers nothing for a route of one point', () => {
		expect(on([wp(0.65, 3000)], [zone('ZDT', 0.6, 0.7, SFC, ft(3500))], { lateralNM: 2, verticalFt: 200 })).toEqual([]);
	});
});
