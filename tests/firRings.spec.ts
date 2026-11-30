/* The FIR rings a briefing reads (route/firRings.ts), read exactly along a
 * corridor's outline and along a view's sides and parallels. Which FIRs it
 * reaches: a national AIP's rings decide where they lie, the worldwide ones
 * beyond them, and a seam in no ring reaches for the rings of both sets
 * within SEAM_REACH_M. Whether the rings at hand cover it: a seam between
 * two publishers' rings forgiven up to GAP_TOLERANCE_M. Synthetic rings pin
 * the geometry. The shipped rings pin what a pilot meets: without pruatlas,
 * as when its read waits for its retry, France with Spain and the UK meet
 * seamlessly, and a corridor reaching Belgium, Switzerland, Germany or
 * Italy reaches a FIR none of them holds; with it, the Milan FIR stays out
 * of a corridor the French rings hold whole, and the seams at the Mont
 * Blanc and the Dutch border reach Italy and Germany. */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { rowToAirspace, type Airspace } from '$lib/data/airspaces';
import type { Publisher } from '$lib/data/publishers';
import { mergeAirspaces } from '$lib/data/airspaceMerge';
import {
	SEAM_REACH_M,
	askableFirRings,
	boxCovered,
	boxFirs,
	corridorFirs,
	corridorsCovered,
	pointsCovered,
	type FirRing,
} from '$lib/route/firRings';
import { MERGE_ORDER } from '$lib/data/publishers';
import { M_PER_DEG } from '$lib/notam/geometry';
import { NM_TO_METERS } from '$lib/notam/units';

const NM = NM_TO_METERS;

/** A ring over [lat0, lat1] x [lon0, lon1], as [lat, lon] pairs. */
function square(lat0: number, lon0: number, lat1: number, lon1: number, ident = 'XXXX', national = true): FirRing {
	return {
		ring: [
			[lat0, lon0],
			[lat0, lon1],
			[lat1, lon1],
			[lat1, lon0],
		],
		bbox: { minLat: lat0, minLon: lon0, maxLat: lat1, maxLon: lon1 },
		ident,
		national,
	};
}

const p = (lat: number, lon: number) => ({ lat, lon });

describe('the outline of a corridor', () => {
	const two = [square(44, 0, 46, 2), square(44, 2, 46, 4)];

	it('is covered across the edge two rings share', () => {
		expect(corridorsCovered([[p(45, 0.5), p(45, 3.5)]], 5 * NM, two)).toBe(true);
	});

	it('is left where a cap reaches past the rings', () => {
		// 5 NM east of 3.95 E at 45 N is 4.07 E.
		expect(corridorsCovered([[p(45, 0.5), p(45, 3.95)]], 5 * NM, two)).toBe(false);
	});

	it('is left where a side runs past the rings', () => {
		expect(corridorsCovered([[p(45.95, 0.5), p(45.95, 3.5)]], 5 * NM, two)).toBe(false);
	});

	it('is read on a corridor shorter than the tolerance', () => {
		expect(corridorsCovered([[p(45, 2), p(45, 2)]], 1 * NM, [])).toBe(false);
		expect(corridorsCovered([[p(45, 2), p(45, 2)]], 1 * NM, two)).toBe(true);
	});

	it('is read past the corridor at a cap, never short of it, however wide', () => {
		// A 100 NM corridor away from a ring edge set across the bearing of a
		// polygon side's middle: a side inside the circle lay 98.1 NM out.
		const w = p(0.5, 10);
		const at = (e: number, n: number) => ({
			lat: w.lat + (n * NM) / M_PER_DEG,
			lon: w.lon + (e * NM) / (M_PER_DEG * Math.cos((w.lat * Math.PI) / 180)),
		});
		const u = [Math.cos(Math.PI / 16), Math.sin(Math.PI / 16)];
		const v = [-u[1], u[0]];
		const ring = (edgeNM: number): FirRing => {
			const corners = [
				[edgeNM, 300],
				[edgeNM, -300],
				[-400, -300],
				[-400, 300],
			].map(([a, b]) => at(a * u[0] + b * v[0], a * u[1] + b * v[1]));
			return {
				ident: 'XXXX',
				national: true,
				ring: corners.map((c) => [c.lat, c.lon] as [number, number]),
				bbox: {
					minLat: Math.min(...corners.map((c) => c.lat)),
					maxLat: Math.max(...corners.map((c) => c.lat)),
					minLon: Math.min(...corners.map((c) => c.lon)),
					maxLon: Math.max(...corners.map((c) => c.lon)),
				},
			};
		};
		const track = [[w, at(-200 * u[0], -200 * u[1])]];
		expect(corridorsCovered(track, 100 * NM, [ring(99)])).toBe(false);
		expect(corridorsCovered(track, 100 * NM, [ring(105)])).toBe(true);
	});

	it('reads the outline of a dense track, its inner lines aside', () => {
		const zigzag = (lat: number) => Array.from({ length: 60 }, (_, i) => p(lat + (i % 2) * 0.01, 0.5 + i * 0.05));
		const ring = [square(44, 0, 46, 4)];
		expect(corridorsCovered([zigzag(45)], 5 * NM, ring)).toBe(true);
		// 5 NM north of 45.95 N is 46.03 N, past the ring.
		expect(corridorsCovered([zigzag(45.94)], 5 * NM, ring)).toBe(false);
	});

	it('forgives a seam up to the tolerance, never a FIR', () => {
		const track = [[p(45, 0.5), p(45, 3.5)]];
		// 0.001 of a degree of longitude at 45 N is 0.04 NM, 0.05 is 2.1 NM.
		expect(corridorsCovered(track, 5 * NM, [square(44, 0, 46, 1.999), square(44, 2, 46, 4)])).toBe(true);
		expect(corridorsCovered(track, 5 * NM, [square(44, 0, 46, 1.95), square(44, 2, 46, 4)])).toBe(false);
	});
});

describe('a view', () => {
	it('is covered inside the rings', () => {
		expect(boxCovered({ minLat: 44.5, minLon: 0.5, maxLat: 45.5, maxLon: 3.5 }, [square(44, 0, 46, 2), square(44, 2, 46, 4)])).toBe(true);
	});

	it('is read when smaller than the tolerance', () => {
		// A phone's map at zoom 17: 0.3 by 0.2 NM.
		const box = { minLat: 45, minLon: 2, maxLat: 45.003, maxLon: 2.004 };
		expect(boxCovered(box, [])).toBe(false);
		expect(boxCovered(box, [square(44, 0, 46, 4)])).toBe(true);
	});

	it('is left around a FIR it holds whole, which its sides never meet', () => {
		// Nine 1-degree squares less the middle one: the view's sides lie in
		// the eight, the middle only a parallel crosses.
		const eight: FirRing[] = [];
		for (let i = 0; i < 3; i++) {
			for (let j = 0; j < 3; j++) {
				if (i !== 1 || j !== 1) {
					eight.push(square(44 + i, j, 45 + i, j + 1));
				}
			}
		}
		expect(boxCovered({ minLat: 44.1, minLon: 0.1, maxLat: 46.9, maxLon: 2.9 }, eight)).toBe(false);
		expect(boxCovered({ minLat: 44.1, minLon: 0.1, maxLat: 44.9, maxLon: 2.9 }, eight)).toBe(true);
	});
});

describe('the aerodromes asked alone', () => {
	it('are covered where each lies in a ring', () => {
		const rings = [square(44, 0, 46, 2)];
		expect(pointsCovered([p(45, 1)], rings)).toBe(true);
		expect(pointsCovered([p(45, 1), p(45, 3)], rings)).toBe(false);
	});
});

describe('the FIRs a corridor reaches', () => {
	// France's ring, and a worldwide neighbour's coarser one reaching 0.1
	// degree into it: 4.2 NM at 45 N.
	const nat = square(44, 0, 46, 2, 'LFFF', true);
	const over = square(44, 1.9, 46, 4, 'EDGG', false);

	it('are the national rings alone where the corridor stays in them', () => {
		// 5 NM east of 1.8 E at 45 N is 1.92 E: the neighbour's ring, France's.
		expect(corridorFirs([[p(45, 0.5), p(45, 1.8)]], 5 * NM, [nat, over])).toEqual(['LFFF']);
	});

	it('take the worldwide ring beyond the national ones', () => {
		expect(corridorFirs([[p(45, 0.5), p(45, 2)]], 5 * NM, [nat, over])).toEqual(['LFFF', 'EDGG']);
	});

	it('reach across a seam for both sides, as far as the seam reach', () => {
		// 2 NM east of 2.05 E is 2.10 E: in the seam, short of the ring at 2.1 E.
		const track = [[p(45, 1.5), p(45, 2.05)]];
		expect(corridorFirs(track, 2 * NM, [nat, square(44, 2.1, 46, 4, 'LSAS', false)])).toEqual(['LFFF', 'LSAS']);
		// A ring 0.5 degree past France, 17 NM past the corridor.
		expect(SEAM_REACH_M).toBeLessThan(17 * NM);
		expect(corridorFirs(track, 2 * NM, [nat, square(44, 2.5, 46, 4, 'LSAS', false)])).toEqual(['LFFF']);
	});

	it('take a ring lying whole inside the corridor, by its first vertex', () => {
		const small = square(45, 3, 45.02, 3.02, 'XXXA', false);
		expect(corridorFirs([[p(45, 2.5), p(45, 3.5)]], 10 * NM, [over, small])).toEqual(['EDGG', 'XXXA']);
		expect(corridorFirs([[p(45, 0.5), p(45, 1.2)]], 10 * NM, [nat, square(45, 1, 45.02, 1.02, 'XXXB', false)])).toEqual(['LFFF']);
	});

	it('come in the rings’ order', () => {
		expect(corridorFirs([[p(45, 0.5), p(45, 2)]], 5 * NM, [over, nat])).toEqual(['EDGG', 'LFFF']);
	});
});

describe('the FIRs a view reaches', () => {
	const nat = square(44, 0, 46, 2, 'LFFF', true);
	const over = square(44, 1.9, 46, 4, 'EDGG', false);

	it('are the national rings alone where the view lies in them', () => {
		expect(boxFirs({ minLat: 44.5, minLon: 0.5, maxLat: 45.5, maxLon: 1.95 }, [nat, over])).toEqual(['LFFF']);
		expect(boxFirs({ minLat: 44.5, minLon: 0.5, maxLat: 45.5, maxLon: 2.5 }, [nat, over])).toEqual(['LFFF', 'EDGG']);
	});

	it('read a view across the antimeridian in its two halves', () => {
		const east = square(40, 170, 50, 180, 'NZZO', false);
		const west = square(40, -180, 50, -170, 'KZAK', false);
		expect(boxFirs({ minLat: 44, minLon: 175, maxLat: 46, maxLon: 185 }, [east, west])).toEqual(['NZZO', 'KZAK']);
	});
});

describe('the rings a fetch can ask', () => {
	it('are the FIR-family rows with an indicator', () => {
		const row = (id: string, category: string): Airspace =>
			({ id, category, type: 'FIR', ring: square(44, 0, 46, 2).ring, bbox: square(44, 0, 46, 2).bbox }) as unknown as Airspace;
		expect(askableFirRings([row('EGTT001', 'fir'), row('LI1B412', 'fir'), row('LFR11', 'restricted')]).length).toBe(1);
	});
});

describe('the shipped national rings, pruatlas left out', () => {
	const shipped = (cc: string): Airspace[] =>
		(JSON.parse(readFileSync(`public/data/${cc}-airspaces.json`, 'utf8')) as { rows: unknown[][] }).rows
			.map((r) => rowToAirspace(r, cc as Publisher))
			.filter((a): a is Airspace => a !== null);
	const rings = askableFirRings(mergeAirspaces(['fr', 'uk', 'es', 'nl', 'ge', 'it'].map(shipped)));
	const AD: Record<string, [number, number]> = {
		LFPG: [49.0097, 2.5479],
		LFMN: [43.6584, 7.2159],
		LFPN: [48.7519, 2.1061],
		EGLL: [51.4706, -0.4619],
		LFBO: [43.6293, 1.3638],
		LEBL: [41.2971, 2.0785],
		LFST: [48.538, 7.628],
		EDDS: [48.69, 9.22],
		LFQQ: [50.5633, 3.0869],
		EBBR: [50.9014, 4.4844],
	};
	const track = (route: string) => [route.split(' ').map((id) => p(AD[id][0], AD[id][1]))];

	it('cover a route within France, and across into Spain and the UK', () => {
		expect(corridorsCovered(track('LFPG LFMN'), 5 * NM, rings)).toBe(true);
		expect(corridorsCovered(track('LFPN EGLL'), 15 * NM, rings)).toBe(true);
		expect(corridorsCovered(track('LFBO LEBL'), 15 * NM, rings)).toBe(true);
	});

	it('leave a corridor reaching the Milan FIR, Germany or Belgium', () => {
		// From 12 NM wide, Paris to Nice leaves the French rings in the Alps
		// near 44.4 N 7.0 E, where the Milan FIR begins, and Italy's own
		// rings carry no indicator.
		expect(corridorsCovered(track('LFPG LFMN'), 15 * NM, rings)).toBe(false);
		expect(corridorsCovered(track('LFST EDDS'), 15 * NM, rings)).toBe(false);
		expect(corridorsCovered(track('LFQQ EBBR'), 15 * NM, rings)).toBe(false);
	});

	it('cover a view over central France, and leave one reaching Switzerland', () => {
		expect(boxCovered({ minLat: 46, minLon: 1, maxLat: 48, maxLon: 3 }, rings)).toBe(true);
		expect(boxCovered({ minLat: 45.8, minLon: 5.5, maxLat: 46.8, maxLon: 7.5 }, rings)).toBe(false);
	});
});

describe('the shipped rings with pruatlas, merged as the app merges them', () => {
	const shipped = (file: string, source: Publisher): Airspace[] => {
		let text: string;
		try {
			text = readFileSync(`public/data/${file}`, 'utf8');
		} catch {
			return [];
		}
		return (JSON.parse(text) as { rows: unknown[][] }).rows
			.map((r) => rowToAirspace(r, source))
			.filter((a): a is Airspace => a !== null);
	};
	const rings = askableFirRings(
		mergeAirspaces([
			...MERGE_ORDER.airspaces.map((cc) => shipped(`${cc}-airspaces.json`, cc)),
			shipped('pruatlas-firs.json', 'pruatlas'),
			shipped('faa-airspaces.json', 'faa'),
		]),
	);
	const reach = (pts: [number, number][], nm: number) => corridorFirs([pts.map(([lat, lon]) => p(lat, lon))], nm * NM, rings);

	it('leave the Milan FIR out where the French rings hold the corridor', () => {
		// In the Haute-Maurienne, 4 NM inside the French rings, which
		// pruatlas's Milan FIR overlaps; at 6 NM the corridor reaches Italy.
		const maurienne: [number, number][] = [
			[45.285, 7.015],
			[45.295, 7.025],
		];
		expect(reach(maurienne, 2)).not.toContain('LIMM');
		expect(reach(maurienne, 6)).toContain('LIMM');
	});

	it('reach the Milan FIR across the Mont Blanc seam', () => {
		// From Chamonix towards the Aiguille de Bionnassay: past the French
		// rings, 4.7 NM short of pruatlas's Milan FIR.
		expect(reach([[45.9, 6.85], [45.85, 6.83]], 1)).toEqual(expect.arrayContaining(['LFMM', 'LIMM']));
	});

	it('reach the Bremen FIR across the Dutch seam', () => {
		// Hardenberg, at the Dutch rings' edge, 13.6 NM short of EDWW's.
		expect(reach([[52.575, 6.619], [52.538, 6.694]], 1)).toEqual(expect.arrayContaining(['EHAA', 'EDWW']));
	});

	it('reach the Gander FIR over Labrador', () => {
		expect(reach([[53.32, -60.42], [53.5, -60]], 15)).toContain('CZQX');
	});
});
