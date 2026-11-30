/* SIGMET normalisation and presentation helpers (pure; contract notes in
 * docs/sigmets.md). Two AWC feeds, one shape: the international isigmet
 * records and the US airsigmet records both become `Sigmet`, so the map
 * layer, the Weather tab and the detail panel never branch on the source.
 * Altitudes arrive in FEET (the raw bulletins speak FL, x 100); validity
 * in epoch seconds. Unknown hazard values are styled neutral and NEVER
 * dropped: this is a safety layer, an unrecognised advisory still shows. */

import type { AwcAirsigmet, AwcIsigmet } from './awc';
import { corridorIntersectsRing } from '$lib/route/notamCorridor';
import type { LatLon } from '$lib/notam/types';

/** The hazard families with a dedicated style; anything else is 'OTHER'. */
export type SigmetHazard = 'TS' | 'TURB' | 'ICE' | 'MTW' | 'VA' | 'TC' | 'OTHER';

export interface Sigmet {
	/** Stable per record: issuing office | series | validity start | a
	 *  geometry suffix. AWC has served a multi-area bulletin (geom 'AREAS')
	 *  as ONE record holding a ring per area (2026-11-28) and as SEVERAL
	 *  records sharing office + series + validity (2026-07-05, the
	 *  multi-area NOTAM precedent), so the suffix comes from the first ring
	 *  rather than the array position (stable across refetches and
	 *  reorders). */
	id: string;
	source: 'intl' | 'us';
	/** FIR indicator (LFFF, FAJA); null for the US feed. */
	fir: string | null;
	firName: string | null;
	hazard: SigmetHazard;
	/** The hazard exactly as served, for display ("CONVECTIVE", "TS"). */
	hazardRaw: string;
	/** SEV / EMBD / FRQ / ISOL / OBSC, a volcano or cyclone name, or null. */
	qualifier: string | null;
	/** Feet (FL x 100); null = surface (base) / unbounded (top). */
	baseFt: number | null;
	topFt: number | null;
	validFromMs: number;
	validToMs: number;
	/** [lat, lon] rings, one per area. Empty when the advisory carries no
	 *  area: a FIR-wide SIGMET falls back to the loaded FIR rings
	 *  downstream. */
	rings: [number, number][][];
	/** The rings are the polygons the bulletin states (bulletinPolygons),
	 *  AWC's decode having kept fewer than three vertices. */
	ringsFromBulletin: boolean;
	/** Movement, degrees true / kt; null when stationary or unstated. */
	dirDeg: number | null;
	spdKt: number | null;
	raw: string;
}

const HAZARDS: readonly SigmetHazard[] = ['TS', 'TURB', 'ICE', 'MTW', 'VA', 'TC'];

/** Live feeds have carried non-numeric values in numeric fields (a
 *  stationary advisory serves its movement as "STNR"); anything not a
 *  finite number becomes null. */
function num(v: unknown): number | null {
	return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** A text field, null unless the feed served a string with something in it:
 *  a record of another shape must read as missing fields, never throw. */
function text(v: unknown): string | null {
	return typeof v === 'string' && v !== '' ? v : null;
}

function hazardFamily(raw: string | null | undefined): SigmetHazard {
	const h = (raw ?? '').toUpperCase();
	// The US feed says CONVECTIVE for its thunderstorm SIGMETs.
	if (h === 'CONVECTIVE') {
		return 'TS';
	}
	return HAZARDS.includes(h as SigmetHazard) ? (h as SigmetHazard) : 'OTHER';
}

type AwcPoint = { lat: number; lon: number };

function ringOf(coords: readonly AwcPoint[]): [number, number][] | null {
	// Live feeds have carried non-finite vertices; a single bad point must
	// not crash the polygon draw (Leaflet projects eagerly).
	const pts = coords.filter(
		(c) => Number.isFinite(c?.lat) && Number.isFinite(c?.lon),
	);
	if (pts.length < 3) {
		return null;
	}
	return pts.map((c) => [c.lat, c.lon]);
}

/** The areas a record states. `coords` holds one area's vertices, or one
 *  ring of vertices per area (geom 'AREAS'). An area under three valid
 *  vertices is dropped. */
function areasOf(coords: (AwcPoint | AwcPoint[])[] | null | undefined): [number, number][][] {
	if (!Array.isArray(coords)) {
		return [];
	}
	const points: AwcPoint[] = [];
	const areas: AwcPoint[][] = [];
	for (const c of coords) {
		if (Array.isArray(c)) {
			areas.push(c);
		} else {
			points.push(c);
		}
	}
	return [points, ...areas].map(ringOf).filter((r) => r !== null);
}

/** The per-record id suffix: the first ring's first vertex + size, so the
 *  areas of one bulletin get distinct, refetch-stable ids. */
function ringSuffix(rings: [number, number][][]): string {
	const ring = rings[0];
	if (!ring) {
		return 'fir';
	}
	return `${ring[0][0]},${ring[0][1]},${ring.length}`;
}

/** One vertex as the SIGMET template writes it: Nnn[nn] or Snn[nn], then
 *  Wnnn[nn] or Ennn[nn], degrees and optional minutes (Regulation (EU)
 *  2017/373, Annex V, Appendix 5, element 12). Live bulletins have run the
 *  two halves together (RJJJ, N4147E15623). */
const VERTEX_RE = /(?<![A-Z0-9])([NS])(\d{2})(\d{2})?\s*([EW])(\d{3})(\d{2})?(?!\d)/g;

/** What joins two vertices of one polygon or line: a dash, spaced or not. */
const JOIN_RE = /^\s*[-\u2013]\s*$/;

/** How far AWC's decoded vertex may lie from the bulletin's: AWC rounds to
 *  a thousandth of a degree, and a minute of arc is 0.0167. */
const VERTEX_TOLERANCE_DEG = 1e-3;

function vertexOf(m: RegExpMatchArray): [number, number] | null {
	const [, ns, latDeg, latMin = '0', ew, lonDeg, lonMin = '0'] = m;
	const lat = Number(latDeg) + Number(latMin) / 60;
	const lon = Number(lonDeg) + Number(lonMin) / 60;
	if (Number(latMin) > 59 || Number(lonMin) > 59 || lat > 90 || lon > 180) {
		return null;
	}
	return [ns === 'S' ? -lat : lat, ew === 'W' ? -lon : lon];
}

/** What introduces a polygon in the template: WI (within), as a word. */
const WI_RE = /(?:^|[^A-Z0-9])WI\s*$/;

/** The polygons a bulletin states, in the order its text gives them: the
 *  vertices it joins with dashes, a chain being a polygon when WI
 *  introduces it or when it comes back to its first vertex, as the
 *  examples of GM1 to Appendix 5 do, on three vertices or more. A chain WI
 *  introduces and the text leaves open is closed on its first vertex. A
 *  line (N OF LINE ...) and a point state no polygon. */
function statedPolygons(raw: string): [number, number][][] {
	const chains: { wi: boolean; at: [number, number][] }[] = [];
	let end = -1;
	for (const m of raw.matchAll(VERTEX_RE)) {
		const at = vertexOf(m);
		const start = m.index ?? 0;
		if (!at) {
			end = -1;
			continue;
		}
		if (end >= 0 && JOIN_RE.test(raw.slice(end, start))) {
			chains[chains.length - 1].at.push(at);
		} else {
			chains.push({ wi: WI_RE.test(raw.slice(Math.max(0, end), start)), at: [at] });
		}
		end = start + m[0].length;
	}
	const polygons: [number, number][][] = [];
	for (const { wi, at } of chains) {
		const [lat0, lon0] = at[0];
		const close = at.findIndex(([lat, lon], k) => k > 0 && lat === lat0 && lon === lon0);
		if (close >= 3) {
			polygons.push(at.slice(0, close + 1));
		} else if (close < 0 && wi && at.length >= 3) {
			polygons.push([...at, at[0]]);
		}
	}
	return polygons;
}

/** The polygons of a bulletin AWC decoded to fewer than three vertices
 *  (MHTG VA FUEGO on 2026-11-28 held the first vertex of its observed
 *  cloud), when the first vertex it kept starts one of them: every polygon
 *  the bulletin states, the forecast position and the other clouds with
 *  the one AWC began, that one first. None when no stated polygon starts
 *  there: a point observation, or a line. */
function bulletinPolygons(s: AwcIsigmet): [number, number][][] {
	const from = Array.isArray(s.coords)
		? s.coords.find((c): c is AwcPoint => !Array.isArray(c) && Number.isFinite(c?.lat) && Number.isFinite(c?.lon))
		: undefined;
	const raw = text(s.rawSigmet);
	if (!from || !raw) {
		return [];
	}
	const polygons = statedPolygons(raw);
	const k = polygons.findIndex(
		([[lat, lon]]) => Math.abs(lat - from.lat) <= VERTEX_TOLERANCE_DEG && Math.abs(lon - from.lon) <= VERTEX_TOLERANCE_DEG,
	);
	return k < 0 ? [] : [polygons[k], ...polygons.filter((_, i) => i !== k)];
}

/** Normalise one international SIGMET. A record AWC decoded to fewer than
 *  three vertices takes its areas from the bulletin (bulletinPolygons). */
export function fromIsigmet(s: AwcIsigmet): Sigmet {
	const decoded = areasOf(s.coords);
	const rings = decoded.length > 0 ? decoded : bulletinPolygons(s);
	return {
		id: `${s.icaoId}|${s.seriesId ?? ''}|${s.validTimeFrom}|${ringSuffix(rings)}`,
		source: 'intl',
		fir: text(s.firId)?.toUpperCase().slice(0, 4) ?? null,
		firName: text(s.firName),
		hazard: hazardFamily(text(s.hazard)),
		hazardRaw: (text(s.hazard) ?? 'SIGMET').toUpperCase(),
		qualifier: text(s.qualifier)?.toUpperCase() ?? null,
		baseFt: num(s.base),
		topFt: num(s.top),
		validFromMs: s.validTimeFrom * 1000,
		validToMs: s.validTimeTo * 1000,
		rings,
		ringsFromBulletin: decoded.length === 0 && rings.length > 0,
		dirDeg: num(s.dir),
		spdKt: num(s.spd),
		raw: text(s.rawSigmet) ?? '',
	};
}

/** Normalise one US SIGMET (nulls in the altitude pairs = SFC / unbounded). */
export function fromAirsigmet(s: AwcAirsigmet): Sigmet {
	const rings = areasOf(s.coords);
	return {
		id: `${s.icaoId}|${s.seriesId ?? ''}|${s.validTimeFrom}|${ringSuffix(rings)}`,
		source: 'us',
		fir: null,
		firName: null,
		hazard: hazardFamily(text(s.hazard)),
		hazardRaw: (text(s.hazard) ?? 'SIGMET').toUpperCase(),
		qualifier: null,
		baseFt: num(s.altitudeLow1) ?? num(s.altitudeLow2),
		topFt: num(s.altitudeHi1) ?? num(s.altitudeHi2),
		validFromMs: s.validTimeFrom * 1000,
		validToMs: s.validTimeTo * 1000,
		rings,
		ringsFromBulletin: false,
		dirDeg: num(s.movementDir),
		spdKt: num(s.movementSpd),
		raw: text(s.rawAirSigmet) ?? '',
	};
}

/** Guarantee unique ids across the merged feed list. The ring suffix keeps
 *  one bulletin's areas apart, but the live feed has served TWO records
 *  colliding on office | series | validity | first vertex + size (WIII,
 *  2026-07-05), and a duplicate id crashes every keyed each downstream, so
 *  uniqueness must hold by construction whatever AWC emits. Later
 *  duplicates get #2, #3... in feed order; the first keeps the bare id
 *  (refetch-stable while the feed order holds). */
export function uniqueSigmetIds(list: Sigmet[]): Sigmet[] {
	const seen = new Map<string, number>();
	return list.map((s) => {
		const n = (seen.get(s.id) ?? 0) + 1;
		seen.set(s.id, n);
		return n === 1 ? s : { ...s, id: `${s.id}#${n}` };
	});
}

/** Map stroke / fill hex per hazard family. Fixed hex on purpose: Leaflet
 *  paths cannot read CSS variables (the supaipLayer convention). The
 *  palette is the app's own choice (no official chart standard exists for
 *  web SIGMET polygons); provenance note in docs/sigmets.md. */
// i18n-ignore-start: canonical English labels, FR mirror in $lib/i18n/fr/weather.ts
export const HAZARD_STYLES: Record<SigmetHazard, { color: string; label: string }> = {
	TS: { color: '#D32F2F', label: 'Thunderstorm' },
	TURB: { color: '#EF7D00', label: 'Turbulence' },
	ICE: { color: '#1565C0', label: 'Icing' },
	MTW: { color: '#00695C', label: 'Mountain wave' },
	VA: { color: '#8E24AA', label: 'Volcanic ash' },
	TC: { color: '#AD1457', label: 'Tropical cyclone' },
	OTHER: { color: '#546E7A', label: 'Other' },
};
// i18n-ignore-end

/** A level as its bulletin states it. The feeds serve every level in feet,
 *  FL240 as 24000 and the surface as 0, so it is SFC for 0, feet where the
 *  bulletin writes that height in feet (SFC/3000FT, 5000FT/FL220), else a
 *  flight level. */
function fmtLevel(ft: number, raw: string): string {
	if (ft === 0) {
		return 'SFC';
	}
	if (Number.isInteger(ft) && new RegExp(`(?<!\\d)0*${ft}FT\\b`).test(raw)) {
		return `${ft}FT`;
	}
	return `FL${String(Math.round(ft / 100)).padStart(3, '0')}`;
}

/** The level-phrase words (t.weather.sigmet); locale-free module
 *  (docs/i18n.md rule 6). */
export interface SigmetWords {
	above: (level: string) => string;
	below: (level: string) => string;
}

/** "SFC-FL480", "FL240-FL300", "SFC-3000FT", "below FL280", "above FL240". */
export function fmtSigmetLevels(
	s: Pick<Sigmet, 'baseFt' | 'topFt' | 'raw'>,
	words: SigmetWords,
): string {
	const { baseFt, topFt, raw } = s;
	if (baseFt == null) {
		return topFt == null ? '' : words.below(fmtLevel(topFt, raw));
	}
	if (topFt == null) {
		return words.above(fmtLevel(baseFt, raw));
	}
	return `${fmtLevel(baseFt, raw)}-${fmtLevel(topFt, raw)}`;
}

/** "SEV TURB FL240-FL300", "EMBD TS", "VA ERUPTION SEMERU". */
export function sigmetLabel(s: Sigmet, words: SigmetWords): string {
	const parts: string[] = [];
	if (s.qualifier && s.hazard !== 'VA' && s.hazard !== 'TC') {
		parts.push(s.qualifier);
	}
	parts.push(s.hazardRaw);
	if ((s.hazard === 'VA' || s.hazard === 'TC') && s.qualifier) {
		parts.push(s.qualifier);
	}
	const levels = fmtSigmetLevels(s, words);
	if (levels) {
		parts.push(levels);
	}
	return parts.join(' ');
}

/** Validity overlap with a window (the supaip activation shape). */
export function sigmetActiveDuring(s: Sigmet, from: number, to: number): boolean {
	return s.validFromMs <= to && s.validToMs >= from;
}

/** Vertical overlap with the altitude filter band (ft, the
 *  activeAltitudeBand shape), conservative: a missing base reaches the
 *  surface, a missing top is unbounded. */
export function sigmetInBand(
	s: Sigmet,
	band: { floor: number; ceiling: number } | null,
): boolean {
	if (!band) {
		return true;
	}
	return (s.baseFt ?? 0) <= band.ceiling && (s.topFt ?? Infinity) >= band.floor;
}

/** Approximate ring area in degrees squared (draw-order sorting only). */
export function ringAreaDeg2(ring: [number, number][]): number {
	let sum = 0;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		sum += (ring[j][1] + ring[i][1]) * (ring[j][0] - ring[i][0]);
	}
	return Math.abs(sum / 2);
}

/** What of a planned flight the SIGMETs are judged against: its tracks,
 *  their corridor's half-width, its window and the highest level it flies. */
export interface SigmetPlan {
	paths: LatLon[][];
	halfWidthM: number;
	window: { from: number; to: number };
	ceilingFt: number;
}

/** The bulletin a record belongs to: its raw text, which every record AWC
 *  cuts one bulletin into repeats (the areas of a multi-area SIGMET on
 *  2026-07-05, a volcanic ash cloud and its forecast position as series 4
 *  and 4F on 2026-11-28). Without one, its FIR, office, series and validity
 *  start (the id less its geometry suffix). The FIR is part of that: one
 *  office issues for several (LFPW for the five French FIRs), each
 *  numbering its own series. */
function bulletinOf(s: Sigmet): string {
	return s.raw ? `${s.source}|${s.raw}` : `${s.source}|${s.fir ?? ''}|${s.id.split('|').slice(0, 3).join('|')}`;
}

/** The advisories a planned flight meets: valid at some point of its
 *  window, reaching below its highest level, and inside a route's corridor
 *  by the advisory's own areas or, a FIR-wide one, its FIR's (`ringsOf`).
 *  One record per bulletin, in the order their validity starts. */
export function sigmetsOnPlan(
	list: readonly Sigmet[],
	plan: SigmetPlan,
	ringsOf: (s: Sigmet) => [number, number][][],
): Sigmet[] {
	const band = { floor: 0, ceiling: plan.ceilingFt };
	const seen = new Set<string>();
	const out: Sigmet[] = [];
	for (const s of list) {
		if (!sigmetActiveDuring(s, plan.window.from, plan.window.to) || !sigmetInBand(s, band)) {
			continue;
		}
		const key = bulletinOf(s);
		if (seen.has(key)) {
			continue;
		}
		const rings = ringsOf(s);
		if (rings.some((ring) => plan.paths.some((path) => corridorIntersectsRing(path, plan.halfWidthM, ring)))) {
			seen.add(key);
			out.push(s);
		}
	}
	return out.sort((a, b) => a.validFromMs - b.validFromMs || (a.fir ?? '').localeCompare(b.fir ?? ''));
}
