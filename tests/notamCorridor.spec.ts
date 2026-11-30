import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseNotams } from '$lib/notam';
import type { Notam, LatLon } from '$lib/notam';
import { NM_TO_METERS } from '$lib/notam/units';
import type { Airspace } from '$lib/data/airspaces';
import type { Publisher } from '$lib/data/publishers';
import {
	FIR_WIDE_RADIUS_NM,
	greatCircleDistanceM,
	greatCircleLine,
	greatCirclePoints,
	greatCircleSegmentDistanceM,
	isFirWideEntry,
	pointToSegmentDistanceM,
	withinGreatCircleLine,
} from '$lib/notam/geometry';
import { sofiaNotamToIcaoText, type SofiaNotam } from '$lib/sofia/client';
import {
	corridorIntersectsCircle,
	corridorIntersectsRing,
	corridorNotamIds,
	entryOnCorridor,
	type CorridorOptions,
} from '$lib/route/notamCorridor';

const HALF_15NM = 15 * NM_TO_METERS;

// A west-east route along latitude 48 (segments lie on a parallel, so the
// hand-computed degree distances below are exact under the planar model).
const ROUTE: LatLon[] = [
	{ lat: 48, lon: 0 },
	{ lat: 48, lon: 2 },
];

function bboxOf(ring: [number, number][]): {
	minLat: number;
	minLon: number;
	maxLat: number;
	maxLon: number;
} {
	let minLat = Infinity;
	let minLon = Infinity;
	let maxLat = -Infinity;
	let maxLon = -Infinity;
	for (const [lat, lon] of ring) {
		if (lat < minLat) minLat = lat;
		if (lat > maxLat) maxLat = lat;
		if (lon < minLon) minLon = lon;
		if (lon > maxLon) maxLon = lon;
	}
	return { minLat, minLon, maxLat, maxLon };
}

function firRow(id: string, ring: [number, number][], source?: Publisher): Airspace {
	return {
		id,
		key: `${id}|${id}`,
		type: 'FIR',
		name: id,
		category: 'fir',
		source,
		ring,
		bbox: bboxOf(ring),
	} as unknown as Airspace;
}

/** Minimal Q-line-fallback entry (the parser's no-E-geometry shape). */
function qlineNotam(opts: {
	id?: string;
	fir?: string;
	codes?: string[];
	radius?: number;
	qCode?: string;
	lat?: number;
	lon?: number;
}): Notam {
	return {
		id: opts.id ?? 'Q0001/26',
		icaoCodes: opts.codes ?? ['LFFF'],
		qCode: opts.qCode ?? 'QSTAH',
		isPolygon: false,
		coordinates: [
			{
				lat: opts.lat ?? 48.5,
				lon: opts.lon ?? 1,
				original: '',
				type: 'qualifierLine',
				...(opts.radius !== undefined
					? { radius: opts.radius, radiusUnit: 'NM' as const }
					: {}),
			},
		],
		qualifier: {
			fir: opts.fir ?? 'LFFF',
			code: opts.qCode ?? 'QSTAH',
			traffic: 'IV',
			purpose: 'BO',
			scope: 'E',
			lower: 0,
			upper: 999,
			lat: opts.lat ?? 48.5,
			lon: opts.lon ?? 1,
			radius: opts.radius ?? null,
		},
	} as unknown as Notam;
}

describe('corridorIntersectsRing', () => {
	it('keeps a route enclosed by a large ring (waypoint-inside branch)', () => {
		const ring: [number, number][] = [[47, -1], [49, -1], [49, 3], [47, 3]];
		expect(corridorIntersectsRing(ROUTE, HALF_15NM, ring)).toBe(true);
	});

	it('catches a skinny strip crossing mid-segment (edge-crossing branch)', () => {
		// Vertical 0.01-deg-wide strip: every vertex is ~111 km off the
		// track (far beyond 15 NM) and no waypoint is inside, so only the
		// edge-vs-segment test can see it. This is the case a 1 NM route
		// sampler can step over.
		const ring: [number, number][] = [[47, 1], [49, 1], [49, 1.01], [47, 1.01]];
		expect(corridorIntersectsRing(ROUTE, HALF_15NM, ring)).toBe(true);
	});

	it('keeps a small ring abeam within the half-width, drops one beyond', () => {
		// Nearest vertex 0.2 deg lat = 22.3 km off the track: inside 15 NM
		// (27.8 km). At 0.4 deg (44.5 km) it must drop.
		const near: [number, number][] = [[48.2, 0.5], [48.25, 0.5], [48.25, 0.6], [48.2, 0.6]];
		const far: [number, number][] = [[48.4, 0.5], [48.45, 0.5], [48.45, 0.6], [48.4, 0.6]];
		expect(corridorIntersectsRing(ROUTE, HALF_15NM, near)).toBe(true);
		expect(corridorIntersectsRing(ROUTE, HALF_15NM, far)).toBe(false);
	});

	it('catches a ring edge nearest a route VERTEX mid-edge (vertex-vs-edge branch)', () => {
		// Tall rectangle east of the route end: its vertices are hundreds of
		// km away, nothing crosses, but its western edge passes ~14.9 km
		// (0.2 deg lon at lat 48) from the waypoint at (48, 1).
		const route: LatLon[] = [{ lat: 48, lon: 0 }, { lat: 48, lon: 1 }];
		const ring: [number, number][] = [[40, 1.2], [56, 1.2], [56, 3], [40, 3]];
		expect(corridorIntersectsRing(route, HALF_15NM, ring)).toBe(true);
	});
});

describe('corridorIntersectsCircle', () => {
	const route: LatLon[] = [{ lat: 48, lon: 0 }, { lat: 48, lon: 1 }];

	it('passes iff distance <= halfWidth + radius', () => {
		// Centre 0.5 deg lat = 55.7 km off the track; 15 NM half-width.
		expect(corridorIntersectsCircle(route, HALF_15NM, 48.5, 0.5, 30000)).toBe(true);
		expect(corridorIntersectsCircle(route, HALF_15NM, 48.5, 0.5, 20000)).toBe(false);
	});

	it('treats a radius-less position as a point', () => {
		expect(corridorIntersectsCircle(route, HALF_15NM, 48.1, 0.5, 0)).toBe(true);
		expect(corridorIntersectsCircle(route, HALF_15NM, 48.6, 0.5, 0)).toBe(false);
	});
});

describe('isFirWideEntry', () => {
	it('flags the whole-FIR sentinel and the radius-less Q-line entry', () => {
		expect(isFirWideEntry(qlineNotam({ radius: FIR_WIDE_RADIUS_NM }))).toBe(true);
		expect(isFirWideEntry(qlineNotam({}))).toBe(true); // no radius at all
	});

	it('keeps large-but-finite circles and real positions geometric', () => {
		expect(isFirWideEntry(qlineNotam({ radius: 400 }))).toBe(false);
		const psn = {
			...qlineNotam({}),
			coordinates: [{ lat: 48, lon: 1, original: '', type: 'psn' }],
		} as unknown as Notam;
		expect(isFirWideEntry(psn)).toBe(false);
	});
});

describe('entryOnCorridor', () => {
	it('passes when ANY coordinate of a multi-position entry is in reach', () => {
		const n = {
			id: 'W0001/26',
			icaoCodes: ['LFFF'],
			qCode: 'QWULW',
			isPolygon: false,
			coordinates: [
				{ lat: 44, lon: 5, original: '', type: 'psn' },
				{ lat: 48.1, lon: 1, original: '', type: 'psn' },
			],
			qualifier: null,
		} as unknown as Notam;
		expect(entryOnCorridor(n, ROUTE, HALF_15NM)).toBe(true);
	});
});

describe('corridorNotamIds', () => {
	const LFFF_RING: [number, number][] = [[47, 0], [50, 0], [50, 5], [47, 5]];
	const baseOpts: CorridorOptions = {
		halfWidthNM: 15,
		firWideRule: 'fir-cross',
		airspaces: [firRow('LFFF', LFFF_RING)],
		lookupAirport: null,
	};
	const ROUTE_IN_LFFF: LatLon[] = [{ lat: 48, lon: 1 }, { lat: 48.5, lon: 2 }];
	const ROUTE_OUTSIDE: LatLon[] = [{ lat: 40, lon: 10 }, { lat: 41, lon: 11 }];

	it('fir-cross keeps a FIR-wide NOTAM iff the corridor crosses its FIR', () => {
		const n = qlineNotam({ radius: 999 });
		expect(corridorNotamIds([n], [ROUTE_IN_LFFF], baseOpts).has(n.id)).toBe(true);
		expect(corridorNotamIds([n], [ROUTE_OUTSIDE], baseOpts).has(n.id)).toBe(false);
	});

	it('fir-cross reads the FIRs as the fetch asks them, a national ring deciding where it lies', () => {
		// France's ring, and a worldwide neighbour's reaching 0.1 degree
		// into it; 3 NM at 48.5 N is 0.075 degree of longitude.
		const opts = {
			...baseOpts,
			halfWidthNM: 3,
			airspaces: [firRow('LFFF', LFFF_RING, 'fr'), firRow('EDGG', [[47, 4.9], [50, 4.9], [50, 9], [47, 9]], 'pruatlas')],
		};
		const n = qlineNotam({ fir: 'EDGG', codes: ['EDGG'], radius: 999 });
		const to = (lon: number): LatLon[] => [{ lat: 48.5, lon: 4 }, { lat: 48.5, lon }];
		expect(corridorNotamIds([n], [to(4.9)], opts).has(n.id)).toBe(false);
		expect(corridorNotamIds([n], [to(5)], opts).has(n.id)).toBe(true);
		// A neighbour 0.1 degree past France: the corridor ends in the seam.
		const seam = { ...opts, airspaces: [firRow('LFFF', LFFF_RING, 'fr'), firRow('EDGG', [[47, 5.1], [50, 5.1], [50, 9], [47, 9]], 'pruatlas')] };
		expect(corridorNotamIds([n], [to(5)], seam).has(n.id)).toBe(true);
	});

	it('honours the include / exclude variants', () => {
		const n = qlineNotam({ radius: 999 });
		expect(
			corridorNotamIds([n], [ROUTE_OUTSIDE], { ...baseOpts, firWideRule: 'include' }).has(n.id),
		).toBe(true);
		expect(
			corridorNotamIds([n], [ROUTE_IN_LFFF], { ...baseOpts, firWideRule: 'exclude' }).has(n.id),
		).toBe(false);
	});

	it('fails open when the FIR dataset is absent or the FIR is unknown', () => {
		const n = qlineNotam({ radius: 999 });
		expect(
			corridorNotamIds([n], [ROUTE_OUTSIDE], { ...baseOpts, airspaces: null }).has(n.id),
		).toBe(true);
		// The SIA multi-FIR placeholder resolves to no loaded FIR row.
		const placeholder = qlineNotam({ fir: 'LFXX', codes: ['LFXX'], radius: 999 });
		expect(
			corridorNotamIds([placeholder], [ROUTE_OUTSIDE], baseOpts).has(placeholder.id),
		).toBe(true);
	});

	it('a multi-FIR NOTAM passes through any of its A) FIRs', () => {
		const n = qlineNotam({ fir: 'LFXX', codes: ['LFMM', 'LFFF'], radius: 999 });
		expect(corridorNotamIds([n], [ROUTE_IN_LFFF], baseOpts).has(n.id)).toBe(true);
	});

	it('checklists follow the FIR-wide rule (no carve-out)', () => {
		const n = qlineNotam({ qCode: 'QKKKK', radius: 999 });
		expect(corridorNotamIds([n], [ROUTE_IN_LFFF], baseOpts).has(n.id)).toBe(true);
		expect(corridorNotamIds([n], [ROUTE_OUTSIDE], baseOpts).has(n.id)).toBe(false);
	});

	it('per-id: one on-corridor entry passes every entry of the source NOTAM', () => {
		const farPolygon = {
			id: 'R9999/26',
			icaoCodes: ['LFFF'],
			qCode: 'QRTCA',
			isPolygon: true,
			coordinates: [
				{ lat: 52, lon: 10, original: '', type: 'psn' },
				{ lat: 52.2, lon: 10, original: '', type: 'psn' },
				{ lat: 52.2, lon: 10.2, original: '', type: 'psn' },
			],
			qualifier: null,
		} as unknown as Notam;
		const nearPosition = {
			id: 'R9999/26',
			icaoCodes: ['LFFF'],
			qCode: 'QRTCA',
			isPolygon: false,
			coordinates: [{ lat: 48.1, lon: 1.5, original: '', type: 'psn' }],
			qualifier: null,
		} as unknown as Notam;
		const ids = corridorNotamIds([farPolygon, nearPosition], [ROUTE_IN_LFFF], baseOpts);
		expect(ids.has('R9999/26')).toBe(true);
	});

	it('falls back to the A) idents for an entry with no geometry at all', () => {
		const n = {
			id: 'F0001/26',
			icaoCodes: ['LFAI'],
			qCode: '',
			isPolygon: false,
			coordinates: [],
			qualifier: null,
		} as unknown as Notam;
		const onField: CorridorOptions = {
			...baseOpts,
			airspaces: null,
			lookupAirport: () => ({ lat: 48.2, lon: 1.2 }),
		};
		const farField: CorridorOptions = {
			...baseOpts,
			airspaces: null,
			lookupAirport: () => ({ lat: 44, lon: 8 }),
		};
		const unknown: CorridorOptions = { ...baseOpts, airspaces: null, lookupAirport: null };
		expect(corridorNotamIds([n], [ROUTE_IN_LFFF], onField).has(n.id)).toBe(true);
		expect(corridorNotamIds([n], [ROUTE_IN_LFFF], farField).has(n.id)).toBe(false);
		expect(corridorNotamIds([n], [ROUTE_IN_LFFF], unknown).has(n.id)).toBe(true);
	});
});

describe('corridorNotamIds over the curated fixtures', () => {
	const positions = parseNotams(
		readFileSync(new URL('./fixtures/positions', import.meta.url), 'utf-8'),
	);
	const areas = parseNotams(
		readFileSync(new URL('./fixtures/areas', import.meta.url), 'utf-8'),
	);
	const opts: CorridorOptions = {
		halfWidthNM: 15,
		firWideRule: 'exclude',
		airspaces: null,
		lookupAirport: null,
	};

	it('includes a French PSN NOTAM when the track passes by, not otherwise', () => {
		// LFFA-W2942/24: PSN 484024N 0030441E (48.673 N, 3.078 E).
		const near = corridorNotamIds(
			positions,
			[[{ lat: 48.5, lon: 3.078 }, { lat: 48.9, lon: 3.078 }]],
			opts,
		);
		const far = corridorNotamIds(
			positions,
			[[{ lat: 44, lon: 0 }, { lat: 44, lon: 1 }]],
			opts,
		);
		expect(near.has('LFFA-W2942/24')).toBe(true);
		expect(far.has('LFFA-W2942/24')).toBe(false);
	});

	it('reaches through a French RAYON: the circle extends the corridor', () => {
		// W0470/26: PSN 460450.1N 0061455E RAYON 2000M (46.0806 N, 6.2486 E).
		// With a 0.5 NM half-width (926 m), a track 2.5 km abeam only matches
		// through the NOTAM's own 2000 m radius; 4.6 km abeam stays out.
		const tight: CorridorOptions = { ...opts, halfWidthNM: 0.5 };
		const inReach = corridorNotamIds(
			positions,
			[[{ lat: 45.9, lon: 6.281 }, { lat: 46.3, lon: 6.281 }]],
			tight,
		);
		const outOfReach = corridorNotamIds(
			positions,
			[[{ lat: 45.9, lon: 6.3086 }, { lat: 46.3, lon: 6.3086 }]],
			tight,
		);
		expect(inReach.has('W0470/26')).toBe(true);
		expect(outOfReach.has('W0470/26')).toBe(false);
	});

	it('includes a multi-zone SUP AIP trigger via the one zone the track crosses', () => {
		// LFFA-R2339/25 emits one entry per ZRT polygon; the track crosses
		// 'ZRT COTENTIN HIGH' (around 49.3-50.0 N, 1.1-0.9 W) and stays far
		// from every other zone. A German track sees none of them.
		const through = corridorNotamIds(
			areas,
			[[{ lat: 49.6, lon: -1.5 }, { lat: 49.6, lon: -0.5 }]],
			opts,
		);
		const elsewhere = corridorNotamIds(
			areas,
			[[{ lat: 52, lon: 10 }, { lat: 53, lon: 11 }]],
			opts,
		);
		expect(through.has('LFFA-R2339/25')).toBe(true);
		expect(elsewhere.has('LFFA-R2339/25')).toBe(false);
	});
});

describe('corridorNotamIds over the Europe briefing (perf smoke)', () => {
	const notams = parseNotams(
		readFileSync(new URL('./fixtures/Europe-20260203.txt', import.meta.url), 'utf-8'),
	);
	const pruatlas = JSON.parse(
		readFileSync(
			new URL('../public/data/pruatlas-firs.json', import.meta.url),
			'utf-8',
		),
	) as { rows: unknown[][] };
	const firs = pruatlas.rows.map((r) =>
		firRow(String(r[0]), r[12] as [number, number][]),
	);

	it('filters ~10k NOTAMs against a 4-leg route in well under a second', () => {
		// Paris - Lyon - Marseille - Nice.
		const route: LatLon[] = [
			{ lat: 48.85, lon: 2.35 },
			{ lat: 45.76, lon: 4.84 },
			{ lat: 43.3, lon: 5.37 },
			{ lat: 43.66, lon: 7.21 },
		];
		const t0 = Date.now();
		const ids = corridorNotamIds(notams, [route], {
			halfWidthNM: 15,
			firWideRule: 'fir-cross',
			airspaces: firs,
			lookupAirport: null,
			qCircle: { widthNM: 16.7 },
		});
		const elapsed = Date.now() - t0;
		const total = new Set(notams.map((n) => n.id)).size;
		expect(ids.size).toBeGreaterThan(0);
		expect(ids.size).toBeLessThan(total / 2); // a real subset, not a pass-through
		expect(elapsed).toBeLessThan(1000); // generous CI bound; ~tens of ms locally
	});

	it('takes SOFIA’s selection over six routes of 25 waypoints in well under a second', () => {
		// Zigzags across France, each waypoint 0.1 degree off its line.
		const routes = Array.from({ length: 6 }, (_, k) =>
			Array.from({ length: 25 }, (_, i) => ({
				lat: 49 - k - (2 * i) / 24 + (i % 2 ? 0.1 : -0.1),
				lon: -1 + k + (4 * i) / 24,
			})),
		);
		const t0 = Date.now();
		const ids = corridorNotamIds(notams, routes, {
			halfWidthNM: 15,
			firWideRule: 'fir-cross',
			airspaces: firs,
			lookupAirport: null,
			qCircle: { widthNM: 16.7, radiusNM: 30.7, ends: routes.flatMap((r) => [r[0], r[r.length - 1]]) },
			whole: ['LFPG', 'LFLL'],
		});
		const elapsed = Date.now() - t0;
		expect(ids.size).toBeGreaterThan(0);
		expect(ids.size).toBeLessThan(new Set(notams.map((n) => n.id)).size / 2);
		expect(elapsed).toBeLessThan(1000); // a generous bound: about 20 ms locally
	});
});

describe('greatCircleSegmentDistanceM', () => {
	const DEG_M = (6371000 * Math.PI) / 180;

	it('is the cross-track arc abeam the segment', () => {
		expect(greatCircleSegmentDistanceM(1, 5, 0, 0, 0, 10)).toBeCloseTo(DEG_M, 3);
	});

	it('is the distance to the nearer end past it', () => {
		expect(greatCircleSegmentDistanceM(0, 12, 0, 0, 0, 10)).toBeCloseTo(2 * DEG_M, 3);
	});

	it('is the distance to the point for a segment of one point', () => {
		expect(greatCircleSegmentDistanceM(49, 2, 48, 2, 48, 2)).toBeCloseTo(DEG_M, 3);
	});

	it('follows the great circle where the planar test reads a parallel', () => {
		// Two points on 47 N, 7.3 degrees apart: the great circle through
		// them tops out at the mid longitude, tan(lat) = tan(47) / cos(3.65)
		// (Napier), 3.7 NM north of the parallel the planar test follows.
		const rad = Math.PI / 180;
		const top = Math.atan(Math.tan(47 * rad) / Math.cos(3.65 * rad)) / rad;
		expect(greatCircleSegmentDistanceM(47, 3.65, 47, 0, 47, 7.3)).toBeCloseTo((top - 47) * DEG_M, 0);
		expect(pointToSegmentDistanceM(47, 3.65, 47, 0, 47, 7.3)).toBeLessThan(1);
	});
});

describe('greatCircleLine and greatCirclePoints', () => {
	const rad = Math.PI / 180;
	// 47 N, 0 to 7.3 E: the great circle tops out at 3.65 E, 3.7 NM north of
	// the parallel (Napier).
	const LEG = [
		{ lat: 47, lon: 0 },
		{ lat: 47, lon: 7.3 },
	];
	const TOP = Math.atan(Math.tan(47 * rad) / Math.cos(3.65 * rad)) / rad;

	/** Mulberry32: a seeded walk, so a failure names its inputs. */
	function random(seed: number): () => number {
		let a = seed;
		return () => {
			a = (a + 0x6d2b79f5) | 0;
			let t = Math.imul(a ^ (a >>> 15), 1 | a);
			t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
			return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
		};
	}

	it('answers as the legs one by one do, the cap turning away only what lies beyond', () => {
		const next = random(20261126);
		for (let k = 0; k < 200; k++) {
			const line = Array.from({ length: 2 + Math.floor(next() * 5) }, () => ({
				lat: 40 + next() * 15,
				lon: -5 + next() * 20,
			}));
			const prepared = greatCircleLine(line);
			for (let j = 0; j < 20; j++) {
				const lat = 35 + next() * 25;
				const lon = -10 + next() * 30;
				const reachM = next() * 200 * NM_TO_METERS;
				let nearest = Infinity;
				for (let i = 0; i + 1 < line.length; i++) {
					const [a, b] = [line[i], line[i + 1]];
					nearest = Math.min(nearest, greatCircleSegmentDistanceM(lat, lon, a.lat, a.lon, b.lat, b.lon));
				}
				if (Math.abs(nearest - reachM) > 1) {
					expect(withinGreatCircleLine(prepared, lat, lon, reachM), `seed 20261126, line ${k}, point ${j}`).toBe(
						nearest <= reachM,
					);
				}
			}
		}
	});

	it('reaches the pole-ward bulge of a long leg', () => {
		const line = greatCircleLine(LEG);
		expect(withinGreatCircleLine(line, TOP + 0.5 / 60, 3.65, 0.6 * NM_TO_METERS)).toBe(true);
		expect(withinGreatCircleLine(line, 47 - 0.5 / 60, 3.65, 0.6 * NM_TO_METERS)).toBe(false);
	});

	it('sets points along each leg’s great circle, no two more than the step apart', () => {
		const step = 10 * NM_TO_METERS;
		const pts = greatCirclePoints(LEG, step);
		expect(pts[0]).toEqual(LEG[0]);
		expect(pts[pts.length - 1]).toEqual(LEG[1]);
		// 298.7 NM of arc in 30 steps.
		expect(pts.length).toBe(31);
		for (let i = 1; i < pts.length; i++) {
			const [a, b] = [pts[i - 1], pts[i]];
			expect(greatCircleDistanceM(a.lat, a.lon, b.lat, b.lon)).toBeLessThanOrEqual(step);
			expect(greatCircleSegmentDistanceM(b.lat, b.lon, 47, 0, 47, 7.3)).toBeLessThan(0.01);
		}
		expect(pts[15].lat).toBeCloseTo(TOP, 9);
		expect(pts[15].lon).toBeCloseTo(3.65, 9);
	});
});

describe('the FIR rule at the width SOFIA is asked', () => {
	// A FIR north of ROUTE, its south edge `nm` off it, LFFF below it. A0001
	// is FIR-wide, drawn by its Q) line alone. A0002 is whole-FIR too, its
	// Q) radius 999, but drawn by the position its E) names, 60 NM north.
	const firs = (nm: number): Airspace[] => {
		const edge = 48 + (nm * NM_TO_METERS) / 111_320;
		return [
			firRow('XXXX', [[edge, -1], [edge + 2, -1], [edge + 2, 3], [edge, 3]]),
			firRow('LFFF', [[46, -2], [edge, -2], [edge, 4], [46, 4]]),
		];
	};
	const entries = parseNotams(`A0001/26 NOTAMN
Q) XXXX/QAFXX/IV/NBO/E/000/999/4900N00100E999
A) XXXX B) 2611010000 C) 2612310000
E) FIR WIDE, Q-LINE ONLY.

A0002/26 NOTAMN
Q) XXXX/QWLLW/IV/NBO/W/000/999/4900N00100E999
A) XXXX B) 2611010000 C) 2612310000
E) BALLOON CENTERED ON 490000N 0010000E.`);
	const opts = (nm: number, qCircle?: CorridorOptions['qCircle']): CorridorOptions => ({
		halfWidthNM: 15,
		firWideRule: 'fir-cross',
		airspaces: firs(nm),
		lookupAirport: null,
		...(qCircle && { qCircle }),
	});

	it('draws the two as the fixture says', () => {
		expect(entries.map((n) => [n.id, n.coordinates[0]?.type])).toEqual([
			['A0001/26', 'qualifierLine'],
			['A0002/26', 'psn'],
		]);
	});

	it('keeps a FIR-wide NOTAM whose FIR SOFIA’s wider corridor reaches', () => {
		expect(corridorNotamIds(entries, [ROUTE], opts(15.8)).has('A0001/26')).toBe(false);
		expect(corridorNotamIds(entries, [ROUTE], opts(15.8, { widthNM: 16.7 })).has('A0001/26')).toBe(true);
		expect(corridorNotamIds(entries, [ROUTE], opts(18, { widthNM: 16.7 })).has('A0001/26')).toBe(false);
	});

	it('gives a whole-FIR NOTAM drawn by a position the FIR rule', () => {
		expect(corridorNotamIds(entries, [ROUTE], opts(14, { widthNM: 16.7 })).has('A0002/26')).toBe(true);
		expect(corridorNotamIds(entries, [ROUTE], opts(30, { widthNM: 16.7 })).has('A0002/26')).toBe(false);
	});

	it('reads a long leg along its great circle', () => {
		// LEG's top lies 3.7 NM north of 47 N: a FIR edge 18 NM north of the
		// parallel lies 14.3 NM from the leg, inside the 15 NM corridor.
		const leg = [
			{ lat: 47, lon: 0 },
			{ lat: 47, lon: 7.3 },
		];
		const edge = 47 + (18 * NM_TO_METERS) / 111_320;
		const airspaces = [
			firRow('XXXX', [[edge, -1], [edge + 2, -1], [edge + 2, 9], [edge, 9]]),
			firRow('LFFF', [[45, -2], [edge, -2], [edge, 10], [45, 10]]),
		];
		const o: CorridorOptions = { halfWidthNM: 15, firWideRule: 'fir-cross', airspaces, lookupAirport: null };
		expect(corridorNotamIds(entries, [leg], o).has('A0001/26')).toBe(false);
		expect(corridorNotamIds(entries, [leg], { ...o, qCircle: { widthNM: 15 } }).has('A0001/26')).toBe(true);
	});
});

describe("corridorNotamIds and the Q) circle, SOFIA's own selection", () => {
	const opts: CorridorOptions = {
		halfWidthNM: 15,
		firWideRule: 'fir-cross',
		airspaces: null,
		lookupAirport: null,
	};

	/** Drawn at a point 20 NM north of ROUTE (48 N), its Q) circle of
	 *  `radius` NM centred 0.3 degree north, 17.5 NM off the great circle. */
	function drawnAway(radius: number): Notam {
		return {
			id: 'W0001/26',
			icaoCodes: ['LFFF'],
			qCode: 'QWULW',
			isPolygon: false,
			coordinates: [{ lat: 48 + 20 / 60, lon: 1, original: '', type: 'psn' }],
			qualifier: {
				fir: 'LFFF',
				code: 'QWULW',
				traffic: 'V',
				purpose: 'W',
				scope: 'W',
				lower: 0,
				upper: 50,
				lat: 48.3,
				lon: 1,
				radius,
			},
		} as unknown as Notam;
	}

	it('keeps a NOTAM drawn outside the corridor whose Q) circle reaches it', () => {
		const n = drawnAway(5);
		expect(corridorNotamIds([n], [ROUTE], opts).has(n.id)).toBe(false);
		expect(corridorNotamIds([n], [ROUTE], { ...opts, qCircle: { widthNM: 15 } }).has(n.id)).toBe(true);
	});

	it('hides one whose Q) circle stays outside too', () => {
		const n = drawnAway(1);
		expect(corridorNotamIds([n], [ROUTE], { ...opts, qCircle: { widthNM: 15 } }).has(n.id)).toBe(false);
	});

	it('measures the Q) circle on the great circle', () => {
		// 2.5 NM north of the great circle's top over a 7.3 degree leg on
		// 47 N, 6.2 NM north of the parallel: a 2 NM width and a 1 NM radius
		// reach it on the great circle and fall short on the parallel.
		const rad = Math.PI / 180;
		const top = Math.atan(Math.tan(47 * rad) / Math.cos(3.65 * rad)) / rad;
		const n = qlineNotam({ lat: top + 2.5 / 60, lon: 3.65, radius: 1 });
		const leg: LatLon[] = [{ lat: 47, lon: 0 }, { lat: 47, lon: 7.3 }];
		const tight: CorridorOptions = { ...opts, halfWidthNM: 2 };
		expect(corridorNotamIds([n], [leg], tight).has(n.id)).toBe(false);
		expect(corridorNotamIds([n], [leg], { ...tight, qCircle: { widthNM: 2 } }).has(n.id)).toBe(true);
	});

	it('keeps a Q) circle within the radius scanned around a route end', () => {
		// 0.5 degree west of ROUTE's departure (48 N, 0 E): 20.1 NM from the
		// route, which ends there, less its 1 NM radius.
		const n = qlineNotam({ lat: 48, lon: -0.5, radius: 1 });
		const asked = { ...opts, qCircle: { widthNM: 15 } };
		expect(corridorNotamIds([n], [ROUTE], asked).has(n.id)).toBe(false);
		const ring = { ...opts, qCircle: { widthNM: 15, radiusNM: 30, ends: [ROUTE[0]] } };
		expect(corridorNotamIds([n], [ROUTE], ring).has(n.id)).toBe(true);
		const tight = { ...opts, qCircle: { widthNM: 15, radiusNM: 10, ends: [ROUTE[0]] } };
		expect(corridorNotamIds([n], [ROUTE], tight).has(n.id)).toBe(false);
	});

	it('keeps what is filed under an aerodrome the briefing holds whole, wherever it lies', () => {
		const n: Notam = { ...qlineNotam({ lat: 45, lon: 5, radius: 3 }), icaoCodes: ['LFLY'] };
		expect(corridorNotamIds([n], [ROUTE], { ...opts, qCircle: { widthNM: 15 } }).has(n.id)).toBe(false);
		expect(corridorNotamIds([n], [ROUTE], { ...opts, whole: ['lfly'] }).has(n.id)).toBe(true);
	});

	it('leaves a whole-FIR radius to the FIR rule', () => {
		const n = qlineNotam({ radius: FIR_WIDE_RADIUS_NM });
		const firs: CorridorOptions = {
			...opts,
			airspaces: [firRow('LFFF', [[47, 0], [50, 0], [50, 5], [47, 5]])],
			qCircle: { widthNM: 15 },
		};
		expect(corridorNotamIds([n], [[{ lat: 40, lon: 10 }, { lat: 41, lon: 11 }]], firs).has(n.id)).toBe(
			false,
		);
	});
});

describe('the NOTAMs a SOFIA reply held that the drawn shape alone hid', () => {
	// Records as SOFIA sent them on 2026-09-18 and 2026-09-20, to narrow-route
	// requests at width 15 along the aerodrome chains below. Each draws far
	// inside its Q) circle: a GNSS jamming cone drawn as its centre, a crane
	// migration drawn as the aerodrome its axis runs through, a VOR drawn at
	// the VOR with its coverage as the circle.
	const cases: { name: string; record: SofiaNotam; route: LatLon[] }[] = [
		{
			name: 'F1898/26, GNSS jamming around Aurillac, on a chain around Paris',
			record: {
				id: '400000052579051',
				series: 'F',
				number: 1898,
				year: 26,
				type: 'N',
				qLine: { fir: 'LFXX', code23: 'GW', code45: 'AU', traffic: 'IV', purpose: 'NBO', scope: 'E', lower: 0, upper: 400 },
				coordinates: '4515N00214E',
				radius: 247,
				itemA: 'LFBB LFEE LFFF LFRR LFMM',
				startValidity: '2026-09-21T08:30:00Z',
				endValidity: '2026-10-01T19:45:00Z',
				itemE:
					"RISK OF GNSS JAMMING : GPS RECEIVERS DISTURBANCE WI 'AURILLAC \n(15)' AREA\nCONE-SHAPED VOLUME FM SFC TO UNL CENTERED ON PSN 451438N 0021340E\n246NM AT FL400\n195NM AT FL250\n123NM AT FL100\n78NM AT 4000FT\n- GNSS PROBABLY NOT USABLE WI 123NM VOLUME",
			},
			route: [
				{ lat: 48.82194, lon: 2.62278 },
				{ lat: 48.89667, lon: 2.60611 },
				{ lat: 49.00975, lon: 2.54782 },
				{ lat: 48.96953, lon: 2.44149 },
				{ lat: 49.04556, lon: 2.35194 },
				{ lat: 49.165, lon: 2.31167 },
				{ lat: 49.09663, lon: 2.04072 },
				{ lat: 48.99861, lon: 1.94167 },
				{ lat: 48.84278, lon: 1.9075 },
				{ lat: 48.84222, lon: 1.98028 },
			],
		},
		{
			name: 'F1925/26, crane migration through LFSI, on a chain in Lorraine',
			record: {
				id: '400000052627639',
				series: 'F',
				number: 1925,
				year: 26,
				type: 'N',
				qLine: { fir: 'LFFF', code23: 'AF', code45: 'HX', traffic: 'IV', purpose: 'NBO', scope: 'E', lower: 0, upper: 80 },
				coordinates: '4838N00454E',
				radius: 25,
				itemA: 'LFFF',
				startValidity: '2026-09-17T12:34:00Z',
				endValidity: '2026-12-17T12:00:00Z',
				itemE:
					'CRANES MIGRATION:\n- PSN: 4838N00454E (LFSI ARP) \n- ALONG AN NORTH EAST/SOUTH WEST AXIS\n- VERTICAL LIMITS: SFC/6500FT AGL',
			},
			route: [
				{ lat: 48.36167, lon: 5.72028 },
				{ lat: 48.58319, lon: 5.95453 },
				{ lat: 48.6, lon: 6.05639 },
				{ lat: 48.59194, lon: 6.23972 },
				{ lat: 48.69209, lon: 6.22605 },
				{ lat: 48.72361, lon: 6.20639 },
				{ lat: 48.97828, lon: 6.24653 },
				{ lat: 49.02547, lon: 5.87609 },
				{ lat: 49.15197, lon: 5.93128 },
				{ lat: 49.22909, lon: 5.67604 },
			],
		},
		{
			name: 'F0735/26, the BZH VOR/DME, on a chain past Brest',
			record: {
				id: '400000050501608',
				series: 'F',
				number: 735,
				year: 26,
				type: 'N',
				qLine: { fir: 'LFRR', code23: 'NM', code45: 'CS', traffic: 'V', purpose: 'BO', scope: 'AE', lower: 0, upper: 195 },
				coordinates: '4827N00427W',
				radius: 25,
				itemA: 'LFRB',
				startValidity: '2026-04-17T10:00:00Z',
				endValidity: 'PERM',
				itemE: 'VOR/DME BZH MISSING ON 1 000 000 CHART :\nFREQ : 110.650MHZ/CH43Y\nPSN : 482631.4N 0042639.1W.',
			},
			route: [
				{ lat: 46.89056, lon: -2.08861 },
				{ lat: 46.7175, lon: -2.3925 },
				{ lat: 48.46321, lon: -5.06358 },
				{ lat: 44.56695, lon: -0.05725 },
				{ lat: 44.49917, lon: 0.20028 },
				{ lat: 43.63513, lon: 1.36786 },
				{ lat: 43.54906, lon: 1.35726 },
				{ lat: 43.58778, lon: 1.49861 },
				{ lat: 43.61111, lon: 1.72417 },
				{ lat: 43.48028, lon: 1.97889 },
			],
		},
	];
	const opts: CorridorOptions = {
		halfWidthNM: 15,
		firWideRule: 'fir-cross',
		airspaces: null,
		lookupAirport: null,
	};

	it.each(cases)('$name stays', ({ record, route }) => {
		const entries = parseNotams(sofiaNotamToIcaoText(record, 'en'));
		expect(entries.length).toBeGreaterThan(0);
		const id = entries[0].id;
		expect(corridorNotamIds(entries, [route], opts).has(id)).toBe(false);
		expect(corridorNotamIds(entries, [route], { ...opts, qCircle: { widthNM: 15 } }).has(id)).toBe(true);
	});
});
