/* The volumes a route's planned flight path enters: the line its profile
 * draws (route/routeProfile.ts routeAltitudePath, the climb out of the
 * departure and the descent into the destination included), against each
 * volume's exact stretches along the route (route/airspaces.ts
 * stretchesInside, every leg cut where it crosses the boundary, never
 * sampled), placed on the route's terrain (placeSpan) and judged by the
 * profile's own penetration core (pathInside). A stretch of the line lying
 * on a volume's edge goes where the rules give that shared level
 * (vertical/limits.ts ownsLevel). A margin widens each volume first,
 * laterally (stretchesNear) and vertically, so a volume the line passes
 * beside or just over or under counts too. The "Show only route airspaces"
 * filter reads it (state/routeAirspaces.svelte.ts). Pure. */

import { classLookupRow, levelRegime, pointInRing, type Airspace } from '$lib/data/airspaces';
import type { TerrainSample } from '$lib/map/terrain';
import { bboxesOverlap, equirectangularDistanceM } from '$lib/notam/geometry';
import { NM_TO_METERS } from '$lib/notam/units';
import type { Waypoint } from '$lib/state/route.svelte';
import { ceilingMaxFt, floorMinFt, ownsLevel, type LevelRegime, type VLimit } from '$lib/vertical/limits';
import { routeLegs, stretchesInside, stretchesNear, type RouteLeg, type RouteShape } from './airspaces';
import { routeCorridorBbox } from './notamCorridor';
import {
	pathInside,
	placeSpan,
	routeAltitudePath,
	routeClassAt,
	terrainFtNear,
	type AltitudeVertex,
	type EdgeOwner,
	type PlacedSpan,
	type RouteClassAt,
	type RoutePathInput,
} from './routeProfile';

/** A volume as the path test reads it: its boundary and its limits. An
 *  airspace row (one ring), a supplement's zone and a raptor zone (their
 *  AlertVolume) all fit. */
export interface PathVolume extends RouteShape {
	key: string;
	/** Rings taken out of the footprint (Airspace.holes). */
	holeRings?: readonly [number, number][][] | undefined;
	vLower: VLimit | null;
	vUpper: VLimit | null;
	/** Its ICAO class, where it has one. */
	airClass?: string | undefined;
	/** Whose rules decide a level it shares, SERA's when absent. */
	regime?: LevelRegime | undefined;
}

/** How far beside the line, and over or under it, a volume still counts. */
export interface PathMargin {
	lateralNM: number;
	verticalFt: number;
}

/** No margin: a volume counts where the line enters it. */
export const NO_MARGIN: PathMargin = { lateralNM: 0, verticalFt: 0 };

function contains(v: PathVolume, lat: number, lon: number): boolean {
	return (
		(v.rings.some((r) => pointInRing(lat, lon, r)) ||
			v.circles.some((c) => equirectangularDistanceM(lat, lon, c.lat, c.lon) <= c.radiusM)) &&
		!v.holeRings?.some((h) => pointInRing(lat, lon, h))
	);
}

/** The shape whose boundary a crossing reads: the footprint's rings and
 *  circles, its holes' rings among them. */
function boundary(v: PathVolume): RouteShape {
	return v.holeRings?.length ? { rings: [...v.rings, ...v.holeRings], circles: v.circles, bbox: v.bbox } : v;
}

/** Can the volume meet the line at all: its floor at or under the line's
 *  highest point and its ceiling at or over its lowest, read at their
 *  conservative ends. */
function withinReach(v: PathVolume, lowFt: number, highFt: number): boolean {
	const lo = v.vLower ? floorMinFt(v.vLower) : -Infinity;
	const hi = v.vUpper ? ceilingMaxFt(v.vUpper) : Infinity;
	return lo <= highFt && hi >= lowFt;
}

/** A span with its floor lowered and its ceiling raised by `ft`. */
function widened(span: PlacedSpan, ft: number): PlacedSpan {
	return {
		...span,
		lowerPts: span.lowerPts.map((p) => ({ distNM: p.distNM, altFt: p.altFt - ft })),
		upperPts: span.upperPts.map((p) => ({ distNM: p.distNM, altFt: p.altFt + ft })),
		botFt: span.botFt - ft,
		topFt: span.topFt + ft,
	};
}

/** The keys of `volumes` the line (`path`, routeAltitudePath over `legs`)
 *  enters, each widened by `margin`, their limits placed on `terrain`.
 *  `classed` are the volumes the shared-level rule reads its classes from
 *  (`volumes` by default), each read as it stands. */
export function volumesOnPath(
	legs: readonly RouteLeg[],
	path: AltitudeVertex[],
	terrain: TerrainSample[],
	volumes: readonly PathVolume[],
	classed: readonly PathVolume[] = volumes,
	margin: PathMargin = NO_MARGIN,
): Set<string> {
	const keys = new Set<string>();
	if (path.length < 2) {
		return keys;
	}
	let lowFt = Infinity;
	let highFt = -Infinity;
	for (const p of path) {
		lowFt = Math.min(lowFt, p.altFt);
		highFt = Math.max(highFt, p.altFt);
	}
	const marginM = margin.lateralNM * NM_TO_METERS;
	const placed = new Map<PathVolume, PlacedSpan[]>();
	const spansOf = (v: PathVolume): PlacedSpan[] => {
		let spans = placed.get(v);
		if (!spans) {
			spans = stretchesInside(legs, boundary(v), (lat, lon) => contains(v, lat, lon)).map((st) =>
				placeSpan(v.vLower, v.vUpper, { enterNM: st.enterNM, leaveNM: st.leaveNM }, terrain),
			);
			placed.set(v, spans);
		}
		return spans;
	};
	const nearSpansOf = (v: PathVolume): PlacedSpan[] => {
		const spans =
			marginM > 0
				? stretchesNear(legs, boundary(v), (lat, lon) => contains(v, lat, lon), marginM).map((st) =>
						placeSpan(v.vLower, v.vUpper, { enterNM: st.enterNM, leaveNM: st.leaveNM }, terrain),
					)
				: spansOf(v);
		return margin.verticalFt > 0 ? spans.map((span) => widened(span, margin.verticalFt)) : spans;
	};
	// The classes along the route, gathered on the first ask: only a stretch
	// of the line lying exactly on an edge asks.
	let lookup: RouteClassAt | null = null;
	const classAt: RouteClassAt = (distNM, levelFt, side) => {
		lookup ??= routeClassAt(classed.map((v) => ({ airClass: v.airClass ?? '', spans: spansOf(v) })));
		return lookup(distNM, levelFt, side);
	};
	for (const v of volumes) {
		if (!withinReach(v, lowFt - margin.verticalFt, highFt + margin.verticalFt)) {
			continue;
		}
		// A widened edge is no edge two airspaces share: a line exactly the
		// margin under a floor or over a ceiling keeps it, "at least 200 FT"
		// (UK AIP ENR 1.4-1 1.3), so neither edge holds it.
		const owns: EdgeOwner =
			margin.verticalFt > 0
				? () => false
				: (edge, distNM, levelFt) =>
						ownsLevel(edge, levelFt, v.airClass, v.regime ?? 'sera', (l, side) => classAt(distNM, l, side));
		if (nearSpansOf(v).some((span) => pathInside(span, path, owns).length > 0)) {
			keys.add(v.key);
		}
	}
	return keys;
}

function pathVolumeOf(a: Airspace): PathVolume {
	return {
		key: a.key,
		rings: [a.ring],
		holeRings: a.holes,
		circles: [],
		bbox: a.bbox,
		vLower: a.vLower,
		vUpper: a.vUpper,
		airClass: a.airClass,
		regime: levelRegime(a.source),
	};
}

/** The keys of `volumes` (a supplement's zones, the raptor zones) a route's
 *  planned path enters, or passes within `margin` of, over the line its
 *  profile draws over `input`. A level the line shares with a zone's edge
 *  reads by ownsLevel's default: inside at its ceiling, outside at its
 *  floor. */
export function volumesOnRoute(
	waypoints: Waypoint[],
	volumes: readonly PathVolume[],
	input: RoutePathInput,
	margin: PathMargin = NO_MARGIN,
): Set<string> {
	const box = routeCorridorBbox(waypoints, margin.lateralNM);
	if (!box) {
		return new Set();
	}
	const near = volumes.filter((v) => bboxesOverlap(box, v.bbox));
	return onLines(waypoints, input, (legs, line) => volumesOnPath(legs, line, input.terrain, near, [], margin));
}

/** The airspaces a route's planned path enters, or passes within `margin`
 *  of, by key: the line its profile draws over `input` (routeAltitudePath),
 *  against every row but the FIR family, the rows classLookupRow names
 *  feeding the class lookup. */
export function airspacesOnPath(
	waypoints: Waypoint[],
	airspaces: readonly Airspace[],
	input: RoutePathInput,
	margin: PathMargin = NO_MARGIN,
): Set<string> {
	const box = routeCorridorBbox(waypoints, margin.lateralNM);
	if (!box) {
		return new Set();
	}
	const volumes: PathVolume[] = [];
	const classed: PathVolume[] = [];
	for (const a of airspaces) {
		if (!bboxesOverlap(box, a.bbox)) {
			continue;
		}
		if (a.category === 'fir') {
			continue;
		}
		const v = pathVolumeOf(a);
		volumes.push(v);
		if (classLookupRow(a)) {
			classed.push(v);
		}
	}
	return onLines(waypoints, input, (legs, line) => volumesOnPath(legs, line, input.terrain, volumes, classed, margin));
}

/** The union over the lines a route's path test reads of `test`'s answer:
 *  the line its profile draws, and while the ground under an end the line
 *  sits on is unread (a failed tile, the samples not in yet), the same
 *  line flown from that end at its leg's level too. The ground there lies
 *  anywhere from the sea to that level, and a zone either line meets
 *  counts. */
function onLines(
	waypoints: Waypoint[],
	input: RoutePathInput,
	test: (legs: RouteLeg[], line: AltitudeVertex[]) => Set<string>,
): Set<string> {
	const legs = routeLegs(waypoints);
	const keys = test(legs, routeAltitudePath(waypoints, input).vertices);
	const n = waypoints.length;
	if (n < 2) {
		return keys;
	}
	const end = legs[legs.length - 1];
	const totalNM = end ? end.startNM + end.lengthNM : 0;
	const unread = (w: Waypoint, distNM: number): boolean =>
		!(w.kind === 'airport' && w.refId && input.airportElevFt(w.refId) != null) &&
		terrainFtNear(input.terrain, distNM) === null;
	const first = !(input.alternate && waypoints[0].kind !== 'airport') && unread(waypoints[0], 0);
	const last = unread(waypoints[n - 1], totalNM);
	if (!first && !last) {
		return keys;
	}
	const lifted = routeAltitudePath(waypoints, {
		...input,
		endFt: { first: first ? waypoints[0].alt : undefined, last: last ? waypoints[n - 2].alt : undefined },
	});
	for (const key of test(legs, lifted.vertices)) {
		keys.add(key);
	}
	return keys;
}
