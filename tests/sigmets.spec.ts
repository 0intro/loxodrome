/* SIGMET normalisation (src/lib/weather/sigmet.ts) against live-recorded
 * AWC records (2026-07-05 and 2026-11-28, public-domain data, verbatim):
 * the two feed shapes, a multi-area record's rings, the FL x 100 feet
 * convention, epoch-second validity, the hazard-family styling totality,
 * and the filter predicates. Then the session cache
 * (src/lib/state/sigmets.svelte.ts) over a stubbed AWC client: the map
 * layer on from the start, the rings it draws, and what a failed feed, a
 * failed refresh and a closed gate keep. */

import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from './helpers/storage';
import { en } from '$lib/i18n/en';
import { fr } from '$lib/i18n/fr';
import type { AwcAirsigmet, AwcIsigmet } from '$lib/weather/awc';
import {
	HAZARD_STYLES,
	fmtSigmetLevels,
	fromAirsigmet,
	fromIsigmet,
	ringAreaDeg2,
	sigmetActiveDuring,
	sigmetInBand,
	sigmetLabel,
	uniqueSigmetIds,
	type Sigmet,
	type SigmetHazard,
} from '$lib/weather/sigmet';

vi.mock('$lib/weather/awc', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/weather/awc')>()),
	fetchIsigmets: vi.fn(),
	fetchAirsigmets: vi.fn(),
}));

/** Recorded from /api/data/isigmet (Johannesburg FIR, SEV TURB). */
const INTL: AwcIsigmet = {
	icaoId: 'FAOR',
	firId: 'FAJA',
	firName: 'FAJA JOHANNESBURG',
	seriesId: 'A01',
	hazard: 'TURB',
	qualifier: 'SEV',
	base: 24000,
	top: 30000,
	geom: 'AREA',
	coords: [
		{ lon: 26.867, lat: -24.117 },
		{ lon: 32.017, lat: -24.75 },
		{ lon: 32.05, lat: -25.033 },
		{ lon: 26.867, lat: -24.117 },
	],
	dir: null,
	spd: null,
	validTimeFrom: 1783203120,
	validTimeTo: 1783216800,
	rawSigmet:
		'WSZA21 FAOR 042212\nFAJA SIGMET A01 VALID 042212/050200 FAOR-\nFAJA JOHANNESBURG FIR SEV TURB FCST WI\nS2407 E02652 - S2445 E03201 FL240/300=',
};

/** Recorded from /api/data/isigmet on 2026-11-28 (Rostov-na-Donu FIR, SEV
 *  ICE): a multi-area bulletin served as ONE record, a ring per area. */
const URRV: AwcIsigmet = {
	icaoId: 'RURD',
	firId: 'URRV',
	firName: 'URRV ROSTOV-NA-DONU',
	seriesId: '7',
	hazard: 'ICE',
	qualifier: 'SEV',
	base: null,
	top: null,
	geom: 'AREAS',
	coords: [
		[
			{ lon: 48.558, lat: 46.568 },
			{ lon: 48.54, lat: 46.57 },
			{ lon: 48.46, lat: 46.66 },
			{ lon: 48.492, lat: 46.69 },
			{ lon: 37.317, lat: 46.483 },
			{ lon: 37.31, lat: 46.471 },
			{ lon: 36.558, lat: 45.176 },
			{ lon: 36.574, lat: 45.115 },
			{ lon: 38.983, lat: 44 },
			{ lon: 48.558, lat: 46.568 },
		],
		[
			{ lon: 48.733, lat: 46.694 },
			{ lon: 48.74, lat: 46.69 },
			{ lon: 48.855, lat: 46.696 },
			{ lon: 48.733, lat: 46.694 },
		],
	],
	dir: null,
	spd: null,
	validTimeFrom: 1795897800,
	validTimeTo: 1795912200,
	rawSigmet:
		'WSRS31 RURD 282022\nURRV SIGMET 7 VALID 282030/290030 URRR-\nURRV ROSTOV-NA-DONU FIR SEV ICE (FZRA) FCST S OF LINE N4642 E04903 -\nN4629 E03719 AND N OF LINE N4508 E03632 - N4400 E03859 - N4357\nE04620 - N4505 E04930 SFC/FL200 STNR NC=',
};

/** Recorded from /api/data/isigmet on 2026-11-28 (Central American FIR, VA
 *  FUEGO): the bulletin states its observed cloud as a closed polygon, and
 *  AWC decoded it to that polygon's first vertex. */
const FUEGO: AwcIsigmet = {
	icaoId: 'MHTG',
	firId: 'MHTG',
	firName: 'MHCC CENTRAL AMERICAN',
	seriesId: '4',
	hazard: 'VA',
	qualifier: 'FUEGO',
	base: 0,
	top: 14000,
	geom: 'AREA',
	coords: [{ lon: -90.817, lat: 14.867 }],
	dir: null,
	spd: null,
	validTimeFrom: 1795897200,
	validTimeTo: 1795918800,
	rawSigmet:
		'WVHO31 MHTG 282020\nMHTG SIGMET 4 VALID 282020/290220 MHTG-\nMHCC CENTRAL AMERICAN FIR VA FUEGO PSN N1428 W09052\nVA CLD OBS AT 1930Z SFC/FL140 N1452 W09049 -N1427 W09051\n-N1427 W09055 -N1452 W09100 -N1452 W09049 MOV N 5KT \nFCST 0130Z VA CLD SFC/FL140 N1455 W09056\n-N1428 W09051 -N1427 W09055 -N1452 W09107 -N1455 W09056=',
};

/** Recorded from /api/data/isigmet on 2026-11-28 (Fukuoka FIR, SEV TURB):
 *  a point observation, the vertex's halves run together. */
const RJJJ: AwcIsigmet = {
	icaoId: 'RJTD',
	firId: 'RJJJ',
	firName: 'RJJJ FUKUOKA',
	seriesId: 'T01',
	hazard: 'TURB',
	qualifier: 'SEV',
	base: 35000,
	top: 36000,
	geom: 'AREA',
	coords: [{ lon: 156.383, lat: 41.783 }],
	dir: 'ENE' as unknown as number,
	spd: '30' as unknown as number,
	validTimeFrom: 1795905660,
	validTimeTo: 1795912860,
	rawSigmet:
		'WSJP31 RJTD 282241\nRJJJ SIGMET T01 VALID 282241/290041 RJTD-\nRJJJ FUKUOKA FIR SEV TURB OBS AT 2148Z N4147E15623 FL350/360 MOV ENE\n30KT NC=',
};

/** Recorded from /api/data/airsigmet (convective SIGMET 13W, tops-only). */
const US: AwcAirsigmet = {
	icaoId: 'KKCI',
	seriesId: '13W',
	airSigmetType: 'SIGMET',
	hazard: 'CONVECTIVE',
	severity: 5,
	altitudeLow1: null,
	altitudeLow2: null,
	altitudeHi1: 41000,
	altitudeHi2: 41000,
	movementDir: null,
	movementSpd: null,
	coords: [
		{ lat: 32.522, lon: -105.444 },
		{ lat: 30.491, lon: -103.411 },
		{ lat: 31.0, lon: -104.5 },
	],
	validTimeFrom: 1783205700,
	validTimeTo: 1783212900,
	rawAirSigmet: 'WSUS33 KKCI 042255\nSIGW\nCONVECTIVE SIGMET 13W\nAREA TS MOV LTL. TOPS TO FL410.',
};

describe('fromIsigmet', () => {
	const s = fromIsigmet(INTL);

	it('normalises the international record', () => {
		expect(s.id).toBe('FAOR|A01|1783203120|-24.117,26.867,4');
		expect(s.source).toBe('intl');
		expect(s.fir).toBe('FAJA');
		expect(s.hazard).toBe('TURB');
		expect(s.qualifier).toBe('SEV');
		expect(s.baseFt).toBe(24000);
		expect(s.topFt).toBe(30000);
		expect(s.validFromMs).toBe(1783203120_000);
		expect(s.validToMs).toBe(1783216800_000);
		expect(s.rings).toHaveLength(1);
		expect(s.rings[0]).toHaveLength(4);
		expect(s.rings[0][0]).toEqual([-24.117, 26.867]);
		expect(s.raw).toContain('SEV TURB');
		expect(s.ringsFromBulletin).toBe(false);
	});

	it('labels with qualifier, hazard and FL levels', () => {
		expect(sigmetLabel(s, en.weather.sigmet)).toBe('SEV TURB FL240-FL300');
	});

	it('prints levels as the bulletin states them: SFC, feet, flight levels', () => {
		const at = (base: number | null, top: number | null, rawSigmet: string) =>
			sigmetLabel(fromIsigmet({ ...INTL, base, top, rawSigmet }), en.weather.sigmet);
		// AWC serves the surface as 0 (32 of 140 records on 2026-11-28).
		expect(at(0, 15000, 'URRV SIGMET 7 ... SEV ICE FCST ... SFC/FL150 STNR NC=')).toBe('SEV TURB SFC-FL150');
		// Feet where the bulletin writes feet (ENOR and YBBB that day).
		expect(at(0, 3000, 'ENOR SIGMET F01 ... SEV ICE FCST WI N6500 E00700 - N6600 E00900 - N6400 E01000 - N6500 E00700 SFC/3000FT STNR NC=')).toBe('SEV TURB SFC-3000FT');
		expect(at(5000, 22000, 'YBBB SIGMET A10 ... SEV TURB FCST WI S2500 E14500 - S2700 E14800 - S2600 E15000 5000FT/FL220 STNR NC=')).toBe('SEV TURB 5000FT-FL220');
		expect(at(null, 3000, 'TOP 3000FT')).toBe('SEV TURB below 3000FT');
		// A figure only the flight level shares stays a flight level.
		expect(at(3000, 13000, 'FL030/130 13000FTX')).toBe('SEV TURB FL030-FL130');
	});

	it('keeps a FIR-wide advisory (no coords) with an empty ring list', () => {
		const wide = fromIsigmet({ ...INTL, coords: null });
		expect(wide.rings).toEqual([]);
		expect(wide.id).toBe('FAOR|A01|1783203120|fir');
		const short = fromIsigmet({ ...INTL, coords: [{ lat: 0, lon: 0 }] });
		expect(short.rings).toEqual([]);
	});

	it('gives the areas of one AREAS bulletin distinct, stable ids', () => {
		// AWC has served a multi-area bulletin as several records sharing
		// office, series and validity (2026-07-05). The each-key and the
		// selection need per-record ids that survive a refetch.
		const a = fromIsigmet(INTL);
		const b = fromIsigmet({
			...INTL,
			coords: [
				{ lat: -30, lon: 20 },
				{ lat: -31, lon: 21 },
				{ lat: -32, lon: 20 },
			],
		});
		expect(a.id).not.toBe(b.id);
		expect(fromIsigmet(INTL).id).toBe(a.id);
	});

	it('reads each area of a multi-area record as a ring (live URRV)', () => {
		const s = fromIsigmet(URRV);
		expect(s.rings.map((r) => r.length)).toEqual([10, 4]);
		expect(s.rings[1][0]).toEqual([46.694, 48.733]);
		expect(s.id).toBe('RURD|7|1795897800|46.568,48.558,10');
		expect(fromIsigmet(URRV).id).toBe(s.id);
	});

	it('drops an area under three vertices and keeps the others', () => {
		const areas = URRV.coords as { lat: number; lon: number }[][];
		const s = fromIsigmet({
			...URRV,
			coords: [[areas[0][0], areas[0][1]], areas[1]],
		});
		expect(s.rings.map((r) => r.length)).toEqual([4]);
	});

	it('reads every polygon a bulletin states where AWC kept one vertex (live MHTG)', () => {
		const s = fromIsigmet(FUEGO);
		const deg = (r: [number, number][]) => r.map(([lat, lon]) => [+lat.toFixed(4), +lon.toFixed(4)]);
		expect(s.rings.map(deg)).toEqual([
			// VA CLD OBS AT 1930Z: N1452 W09049 -N1427 W09051 -N1427 W09055
			// -N1452 W09100 -N1452 W09049, the cloud AWC began.
			[
				[14.8667, -90.8167],
				[14.45, -90.85],
				[14.45, -90.9167],
				[14.8667, -91],
				[14.8667, -90.8167],
			],
			// FCST 0130Z VA CLD: N1455 W09056 -N1428 W09051 -N1427 W09055
			// -N1452 W09107 -N1455 W09056, which AWC serves as a record of
			// its own (series 4F) when it reads a bulletin whole.
			[
				[14.9167, -90.9333],
				[14.4667, -90.85],
				[14.45, -90.9167],
				[14.8667, -91.1167],
				[14.9167, -90.9333],
			],
		]);
		expect(s.id).toBe(`MHTG|4|1795897200|${s.rings[0][0][0]},${s.rings[0][0][1]},5`);
		expect(s.ringsFromBulletin).toBe(true);
		// Decoded to a vertex of the forecast cloud, that cloud comes first.
		const fcst = fromIsigmet({ ...FUEGO, coords: [{ lat: 14.917, lon: -90.933 }] });
		expect(fcst.rings.map(deg).map((r) => r[0])).toEqual([[14.9167, -90.9333], [14.8667, -90.8167]]);
	});

	it('keeps a point observation on its FIR (live RJJJ)', () => {
		const s = fromIsigmet(RJJJ);
		expect(s.rings).toEqual([]);
		expect(s.id).toBe('RJTD|T01|1795905660|fir');
		expect([s.dirDeg, s.spdKt]).toEqual([null, null]);
		expect(s.ringsFromBulletin).toBe(false);
	});

	it('says in the panel which areas it read from the bulletin', async () => {
		const { render } = await import('svelte/server');
		const SigmetDetail = (await import('$lib/components/detail/SigmetDetail.svelte')).default;
		const note = 'The map draws the areas this bulletin states';
		expect(render(SigmetDetail, { props: { sigmet: fromIsigmet(FUEGO) } }).body).toContain(note);
		expect(render(SigmetDetail, { props: { sigmet: fromIsigmet(INTL) } }).body).not.toContain(note);
		const wide = render(SigmetDetail, { props: { sigmet: fromIsigmet(RJJJ) } }).body;
		expect(wide).not.toContain(note);
		expect(wide).toContain('carries no boundary of its own');
	});

	it('reads a stated polygon only where one starts on the decoded vertex', () => {
		const at = (lat: number, lon: number, rawSigmet: string) =>
			fromIsigmet({ ...INTL, coords: [{ lat, lon }], rawSigmet }).rings;
		// The template's example, its dashes as the regulation prints them.
		const example = 'YUCC SIGMET 2 VALID 101200/101600 YUDO- YUCC AMSWELL FIR VA CLD OBS AT 1100Z WI N20 W090 – N05 W090 – N10 W100 – N20 W100 – N20 W090 SFC/FL350=';
		expect(at(20, -90, example)).toEqual([[[20, -90], [5, -90], [10, -100], [20, -100], [20, -90]]]);
		// AWC's vertex is not where the polygon starts.
		expect(at(21, -90, example)).toEqual([]);
		// WI makes a polygon of a chain its text leaves open (SCEZ and FMMM
		// on 2026-11-28), closed here on its first vertex.
		expect(at(20, -90, 'WI N20 W090 - N05 W090 - N10 W100 TOP FL350=')).toEqual([[[20, -90], [5, -90], [10, -100], [20, -90]]]);
		// A line never closes, and WI introduces none.
		expect(at(46.7, 49.05, 'URRV SIGMET 7 VALID 282030/290030 URRR- FCST S OF LINE N4642 E04903 - N4629 E03719 - N4500 E03800 SFC/FL200=')).toEqual([]);
		// Back on the first vertex after one other.
		expect(at(20, -90, 'WI N20 W090 - N05 W090 - N20 W090=')).toEqual([]);
		// Minutes past 59 make no vertex, which breaks the chain.
		expect(at(20, -90, 'N20 W090 - N0580 W090 - N10 W100 - N20 W090=')).toEqual([]);
		// Words between two vertices break it too.
		expect(at(20, -90, 'N20 W090 - N05 W090 - N10 W100 TOP FL350 N20 W090=')).toEqual([]);
		// The halves of a vertex run together, as RJJJ writes them.
		expect(at(20, -90, 'N20W090 - N05W090 - N10W100 - N20W090=')).toEqual([[[20, -90], [5, -90], [10, -100], [20, -90]]]);
	});

	it('keeps AWC\'s own ring wherever it decoded one', () => {
		// AWC clips a stated polygon to the FIR (SBAZ, 2026-11-28), so its ring
		// differs from the bulletin's, and it stands.
		const clipped = [
			{ lat: 20, lon: -90 },
			{ lat: 5, lon: -90 },
			{ lat: 12, lon: -96 },
		];
		const s = fromIsigmet({ ...INTL, coords: clipped, rawSigmet: 'WI N20 W090 - N05 W090 - N10 W100 - N20 W090=' });
		expect(s.rings).toEqual([[[20, -90], [5, -90], [12, -96]]]);
	});

	it('reads a record of another shape as missing fields', () => {
		// The feed is a trust boundary: whatever a field holds, the record
		// normalises, its unreadable fields missing.
		const odd = { ...FUEGO, coords: {}, rawSigmet: 5, firId: 7, firName: [], hazard: 3, qualifier: {} } as unknown as AwcIsigmet;
		const s = fromIsigmet(odd);
		expect([s.rings, s.fir, s.firName, s.hazard, s.hazardRaw, s.qualifier, s.raw]).toEqual([[], null, null, 'OTHER', 'SIGMET', null, '']);
		for (const coords of ['', 0, 'N1452 W09049']) {
			expect(fromIsigmet({ ...FUEGO, coords } as unknown as AwcIsigmet).rings, String(coords)).toEqual([]);
		}
		const us = fromAirsigmet({ ...US, hazard: 9, rawAirSigmet: null, coords: 'x' } as unknown as AwcAirsigmet);
		expect([us.rings, us.hazard, us.raw]).toEqual([[], 'OTHER', '']);
	});

	it('uniquifies ids the ring suffix cannot separate (live WIII collision)', () => {
		// 2026-07-05: two records shared office, series, validity AND the
		// ring's first vertex + size (differing only mid-ring), so the
		// suffix collided and the duplicate key crashed the Weather tab's
		// keyed each. The merge pass must yield unique ids whatever AWC
		// emits, leaving already-distinct ids untouched.
		const a = fromIsigmet(INTL);
		const twin = fromIsigmet({
			...INTL,
			coords: (INTL.coords as { lat: number; lon: number }[]).map((c, i) => (i === 1 ? { lat: c.lat + 1, lon: c.lon } : c)),
		});
		const other = fromIsigmet({ ...INTL, seriesId: 'A02' });
		expect(twin.id).toBe(a.id);
		const out = uniqueSigmetIds([a, twin, other]);
		expect(out.map((s) => s.id)).toEqual([a.id, `${a.id}#2`, other.id]);
		expect(new Set(out.map((s) => s.id)).size).toBe(3);
	});

	it('nulls non-numeric movement and altitude values (live "STNR" dirs)', () => {
		const stnr = fromIsigmet({
			...INTL,
			dir: 'STNR' as unknown as number,
			spd: 0,
			base: 'SFC' as unknown as number,
		});
		expect(stnr.dirDeg).toBeNull();
		expect(stnr.spdKt).toBe(0);
		expect(stnr.baseFt).toBeNull();
	});

	it('drops non-finite vertices instead of crashing the draw', () => {
		const dirty = fromIsigmet({
			...INTL,
			coords: [
				{ lat: -24, lon: 26 },
				{ lat: Number.NaN, lon: 30 },
				{ lat: -25, lon: 27 },
				{ lat: -26, lon: 26 },
			],
		});
		expect(dirty.rings[0]).toHaveLength(3);
		const allBad = fromIsigmet({
			...INTL,
			coords: [
				{ lat: Number.NaN, lon: 26 },
				{ lat: -25, lon: Number.NaN },
			],
		});
		expect(allBad.rings).toEqual([]);
	});
});

describe('fromAirsigmet', () => {
	const s = fromAirsigmet(US);

	it('normalises the US record, CONVECTIVE joining the TS family', () => {
		expect(s.id).toBe('KKCI|13W|1783205700|32.522,-105.444,3');
		expect(s.source).toBe('us');
		expect(s.fir).toBeNull();
		expect(s.hazard).toBe('TS');
		expect(s.hazardRaw).toBe('CONVECTIVE');
		expect(s.baseFt).toBeNull();
		expect(s.topFt).toBe(41000);
	});

	it('labels a tops-only advisory as below its top', () => {
		expect(fmtSigmetLevels(s, en.weather.sigmet)).toBe('below FL410');
		expect(sigmetLabel(s, en.weather.sigmet)).toBe('CONVECTIVE below FL410');
	});
});

describe('hazard styling', () => {
	it('styles every family and never drops an unknown hazard', () => {
		const known: SigmetHazard[] = ['TS', 'TURB', 'ICE', 'MTW', 'VA', 'TC', 'OTHER'];
		for (const h of known) {
			expect(HAZARD_STYLES[h].color).toMatch(/^#[0-9A-F]{6}$/i);
			expect(HAZARD_STYLES[h].label.length).toBeGreaterThan(0);
		}
		const odd = fromIsigmet({ ...INTL, hazard: 'DS' });
		expect(odd.hazard).toBe('OTHER');
		expect(odd.hazardRaw).toBe('DS');
		expect(HAZARD_STYLES[odd.hazard].color).toBe('#546E7A');
	});

	it('puts a volcano qualifier after the VA hazard word', () => {
		const va = fromIsigmet({ ...INTL, hazard: 'VA', qualifier: 'SEMERU', base: null, top: 48000 });
		expect(sigmetLabel(va, en.weather.sigmet)).toBe('VA SEMERU below FL480');
		expect(sigmetLabel(va, fr.weather.sigmet)).toBe('VA SEMERU sous le FL480');
	});
});

describe('filter predicates', () => {
	const s = fromIsigmet(INTL);

	it('overlaps validity windows inclusively', () => {
		expect(sigmetActiveDuring(s, s.validFromMs - 1000, s.validFromMs)).toBe(true);
		expect(sigmetActiveDuring(s, s.validToMs, Infinity)).toBe(true);
		expect(sigmetActiveDuring(s, s.validToMs + 1, Infinity)).toBe(false);
		expect(sigmetActiveDuring(s, 0, s.validFromMs - 1)).toBe(false);
	});

	it('overlaps the altitude band conservatively at missing endpoints', () => {
		expect(sigmetInBand(s, null)).toBe(true);
		expect(sigmetInBand(s, { floor: 0, ceiling: 23_999 })).toBe(false);
		expect(sigmetInBand(s, { floor: 25_000, ceiling: 26_000 })).toBe(true);
		const us = fromAirsigmet(US);
		// Base null reaches the surface; top null is unbounded.
		expect(sigmetInBand(us, { floor: 0, ceiling: 500 })).toBe(true);
		expect(sigmetInBand(fromIsigmet({ ...INTL, top: null }), { floor: 60_000, ceiling: 99_000 })).toBe(true);
	});
});

describe('ringAreaDeg2', () => {
	it('orders rings by area for the smallest-wins hit-test', () => {
		const small: [number, number][] = [[0, 0], [0, 1], [1, 1], [1, 0]];
		const big: [number, number][] = [[0, 0], [0, 3], [3, 3], [3, 0]];
		expect(ringAreaDeg2(small)).toBeCloseTo(1, 6);
		expect(ringAreaDeg2(big)).toBeGreaterThan(ringAreaDeg2(small));
	});
});

describe('the session cache', () => {
	const TTL_MS = 5 * 60_000;
	const nowS = Math.floor(Date.now() / 1000);
	/** In force from an hour ago to three hours on, and from 4 000 to 12 000
	 *  ft, so the Now window and the default level band both list it. */
	const LFFF: AwcIsigmet = {
		...INTL,
		icaoId: 'LFPW',
		firId: 'LFFF',
		firName: 'LFFF PARIS',
		hazard: 'ICE',
		base: 4000,
		top: 12000,
		coords: [
			{ lat: 48, lon: 2 },
			{ lat: 49, lon: 3 },
			{ lat: 48, lon: 4 },
			{ lat: 48, lon: 2 },
		],
		validTimeFrom: nowS - 3600,
		validTimeTo: nowS + 3 * 3600,
	};
	const KKCI: AwcAirsigmet = { ...US, validTimeFrom: nowS - 3600, validTimeTo: nowS + 3600 };

	beforeEach(() => {
		vi.resetModules();
		vi.stubGlobal('localStorage', memoryStorage());
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	/** The module with the Weather tab as the one gate: the cases close it
	 *  and open it again, which the map layer, on from the start, would
	 *  hold open. */
	async function load() {
		const awc = await import('$lib/weather/awc');
		const m = await import('$lib/state/sigmets.svelte');
		m.sigmets.showOnMap = false;
		m.sigmets.tabOpen = true;
		return { ...m, intl: vi.mocked(awc.fetchIsigmets), us: vi.mocked(awc.fetchAirsigmets) };
	}

	/** The cache's promise chain has run to its end. */
	const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
	const firs = (list: Sigmet[]): (string | null)[] => list.map((s) => s.fir ?? s.source);

	it('says on the map since when a failed feed holds the advisories it draws', async () => {
		const m = await load();
		m.sigmets.showOnMap = true;
		const europe = { minLon: -5, maxLon: 10 };
		const atlantic = { minLon: -60, maxLon: -20 };
		// Before an attempt settles the layer is loading, not failing.
		expect(m.sigmetMapOutage(europe)).toBeNull();
		m.intl.mockResolvedValue([LFFF]);
		m.us.mockResolvedValue([KKCI]);
		m.ensureSigmets();
		await settle();
		const first = m.sigmets.fetchedAtMs;
		expect(m.sigmetMapOutage(europe)).toBeNull();

		// The US feed fails: a view of Europe needs only the other.
		m.us.mockRejectedValue(new Error('weather fetch failed: 503'));
		const t2 = Date.now();
		m.ensureSigmets(Date.now() + TTL_MS);
		await settle();
		expect(m.sigmetMapOutage(europe)).toBeNull();
		// A view west of 30 W needs both, and names the one that failed.
		expect(m.sigmetMapOutage(atlantic)).toEqual({ sinceMs: first, feed: 'us' });

		// Both fail: since each view's feeds last answered, the oldest.
		m.intl.mockRejectedValue(new Error('Failed to fetch'));
		m.ensureSigmets(Date.now() + TTL_MS);
		await settle();
		const europeDown = m.sigmetMapOutage(europe);
		expect(europeDown?.sinceMs).toBeGreaterThanOrEqual(t2);
		expect(europeDown?.feed).toBeNull();
		expect(m.sigmetMapOutage(atlantic)).toEqual({ sinceMs: first, feed: null });

		// The outage stands through a retry, in flight and once settled.
		m.refreshSigmets();
		m.ensureSigmets();
		expect(m.sigmetMapOutage(atlantic)).toEqual({ sinceMs: first, feed: null });
		await settle();
		expect(m.intl).toHaveBeenCalledTimes(4);
		expect(m.sigmetMapOutage(atlantic)).toEqual({ sinceMs: first, feed: null });

		// The layer off, or live weather off, the map says nothing.
		m.setShowSigmetsOnMap(false);
		expect(m.sigmetMapOutage(europe)).toBeNull();
		m.setShowSigmetsOnMap(true);
		const { display } = await import('$lib/state/display.svelte');
		display.liveWeather = false;
		expect(m.sigmetMapOutage(europe)).toBeNull();
	});

	it('names a feed that never answered unavailable, on the map in the danger ink', async () => {
		const m = await load();
		m.sigmets.showOnMap = true;
		m.intl.mockRejectedValue(new Error('Failed to fetch'));
		m.us.mockResolvedValue([KKCI]);
		m.ensureSigmets();
		await settle();
		expect(m.sigmetMapOutage(null)).toEqual({ sinceMs: 0, feed: null });
		const { render } = await import('svelte/server');
		const SigmetOutage = (await import('$lib/components/SigmetOutage.svelte')).default;
		// The map with the Weather tab closed: the readout, and the same
		// words in the live region.
		m.sigmets.tabOpen = false;
		const { body } = render(SigmetOutage);
		expect(body).toMatch(/class="sigmet-outage map-readout no-print[^"]*" aria-hidden="true"/);
		expect(body.match(/SIGMETs unavailable/g)).toHaveLength(2);
		expect(body).toContain('aria-live="polite"');
		const source = readFileSync(new URL('../src/lib/components/SigmetOutage.svelte', import.meta.url), 'utf8');
		expect(source).toMatch(/\.sigmet-outage \{[^}]*color: var\(--danger\);/);
		// With the tab up, its own line announces it: the region holds still.
		m.sigmets.tabOpen = true;
		expect(render(SigmetOutage).body.match(/SIGMETs unavailable/g)).toHaveLength(1);
		m.sigmets.tabOpen = false;

		// The feed answers again: the readout goes, and the region says so
		// for that attempt.
		m.intl.mockResolvedValue([LFFF]);
		m.ensureSigmets(Date.now() + TTL_MS);
		await settle();
		expect(m.sigmetMapOutage(null)).toBeNull();
		const back = render(SigmetOutage).body;
		expect(back).not.toContain('sigmet-outage');
		expect(back).toContain('>SIGMETs refreshed<');
		m.ensureSigmets(Date.now() + TTL_MS);
		await settle();
		expect(render(SigmetOutage).body).not.toContain('SIGMETs refreshed');
	});

	it('names on the map the one feed a view west of 30 W lacks', async () => {
		const m = await load();
		m.sigmets.showOnMap = true;
		m.intl.mockResolvedValue([LFFF]);
		m.us.mockRejectedValue(new Error('weather fetch failed: 503'));
		m.ensureSigmets();
		await settle();
		const { coverage } = await import('$lib/state/coverage.svelte');
		const { render } = await import('svelte/server');
		const SigmetOutage = (await import('$lib/components/SigmetOutage.svelte')).default;
		coverage.viewport = { minLat: 10, minLon: -60, maxLat: 50, maxLon: -20 };
		expect(render(SigmetOutage).body).toContain('US SIGMETs unavailable');
		// Over Europe the map draws nothing the US feed holds.
		coverage.viewport = { minLat: 40, minLon: -5, maxLat: 50, maxLon: 10 };
		expect(render(SigmetOutage).body).not.toContain('sigmet-outage');
	});

	it('dates in French a refresh the day has moved past', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		try {
			vi.setSystemTime(Date.UTC(2026, 10, 28, 23, 45));
			const m = await load();
			m.sigmets.showOnMap = true;
			m.intl.mockResolvedValue([]);
			m.us.mockResolvedValue([]);
			m.ensureSigmets();
			await settle();
			m.intl.mockRejectedValue(new Error('Failed to fetch'));
			m.ensureSigmets(Date.now() + TTL_MS);
			await settle();
			const { i18n } = await import('$lib/state/i18n.svelte');
			i18n.locale = 'fr';
			const { render } = await import('svelte/server');
			const SigmetOutage = (await import('$lib/components/SigmetOutage.svelte')).default;
			expect(render(SigmetOutage).body).toContain('SIGMET non actualisés depuis 23:45Z');
			vi.setSystemTime(Date.UTC(2026, 10, 29, 0, 10));
			expect(render(SigmetOutage).body).toContain('SIGMET non actualisés depuis le 2026-11-28 23:45Z');
		} finally {
			vi.useRealTimers();
		}
	});

	it('fails the feed a record it cannot read came in, keeping its last answer', async () => {
		const m = await load();
		m.intl.mockResolvedValue([LFFF]);
		m.us.mockResolvedValue([KKCI]);
		m.ensureSigmets();
		await settle();
		const unreadable = Object.defineProperty({ ...LFFF }, 'coords', {
			get() {
				throw new TypeError('coords unreadable');
			},
		});
		m.intl.mockResolvedValue([LFFF, unreadable]);
		m.ensureSigmets(Date.now() + TTL_MS);
		await settle();
		expect([m.sigmets.status, m.sigmets.failed, m.sigmets.error]).toEqual(['error', 'intl', 'coords unreadable']);
		expect(firs(m.visibleSigmets())).toEqual(['LFFF', 'us']);
		m.sigmets.showOnMap = true;
		expect(m.sigmetMapOutage(null)).not.toBeNull();
	});

	it('draws a multi-area advisory by its own areas', async () => {
		const m = await load();
		expect(m.sigmetRings(fromIsigmet(URRV)).map((r) => r.length)).toEqual([10, 4]);
	});

	it('draws the areas from the start, with nothing stored', async () => {
		const awc = await import('$lib/weather/awc');
		const m = await import('$lib/state/sigmets.svelte');
		vi.mocked(awc.fetchIsigmets).mockResolvedValue([LFFF]);
		vi.mocked(awc.fetchAirsigmets).mockResolvedValue([KKCI]);
		expect(m.sigmets.showOnMap).toBe(true);
		expect(m.sigmetsWanted()).toBe(true);
		m.ensureSigmets();
		await settle();
		expect(m.sigmets.status).toBe('ok');
		// The layer drawn, a click inside the area selects it.
		expect(m.sigmetAt(48.3, 3)?.fir).toBe('LFFF');
		m.setShowSigmetsOnMap(false);
		expect(m.sigmetsWanted()).toBe(false);
		expect(m.sigmetAt(48.3, 3)).toBeNull();
	});

	it('keeps a failed feed\'s advisories and says which feed failed', async () => {
		const m = await load();
		m.intl.mockResolvedValue([LFFF]);
		m.us.mockResolvedValue([KKCI]);
		m.ensureSigmets();
		await settle();
		expect(m.sigmets.status).toBe('ok');
		expect(firs(m.visibleSigmets())).toEqual(['LFFF', 'us']);

		m.intl.mockRejectedValue(new Error('weather fetch failed: 502'));
		m.ensureSigmets(Date.now() + TTL_MS);
		await settle();
		expect(m.intl).toHaveBeenCalledTimes(2);
		expect(m.sigmets.status).toBe('error');
		expect(m.sigmets.failed).toBe('intl');
		expect(m.sigmets.error).toBe('weather fetch failed: 502');
		expect(firs(m.visibleSigmets())).toEqual(['LFFF', 'us']);
	});

	it('reads a first answer missing one feed as an error', async () => {
		const m = await load();
		m.intl.mockRejectedValue(new Error('signal timed out'));
		m.us.mockResolvedValue([KKCI]);
		m.ensureSigmets();
		await settle();
		expect(m.sigmets.status).toBe('error');
		expect(m.sigmets.failed).toBe('intl');
		expect(firs(m.visibleSigmets())).toEqual(['us']);
	});

	it('names both feeds when neither answers', async () => {
		const m = await load();
		m.intl.mockRejectedValue(new Error('Failed to fetch'));
		m.us.mockRejectedValue(new Error('weather fetch failed: 503'));
		m.ensureSigmets();
		await settle();
		expect(m.sigmets.status).toBe('error');
		expect(m.sigmets.failed).toBe('both');
		expect(m.sigmets.error).toBe('Failed to fetch');
	});

	it('still says a failure after the gate closes and reopens inside the TTL', async () => {
		const m = await load();
		m.intl.mockResolvedValue([LFFF]);
		m.us.mockResolvedValue([KKCI]);
		m.ensureSigmets();
		await settle();
		const answeredAt = m.sigmets.fetchedAtMs;
		expect(answeredAt).toBeGreaterThan(0);

		m.intl.mockRejectedValue(new Error('Failed to fetch'));
		m.us.mockRejectedValue(new Error('Failed to fetch'));
		m.ensureSigmets(Date.now() + TTL_MS);
		await settle();
		expect(m.sigmets.status).toBe('error');
		// The age the tab prints is the last answer's, never the failure's.
		expect(m.sigmets.fetchedAtMs).toBe(answeredAt);

		m.sigmets.tabOpen = false;
		m.ensureSigmets();
		m.sigmets.tabOpen = true;
		m.ensureSigmets(Date.now() + 60_000);
		await settle();
		expect(m.intl).toHaveBeenCalledTimes(2);
		expect(m.sigmets.status).toBe('error');
		expect(m.sigmets.failed).toBe('both');
		expect(firs(m.visibleSigmets())).toEqual(['LFFF', 'us']);
	});

	it('says a failure with nothing held after the gate closes and reopens', async () => {
		const m = await load();
		m.intl.mockRejectedValue(new Error('Failed to fetch'));
		m.us.mockRejectedValue(new Error('Failed to fetch'));
		m.ensureSigmets();
		await settle();
		m.sigmets.tabOpen = false;
		m.ensureSigmets();
		m.sigmets.tabOpen = true;
		m.ensureSigmets(Date.now() + 60_000);
		expect(m.sigmets.status).toBe('error');
		expect(m.sigmets.fetchedAtMs).toBe(0);
	});

	it('keeps the held advisories through a Refresh until an answer replaces them', async () => {
		const m = await load();
		m.intl.mockResolvedValue([LFFF]);
		m.us.mockResolvedValue([KKCI]);
		m.ensureSigmets();
		await settle();

		m.refreshSigmets();
		expect(firs(m.visibleSigmets())).toEqual(['LFFF', 'us']);
		m.intl.mockRejectedValue(new Error('Failed to fetch'));
		m.us.mockRejectedValue(new Error('Failed to fetch'));
		m.ensureSigmets();
		await settle();
		expect(m.intl).toHaveBeenCalledTimes(2);
		expect(m.sigmets.status).toBe('error');
		expect(firs(m.visibleSigmets())).toEqual(['LFFF', 'us']);
		expect(m.sigmetById(m.visibleSigmets()[0].id)?.fir).toBe('LFFF');

		m.intl.mockResolvedValue([]);
		m.us.mockResolvedValue([KKCI]);
		m.refreshSigmets();
		m.ensureSigmets();
		await settle();
		expect(m.sigmets.status).toBe('ok');
		expect(firs(m.visibleSigmets())).toEqual(['us']);
	});
});

describe('viewReachesAmericas', () => {
	it('reads a view west of 30 W, or past the antimeridian, as reaching the Americas', async () => {
		const { viewReachesAmericas } = await import('$lib/state/sigmets.svelte');
		const cases: [number, number, boolean][] = [
			[-10, 20, false],
			[-40, -10, true],
			[100, 150, false],
			[160, 200, true],
			// Leaflet's edges once a pan has gone round the world.
			[350, 380, false],
			[-400, -380, true],
			[-200, 200, true],
		];
		for (const [west, east, want] of cases) {
			expect(viewReachesAmericas(west, east), `${west}..${east}`).toBe(want);
		}
	});
});
