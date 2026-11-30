/* Route-corridor NOTAM relevance: the pure geometry behind the "Show only
 * route NOTAMs" filter. Generalises the autorouter fetch's selection
 * (airports within corridorRadiusNM of the polyline + FIRs around it,
 * autorouter/viewport.ts) into an exact lateral test of every parsed NOTAM
 * geometry, so it also works on a pasted continent-wide briefing:
 *
 *  - polygon entries: does the corridor (every point within halfWidth of the
 *    route polyline) intersect the ring;
 *  - position / circle entries (PSN + RADIUS / RAYON, Q-line centre):
 *    distance(centre, polyline) <= halfWidth + radius;
 *  - FIR-wide entries (Q) radius 999, the ICAO whole-FIR sentinel, or no
 *    radius at all): per the pluggable FirWideRule; the default keeps the
 *    NOTAM when the corridor reaches one of its FIRs, the reading the
 *    autorouter fetch asks by (route/firRings.ts), and FAILS OPEN when the
 *    FIR is unknown ("never hide a NOTAM on absence of a qualifier").
 *  - Where the caller asks (qCircle), SOFIA's own selection, whatever the
 *    entry draws: its Q) circle within the asked width of a route, or within
 *    the radius SOFIA scans around a route's departure and destination, on
 *    the great circle. What a NOTAM draws can sit far inside its published
 *    area (a GNSS jamming cone drawn as its centre, a crane migration drawn
 *    as an aerodrome), and SOFIA briefs by the area. And what is filed
 *    under an aerodrome it briefs whole (whole), wherever it lies.
 *
 * Exact, not sampled: a 1 NM route sampler can step over a skinny ring, and
 * hiding a NOTAM on a sampling miss is not acceptable. The decomposition in
 * corridorIntersectsRing is complete under the planar cos(lat) approximation
 * every other proximity test here uses: a polyline touching the ring's
 * interior either has an endpoint inside (1) or crosses the boundary (2);
 * otherwise the sets are disjoint and their minimum distance is attained at
 * a vertex of one against a segment of the other (3 + 4).
 *
 * Lateral-only by design; the global altitude filter composes for the
 * vertical dimension. If a per-leg vertical test is ever wanted, it slots in
 * per route right before entryOnCorridor (keep an entry when its Q) lower
 * band starts below the route's highest planned leg altitude).
 *
 * Kept free of Svelte so it is unit-testable in Node; the reactive wrapper
 * lives in state/notamCorridor.svelte.ts. */

import { pointInRing, type Airspace } from '$lib/data/airspaces';
import { askableFirRings, corridorFirs } from '$lib/route/firRings';
import {
	FIR_WIDE_RADIUS_NM,
	M_PER_DEG,
	bboxesOverlap,
	greatCircleDistanceM,
	greatCircleLine,
	greatCirclePoints,
	isFirWideEntry,
	notamBbox,
	pointToPolylineDistanceM,
	pointToSegmentDistanceM,
	segmentsIntersect,
	withinGreatCircleLine,
	type Bbox,
} from '$lib/notam/geometry';
import { radiusToNM } from '$lib/notam/radius';
import { NM_TO_METERS } from '$lib/notam/units';
import type { LatLon, Notam } from '$lib/notam/types';

/** The corridor half-width a briefing defaults to, in NM, either side of the
 *  track. SOFIA is asked for this as `width` and reports back a `routeWidth` of
 *  twice it. The autorouter corridor selects its aerodromes and FIRs with it.
 *
 *  Exported so it has ONE spelling: the flight app seeds routeSettings from it
 *  and the NOTAM Viewer, which has no route workspace to carry a per-plan
 *  value, its own preference. A second literal is how the viewer came to brief
 *  a 1 NM corridor between two aerodromes, which is a track and not a route. */
export const DEFAULT_CORRIDOR_RADIUS_NM = 15;

/** The radius a SOFIA briefing scans around each route's departure and
 *  destination, in NM: SOFIA's own form's default (its notamform and route
 *  pages, read 2026-11-26), and one spelling for both apps. */
export const DEFAULT_AERODROME_RADIUS_NM = 30;

/** How a FIR-wide entry passes the filter: 'fir-cross' keeps it iff the
 *  corridor reaches one of the NOTAM's own FIRs (unknown FIR keeps it),
 *  'include' never hides FIR-wide NOTAMs, 'exclude' always does. */
export type FirWideRule = 'fir-cross' | 'include' | 'exclude';

/** The spacing of the points the FIR rule reads a route's great circle
 *  through: a chord of 10 NM strays from its arc by a few metres. */
const FIR_STEP_M = 10 * NM_TO_METERS;

export interface CorridorOptions {
	/** Corridor half-width, NM each side of the route polyline. */
	halfWidthNM: number;
	firWideRule: FirWideRule;
	/** Loaded airspace rows (the FIR rings read as route/firRings.ts reads
	 *  them); null before the dataset loads, which fails open for FIR-wide
	 *  entries. */
	airspaces: Airspace[] | null;
	/** Airport index for entries with no geometry at all; null before load
	 *  (fails open). The parser currently always emits coordinates, so this
	 *  path is defensive. */
	lookupAirport: ((ident: string) => LatLon | null) | null;
	/** SOFIA's own selection, kept whatever shape an entry draws: a NOTAM
	 *  whose Q) circle comes within `widthNM` of a route, or within
	 *  `radiusNM` of one of `ends` (each route's departure and destination,
	 *  which SOFIA scans that far around), on the great circle as SOFIA
	 *  measures it (docs/sofia-briefing.md). A whole-FIR radius (999, or
	 *  none) SOFIA selects by FIR: the FIR rule, at `widthNM`, which every
	 *  FIR-wide entry is then judged at too. Left out, the drawn shape alone
	 *  decides. */
	qCircle?:
		| { widthNM: number; radiusNM?: number | undefined; ends?: readonly LatLon[] | undefined }
		| undefined;
	/** Aerodromes a briefing holds whole (SOFIA's departure, destination and
	 *  `alt[]`): what is filed under one (Item A) passes wherever it lies. */
	whole?: readonly string[] | undefined;
}

/** Axis-aligned bounding box of the route polyline, padded by the corridor
 *  half-width (radiusNM) on every side. The longitude pad is taken at the
 *  box's most poleward latitude, where a degree of longitude is shortest, so
 *  the box holds the whole corridor at both ends of a long route. Null for a
 *  route of fewer than 2 waypoints. Lives here (not in autorouter/viewport.ts,
 *  which re-exports it) so the pure route-math modules can use it without
 *  pulling in map state. */
export function routeCorridorBbox(
	waypoints: { lat: number; lon: number }[],
	radiusNM: number,
): Bbox | null {
	if (waypoints.length < 2) {
		return null;
	}
	let minLat = Infinity;
	let minLon = Infinity;
	let maxLat = -Infinity;
	let maxLon = -Infinity;
	for (const w of waypoints) {
		if (w.lat < minLat) minLat = w.lat;
		if (w.lat > maxLat) maxLat = w.lat;
		if (w.lon < minLon) minLon = w.lon;
		if (w.lon > maxLon) maxLon = w.lon;
	}
	const padLat = (radiusNM * NM_TO_METERS) / M_PER_DEG;
	const poleLat = Math.max(Math.abs(minLat - padLat), Math.abs(maxLat + padLat));
	const padLon = padLat / Math.max(0.01, Math.cos((poleLat * Math.PI) / 180));
	return {
		minLat: minLat - padLat,
		maxLat: maxLat + padLat,
		minLon: minLon - padLon,
		maxLon: maxLon + padLon,
	};
}

/** Exact lateral test: does the corridor (all points within halfWidthM of
 *  the waypoint polyline) intersect the ring? See the module header for the
 *  completeness argument behind the four branches. */
export function corridorIntersectsRing(
	waypoints: LatLon[],
	halfWidthM: number,
	ring: [number, number][],
): boolean {
	if (waypoints.length < 2 || ring.length < 3) {
		return false;
	}
	// 1. A route waypoint inside the ring (covers rings enclosing the route).
	for (const w of waypoints) {
		if (pointInRing(w.lat, w.lon, ring)) {
			return true;
		}
	}
	// 3. A ring vertex within the corridor half-width of the polyline.
	for (const [lat, lon] of ring) {
		if (pointToPolylineDistanceM(lat, lon, waypoints) <= halfWidthM) {
			return true;
		}
	}
	const n = ring.length;
	for (let i = 0; i < n; i++) {
		const a = { lat: ring[i][0], lon: ring[i][1] };
		const b = { lat: ring[(i + 1) % n][0], lon: ring[(i + 1) % n][1] };
		for (let j = 0; j + 1 < waypoints.length; j++) {
			// 2. A ring edge crossing a route segment (catches a skinny ring
			// slicing between two distant waypoints).
			if (segmentsIntersect(a, b, waypoints[j], waypoints[j + 1])) {
				return true;
			}
		}
		// 4. A route waypoint within the half-width of a ring edge (the
		// nearest approach lands mid-edge against a route vertex).
		for (const w of waypoints) {
			if (
				pointToSegmentDistanceM(w.lat, w.lon, a.lat, a.lon, b.lat, b.lon) <=
				halfWidthM
			) {
				return true;
			}
		}
	}
	return false;
}

/** Exact circle test: the circle meets the corridor iff its centre is within
 *  halfWidth + radius of the polyline. The radius-0 case is precisely the
 *  fetch's airport selection (routeAirportIdents). */
export function corridorIntersectsCircle(
	waypoints: LatLon[],
	halfWidthM: number,
	lat: number,
	lon: number,
	radiusM: number,
): boolean {
	return pointToPolylineDistanceM(lat, lon, waypoints) <= halfWidthM + radiusM;
}

/** Real-geometry lateral test of one entry against one route: the polygon
 *  ring, or each position / Q-line coordinate as a circle (a radius-less PSN
 *  is a point). Mirrors the per-coordinate map draw, so what the filter
 *  keeps is what the map shows. The Q) circle is used as-is here, unlike the
 *  panel-link tolerance (QLINE_TOLERANCE_M in notamLinks): "is this NOTAM
 *  relevant to my route" wants the inclusive published radius, consistent
 *  with the notamIntersectsBbox fetch gate. */
export function entryOnCorridor(
	n: Notam,
	waypoints: LatLon[],
	halfWidthM: number,
): boolean {
	if (n.isPolygon && n.coordinates.length >= 3) {
		const ring = n.coordinates.map((c) => [c.lat, c.lon] as [number, number]);
		return corridorIntersectsRing(waypoints, halfWidthM, ring);
	}
	for (const c of n.coordinates) {
		const radiusM =
			c.radius != null && c.radiusUnit
				? radiusToNM(c.radius, c.radiusUnit) * NM_TO_METERS
				: 0;
		if (corridorIntersectsCircle(waypoints, halfWidthM, c.lat, c.lon, radiusM)) {
			return true;
		}
	}
	return false;
}

/** Ids of the source NOTAMs relevant to ANY route's corridor. Per-id
 *  semantics: one on-corridor entry passes every entry sharing its id, so a
 *  multi-area NOTAM draws whole and the panels (which dedupe by id) agree
 *  with the map. Routes shorter than 2 waypoints are ignored; with no usable
 *  route the set is empty (the caller treats the filter as inert instead). */
export function corridorNotamIds(
	notams: Notam[],
	routes: LatLon[][],
	opts: CorridorOptions,
): Set<string> {
	const ids = new Set<string>();
	const halfWidthM = opts.halfWidthNM * NM_TO_METERS;
	const qc = opts.qCircle;
	const routesData: { wps: LatLon[]; bbox: Bbox }[] = [];
	for (const wps of routes) {
		const bbox = routeCorridorBbox(wps, opts.halfWidthNM);
		if (bbox) {
			routesData.push({ wps, bbox });
		}
	}
	if (routesData.length === 0) {
		return ids;
	}

	// The FIR rule's corridor: the drawn one, or SOFIA's where the caller asks
	// for its selection, read along each leg's great circle (points every
	// FIR_STEP_M), which the planar ring test misses on a long leg.
	const firWidthNM = qc ? Math.max(opts.halfWidthNM, qc.widthNM) : opts.halfWidthNM;
	const firWidthM = firWidthNM * NM_TO_METERS;
	const firRoutes = qc
		? routesData.map((r) => {
				const wps = greatCirclePoints(r.wps, FIR_STEP_M);
				return { wps, bbox: routeCorridorBbox(wps, firWidthNM) ?? r.bbox };
			})
		: routesData;

	// The FIRs the corridor reaches, read once and only when a FIR-wide or a
	// no-geometry entry asks: route/firRings.ts's reading, the one the
	// autorouter fetch asks by, so a fetch's gate keeps the FIR-wide NOTAMs
	// it asked for.
	let reach: { known: Set<string>; reached: Set<string> } | null = null;
	// Whether the corridor reaches the FIR answering to `ident`: true / false
	// for a loaded FIR, null when the ident matches none.
	const firCrossed = (ident: string): boolean | null => {
		if (!reach) {
			const rings = askableFirRings(opts.airspaces ?? []);
			reach = {
				known: new Set(rings.map((r) => r.ident)),
				reached: new Set(corridorFirs(firRoutes.map((r) => r.wps), firWidthM, rings)),
			};
		}
		return reach.known.has(ident) ? reach.reached.has(ident) : null;
	};

	const firWidePasses = (n: Notam): boolean => {
		if (opts.firWideRule === 'include') {
			return true;
		}
		if (opts.firWideRule === 'exclude') {
			return false;
		}
		if (!opts.airspaces) {
			return true; // dataset not loaded yet: fail open
		}
		// Candidate indicators: the Q) FIR plus every A) ident (multi-FIR
		// NOTAMs list each FIR; the Q) field may be the LFXX placeholder).
		let known = false;
		const seen = new Set<string>();
		const candidates = [n.qualifier?.fir ?? '', ...n.icaoCodes];
		for (const raw of candidates) {
			const ident = raw.toUpperCase();
			if (!ident || seen.has(ident)) {
				continue;
			}
			seen.add(ident);
			const crossed = firCrossed(ident);
			if (crossed === true) {
				return true;
			}
			if (crossed === false) {
				known = true;
			}
		}
		// Every known FIR missed, or none resolved at all: hide only in the
		// former case; an unresolvable NOTAM is kept rather than hidden on
		// absent data.
		return !known;
	};

	// Defensive: entries without any coordinate cannot currently be produced
	// by the parser, but cost one branch to handle via their A) idents.
	const noGeometryPasses = (n: Notam): boolean => {
		let known = false;
		for (const raw of n.icaoCodes) {
			const ident = raw.toUpperCase();
			const pos = opts.lookupAirport?.(ident) ?? null;
			if (pos) {
				known = true;
				for (const r of routesData) {
					if (corridorIntersectsCircle(r.wps, halfWidthM, pos.lat, pos.lon, 0)) {
						return true;
					}
				}
			}
			if (opts.airspaces) {
				const crossed = firCrossed(ident);
				if (crossed === true) {
					return true;
				}
				if (crossed === false) {
					known = true;
				}
			}
		}
		return !known;
	};

	const whole = new Set((opts.whole ?? []).map((id) => id.toUpperCase()));

	// The Q) circle is the source NOTAM's, shared by its entries: tried once
	// per id, against each route prepared once (greatCircleLine).
	const qMissed = new Set<string>();
	const lines = qc ? routesData.map((r) => greatCircleLine(r.wps)) : [];
	const qCirclePasses = (n: Notam): boolean => {
		const q = n.qualifier;
		if (!qc || !q) {
			return false;
		}
		if (q.radius == null || q.radius >= FIR_WIDE_RADIUS_NM) {
			return firWidePasses(n);
		}
		const reachM = (qc.widthNM + q.radius) * NM_TO_METERS;
		if (lines.some((line) => withinGreatCircleLine(line, q.lat, q.lon, reachM))) {
			return true;
		}
		if (qc.radiusNM === undefined) {
			return false;
		}
		const ringM = (qc.radiusNM + q.radius) * NM_TO_METERS;
		return (qc.ends ?? []).some((e) => greatCircleDistanceM(q.lat, q.lon, e.lat, e.lon) <= ringM);
	};

	for (const n of notams) {
		if (ids.has(n.id)) {
			continue;
		}
		let pass: boolean;
		if (n.coordinates.length === 0) {
			pass = noGeometryPasses(n);
		} else if (isFirWideEntry(n)) {
			pass = firWidePasses(n);
		} else {
			pass = false;
			const bb = notamBbox(n);
			for (const r of routesData) {
				if (bboxesOverlap(bb, r.bbox) && entryOnCorridor(n, r.wps, halfWidthM)) {
					pass = true;
					break;
				}
			}
		}
		if (!pass && !qMissed.has(n.id)) {
			pass = qCirclePasses(n);
			if (!pass) {
				qMissed.add(n.id);
			}
		}
		if (!pass && whole.size > 0) {
			pass = n.icaoCodes.some((code) => whole.has(code.toUpperCase()));
		}
		if (pass) {
			ids.add(n.id);
		}
	}
	return ids;
}

