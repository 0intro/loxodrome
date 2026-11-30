/* The FIR rings a briefing reads: which FIRs a corridor or a view reaches,
 * and whether the rings at hand cover it.
 *
 * Which FIRs it reaches decides what an autorouter fetch asks for, and which
 * FIR-wide NOTAMs the fetch's gate and Show only route NOTAMs keep
 * (route/notamCorridor.ts). Two sets of rings meet. A national AIP's
 * (France's, the UK's, Spain's, the Netherlands', Georgia's) follows the
 * AIP's own boundaries, and where one lies it decides: ground inside the
 * French rings is in France's FIRs, however far a worldwide neighbour's
 * coarser ring reaches into it (5.2 NM, measured 2026-11-28). Beyond the
 * national rings the worldwide ones decide (EUROCONTROL's pruatlas, the
 * FAA's FIRs). The two sets' borders leave seams no ring covers, a piece in
 * none reaching for every ring within SEAM_REACH_M, of both sets.
 *
 * Whether the rings at hand cover it decides whether a fetch may go ahead
 * while the pruatlas rings wait for their retry, only the national AIPs' and
 * the FAA's at hand. A fetch over ground they cover asks every FIR it
 * crosses. One over ground they leave would ask no FIR there, and its
 * briefing would hold no NOTAM filed under it.
 *
 * Both read exactly along lines, as route/notamCorridor.ts reads a
 * corridor: a line is cut where it crosses any ring, and each piece is in or
 * out of each ring, which its midpoint says. A FIR is far wider than a
 * corridor, so one meeting a corridor crosses the corridor's outline: each
 * leg's two lines at the half-width, and around each waypoint a 16-gon whose
 * sides touch the corridor's circle from outside, so they read its arc or
 * beyond it. Each point a line reads is put at its distance by the
 * corridor's own model (pointToSegmentDistanceM). A line within the
 * half-width of a leg other than its own lies inside the corridor, no part
 * of its outline, and is left unread. A view holds whole FIRs, so its box is
 * read along its sides and along parallels a quarter of a degree apart,
 * closer than any FIR is tall, a box across the antimeridian in its two
 * halves. A ring smaller than either, inside it whole, is reached by its
 * first vertex.
 *
 * Where two publishers' rings meet, a piece out of both between two
 * crossings counts only beyond GAP_TOLERANCE_M. A piece at a line's end, or
 * a line no ring crosses, is read whatever its length. Planar with cos(lat)
 * longitude scaling, the corridor's own model; Node-testable. */

import { firIdent, pointInRing, type Airspace } from '$lib/data/airspaces';
import type { Publisher } from '$lib/data/publishers';
import {
	M_PER_DEG,
	bboxesOverlap,
	pointToSegmentDistanceM,
	segmentRingCrossings,
	segmentsIntersect,
	type Bbox,
} from '$lib/notam/geometry';
import { NM_TO_METERS } from '$lib/notam/units';
import type { LatLon } from '$lib/notam/types';

/** The longest piece of a line out of every ring, between two crossings,
 *  that still counts as covered: a seam between two publishers'
 *  digitizations of one border. Measured 2026-11-27 over the shipped rings:
 *  the French rings meet the Spanish and British ones within 0.01 NM. */
export const GAP_TOLERANCE_M = 0.5 * NM_TO_METERS;

/** How far a piece in no ring reaches for the rings around it. Measured
 *  2026-11-28 over the shipped rings, the seams between the national and
 *  the worldwide sets run to 13.6 NM wide (the Dutch and German, at
 *  52.5 N 6.7 E), the French to 4.7 NM (the Italian side of the Mont
 *  Blanc). */
export const SEAM_REACH_M = 15 * NM_TO_METERS;

/** A piece this short is a crossing's own point, its midpoint on a border. */
const POINT_PIECE_M = 1;

/** The parallels a view is read along, this far apart in latitude. */
const SCAN_STEP_DEG = 0.25;

/** A leg is offset in pieces this long, each in its own local frame. */
const OFFSET_PIECE_M = 20 * NM_TO_METERS;

/** Sides of the polygon read around each waypoint. */
const CAP_SIDES = 16;

/** The publishers of the worldwide rings. Every other publishes a national
 *  AIP. */
const WORLDWIDE: ReadonlySet<Publisher> = new Set<Publisher>(['pruatlas', 'faa']);

export interface FirRing {
	ring: [number, number][];
	bbox: Bbox;
	/** The ICAO indicator a fetch asks it by. */
	ident: string;
	/** A national AIP's ring, which decides where it lies. */
	national: boolean;
}

/** The rings among `airspaces` that name a FIR a fetch can ask: the
 *  FIR-family rows with an ICAO indicator. */
export function askableFirRings(airspaces: readonly Airspace[]): FirRing[] {
	const rings: FirRing[] = [];
	for (const a of airspaces) {
		const ident = firIdent(a);
		if (ident !== null) {
			rings.push({ ring: a.ring, bbox: a.bbox, ident, national: !WORLDWIDE.has(a.source) });
		}
	}
	return rings;
}

type Line = [LatLon, LatLon];

const lineBbox = (a: LatLon, b: LatLon): Bbox => ({
	minLat: Math.min(a.lat, b.lat),
	maxLat: Math.max(a.lat, b.lat),
	minLon: Math.min(a.lon, b.lon),
	maxLon: Math.max(a.lon, b.lon),
});

interface Piece {
	/** Its ends' parameters along the line. */
	t0: number;
	t1: number;
	lengthM: number;
	/** Between two crossings, not at an end of the line. */
	between: boolean;
	/** Its midpoint. */
	lat: number;
	lon: number;
}

/** The pieces of the line from a to b between the crossings `ts`, a
 *  crossing's own point aside. */
function pieces(a: LatLon, b: LatLon, crossings: readonly number[]): Piece[] {
	const ts = [0, 1, ...crossings].sort((x, y) => x - y);
	const cosLat = Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
	const lengthM = Math.hypot(b.lat - a.lat, (b.lon - a.lon) * cosLat) * M_PER_DEG;
	const out: Piece[] = [];
	for (let k = 0; k + 1 < ts.length; k++) {
		const pieceM = (ts[k + 1] - ts[k]) * lengthM;
		if (pieceM <= POINT_PIECE_M) {
			continue;
		}
		const mid = (ts[k] + ts[k + 1]) / 2;
		out.push({
			t0: ts[k],
			t1: ts[k + 1],
			lengthM: pieceM,
			between: k > 0 && k + 2 < ts.length,
			lat: a.lat + (b.lat - a.lat) * mid,
			lon: a.lon + (b.lon - a.lon) * mid,
		});
	}
	return out;
}

/** A reader of lines against the rings: is the segment from a to b inside
 *  them, but for pieces between crossings of at most GAP_TOLERANCE_M? It
 *  tries first the ring that held the line before, which the next line,
 *  near it, most often lies in whole. */
function coverReader(rings: readonly FirRing[]): (a: LatLon, b: LatLon) => boolean {
	let last: FirRing | null = null;
	return (a, b) => {
		const box = lineBbox(a, b);
		const near = rings.filter((r) => bboxesOverlap(r.bbox, box));
		const crossings = new Map<FirRing, number[]>();
		const cross = (r: FirRing): number[] => {
			let ts = crossings.get(r);
			if (!ts) {
				ts = segmentRingCrossings(a.lat, a.lon, b.lat, b.lon, r.ring);
				crossings.set(r, ts);
			}
			return ts;
		};
		const midLat = (a.lat + b.lat) / 2;
		const midLon = (a.lon + b.lon) / 2;
		// A ring the line never crosses holds it whole or not at all.
		const order = last !== null && near.includes(last) ? [last, ...near.filter((r) => r !== last)] : near;
		for (const r of order) {
			if (cross(r).length === 0 && pointInRing(midLat, midLon, r.ring)) {
				last = r;
				return true;
			}
		}
		return pieces(a, b, near.flatMap(cross)).every(
			(p) => (p.between && p.lengthM <= GAP_TOLERANCE_M) || near.some((r) => pointInRing(p.lat, p.lon, r.ring)),
		);
	};
}

/** Does the segment p-q come within `distM` of the ring's boundary? */
function nearRing(p: LatLon, q: LatLon, ring: [number, number][], distM: number): boolean {
	for (let i = 0; i < ring.length; i++) {
		const [uLat, uLon] = ring[i];
		const [vLat, vLon] = ring[(i + 1) % ring.length];
		if (
			segmentsIntersect(p, q, { lat: uLat, lon: uLon }, { lat: vLat, lon: vLon }) ||
			pointToSegmentDistanceM(p.lat, p.lon, uLat, uLon, vLat, vLon) <= distM ||
			pointToSegmentDistanceM(q.lat, q.lon, uLat, uLon, vLat, vLon) <= distM ||
			pointToSegmentDistanceM(uLat, uLon, p.lat, p.lon, q.lat, q.lon) <= distM ||
			pointToSegmentDistanceM(vLat, vLon, p.lat, p.lon, q.lat, q.lon) <= distM
		) {
			return true;
		}
	}
	return false;
}

/** A reader of lines adding to `found` the idents of the rings each piece
 *  reaches: the national rings holding it where one does, else the others
 *  holding it, else every ring within SEAM_REACH_M. */
function reachReader(rings: readonly FirRing[], found: Set<string>): (a: LatLon, b: LatLon) => void {
	return (a, b) => {
		const near = rings.filter((r) => bboxesOverlap(r.bbox, lineBbox(a, b)));
		const crossings = near.flatMap((r) => segmentRingCrossings(a.lat, a.lon, b.lat, b.lon, r.ring));
		for (const piece of pieces(a, b, crossings)) {
			const national = near.filter((r) => r.national && pointInRing(piece.lat, piece.lon, r.ring));
			const held = national.length > 0 ? national : near.filter((r) => !r.national && pointInRing(piece.lat, piece.lon, r.ring));
			if (held.length > 0) {
				for (const r of held) {
					found.add(r.ident);
				}
				continue;
			}
			if (piece.between && piece.lengthM <= GAP_TOLERANCE_M) {
				continue;
			}
			const p = { lat: a.lat + (b.lat - a.lat) * piece.t0, lon: a.lon + (b.lon - a.lon) * piece.t0 };
			const q = { lat: a.lat + (b.lat - a.lat) * piece.t1, lon: a.lon + (b.lon - a.lon) * piece.t1 };
			const reach = grown(lineBbox(p, q), SEAM_REACH_M);
			for (const r of rings) {
				if (!found.has(r.ident) && bboxesOverlap(r.bbox, reach) && nearRing(p, q, r.ring, SEAM_REACH_M)) {
					found.add(r.ident);
				}
			}
		}
	};
}

/** The box grown by distM on every side. */
function grown(box: Bbox, distM: number): Bbox {
	const dLat = distM / M_PER_DEG;
	const dLon = distM / (M_PER_DEG * Math.max(0.01, Math.cos((Math.max(Math.abs(box.minLat), Math.abs(box.maxLat)) * Math.PI) / 180)));
	return { minLat: box.minLat - dLat, maxLat: box.maxLat + dLat, minLon: box.minLon - dLon, maxLon: box.maxLon + dLon };
}

/** The point `distM` from p along the unit direction (east, north) in p's
 *  local frame. */
function offset(p: LatLon, east: number, north: number, distM: number): LatLon {
	const cosLat = Math.max(0.01, Math.cos((p.lat * Math.PI) / 180));
	return {
		lat: p.lat + (north * distM) / M_PER_DEG,
		lon: p.lon + (east * distM) / (M_PER_DEG * cosLat),
	};
}

/** The point along (east, north) from p that `measure` reads at distM: set
 *  in p's frame, then scaled twice by what the corridor's model reads. */
function placed(p: LatLon, east: number, north: number, distM: number, measure: (q: LatLon) => number): LatLon {
	let d = distM;
	let q = offset(p, east, north, d);
	for (let i = 0; i < 2; i++) {
		const m = measure(q);
		if (!(m > 0)) {
			break;
		}
		d *= distM / m;
		q = offset(p, east, north, d);
	}
	return q;
}

interface Leg {
	a: LatLon;
	b: LatLon;
}

const legDistanceM = (p: LatLon, leg: Leg): number =>
	pointToSegmentDistanceM(p.lat, p.lon, leg.a.lat, leg.a.lon, leg.b.lat, leg.b.lon);

/** The lines a corridor is read along, every point within halfWidthM of a
 *  track: its outline (the module header). */
function corridorOutline(tracks: readonly LatLon[][], halfWidthM: number): Line[] {
	const lines: Line[] = [];
	const legs: Leg[] = tracks.flatMap((t) => t.slice(1).map((b, i) => ({ a: t[i], b })));
	// A line within the half-width of a leg, its own aside, lies inside the
	// corridor: its ends and its middle, the corridor's capsules convex.
	const inside = (p: LatLon, q: LatLon, own: Leg | null): boolean => {
		const m = { lat: (p.lat + q.lat) / 2, lon: (p.lon + q.lon) / 2 };
		const within = halfWidthM - POINT_PIECE_M;
		return legs.some(
			(leg) => leg !== own && legDistanceM(p, leg) < within && legDistanceM(q, leg) < within && legDistanceM(m, leg) < within,
		);
	};
	const reach = halfWidthM / Math.cos(Math.PI / CAP_SIDES);
	for (const track of tracks) {
		for (const w of track) {
			const fromW = (q: LatLon): number => pointToSegmentDistanceM(q.lat, q.lon, w.lat, w.lon, w.lat, w.lon);
			const corners: LatLon[] = [];
			for (let k = 0; k < CAP_SIDES; k++) {
				const angle = (2 * Math.PI * k) / CAP_SIDES;
				corners.push(placed(w, Math.cos(angle), Math.sin(angle), reach, fromW));
			}
			for (let k = 0; k < CAP_SIDES; k++) {
				const p = corners[k];
				const q = corners[(k + 1) % CAP_SIDES];
				if (!inside(p, q, null)) {
					lines.push([p, q]);
				}
			}
		}
	}
	for (const leg of legs) {
		const { a, b } = leg;
		const cosLat = Math.cos((((a.lat + b.lat) / 2) * Math.PI) / 180);
		const east = (b.lon - a.lon) * cosLat;
		const north = b.lat - a.lat;
		const len = Math.hypot(east, north);
		if (len === 0) {
			continue;
		}
		const fromLeg = (q: LatLon): number => legDistanceM(q, leg);
		const n = Math.max(1, Math.ceil((len * M_PER_DEG) / OFFSET_PIECE_M));
		for (let k = 0; k < n; k++) {
			const u = { lat: a.lat + (b.lat - a.lat) * (k / n), lon: a.lon + (b.lon - a.lon) * (k / n) };
			const v = { lat: a.lat + (b.lat - a.lat) * ((k + 1) / n), lon: a.lon + (b.lon - a.lon) * ((k + 1) / n) };
			for (const side of [1, -1]) {
				// The leg's left normal (west of north for a leg flown north).
				const ne = (side * -north) / len;
				const nn = (side * east) / len;
				const p = placed(u, ne, nn, halfWidthM, fromLeg);
				const q = placed(v, ne, nn, halfWidthM, fromLeg);
				if (!inside(p, q, leg)) {
					lines.push([p, q]);
				}
			}
		}
	}
	return lines;
}

/** The box in the [-180, 180] frame: itself, or the two halves of one a
 *  view keeps contiguous across the antimeridian. */
function inFrame(box: Bbox): Bbox[] {
	if (box.maxLon > 180) {
		return [{ ...box, maxLon: 180 }, { ...box, minLon: -180, maxLon: box.maxLon - 360 }];
	}
	if (box.minLon < -180) {
		return [{ ...box, minLon: box.minLon + 360, maxLon: 180 }, { ...box, minLon: -180 }];
	}
	return [box];
}

/** The lines a view is read along: its sides and its parallels. */
function boxLines(box: Bbox): Line[] {
	const lines: Line[] = [];
	for (const b of inFrame(box)) {
		lines.push(
			[
				{ lat: b.minLat, lon: b.minLon },
				{ lat: b.maxLat, lon: b.minLon },
			],
			[
				{ lat: b.minLat, lon: b.maxLon },
				{ lat: b.maxLat, lon: b.maxLon },
			],
		);
		const n = Math.max(1, Math.ceil((b.maxLat - b.minLat) / SCAN_STEP_DEG));
		for (let k = 0; k <= n; k++) {
			const lat = b.minLat + ((b.maxLat - b.minLat) * k) / n;
			lines.push([
				{ lat, lon: b.minLon },
				{ lat, lon: b.maxLon },
			]);
		}
	}
	return lines;
}

/** Adds to `found` the rings lying whole inside a corridor or a view, which
 *  cross none of its lines, by their first vertex: a national ring wherever
 *  it lies, another outside every national ring. `box` bounds the region. */
function addWhole(
	rings: readonly FirRing[],
	found: Set<string>,
	box: Bbox,
	within: (lat: number, lon: number) => boolean,
): void {
	for (const r of rings) {
		const [lat, lon] = r.ring[0];
		if (
			!found.has(r.ident) &&
			lat >= box.minLat &&
			lat <= box.maxLat &&
			lon >= box.minLon &&
			lon <= box.maxLon &&
			within(lat, lon) &&
			(r.national || !rings.some((n) => n.national && pointInRing(lat, lon, n.ring)))
		) {
			found.add(r.ident);
		}
	}
}

/** The idents in `found`, in the rings' order. */
function inOrder(rings: readonly FirRing[], found: ReadonlySet<string>): string[] {
	return [...new Set(rings.map((r) => r.ident).filter((id) => found.has(id)))];
}

/** Are the corridors, every point within halfWidthM of a track, inside the
 *  rings? Read along each corridor's outline (the module header). */
export function corridorsCovered(tracks: readonly LatLon[][], halfWidthM: number, rings: readonly FirRing[]): boolean {
	const read = coverReader(rings);
	return corridorOutline(tracks, halfWidthM).every(([p, q]) => read(p, q));
}

/** The idents of the FIRs the corridors reach, every point within
 *  halfWidthM of a track (the module header), in the rings' order. */
export function corridorFirs(tracks: readonly LatLon[][], halfWidthM: number, rings: readonly FirRing[]): string[] {
	const found = new Set<string>();
	const read = reachReader(rings, found);
	for (const [p, q] of corridorOutline(tracks, halfWidthM)) {
		read(p, q);
	}
	const legs = tracks.flatMap((t) => (t.length === 1 ? [{ a: t[0], b: t[0] }] : t.slice(1).map((b, i) => ({ a: t[i], b }))));
	const ends = tracks.flat();
	if (ends.length > 0) {
		const box = grown(
			{
				minLat: Math.min(...ends.map((w) => w.lat)),
				maxLat: Math.max(...ends.map((w) => w.lat)),
				minLon: Math.min(...ends.map((w) => w.lon)),
				maxLon: Math.max(...ends.map((w) => w.lon)),
			},
			halfWidthM,
		);
		addWhole(rings, found, box, (lat, lon) => legs.some((leg) => legDistanceM({ lat, lon }, leg) <= halfWidthM));
	}
	return inOrder(rings, found);
}

/** Is the box inside the rings? Read along its sides and its parallels. */
export function boxCovered(box: Bbox, rings: readonly FirRing[]): boolean {
	const read = coverReader(rings);
	return boxLines(box).every(([p, q]) => read(p, q));
}

/** The idents of the FIRs the box reaches (the module header), in the
 *  rings' order. */
export function boxFirs(box: Bbox, rings: readonly FirRing[]): string[] {
	const found = new Set<string>();
	const read = reachReader(rings, found);
	for (const [p, q] of boxLines(box)) {
		read(p, q);
	}
	for (const half of inFrame(box)) {
		addWhole(rings, found, half, () => true);
	}
	return inOrder(rings, found);
}

/** Is every point inside the rings? */
export function pointsCovered(points: readonly LatLon[], rings: readonly FirRing[]): boolean {
	return points.every((p) => rings.some((r) => pointInRing(p.lat, p.lon, r.ring)));
}
