/* Airspace traversal + radio-frequency schedule for a drawn route. Samples the
 * route at its per-waypoint altitudes, tracks which airspaces are active, and
 * emits an ordered enter/leave timeline with each airspace's radio. Drives the
 * "Radio & airspace schedule" section of the nav-log modal.
 *
 * Pure (takes the airspaces array): the modal calls it inside a $derived after
 * ensureAirspaces(). Kept free of Svelte so it is unit-testable in Node. */

import {
	airspaceBadge,
	airspaceRings,
	classLookupRow,
	firIdent,
	inAirspace,
	kindNamesRow,
	levelRegime,
	pointInRing,
	workableAirspaceRadios,
	type Airspace,
	type AirspaceRadio,
	type VerticalLimit,
	type VLimit,
} from '$lib/data/airspaces';
import {
	ceilingMaxFt,
	classAt,
	floorMinFt,
	GROUND_UNKNOWN,
	insideBand,
	ownsLevel,
	type ClassedVolume,
	type ClassesAt,
	type GroundBand,
	type LevelRegime,
} from '$lib/vertical/limits';
import type { EntryConditions } from '$lib/data/airspaceEntry';
import { sampleCeilingFt, sampleFloorFt, type TerrainSample } from '$lib/map/terrain';
import {
	bboxesOverlap,
	equirectangularDistanceM,
	M_PER_DEG,
	segmentCircleCrossings,
	segmentNearSegment,
	segmentRingCrossings,
	type Bbox,
} from '$lib/notam/geometry';
import { NM_TO_METERS } from '$lib/notam/units';
import {
	airspaceRadioLabel,
	callKey,
	contactLines,
	formatFreqMHz,
	isGuardFreq,
	preferredChannel,
	sortRadios,
	zoneLabel,
} from '$lib/format/radio';
import type { AirspaceCategory, Publisher } from '$lib/state/layers.svelte';
import type { Waypoint } from '$lib/state/route.svelte';
import { EU_REGIME, US_REGIME, type CruisingRegime } from '$lib/route/cruisingLevels';

export interface RouteAirspaceEvent {
	kind: 'enter' | 'leave';
	/** Along-route distance (NM) at which the transition happens. */
	atNM: number;
	/** Minutes from the start at the cruise speed, or null when unset. */
	eteMin: number | null;
	key: string;
	name: string;
	type: string;
	airClass: string;
	category: AirspaceCategory;
	vLower: VLimit | null;
	vUpper: VLimit | null;
	radio: AirspaceRadio[];
	/** The airspace's published operating hours, carried verbatim so the
	 *  radio resolution can ask whether the unit is on watch over the flight
	 *  without a second lookup (route/airspaceHours.ts). */
	workHr: string;
	rmkWorkHr: string;
	/** The frequency-change NOTAMs over the flight, by id, that the resolver
	 *  could not tie to a published row (state/scheduleRadios.svelte.ts): the
	 *  channel above may no longer be the one in force. */
	freqFlaggedBy?: string[] | undefined;
}

// Sampling: one point per nautical mile, widened for very long routes so the
// total stays bounded. A zone narrower than the step, or a corner the route
// clips between two samples, falls between them: every walk adds those
// stretches from the exact crossings (stretchesBetweenSamples).
const STEP_NM = 1;
const MAX_SAMPLES = 1000;

export interface RouteSample {
	cumNM: number;
	lat: number;
	lon: number;
	altFt: number;
}

/** FIR/UIR/OCA span the whole route and aren't a frequency-change boundary
 *  (every route is always inside some FIR), so they're left out of the
 *  schedule; SIV (FIS) sectors are kept. */
function scheduleRelevant(a: Pick<Airspace, 'category'>): boolean {
	return a.category !== 'fir';
}

/** An airspace the route walks list: everything but the FIR family and the
 *  aerial-activity zones (gliding, parachuting, etc.), recreational clutter
 *  kept out of the schedule as out of the vertical profile. */
function walkCandidate(a: Airspace): boolean {
	return scheduleRelevant(a) && a.category !== 'activity';
}

/** Does the airspace's band contain the altitude? Datum-aware and
 *  conservative: a missing side is unbounded, and an AGL/ASFC limit resolves
 *  against the sample's own ground band when the caller has terrain, else
 *  through its conservative endpoint (floor at its minimum, ceiling
 *  unbounded), so a terrain-hugging zone is included until terrain proves
 *  otherwise. The band's two ends are not interchangeable: the FLOOR takes the
 *  lowest ground under the sample and the CEILING the highest, so neither edge
 *  is quietly pushed away from the aircraft by ground it never flew over. A
 *  level sitting exactly on a limit (a leg at 1500 ft under a 1500 ft floor)
 *  goes where the rules give a shared level (vertical/limits.ts
 *  `insideBand`), read from the classes around the point (`classes`). A
 *  volume with no ICAO class, or a walk passing no classes, keeps the floor
 *  outside and the ceiling inside. */
function inBand(
	a: ClassedVolume & { source?: Publisher | undefined },
	altFt: number,
	ground: GroundBand = GROUND_UNKNOWN,
	classes?: ClassesAt,
): boolean {
	return insideBand(a, altFt, ground, a.source ? levelRegime(a.source) : 'sera', classes);
}

/** The rows feeding the class lookup (classLookupRow) whose box meets
 *  `box`: what the class lookup at a point reads. */
function classedRows(airspaces: readonly Airspace[], box: Bbox): Airspace[] {
	return airspaces.filter((a) => classLookupRow(a) && bboxesOverlap(box, a.bbox));
}

/** The classes around a point (vertical/limits.ts classAt), from the classed
 *  rows holding it, gathered on the first ask: a walk asks only when a level
 *  sits exactly on a limit. */
function classesAt(rows: readonly Airspace[], lat: number, lon: number, ground?: GroundBand): ClassesAt {
	let here: Airspace[] | null = null;
	return (levelFt, side) => {
		here ??= rows.filter((a) => {
			const b = a.bbox;
			return (
				lat >= b.minLat && lat <= b.maxLat && lon >= b.minLon && lon <= b.maxLon && inAirspace(a, lat, lon)
			);
		});
		return classAt(here, levelFt, side, ground);
	};
}

/** Where a stretch lies, its middle: the point a stretch's classes are read
 *  at. */
function stretchMiddle(leg: RouteLeg, st: Stretch): { lat: number; lon: number } {
	const t = leg.lengthNM > 0 ? ((st.enterNM + st.leaveNM) / 2 - leg.startNM) / leg.lengthNM : 0;
	return { lat: leg.aLat + (leg.bLat - leg.aLat) * t, lon: leg.aLon + (leg.bLon - leg.aLon) * t };
}

function waypointsBbox(wps: Waypoint[]): Bbox {
	let minLat = Infinity;
	let minLon = Infinity;
	let maxLat = -Infinity;
	let maxLon = -Infinity;
	for (const w of wps) {
		if (w.lat < minLat) minLat = w.lat;
		if (w.lat > maxLat) maxLat = w.lat;
		if (w.lon < minLon) minLon = w.lon;
		if (w.lon > maxLon) maxLon = w.lon;
	}
	return { minLat, minLon, maxLat, maxLon };
}

/** Airspaces containing the sample laterally (ring only, no altitude), keyed
 *  by `key`. The lateral half of activeAt; drives the vertical-profile spans,
 *  which show every overflown airspace regardless of the planned altitude. */
function lateralAt(
	candidates: Airspace[],
	lat: number,
	lon: number,
): Map<string, Airspace> {
	const out = new Map<string, Airspace>();
	for (const a of candidates) {
		const b = a.bbox;
		if (lat < b.minLat || lat > b.maxLat || lon < b.minLon || lon > b.maxLon) {
			continue;
		}
		if (inAirspace(a, lat, lon)) {
			out.set(a.key, a);
		}
	}
	return out;
}

/** Airspaces containing the sample laterally and vertically, keyed by `key`.
 *  `classRows` are the classed rows the shared-level rule reads. */
function activeAt(
	candidates: Airspace[],
	lat: number,
	lon: number,
	altFt: number,
	ground: GroundBand | undefined,
	classRows: readonly Airspace[],
): Map<string, Airspace> {
	const out = new Map<string, Airspace>();
	const classes = classesAt(classRows, lat, lon, ground);
	for (const a of candidates) {
		const b = a.bbox;
		if (lat < b.minLat || lat > b.maxLat || lon < b.minLon || lon > b.maxLon) {
			continue;
		}
		if (!inBand(a, altFt, ground, classes)) {
			continue;
		}
		if (inAirspace(a, lat, lon)) {
			out.set(a.key, a);
		}
	}
	return out;
}

/** Ground band per walk sample, matched by nearest distNM against the route's
 *  terrain profile (the caps differ: the walk samples up to 1000 points,
 *  sampleProfile 600, so index mapping would drift). Two-pointer over the two
 *  distance-sorted arrays; a sample carries the LOWEST and HIGHEST ground of
 *  its own footprint, and failed tiles stay null on both ends, which the
 *  vertical predicates treat conservatively. Null when no terrain was supplied
 *  at all. */
function groundAtSamples(
	samples: RouteSample[],
	terrain: TerrainSample[] | null | undefined,
): GroundBand[] | null {
	if (!terrain || terrain.length === 0) {
		return null;
	}
	const out: GroundBand[] = new Array(samples.length) as GroundBand[];
	let j = 0;
	for (let i = 0; i < samples.length; i++) {
		const d = samples[i].cumNM;
		while (
			j + 1 < terrain.length &&
			Math.abs(terrain[j + 1].distNM - d) <= Math.abs(terrain[j].distNM - d)
		) {
			j++;
		}
		out[i] = { minFt: sampleFloorFt(terrain[j]), maxFt: sampleCeilingFt(terrain[j]) };
	}
	return out;
}

function makeEvent(
	kind: 'enter' | 'leave',
	atNM: number,
	kt: number | null,
	a: Airspace,
): RouteAirspaceEvent {
	return {
		kind,
		atNM,
		eteMin: kt ? (atNM / kt) * 60 : null,
		key: a.key,
		name: a.name,
		type: a.type,
		airClass: a.airClass,
		category: a.category,
		vLower: a.vLower,
		vUpper: a.vUpper,
		// Military / activable airspaces lump their controlling approach's whole
		// frequency set (incl. UHF) onto the airspace; the schedule shows only the
		// RAI contact the VAC cites. Non-RAI airspaces keep their full radio list,
		// less the channels a light aircraft cannot work: 118 French rows publish
		// military UHF or VHF-low and 51 publish guard, and the nav log was
		// printing them as channels to set (CTR PARIS listed 243.000 among 27).
		radio: workableAirspaceRadios(a, a.radio),
		workHr: a.workHr,
		rmkWorkHr: a.rmkWorkHr,
	};
}

/** Interior-point sampling of the route in order, one point per ~STEP_NM
 *  (widened so the total stays bounded), shared by every route-airspace walk.
 *  Each leg contributes its start plus interior points; the leg's end is the
 *  next leg's start, so a shared waypoint is sampled once, and the final
 *  endpoint is added last. In the per-leg model a leg flies FLAT at its
 *  from-waypoint's altitude, so each sample's altFt is alt(from) (a non-finite
 *  alt falls back to defaultAltFt); lateral-only callers ignore altFt. Returns
 *  [] for a degenerate route (< 2 waypoints or zero total length). Exported
 *  as THE shared route sampler: the schedule / corridor-span / at-altitude
 *  walks here and the NOTAM profile walk (route/notamProfile.ts) all ride it,
 *  so their along-track distances agree by construction. */
export function sampleRoute(waypoints: Waypoint[], defaultAltFt: number): RouteSample[] {
	const legs = routeLegs(waypoints);
	const totalNM = legs.reduce((sum, leg) => sum + leg.lengthNM, 0);
	if (totalNM <= 0) {
		return [];
	}
	const stepNM = Math.max(STEP_NM, totalNM / MAX_SAMPLES);
	const samples: RouteSample[] = [];
	for (const [i, leg] of legs.entries()) {
		const seg = Math.max(1, Math.ceil(leg.lengthNM / stepNM));
		for (let k = 0; k < seg; k++) {
			const f = k / seg;
			samples.push({
				cumNM: leg.startNM + leg.lengthNM * f,
				lat: leg.aLat + (leg.bLat - leg.aLat) * f,
				lon: leg.aLon + (leg.bLon - leg.aLon) * f,
				altFt: legAltFt(waypoints, i, defaultAltFt),
			});
		}
	}
	const last = waypoints[waypoints.length - 1];
	// The destination has no outbound leg; its endpoint flies the last leg's level.
	samples.push({
		cumNM: totalNM,
		lat: last.lat,
		lon: last.lon,
		altFt: legAltFt(waypoints, legs.length - 1, defaultAltFt),
	});
	return samples;
}

/** A leg of the route as the walks read it: its ends, where it starts along
 *  the route and its length, the sampler's own distances. */
export interface RouteLeg {
	aLat: number;
	aLon: number;
	bLat: number;
	bLon: number;
	startNM: number;
	lengthNM: number;
}

export function routeLegs(waypoints: readonly Waypoint[]): RouteLeg[] {
	const legs: RouteLeg[] = [];
	let startNM = 0;
	for (let i = 0; i + 1 < waypoints.length; i++) {
		const a = waypoints[i];
		const b = waypoints[i + 1];
		const lengthNM = equirectangularDistanceM(a.lat, a.lon, b.lat, b.lon) / NM_TO_METERS;
		legs.push({ aLat: a.lat, aLon: a.lon, bLat: b.lat, bLon: b.lon, startNM, lengthNM });
		startNM += lengthNM;
	}
	return legs;
}

/** The level leg `i` flies: its from-waypoint's (the per-leg model), the
 *  default where that has none. */
function legAltFt(waypoints: readonly Waypoint[], i: number, defaultAltFt: number): number {
	const alt = waypoints[i].alt;
	return Number.isFinite(alt) ? alt : defaultAltFt;
}

/** A zone's boundary as the walks cross it: its rings and circles, the
 *  union the alert lookahead reads. */
export interface RouteShape {
	rings: readonly [number, number][][];
	circles: readonly { lat: number; lon: number; radiusM: number }[];
	bbox: Bbox;
}

/** A stretch of the route inside a zone, and the leg it lies on. */
export interface Stretch {
	enterNM: number;
	leaveNM: number;
	leg: number;
}

/** Whether a sample falls in [fromNM, toNM], the samples in route order. */
function sampleWithin(samples: readonly RouteSample[], fromNM: number, toNM: number): boolean {
	const next = samples[firstSampleFrom(samples, fromNM)];
	return next !== undefined && next.cumNM <= toNM;
}

/** The index of the first sample at or past `nm`. */
function firstSampleFrom(samples: readonly RouteSample[], nm: number): number {
	let lo = 0;
	let hi = samples.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (samples[mid].cumNM < nm) {
			lo = mid + 1;
		} else {
			hi = mid;
		}
	}
	return lo;
}

/** The index of the sample nearest `nm`, for the ground under a stretch. */
function nearestSample(samples: readonly RouteSample[], nm: number): number {
	const i = Math.min(firstSampleFrom(samples, nm), samples.length - 1);
	return i > 0 && nm - samples[i - 1].cumNM < samples[i].cumNM - nm ? i - 1 : i;
}

/** Every stretch of the route inside a zone, read exactly, as the alert
 *  lookahead reads a segment (notam/geometry.ts segmentRingCrossings,
 *  segmentCircleCrossings): each leg cut where it crosses the boundary, each
 *  piece classified by its midpoint with `contains`. A leg crossing no
 *  boundary lies wholly in or out, which its midpoint says. */
export function stretchesInside(
	legs: readonly RouteLeg[],
	shape: RouteShape,
	contains: (lat: number, lon: number) => boolean,
): Stretch[] {
	const out: Stretch[] = [];
	const b = shape.bbox;
	for (const [i, leg] of legs.entries()) {
		if (
			Math.max(leg.aLat, leg.bLat) < b.minLat ||
			Math.min(leg.aLat, leg.bLat) > b.maxLat ||
			Math.max(leg.aLon, leg.bLon) < b.minLon ||
			Math.min(leg.aLon, leg.bLon) > b.maxLon
		) {
			continue;
		}
		const ts: number[] = [];
		for (const ring of shape.rings) {
			ts.push(...segmentRingCrossings(leg.aLat, leg.aLon, leg.bLat, leg.bLon, ring));
		}
		for (const c of shape.circles) {
			ts.push(...segmentCircleCrossings(leg.aLat, leg.aLon, leg.bLat, leg.bLon, c.lat, c.lon, c.radiusM));
		}
		ts.sort((x, y) => x - y);
		const bounds = [0, ...ts, 1];
		let from: number | null = null;
		const close = (to: number): void => {
			out.push({ enterNM: leg.startNM + leg.lengthNM * from!, leaveNM: leg.startNM + leg.lengthNM * to, leg: i });
			from = null;
		};
		for (let k = 0; k + 1 < bounds.length; k++) {
			const mid = (bounds[k] + bounds[k + 1]) / 2;
			if (contains(leg.aLat + (leg.bLat - leg.aLat) * mid, leg.aLon + (leg.bLon - leg.aLon) * mid)) {
				from ??= bounds[k];
			} else if (from !== null) {
				close(bounds[k]);
			}
		}
		if (from !== null) {
			close(1);
		}
	}
	return out;
}

/** Every stretch of the route inside a zone or within `marginM` of it:
 *  stretchesInside over its circles grown by the margin, joined to where
 *  each leg runs within the margin of an edge of its rings
 *  (segmentNearSegment), merged where they meet. A margin of 0 is
 *  stretchesInside. */
export function stretchesNear(
	legs: readonly RouteLeg[],
	shape: RouteShape,
	contains: (lat: number, lon: number) => boolean,
	marginM: number,
): Stretch[] {
	if (marginM <= 0) {
		return stretchesInside(legs, shape, contains);
	}
	const b = shape.bbox;
	const padLat = marginM / M_PER_DEG;
	const cosLat = Math.cos((Math.max(Math.abs(b.minLat), Math.abs(b.maxLat)) * Math.PI) / 180);
	const padLon = padLat / Math.max(cosLat, 0.01);
	const box = { minLat: b.minLat - padLat, maxLat: b.maxLat + padLat, minLon: b.minLon - padLon, maxLon: b.maxLon + padLon };
	const circles = shape.circles.map((c) => ({ ...c, radiusM: c.radiusM + marginM }));
	const pieces = stretchesInside(
		legs,
		{ rings: shape.rings, circles, bbox: box },
		(lat, lon) => contains(lat, lon) || circles.some((c) => equirectangularDistanceM(lat, lon, c.lat, c.lon) <= c.radiusM),
	);
	for (const [i, leg] of legs.entries()) {
		const lo = { lat: Math.min(leg.aLat, leg.bLat) - padLat, lon: Math.min(leg.aLon, leg.bLon) - padLon };
		const hi = { lat: Math.max(leg.aLat, leg.bLat) + padLat, lon: Math.max(leg.aLon, leg.bLon) + padLon };
		if (hi.lat < b.minLat || lo.lat > b.maxLat || hi.lon < b.minLon || lo.lon > b.maxLon) {
			continue;
		}
		for (const ring of shape.rings) {
			for (let k = 0; k < ring.length; k++) {
				const [pLat, pLon] = ring[k];
				const [qLat, qLon] = ring[(k + 1) % ring.length];
				if (
					Math.max(pLat, qLat) < lo.lat ||
					Math.min(pLat, qLat) > hi.lat ||
					Math.max(pLon, qLon) < lo.lon ||
					Math.min(pLon, qLon) > hi.lon
				) {
					continue;
				}
				const t = segmentNearSegment(leg.aLat, leg.aLon, leg.bLat, leg.bLon, pLat, pLon, qLat, qLon, marginM);
				if (t) {
					pieces.push({ enterNM: leg.startNM + leg.lengthNM * t[0], leaveNM: leg.startNM + leg.lengthNM * t[1], leg: i });
				}
			}
		}
	}
	pieces.sort((x, y) => x.enterNM - y.enterNM);
	const out: Stretch[] = [];
	for (const p of pieces) {
		const last = out[out.length - 1];
		if (last && p.enterNM <= last.leaveNM + 1e-9) {
			last.leaveNM = Math.max(last.leaveNM, p.leaveNM);
		} else {
			out.push({ ...p });
		}
	}
	return out;
}

/** The stretches of the route inside a zone that no sample falls in: a
 *  corner the route clips, a zone narrower than the sampler's step
 *  (stretchesInside, less those a sample falls in). A walk adds them to what
 *  its samples found, so the stretches the samples see keep the distances
 *  every walk shares, and none is missed. */
export function stretchesBetweenSamples(
	legs: readonly RouteLeg[],
	samples: readonly RouteSample[],
	shape: RouteShape,
	contains: (lat: number, lon: number) => boolean,
): Stretch[] {
	return stretchesInside(legs, shape, contains).filter((st) => !sampleWithin(samples, st.enterNM, st.leaveNM));
}

/** The schedule's order: by distance, a leave before an enter at one point
 *  (you leave one airspace to enter the next), then by key. */
function eventOrder(a: RouteAirspaceEvent, b: RouteAirspaceEvent): number {
	if (a.atNM !== b.atNM) {
		return a.atNM - b.atNM;
	}
	if (a.kind !== b.kind) {
		return a.kind === 'leave' ? -1 : 1;
	}
	return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
}

const ringShape = (a: Airspace): RouteShape => ({ rings: airspaceRings(a), circles: [], bbox: a.bbox });

/** Walk the route, emitting an ordered enter/leave timeline. Airspaces active
 *  at the start enter at 0 NM; airspaces still active at the end are not
 *  "left" (the flight ends inside them, e.g. the destination CTR). */
export function computeAirspaceSchedule(
	waypoints: Waypoint[],
	airspaces: Airspace[],
	cruiseSpeedKt: number | null,
	defaultAltFt: number,
	terrain?: TerrainSample[] | null,
): RouteAirspaceEvent[] {
	const samples = sampleRoute(waypoints, defaultAltFt);
	if (samples.length === 0) {
		return [];
	}

	const box = waypointsBbox(waypoints);
	const candidates = airspaces.filter((a) => walkCandidate(a) && bboxesOverlap(box, a.bbox));
	const classRows = classedRows(airspaces, box);

	const kt = cruiseSpeedKt && cruiseSpeedKt > 0 ? cruiseSpeedKt : null;
	// Ground elevation per sample (routeTerrain's prefetch when the caller
	// has it): AGL floors and ceilings then test exactly instead of
	// conservatively, so an ASFC zone enters the schedule only where the
	// flight is really inside it.
	const ground = groundAtSamples(samples, terrain);
	const events: RouteAirspaceEvent[] = [];
	let prev = new Map<string, Airspace>();
	for (const [i, s] of samples.entries()) {
		const cur = activeAt(candidates, s.lat, s.lon, s.altFt, ground?.[i], classRows);
		// Sorted for deterministic output when several change at one sample.
		// Leaves are emitted before enters at the same point: you leave one
		// airspace to enter the next, so "leave A / enter B" reads in order.
		for (const k of [...prev.keys()].filter((k) => !cur.has(k)).sort()) {
			events.push(makeEvent('leave', s.cumNM, kt, prev.get(k)!));
		}
		for (const k of [...cur.keys()].filter((k) => !prev.has(k)).sort()) {
			events.push(makeEvent('enter', s.cumNM, kt, cur.get(k)!));
		}
		prev = cur;
	}
	const legs = routeLegs(waypoints);
	for (const a of candidates) {
		for (const st of stretchesBetweenSamples(legs, samples, ringShape(a), (lat, lon) => inAirspace(a, lat, lon))) {
			const g = ground?.[nearestSample(samples, st.enterNM)];
			const at = stretchMiddle(legs[st.leg], st);
			if (inBand(a, legAltFt(waypoints, st.leg, defaultAltFt), g, classesAt(classRows, at.lat, at.lon, g))) {
				events.push(makeEvent('enter', st.enterNM, kt, a), makeEvent('leave', st.leaveNM, kt, a));
			}
		}
	}
	return events.sort(eventOrder);
}

/** A temporary zone the schedule lists beside the airspaces: a
 *  supplement's zone or the area a NOTAM creates, keyed as its profile
 *  band (`sup:<supId>#<zone>`, `notam:<id>`), with its own geometry. */
export interface ScheduleZone {
	key: string;
	name: string;
	rings: [number, number][][];
	circles: { lat: number; lon: number; radiusM: number }[];
	bbox: Bbox;
	vLower: VLimit | null;
	vUpper: VLimit | null;
}

/** The temporary zones' entries and exits along the route at its planned
 *  levels: computeAirspaceSchedule's walk (the same samples, flat legs, the
 *  ground under an AGL limit) over zones carrying their own geometry, a
 *  ring or a circle. Each event is a restricted zone's, its type empty, its
 *  key the zone's and its radio none: the schedule names the unit that
 *  knows the zone's activity. */
export function temporaryZoneSchedule(
	waypoints: Waypoint[],
	zones: readonly ScheduleZone[],
	cruiseSpeedKt: number | null,
	defaultAltFt: number,
	terrain?: TerrainSample[] | null,
): RouteAirspaceEvent[] {
	const samples = sampleRoute(waypoints, defaultAltFt);
	if (samples.length === 0 || zones.length === 0) {
		return [];
	}
	const box = waypointsBbox(waypoints);
	const candidates = zones.filter((z) => bboxesOverlap(box, z.bbox));
	const kt = cruiseSpeedKt && cruiseSpeedKt > 0 ? cruiseSpeedKt : null;
	const ground = groundAtSamples(samples, terrain);
	const event = (kind: 'enter' | 'leave', atNM: number, z: ScheduleZone): RouteAirspaceEvent => ({
		kind,
		atNM,
		eteMin: kt ? (atNM / kt) * 60 : null,
		key: z.key,
		name: z.name,
		type: '',
		airClass: '',
		category: 'restricted',
		vLower: z.vLower,
		vUpper: z.vUpper,
		radio: [],
		workHr: '',
		rmkWorkHr: '',
	});
	const contains = (z: ScheduleZone, lat: number, lon: number): boolean =>
		z.rings.some((r) => pointInRing(lat, lon, r)) ||
		z.circles.some((c) => equirectangularDistanceM(lat, lon, c.lat, c.lon) <= c.radiusM);
	const events: RouteAirspaceEvent[] = [];
	let prev = new Map<string, ScheduleZone>();
	for (const [i, s] of samples.entries()) {
		const cur = new Map<string, ScheduleZone>();
		for (const z of candidates) {
			const b = z.bbox;
			if (s.lat < b.minLat || s.lat > b.maxLat || s.lon < b.minLon || s.lon > b.maxLon) {
				continue;
			}
			if (!inBand(z, s.altFt, ground?.[i])) {
				continue;
			}
			if (contains(z, s.lat, s.lon)) {
				cur.set(z.key, z);
			}
		}
		for (const k of [...prev.keys()].filter((k) => !cur.has(k)).sort()) {
			events.push(event('leave', s.cumNM, prev.get(k)!));
		}
		for (const k of [...cur.keys()].filter((k) => !prev.has(k)).sort()) {
			events.push(event('enter', s.cumNM, cur.get(k)!));
		}
		prev = cur;
	}
	const legs = routeLegs(waypoints);
	for (const z of candidates) {
		for (const st of stretchesBetweenSamples(legs, samples, z, (lat, lon) => contains(z, lat, lon))) {
			if (inBand(z, legAltFt(waypoints, st.leg, defaultAltFt), ground?.[nearestSample(samples, st.enterNM)])) {
				events.push(event('enter', st.enterNM, z), event('leave', st.leaveNM, z));
			}
		}
	}
	return events.sort(eventOrder);
}

export interface EnrouteFreqLine {
	/** The unit to call, by its published call sign ("SEINE - APPROCHE",
	 *  merged "SEINE / MELUN - APPROCHE" where two work one channel). */
	label: string;
	/** The channel to set. A line is ONE channel: a unit whose sectors use
	 *  different channels gives a line for each, in the order the leg meets
	 *  them (SEINE - INFORMATION 134.300 in SIV SEINE 3, then 120.330 in SIV
	 *  SEINE 4), the way the chart prints one frequency per box. */
	freq: string;
	/** Row keys of the airspaces served on this channel along the leg, entry
	 *  order, and only those: the live nav log matches the current / next
	 *  contact against them, and the hover flashes them. */
	keys: string[];
	/** A service-closure NOTAM withdraws this line's frequency: the display
	 *  strikes it and it never carries the contact tint; the seed / export
	 *  snapshot skips it (a seed is "the value to use"). `closedBy` names the
	 *  NOTAM for the tooltip. Closed lines are coalesced apart from open ones
	 *  and appended after them, so a closed sector can never merge into a
	 *  working co-frequency line. */
	closed?: boolean;
	closedBy?: string;
	/** The NOTAMs, by id, whose frequency change on a sector served here the
	 *  resolver could not tie to a published row: the channel may no longer
	 *  be the one in force. The sheet marks the line and names them. */
	flaggedBy?: string[];
}

/** Airspaces whose controlling unit (or FIS) a pilot must contact while flying:
 *  SIV (FIS) always; RMZ / TMZ-RMZ always (SERA.6005 radio watch); ICAO class
 *  B / C / D always; class A or E only under IFR (VFR cannot enter A and needs no
 *  contact in E); a CONTROLLED volume with no published class but a published
 *  frequency, since the class is what is missing, not the contact. An ATZ that
 *  publishes a frequency is one whatever its class (UK Rules of the Air 2015
 *  rule 11: permission or information before entry, a continuous watch, the
 *  position called on entering and leaving). Everything else (class F / G,
 *  R / D / P, TRA, activity, plain TMZ) is not a radio contact and is
 *  excluded. Matches the legislation summarised in AIRSPACE_CLASS_DESC. */
export function enrouteRelevant(
	ev: Pick<RouteAirspaceEvent, 'category' | 'type' | 'airClass' | 'radio'>,
	ifr: boolean,
): boolean {
	if (ev.category === 'siv') {
		return true;
	}
	if (ev.type === 'RMZ' || ev.type === 'TMZ-RMZ') {
		return true;
	}
	// 105 of the 144 UK ATZs are class G, each with its unit's radio.
	if (ev.type === 'ATZ' && ev.radio.length > 0) {
		return true;
	}
	const c = ev.airClass;
	if (c === 'B' || c === 'C' || c === 'D') {
		return true;
	}
	// A controlled volume whose class the publisher did not state, but
	// which publishes a frequency, is a contact: the missing class is a
	// gap in the data, not a statement that nobody need be called, and
	// the frequency is the evidence. Without this the nav log drops a
	// published channel the detail panel goes on showing (66 German ED-R
	// rows, 24 delegated-ATS areas). Restricted and danger areas stay
	// out: asking a controlling authority to cross one is a different act
	// from an enroute contact.
	if (c === '' && ev.category === 'controlled' && ev.radio.length > 0) {
		return true;
	}
	return (c === 'A' || c === 'E') && ifr;
}

/** The units the route walk can name over a point, by call sign (callKey):
 *  those on the workable channels of every walk candidate containing it
 *  laterally, at any level, that is a contact under some flight rules
 *  (enrouteRelevant under IFR, the wider set). An aerodrome line whose unit
 *  is one of these belongs to the airspace (format/radio.ts
 *  ownStationRadios). A unit only a class G ATZ or an R area publishes stays
 *  the aerodrome's, the one place the nav log names it. */
export function airspaceCallsAt(lat: number, lon: number, airspaces: Airspace[]): Set<string> {
	const named = airspaces.filter((a) => walkCandidate(a) && enrouteRelevant(a, true));
	const calls = new Set<string>();
	for (const a of lateralAt(named, lat, lon).values()) {
		for (const r of workableAirspaceRadios(a, a.radio)) {
			const f = formatFreqMHz(r.freq);
			const call = callKey(r.call);
			if (f !== '' && !isGuardFreq(f) && call !== '') {
				calls.add(call);
			}
		}
	}
	return calls;
}

/** The FIR-level FIS blanket (type FIC: PARIS / MARSEILLE Information and the
 *  overseas equivalents, split off SIV by cmd/fr on their FIR-ident+FS codeId).
 *  It spans the whole FIR from the surface, but its own AIP remark reads
 *  "Excluding areas where the flight information service is provided by an
 *  approach control unit", so where an APP-run SIV covers the flight THAT is
 *  the sector to call and this one is not. Vertically the SIV tops out well
 *  below it (SIV SEINE 1 SFC-FL065 under FIC PARIS SUD SFC-FL195); the schedule
 *  walk is altitude-aware, so above the SIV only the FIC is on the timeline and
 *  there is nothing to supersede. Structural argument: serves an Airspace row
 *  and a schedule event alike. */
export function isFirLevelFis(ev: { type: string }): boolean {
	return ev.type === 'FIC';
}

/** Is this an APP-run SIV offering a channel to work, the sector that
 *  supersedes the FIR-level blanket where it covers the flight? Only a SIV
 *  with a working channel counts, by the one recipe (contactLines): 18 of
 *  the 102 French SIV rows have none, a sector whose frequency a
 *  service-closure NOTAM withdrew (r.closed) counts the same way, and so
 *  does one publishing guard alone. Letting any of them drop the FIC would
 *  leave no working FIS frequency at all, exactly when the FIC is the unit
 *  the band calls. */
function supersedesFic(ev: RouteAirspaceEvent): boolean {
	return (
		ev.category === 'siv' &&
		!isFirLevelFis(ev) &&
		contactLines(ev.radio, 'airspace', zoneLabel(ev.type, ev.name)).length > 0
	);
}

/** "SEINE / MELUN - APPROCHE" from ["SEINE - APPROCHE", "MELUN - APPROCHE"]: factor
 *  the common leading word(s) and list the distinct tails, else a common trailing
 *  word instead, which is the shape a call sign takes ("<place> - <service>").
 *  Falls back to the full labels joined " / " when neither a prefix nor a suffix
 *  leaves every label a distinct word. */
function mergeContactLabels(labels: string[]): string {
	if (labels.length === 1) {
		return labels[0];
	}
	const split = labels.map((l) => l.split(' ').filter(Boolean));

	// Common leading words: "TMA SEINE 1 / 2 / 5" from "TMA SEINE 1..5".
	let p = 0;
	while (split[0][p] !== undefined && split.every((s) => s[p] === split[0][p])) {
		p++;
	}
	if (p > 0 && split.every((s) => s.length > p)) {
		const prefix = split[0].slice(0, p).join(' ');
		const tails = split.map((s) => s.slice(p).join(' '));
		return `${prefix} ${tails.join(' / ')}`;
	}

	// No usable prefix: factor a common trailing word (the location name), so
	// co-located zones of different type read "CTR / RMZ MELUN".
	let q = 0;
	while (
		split[0][split[0].length - 1 - q] !== undefined &&
		split.every((s) => s[s.length - 1 - q] === split[0][split[0].length - 1 - q])
	) {
		q++;
	}
	if (q > 0 && split.every((s) => s.length > q)) {
		const suffix = split[0].slice(split[0].length - q).join(' ');
		const heads = split.map((s) => s.slice(0, s.length - q).join(' '));
		return `${heads.join(' / ')} ${suffix}`;
	}

	return labels.join(' / ');
}

/** One unit's channel in one airspace the leg crosses, as sectorPairs reads it
 *  off a schedule event and coalesceEnrouteFreqs merges it. A `closedBy` (the
 *  NOTAM id, possibly '') marks a channel a service-closure NOTAM withdrew,
 *  a `flaggedBy` the airspace's unplaced frequency changes. */
interface EnroutePair {
	label: string;
	freq: string;
	key: string;
	closedBy?: string;
	flaggedBy?: string[];
}

/** The channel each unit offers in ONE airspace: its radios grouped by call
 *  sign, the way the chart labels an airspace box ("SEINE App. 118.050") and
 *  ENR 2.1 hangs the frequency off the call sign rather than the airspace name,
 *  each reduced to the one channel to set there, the choice the band makes for
 *  that airspace (contactLines). A sector publishing its unit's whole set still
 *  names one channel. The working and the withdrawn channels are chosen apart,
 *  so a unit with one of each keeps both, the struck one said. */
function sectorPairs(ev: RouteAirspaceEvent): EnroutePair[] {
	const zone = zoneLabel(ev.type, ev.name);
	const byLabel = new Map<string, { open: string[]; closed: string[]; closedBy: Map<string, string> }>();
	for (const r of sortRadios(ev.radio)) {
		const f = formatFreqMHz(r.freq);
		// Guard is never the channel to set, the band's own rule
		// (contactLines): offered alone, the nav log printed it as the leg's.
		if (!f || isGuardFreq(f)) {
			continue;
		}
		const label = airspaceRadioLabel(r, zone);
		let unit = byLabel.get(label);
		if (!unit) {
			unit = { open: [], closed: [], closedBy: new Map() };
			byLabel.set(label, unit);
		}
		if (!r.closed) {
			if (!unit.open.includes(f)) {
				unit.open.push(f);
			}
		} else if (!unit.closed.includes(f)) {
			unit.closed.push(f);
			// The provenance rides the resolver's own row shape; the pure walk
			// reads it duck-typed so it stays state-free.
			const src = (r as { closedBy?: { source?: { notam?: { id?: string } } } }).closedBy?.source
				?.notam?.id;
			unit.closedBy.set(f, src ?? '');
		}
	}
	// An unplaced change is the airspace's, so every channel it offers wears it.
	const flagged = ev.freqFlaggedBy?.length ? { flaggedBy: ev.freqFlaggedBy } : {};
	const out: EnroutePair[] = [];
	for (const [label, unit] of byLabel) {
		if (unit.open.length > 0) {
			out.push({ label, freq: preferredChannel(unit.open.join(' / ')), key: ev.key, ...flagged });
		}
		if (unit.closed.length > 0) {
			const freq = preferredChannel(unit.closed.join(' / '));
			out.push({ label, freq, key: ev.key, closedBy: unit.closedBy.get(freq) ?? '', ...flagged });
		}
	}
	return out;
}

/** A leg's lines from its pairs: one line per CHANNEL, in the order the leg meets
 *  them. Units on one channel share its line, their call signs factored ("SEINE /
 *  MELUN - APPROCHE"); a unit met on two channels gets two lines, each naming only
 *  the airspaces served on it, so the live nav log bolds the channel of the
 *  contact in force and the hover flashes that channel's sectors. Merged by call
 *  sign instead, SIV SEINE 3 (134.300) and SIV SEINE 4 (120.330) read as one
 *  line keeping the first channel, the one line naming both sectors.
 *
 *  Withdrawn channels are grouped apart and land AFTER the working lines: grouped
 *  together, a closed sector would fold into an open co-frequency line, and half
 *  a merged line cannot be struck. The working answer reads first, the withdrawn
 *  one under it. A line is flagged by every unplaced change of the sectors it
 *  serves, since its channel may not be in force over any one of them. */
function coalesceEnrouteFreqs(pairs: EnroutePair[]): EnrouteFreqLine[] {
	const byChannel = (side: EnroutePair[]): EnrouteFreqLine[] => {
		const groups = new Map<
			string,
			{ labels: string[]; keys: string[]; closedBy: string | undefined; flaggedBy: string[] }
		>();
		for (const p of side) {
			let g = groups.get(p.freq);
			if (!g) {
				g = { labels: [], keys: [], closedBy: p.closedBy, flaggedBy: [] };
				groups.set(p.freq, g);
			}
			if (!g.labels.includes(p.label)) {
				g.labels.push(p.label);
			}
			if (!g.keys.includes(p.key)) {
				g.keys.push(p.key);
			}
			for (const id of p.flaggedBy ?? []) {
				if (!g.flaggedBy.includes(id)) {
					g.flaggedBy.push(id);
				}
			}
		}
		return [...groups].map(([freq, g]) => ({
			label: mergeContactLabels(g.labels),
			freq,
			keys: g.keys,
			...(g.closedBy !== undefined ? { closed: true, closedBy: g.closedBy } : {}),
			...(g.flaggedBy.length > 0 ? { flaggedBy: g.flaggedBy } : {}),
		}));
	};
	return [
		...byChannel(pairs.filter((p) => p.closedBy === undefined)),
		...byChannel(pairs.filter((p) => p.closedBy !== undefined)),
	];
}

/** A line's identity within its leg: its channel, working or struck. Unique by
 *  construction (coalesceEnrouteFreqs gives a channel at most one open and one
 *  closed line), where the text is not: an open and a struck line can read the
 *  same, and one text prints on many legs over different sectors. The nav log
 *  keys its rows on it, and its hover on it plus the leg's from-waypoint. */
export function enrouteLineId(l: Pick<EnrouteFreqLine, 'freq' | 'closed'>): string {
	return `${l.closed ? 'closed' : 'open'}|${l.freq}`;
}

/** Does a leg's enroute line take the live contact ink for airspace `key`,
 *  whose channel the band sets is `freq`? An airspace worked by several units
 *  (a CTR's approach and tower) has a line per channel: the one the band sets
 *  is inked, where every one of them was, which said more than the band does.
 *  None is inked when no line carries that channel: the sheet resolves its
 *  lines over the planned flight and the band at the display instant, so a
 *  frequency change taking effect mid-flight leaves the log's line on the new
 *  channel while the band still sets the old one, and inking every line of
 *  the airspace then bolded a channel not yet in force. Pure. */
export function contactLineInked(
	f: Pick<EnrouteFreqLine, 'freq' | 'closed' | 'keys'>,
	key: string | null | undefined,
	freq: string | null | undefined,
): boolean {
	return key != null && freq != null && !f.closed && f.keys.includes(key) && f.freq === freq;
}

/** Does the union of `covers` (any order, overlaps allowed) span [from, to] up
 *  to `tol`? Sweep in start order extending the reach: sorted that way, a gap
 *  opening before the next interval starts can never be filled by a later one.
 *  Pure. */
function intervalCovered(
	covers: { enterNM: number; leaveNM: number }[],
	from: number,
	to: number,
	tol: number,
): boolean {
	let reach = from;
	for (const c of [...covers].sort((a, b) => a.enterNM - b.enterNM)) {
		if (reach >= to - tol) {
			return true;
		}
		if (c.enterNM > reach + tol) {
			return false;
		}
		reach = Math.max(reach, c.leaveNM);
	}
	return reach >= to - tol;
}

/** Per-leg enroute contact frequencies. For each leg (the hop leaving waypoint i),
 *  every airspace ACTIVE anywhere along that leg whose class requires contact
 *  (enrouteRelevant) contributes each of its units on the one channel it offers
 *  there (sectorPairs), one line per channel ({ label: "SEINE - INFORMATION",
 *  freq: "134.300", keys: [SEINE 1, SEINE 2, SEINE 3] }), co-frequency units
 *  merged (coalesceEnrouteFreqs). The FIR-level FIS
 *  blanket (isFirLevelFis) is dropped from a leg an APP-run SIV covers whole,
 *  since the FIC is not the sector to call there. Built from the enter/leave
 *  schedule (radios already override-resolved by the caller) and the nav-log leg
 *  boundaries (legCumNM[i] = cumulative NM at the END of leg i; the last entry is the
 *  route total). Returns one entry per leg (length legCumNM.length); index by
 *  from-waypoint (the last waypoint has no outbound leg). Radio-less airspaces are
 *  skipped. Pure. */
export function enrouteFreqsByLeg(
	schedule: RouteAirspaceEvent[],
	legCumNM: number[],
	ifr: boolean,
): EnrouteFreqLine[][] {
	const nLegs = legCumNM.length;
	const out: EnrouteFreqLine[][] = Array.from({ length: nLegs }, () => []);
	if (nLegs === 0) {
		return out;
	}
	const totalNM = legCumNM[nLegs - 1];
	// Reconstruct each airspace's active spans from the enter/leave timeline, kept in
	// ENTER order (route order) so each leg's lines read as the flight meets the
	// airspaces, not as it leaves them. A span is pushed when its enter is seen
	// (default leave = totalNM, the flight ending inside it) and openIdx points the
	// later leave back to it.
	const spans: { enterNM: number; leaveNM: number; ev: RouteAirspaceEvent }[] = [];
	const openIdx = new Map<string, number>();
	for (const ev of schedule) {
		if (ev.kind === 'enter') {
			openIdx.set(ev.key, spans.length);
			spans.push({ enterNM: ev.atNM, leaveNM: totalNM, ev });
		} else {
			const i = openIdx.get(ev.key);
			if (i !== undefined) {
				spans[i].leaveNM = ev.atNM;
				openIdx.delete(ev.key);
			}
		}
	}

	// A small epsilon keeps a span touching a leg boundary on the correct side: an
	// airspace left exactly at the from-waypoint, or entered exactly at the
	// to-waypoint, is not listed on this leg.
	const EPS = 1e-6;
	for (let i = 0; i < nLegs; i++) {
		const start = i === 0 ? 0 : legCumNM[i - 1];
		const end = legCumNM[i];
		const seen = new Set<string>(); // dedupe an airspace within the leg (re-entry / multi-span)
		const pairs: EnroutePair[] = []; // (unit, its channel in one airspace), entry order
		// The APP-run SIV stretches of this leg, which supersede the FIC
		// blanket below.
		const sivCover = spans.filter(
			(s) => s.leaveNM > start + EPS && s.enterNM < end - EPS && supersedesFic(s.ev),
		);
		for (const s of spans) {
			if (s.leaveNM <= start + EPS || s.enterNM >= end - EPS) {
				continue; // no overlap with (start, end)
			}
			if (seen.has(s.ev.key) || !enrouteRelevant(s.ev, ifr)) {
				continue;
			}
			// Drop the FIR-level FIS only where a SIV covers this stretch WHOLE:
			// a leg running out of SIV cover keeps it, because for the rest of
			// the leg the FIC really is the sector to call. Tested per span and
			// before `seen`, so a FIC re-entered later in the leg is judged on
			// its own stretch. EPS, not a sampler-sized slop: adjacent sectors
			// hand over at the SAME cumNM (the walk emits the leave and the
			// enter at one sample), so real SIV cover is exactly contiguous.
			if (
				isFirLevelFis(s.ev) &&
				intervalCovered(sivCover, Math.max(s.enterNM, start), Math.min(s.leaveNM, end), EPS)
			) {
				continue;
			}
			seen.add(s.ev.key);
			// Named by the UNIT, not the airspace: keyed on the airspace, every
			// unit serving it flattened into one line, and CTR PARIS, worked by
			// three different approaches, read as nineteen numbers with nothing
			// to say which belonged to whom. The airspace keeps its own column
			// in the radio schedule below.
			pairs.push(...sectorPairs(s.ev));
		}
		out[i] = coalesceEnrouteFreqs(pairs);
	}
	return out;
}

/** The airspaces the climb out of an aerodrome departure and the descent
 *  into an aerodrome destination cross. Every leg flies flat at its level
 *  (sampleRoute), so a volume over the field wholly below that level (a CTR
 *  from the surface to 2000 ft, SIV CHEVREUSE 2 to 1500 ft) never reaches
 *  the walk: these are the walk's candidates containing the endpoint whose
 *  band meets the stretch from the ground to the leg's level, read off the
 *  walk's own first and last samples, as enter events at the endpoint's
 *  distance, in the order the flight meets them: the climb by floor, the
 *  descent by ceiling. The volumes at the level itself come too, the
 *  adjoining leg listing them already. Empty for an endpoint that is no
 *  aerodrome. */
export function endpointColumns(
	waypoints: Waypoint[],
	airspaces: Airspace[],
	defaultAltFt: number,
	terrain?: TerrainSample[] | null,
): { departure: RouteAirspaceEvent[]; destination: RouteAirspaceEvent[] } {
	const samples = sampleRoute(waypoints, defaultAltFt);
	if (samples.length === 0) {
		return { departure: [], destination: [] };
	}
	const ends = [samples[0], samples[samples.length - 1]];
	const ground = groundAtSamples(ends, terrain);
	const candidates = airspaces.filter(walkCandidate);
	const classRows = classedRows(airspaces, waypointsBbox(waypoints));
	const column = (k: number, w: Waypoint): RouteAirspaceEvent[] => {
		if (w.kind !== 'airport') {
			return [];
		}
		const e = ends[k];
		const g = ground?.[k] ?? GROUND_UNKNOWN;
		// The climb meets a volume at its floor, lowest first, the descent at
		// its ceiling, highest first; the key breaks a tie.
		const met = (a: Airspace): number =>
			k === 0
				? a.vLower
					? floorMinFt(a.vLower, g.minFt)
					: -Infinity
				: -(a.vUpper ? ceilingMaxFt(a.vUpper, g.maxFt) : Infinity);
		const classes = classesAt(classRows, e.lat, e.lon, g);
		return [...lateralAt(candidates, e.lat, e.lon).values()]
			.filter((a) => inColumn(a, e.altFt, g, classes))
			.sort((a, b) => {
				const d = met(a) - met(b);
				return d < 0 ? -1 : d > 0 ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
			})
			.map((a) => makeEvent('enter', e.cumNM, null, a));
	};
	return {
		departure: column(0, waypoints[0]),
		destination: column(1, waypoints[waypoints.length - 1]),
	};
}

/** Does the airspace's band meet the stretch from the ground to `levelFt`?
 *  inBand's reading of the two limits: the floor below the level, or at it
 *  where the rules give the shared level to the airspace above
 *  (`ownsLevel`), the ceiling above the ground: the lowest ground under the
 *  sample, or any ceiling at all when the ground is unknown. */
function inColumn(a: Airspace, levelFt: number, g: GroundBand, classes: ClassesAt): boolean {
	const lo = a.vLower ? floorMinFt(a.vLower, g.minFt) : -Infinity;
	const hi = a.vUpper ? ceilingMaxFt(a.vUpper, g.maxFt) : Infinity;
	const under = lo < levelFt || (lo === levelFt && ownsLevel('floor', levelFt, a.airClass, levelRegime(a.source), classes));
	return under && hi > (g.minFt ?? -Infinity);
}

/** An endpoint column's contact lines, by a leg's recipe (enrouteRelevant,
 *  sectorPairs, one line per channel, the FIR-level blanket dropped where an
 *  APP-run SIV in the column offers a channel), less every line whose
 *  channel the row or the one beside it already prints: the adjoining
 *  leg's (`leg`) and the aerodrome's own (`blockFreqs`, single channels).
 *  The row prints each channel once, its keyed list holding no repeat. */
export function endpointFreqLines(
	column: readonly RouteAirspaceEvent[],
	ifr: boolean,
	leg: readonly EnrouteFreqLine[],
	blockFreqs: readonly string[],
): EnrouteFreqLine[] {
	const sivServes = column.some(supersedesFic);
	const pairs = column
		.filter((ev) => enrouteRelevant(ev, ifr) && !(sivServes && isFirLevelFis(ev)))
		.flatMap(sectorPairs);
	const printed = new Set([
		...leg.map(enrouteLineId),
		...blockFreqs.map((freq) => enrouteLineId({ freq })),
	]);
	return coalesceEnrouteFreqs(pairs).filter((l) => !printed.has(enrouteLineId(l)));
}

/** One contactable airspace's active stretch along the route: an enter/leave
 *  pair from the schedule timeline, kept only for airspaces whose unit a pilot
 *  must contact (enrouteRelevant) AND that carry a usable frequency. leaveNM is
 *  Infinity when the flight ends inside the airspace, so containment tests at
 *  the route's total distance need no special case. */
export interface ContactSpan {
	enterNM: number;
	leaveNM: number;
	/** The enter event (label fields + the caller's override-resolved radio). */
	ev: RouteAirspaceEvent;
}

/** The contact resolution at one along-route position: the airspace whose unit
 *  the flight should be talking to (null outside every contactable span), the
 *  one it talks to after the next change (null when the current contact simply
 *  ends, or when nothing changes ahead), and where that change happens. */
export interface ContactState {
	current: ContactSpan | null;
	next: ContactSpan | null;
	/** Along-route distance (NM) of the next contact change; null when none. */
	boundaryNM: number | null;
	/** Where the CURRENT contact took over, as a schedule row to point at: its
	 *  own enter, or the LEAVE of the span that was covering it until then (the
	 *  handover a pilot hears as "leaving the TMA, back to the FIS"). Without
	 *  it a fallback would point at an enter row far up the route (the FIS
	 *  entered at 0 NM) and the schedule's highlight would jump backwards.
	 *  Non-decreasing along the route by construction. Null with no contact. */
	handover: { span: ContactSpan; kind: 'enter' | 'leave' } | null;
}

/** The schedule's contactable spans, in enter (route) order: the airspaces the
 *  nav log's enroute-frequency lines brief (enrouteRelevant) that carry at
 *  least one usable frequency: one that is published AND not withdrawn by a
 *  service-closure NOTAM (r.closed). A sector whose every frequency is closed
 *  drops out here, which is what hands the contact to the published unit
 *  underneath (the FIC blanket the closure NOTAM itself designates). Same
 *  open-index span reconstruction as enrouteFreqsByLeg; a span never left
 *  stays open to Infinity. Pure. */
export function buildContactSpans(schedule: RouteAirspaceEvent[], ifr: boolean): ContactSpan[] {
	const spans: ContactSpan[] = [];
	const openIdx = new Map<string, number>();
	for (const ev of schedule) {
		if (ev.kind === 'enter') {
			// Usable is what the band can set: a line of the one recipe
			// (contactLines), which drops a withdrawn channel and guard, and
			// names a channel naming no station after its zone. A span over
			// guard alone read "—" on the band.
			if (
				!enrouteRelevant(ev, ifr) ||
				contactLines(ev.radio, 'airspace', zoneLabel(ev.type, ev.name)).length === 0
			) {
				continue;
			}
			openIdx.set(ev.key, spans.length);
			spans.push({ enterNM: ev.atNM, leaveNM: Infinity, ev });
		} else {
			const i = openIdx.get(ev.key);
			if (i !== undefined) {
				spans[i].leaveNM = ev.atNM;
				openIdx.delete(ev.key);
			}
		}
	}
	return spans;
}

/** The contactable spans a service closure removed: airspaces the nav log
 *  briefs (enrouteRelevant) that carry a closed frequency and no usable open
 *  one. buildContactSpans drops these; the live selector reads them back to
 *  stamp "who WOULD have been the contact" provenance on the unit that
 *  replaced them (docs/nav-live.md). Same reconstruction. Pure. */
export function closedContactSpans(schedule: RouteAirspaceEvent[], ifr: boolean): ContactSpan[] {
	const spans: ContactSpan[] = [];
	const openIdx = new Map<string, number>();
	for (const ev of schedule) {
		if (ev.kind === 'enter') {
			if (
				!enrouteRelevant(ev, ifr) ||
				!ev.radio.some((r) => r.closed) ||
				ev.radio.some((r) => formatFreqMHz(r.freq) !== '' && !r.closed)
			) {
				continue;
			}
			openIdx.set(ev.key, spans.length);
			spans.push({ enterNM: ev.atNM, leaveNM: Infinity, ev });
		} else {
			const i = openIdx.get(ev.key);
			if (i !== undefined) {
				spans[i].leaveNM = ev.atNM;
				openIdx.delete(ev.key);
			}
		}
	}
	return spans;
}

/** The service tier deciding which of several overlapping contacts the flight
 *  is actually talking to: the controlling unit of controlled airspace (class
 *  B/C/D, A/E under IFR) over an RMZ's self-announce frequency over the FIS
 *  (SIV) watch. Entering a lower tier never takes over (a SIV sector handover
 *  underneath a CTR does not touch the tower contact). Exported so the live
 *  chain can ask whether a unit outranks the FIS watch, which is what lets a
 *  departure aerodrome keep the contact until it does. */
export function contactTier(ev: RouteAirspaceEvent): number {
	if (ev.category === 'siv') {
		return 0;
	}
	if (ev.type === 'RMZ' || ev.type === 'TMZ-RMZ') {
		return 1;
	}
	return 2;
}

/** Does `s` outrank `best` as the contact in force? The service tier first
 *  (contactTier), then the APP-run SIV over the FIR-level FIS blanket
 *  (isFirLevelFis: a flight inside a SIV is never handed PARIS Information by
 *  a nesting or recency tiebreak, which is what keeps this in step with the
 *  nav log's frequency lines), then the most recently entered (max enterNM,
 *  ties to the innermost = min leaveNM, then to the later span in route
 *  order). Pure. */
export function outranksContact(s: ContactSpan, best: ContactSpan): boolean {
	const tier = contactTier(s.ev);
	const bestTier = contactTier(best.ev);
	if (tier !== bestTier) {
		return tier > bestTier;
	}
	const fis = isFirLevelFis(s.ev);
	const bestFis = isFirLevelFis(best.ev);
	if (fis !== bestFis) {
		return bestFis;
	}
	return s.enterNM > best.enterNM || (s.enterNM === best.enterNM && s.leaveNM <= best.leaveNM);
}

/** Resolve the contact at dNM: among the spans containing d
 *  (enterNM <= d < leaveNM) the one that outranksContact all the others, so a
 *  CTR entered inside a SIV takes over and leaving it falls back to the
 *  still-open SIV. `next` scans the span edges ahead of dNM for the first
 *  position where that resolution changes key. Pure. */
export function contactStateAt(spans: ContactSpan[], dNM: number): ContactState {
	const top = (d: number): ContactSpan | null => {
		let best: ContactSpan | null = null;
		for (const s of spans) {
			if (!(s.enterNM <= d && d < s.leaveNM)) {
				continue;
			}
			if (best === null || outranksContact(s, best)) {
				best = s;
			}
		}
		return best;
	};
	const current = top(dNM);
	// Where this contact took over: its own enter, unless a span that outranked
	// it has ended since (leaving a CTR or a TMA hands the flight back to the
	// FIS underneath, and THAT leave is the handover the schedule points at).
	let handover: ContactState['handover'] = current ? { span: current, kind: 'enter' } : null;
	if (current) {
		let atNM = current.enterNM;
		for (const s of spans) {
			if (!Number.isFinite(s.leaveNM) || s.leaveNM > dNM || s.leaveNM <= atNM) {
				continue;
			}
			// The same ladder that resolved the contact, so "who was covering me"
			// and "who wins" cannot drift: leaving a SIV under the FIC points at
			// the SIV's leave row, the handover a pilot actually hears.
			if (outranksContact(s, current)) {
				atNM = s.leaveNM;
				handover = { span: s, kind: 'leave' };
			}
		}
	}
	const edges = [...new Set(spans.flatMap((s) => [s.enterNM, s.leaveNM]))]
		.filter((b) => Number.isFinite(b) && b > dNM)
		.sort((x, y) => x - y);
	for (const b of edges) {
		const t = top(b);
		if ((t?.ev.key ?? '') !== (current?.ev.key ?? '')) {
			return { current, next: t, boundaryNM: b, handover };
		}
	}
	return { current, next: null, boundaryNM: null, handover };
}

/** One stretch of the route over which a given contact is THE one in force. */
export interface ContactStretch {
	key: string;
	fromNM: number;
	toNM: number;
}

/** Which contact is in force over each stretch of the route: the spans cut at
 *  every edge, each interval resolved through the SAME `contactStateAt` ladder
 *  the nav log and the in-flight band read, and adjacent intervals with the
 *  same winner coalesced.
 *
 *  This is what lets a vertical profile draw a FIS sector honestly. The
 *  sectors NEST - at 2000 ft over Melun a flight is inside both SIV SEINE 1
 *  and FIC PARIS SUD - so a band per sector says nothing about which one to
 *  call, and two frequencies with no answer is worse than none. The stretches
 *  say it: the AIP settles it on the FIC row's own remark ("Excluding areas
 *  where the flight information service is provided by an approach control
 *  unit"), `outranksContact` implements it, and the chart emphasises the
 *  sector over the stretch it wins.
 *
 *  `toNM` is clamped to `totalNM`, since a span the flight never leaves
 *  carries Infinity. Pure. */
export function contactStretches(spans: ContactSpan[], totalNM: number): ContactStretch[] {
	const edges = [...new Set(spans.flatMap((s) => [s.enterNM, Math.min(s.leaveNM, totalNM)]))]
		.filter((d) => Number.isFinite(d) && d >= 0 && d <= totalNM)
		.sort((a, b) => a - b);
	const out: ContactStretch[] = [];
	for (let i = 0; i + 1 < edges.length; i++) {
		const from = edges[i];
		const to = edges[i + 1];
		if (to - from <= 1e-9) {
			continue;
		}
		// Resolve at the MIDPOINT: an edge belongs to the interval that starts
		// there, and contactStateAt's window is [enter, leave).
		const key = contactStateAt(spans, (from + to) / 2).current?.ev.key ?? '';
		if (key === '') {
			continue;
		}
		const last = out[out.length - 1];
		if (last && last.key === key && Math.abs(last.toNM - from) <= 1e-9) {
			last.toNM = to;
			continue;
		}
		out.push({ key, fromNM: from, toNM: to });
	}
	return out;
}

/** Absolute schedule row index of the span's ENTER event, by object identity
 *  (spans hold the enter events of the very schedule array they were built
 *  from). Null defensively when the span came from another array. Pure. */
export function contactEnterRowIdx(
	schedule: RouteAirspaceEvent[],
	span: ContactSpan,
): number | null {
	const i = schedule.indexOf(span.ev);
	return i >= 0 ? i : null;
}

/** Absolute schedule row index of the span's LEAVE event: kind 'leave', same
 *  key, atNM equal to the span's leaveNM (the value buildContactSpans copied
 *  from exactly this event; a degenerate equal-atNM re-entry resolves to the
 *  first match, which renders identically). Null while the span is open
 *  (leaveNM Infinity). Pure. */
export function contactLeaveRowIdx(
	schedule: RouteAirspaceEvent[],
	span: ContactSpan,
): number | null {
	if (!Number.isFinite(span.leaveNM)) {
		return null;
	}
	for (let i = 0; i < schedule.length; i++) {
		const ev = schedule[i];
		if (ev.kind === 'leave' && ev.key === span.ev.key && ev.atNM === span.leaveNM) {
			return i;
		}
	}
	return null;
}

export interface AirspaceSpan {
	/** Along-route distance (NM) where the ground track enters the ring. */
	enterNM: number;
	/** Along-route distance (NM) where it leaves (totalNM if it ends inside). */
	leaveNM: number;
}

export interface AirspaceCorridorBand {
	key: string;
	/** Airspace id: matches NOTAM references (activation links join on it);
	 *  `key` addresses one row (the id/key convention). */
	id: string;
	name: string;
	type: string;
	category: AirspaceCategory;
	vLower: VLimit | null;
	vUpper: VLimit | null;
	airClass: string;
	/** The published entry conditions per traffic category
	 *  (Airspace.entry): the forbidden-crossing tier reads them through the
	 *  shared zoneEntryAction. */
	entry: EntryConditions;
	/** The R/D/P designator or ICAO class chip, precomputed. */
	badge: { text: string; kind: 'class' | 'zone' } | null;
	/** One span per disjoint lateral crossing; a route that re-enters a ring
	 *  laterally yields multiple spans. */
	spans: AirspaceSpan[];
	/** Whose rules decide a level it shares with the airspace beside it
	 *  (levelRegime, by its publisher), SERA's when absent. */
	regime?: LevelRegime | undefined;
}

/** A row the route profile charts as a band: every row but the FIR family,
 *  class G only where what the volume IS names a filter row of its own
 *  (kindNamesRow), or where it is an ATZ. */
export function profileBandRow(a: Pick<Airspace, 'category' | 'airClass' | 'type'>): boolean {
	// Class G airspace is clutter on the profile, unless what the volume IS
	// names a row of its own: 22 of the 23 French RMZs are filed as class G,
	// and SERA.6005(a) wants a call before entering one. Aerial activity and
	// the FIS sectors are NOT dropped here any more: the walk reports what
	// the track crosses and the pilot's filter rows decide what is drawn,
	// which is the better split and the only way those rows can exist. A FIS
	// sector earns its band because 94 of the 110 French ones have their
	// CEILING inside the VFR band, so which sector is in force changes with
	// ALTITUDE, and a vertical profile is the only surface that can show
	// where in a climb that happens. An ATZ wants two-way contact whatever
	// its class (UK Rules of the Air rule 11, the alerts' clearance tier):
	// 105 of the 144 UK ATZs are class G, as are 40 Italian ones.
	return scheduleRelevant(a) && (a.airClass !== 'G' || kindNamesRow(a) || a.type === 'ATZ');
}

/** A lateral-only sibling of computeAirspaceSchedule: every airspace whose ring
 *  the ground track crosses (no altitude test), as one band per airspace
 *  carrying its disjoint lateral crossings. Drives the route vertical profile,
 *  where bands are drawn at their floor/ceiling so the pilot sees zones passed
 *  under or over, not just penetrated. FIRs are excluded (scheduleRelevant), as
 *  in the schedule: the whole route is always inside one, so a full-width FIR
 *  band is noise (and would push the chart ceiling to the FIR top). Class G
 *  airspace is excluded too, as profile clutter, unless its kind names a filter
 *  row of its own (kindNamesRow: an RMZ, a TMZ, a D area). `keep` picks
 *  other rows (the profile doc's class lookup reads the classed ones). Pure. */
export function computeAirspaceCorridorSpans(
	waypoints: Waypoint[],
	airspaces: Airspace[],
	keep: (a: Airspace) => boolean = profileBandRow,
): AirspaceCorridorBand[] {
	// Altitude unused: the profile shows every laterally-crossed airspace, drawn
	// at its own floor/ceiling so the pilot sees zones passed under or over.
	const samples = sampleRoute(waypoints, 0);
	if (samples.length === 0) {
		return [];
	}
	const totalNM = samples[samples.length - 1].cumNM;

	const box = waypointsBbox(waypoints);
	const candidates = airspaces.filter((a) => keep(a) && bboxesOverlap(box, a.bbox));

	const open = new Map<string, { enterNM: number; a: Airspace }>();
	const bands = new Map<string, AirspaceCorridorBand>();
	const bandFor = (a: Airspace): AirspaceCorridorBand => {
		let bnd = bands.get(a.key);
		if (!bnd) {
			bnd = {
				key: a.key,
				id: a.id,
				name: a.name,
				type: a.type,
				category: a.category,
				vLower: a.vLower,
				vUpper: a.vUpper,
				airClass: a.airClass,
				entry: a.entry,
				badge: airspaceBadge(a),
				spans: [],
				regime: levelRegime(a.source),
			};
			bands.set(a.key, bnd);
		}
		return bnd;
	};

	// Walk the samples, tracking the open span per airspace key. A key present
	// then absent closes a span; absent then present opens one. Lateral re-entry
	// yields multiple spans for one key.
	for (const s of samples) {
		const cur = lateralAt(candidates, s.lat, s.lon);
		for (const [key, a] of cur) {
			if (!open.has(key)) {
				open.set(key, { enterNM: s.cumNM, a });
			}
		}
		const closing: string[] = [];
		for (const [key, o] of open) {
			if (!cur.has(key)) {
				bandFor(o.a).spans.push({ enterNM: o.enterNM, leaveNM: s.cumNM });
				closing.push(key);
			}
		}
		for (const key of closing) {
			open.delete(key);
		}
	}
	// Close spans still open at the route end.
	for (const [, o] of open) {
		bandFor(o.a).spans.push({ enterNM: o.enterNM, leaveNM: totalNM });
	}
	const legs = routeLegs(waypoints);
	for (const a of candidates) {
		for (const st of stretchesBetweenSamples(legs, samples, ringShape(a), (lat, lon) => inAirspace(a, lat, lon))) {
			bandFor(a).spans.push({ enterNM: st.enterNM, leaveNM: st.leaveNM });
		}
	}
	for (const band of bands.values()) {
		band.spans.sort((x, y) => x.enterNM - y.enterNM);
	}
	return [...bands.values()];
}

/** How far under a US class A floor its cap sits: the US gives class A its
 *  floor (AIM 3-2-2, "from 18,000 feet MSL"), so a VFR leg capped there
 *  would fly inside it. Under SERA the floor is the cap, a level shared with
 *  class A belonging to the less restrictive airspace below. */
const US_CLASS_A_CAP_FT = 100;

/** The cap (ft AMSL, >0) a VFR leg a->b keeps to under the lowest floor of
 *  the already-filtered Class A candidates whose ring it laterally crosses,
 *  or null when it crosses none: the floor itself, a US floor less
 *  US_CLASS_A_CAP_FT. Samples the single leg at STEP_NM (both endpoints
 *  included) like the corridor walk. */
function legClassAFloor(a: Waypoint, b: Waypoint, candidates: Airspace[]): number | null {
	if (candidates.length === 0) {
		return null;
	}
	const d = equirectangularDistanceM(a.lat, a.lon, b.lat, b.lon) / NM_TO_METERS;
	const seg = Math.max(1, Math.ceil(d / STEP_NM));
	let floor: number | null = null;
	for (let k = 0; k <= seg; k++) {
		const f = k / seg;
		const lat = a.lat + (b.lat - a.lat) * f;
		const lon = a.lon + (b.lon - a.lon) * f;
		for (const x of candidates) {
			const bx = x.bbox;
			if (lat < bx.minLat || lat > bx.maxLat || lon < bx.minLon || lon > bx.maxLon) {
				continue;
			}
			// Conservative minimum (an AGL Class A floor, unseen in practice,
			// would cap the leg low: the safe direction; metre floors convert).
			const floorFt = x.vLower ? floorMinFt(x.vLower) : 0;
			// Surface-based Class A (floor <= 0) is skipped: a VFR flight cannot duck
			// under it, so it must not force the leg to 0 ft. Only test the ring when
			// this candidate could actually lower the floor.
			if (floorFt <= 0) {
				continue;
			}
			const ft = levelRegime(x.source) === 'us' ? floorFt - US_CLASS_A_CAP_FT : floorFt;
			if (floor !== null && ft >= floor) {
				continue;
			}
			if (inAirspace(x, lat, lon)) {
				floor = ft;
			}
		}
	}
	return floor;
}

/** The cap under the lowest Class A floor (ft AMSL) the leg a->b laterally
 *  crosses, or null when it crosses none: the floor, a US one less
 *  US_CLASS_A_CAP_FT (legClassAFloor). Lateral only (no altitude test), so
 *  the result can drive the leg's planned altitude without circularity.
 *  Surface-based Class A (floor <= 0) is ignored. Pre-filters to airClass
 *  'A' + the leg's bbox, and the route-wide computeAutoAltitudes pre-filters
 *  once and shares legClassAFloor. */
export function classAFloorForLeg(a: Waypoint, b: Waypoint, classA: Airspace[]): number | null {
	const box = waypointsBbox([a, b]);
	const candidates = classA.filter((x) => x.airClass === 'A' && bboxesOverlap(box, x.bbox));
	return legClassAFloor(a, b, candidates);
}

/** The lower vertical limit of the lowest Class A laterally over the point
 *  (lat, lon), or null when none. This is the VFR ceiling there - the altitude /
 *  flight level you must stay below. The lowest is ordered by feet (FL -> x100),
 *  but the original limit is returned so a flight-level floor stays "FL 065" rather
 *  than collapsing to 6500. Surface-based Class A (floor <= 0 ft) is ignored. */
export function classAFloorAt(lat: number, lon: number, airspaces: Airspace[]): VerticalLimit | null {
	let bestFt: number | null = null;
	let best: VerticalLimit | null = null;
	for (const x of airspaces) {
		if (x.airClass !== 'A' || !x.lower || !x.vLower) {
			continue;
		}
		const bx = x.bbox;
		if (lat < bx.minLat || lat > bx.maxLat || lon < bx.minLon || lon > bx.maxLon) {
			continue;
		}
		const ft = floorMinFt(x.vLower);
		if (ft <= 0 || (bestFt !== null && ft >= bestFt)) {
			continue;
		}
		if (inAirspace(x, lat, lon)) {
			bestFt = ft;
			best = x.lower;
		}
	}
	return best;
}

/** The "Classe A 1500" / "Classe A FL 065" label for a Class A floor, matching the
 *  source nav-log format: a flight-level floor stays a flight level, an altitude
 *  shows its bare value. Used by the nav-log notes banner and the YAML `airspace`. */
export function classACeilingLabel(lower: VerticalLimit): string {
	const [, val, uom] = lower;
	// i18n-ignore: 'Classe A ...' is SIA nav-log vocabulary, locale-invariant (docs/i18n.md rule 10)
	return `Classe A ${uom === 'FL' ? `FL ${val}` : val}`;
}

/** Per-leg cap under the lowest Class A floor (ft AMSL) the leg laterally
 *  crosses under the VFR rule (legClassAFloor: the floor, a US one less
 *  US_CLASS_A_CAP_FT), or null (no crossing / VFR off / no airspace data).
 *  One entry per leg (waypoints.length - 1). The per-leg cap both
 *  computeAutoAltitudes and the semicircular snap clamp to. Pure. */
export function classAFloorsForLegs(
	waypoints: Waypoint[],
	vfr: boolean,
	classA: Airspace[] | null,
): (number | null)[] {
	const n = waypoints.length;
	if (n < 2) {
		return [];
	}
	// Pre-filter Class A candidates once for the whole route (they're few).
	const candidates: Airspace[] = [];
	if (vfr && classA) {
		const box = waypointsBbox(waypoints);
		for (const x of classA) {
			if (x.airClass === 'A' && bboxesOverlap(box, x.bbox)) {
				candidates.push(x);
			}
		}
	}
	const floors: (number | null)[] = [];
	for (let i = 0; i + 1 < n; i++) {
		floors.push(legClassAFloor(waypoints[i], waypoints[i + 1], candidates));
	}
	return floors;
}

/** Per-leg target altitude (ft) under the VFR Class A rule: each leg defaults to
 *  `defaultFt`, but a leg that laterally crosses Class A while VFR is on is
 *  capped to `min(defaultFt, lowest crossed Class A floor)` (cap only, never
 *  raised). VFR off or no airspace data -> every leg is `defaultFt`. One entry
 *  per leg (waypoints.length - 1). Pure. */
export function computeAutoAltitudes(
	waypoints: Waypoint[],
	vfr: boolean,
	defaultFt: number,
	classA: Airspace[] | null,
): number[] {
	return classAFloorsForLegs(waypoints, vfr, classA).map((floor) =>
		floor !== null && floor < defaultFt ? floor : defaultFt,
	);
}

/** Per-leg answer to "may a transition altitude be in force at this leg's
 *  planned level?" (true = the transition-layer advisory is allowed). France
 *  publishes transition altitudes per TMA only (AIP ENR 1.7), so a leg inside
 *  the French metropolitan FIRs and clear of every controlled terminal volume
 *  flies the en-route regime where no TA, hence no transition layer, exists;
 *  the neighbouring states publish blanket TAs (UK 3000 ft, ES 6000 ft,
 *  US 18000 ft), so any leg not provably in that French regime answers true.
 *  Conservative on every unknown: no airspace data, no French FIR rows, a
 *  border-crossing leg, or an AGL floor without terrain (resolved low by
 *  inBand, i.e. more likely inside) all keep the advisory. The volume test
 *  keys on category 'controlled' (TMA / CTR / CTA / DLG-ATS: the Geneva and
 *  Basel delegated areas are typed DLG-ATS, so a type list would miss them);
 *  a level below a floor counts as under the shelf, the en-route side, and
 *  one at it goes where the shared-level rule gives it (inBand with the
 *  classes there). One entry per leg. Pure. */
export function transitionAltitudesInForce(
	waypoints: Waypoint[],
	airspaces: Airspace[] | null,
): boolean[] {
	const n = waypoints.length;
	if (n < 2) {
		return [];
	}
	if (!airspaces) {
		return new Array<boolean>(n - 1).fill(true);
	}
	const frFirs = airspaces.filter(
		(a) => a.type === 'FIR' && (firIdent(a)?.startsWith('LF') ?? false),
	);
	if (frFirs.length === 0) {
		return new Array<boolean>(n - 1).fill(true);
	}
	const box = waypointsBbox(waypoints);
	const controlled = airspaces.filter(
		(a) => a.category === 'controlled' && bboxesOverlap(box, a.bbox),
	);
	const out: boolean[] = [];
	for (let i = 0; i + 1 < n; i++) {
		out.push(legTaInForce(waypoints[i], waypoints[i + 1], frFirs, controlled));
	}
	return out;
}

/** One leg of transitionAltitudesInForce: true as soon as any sample leaves
 *  the French FIRs or sits inside a controlled volume at the leg's level. */
function legTaInForce(
	a: Waypoint,
	b: Waypoint,
	frFirs: Airspace[],
	controlled: Airspace[],
): boolean {
	// Per-leg model: the leg flies at its from-waypoint's level.
	const altFt = a.alt;
	const d = equirectangularDistanceM(a.lat, a.lon, b.lat, b.lon) / NM_TO_METERS;
	const seg = Math.max(1, Math.ceil(d / STEP_NM));
	for (let k = 0; k <= seg; k++) {
		const f = k / seg;
		const lat = a.lat + (b.lat - a.lat) * f;
		const lon = a.lon + (b.lon - a.lon) * f;
		if (!insideAnyRing(lat, lon, frFirs)) {
			return true;
		}
		for (const x of controlled) {
			const bx = x.bbox;
			if (lat < bx.minLat || lat > bx.maxLat || lon < bx.minLon || lon > bx.maxLon) {
				continue;
			}
			if (inAirspace(x, lat, lon) && inBand(x, altFt, GROUND_UNKNOWN, classesAt(controlled, lat, lon))) {
				return true;
			}
		}
	}
	return false;
}

function insideAnyRing(lat: number, lon: number, list: Airspace[]): boolean {
	for (const x of list) {
		const bx = x.bbox;
		if (lat < bx.minLat || lat > bx.maxLat || lon < bx.minLon || lon > bx.maxLon) {
			continue;
		}
		if (inAirspace(x, lat, lon)) {
			return true;
		}
	}
	return false;
}

/** Where the planned routes sit relative to the French metropolitan FIRs
 *  (the LF-prefixed FIR rows; overseas FIRs carry other prefixes): `inside`
 *  when any sampled point of any route lies within one, `outside` when any
 *  lies beyond them all. Legs are sampled at STEP_NM like the
 *  transition-altitude walk, so a border-hugging leg between two French
 *  waypoints still reports its excursion. Null when the airspace dataset (or
 *  its French FIR rows) is unavailable; the printed-chart zone pick then
 *  falls back to FRANCE. Pure. */
export function frenchFirPresence(
	routesWaypoints: readonly (readonly { lat: number; lon: number }[])[],
	airspaces: Airspace[] | null,
): { inside: boolean; outside: boolean } | null {
	if (!airspaces) {
		return null;
	}
	const frFirs = airspaces.filter(
		(a) => a.type === 'FIR' && (firIdent(a)?.startsWith('LF') ?? false),
	);
	if (frFirs.length === 0) {
		return null;
	}
	let inside = false;
	let outside = false;
	const probe = (lat: number, lon: number): void => {
		if (insideAnyRing(lat, lon, frFirs)) {
			inside = true;
		} else {
			outside = true;
		}
	};
	for (const wps of routesWaypoints) {
		if (wps.length === 1) {
			probe(wps[0].lat, wps[0].lon);
		}
		for (let i = 0; i + 1 < wps.length; i++) {
			const a = wps[i];
			const b = wps[i + 1];
			const d = equirectangularDistanceM(a.lat, a.lon, b.lat, b.lon) / NM_TO_METERS;
			const seg = Math.max(1, Math.ceil(d / STEP_NM));
			for (let k = 0; k <= seg; k++) {
				const f = k / seg;
				probe(a.lat + (b.lat - a.lat) * f, a.lon + (b.lon - a.lon) * f);
			}
			if (inside && outside) {
				return { inside, outside };
			}
		}
	}
	return { inside, outside };
}

/** The default transition altitude (ft) when neither an aerodrome nor a
 *  blanket FIR value applies: the common French per-TMA value, printed on
 *  the SIA VFR charts only when a TMA differs (AIP France ENR 1.7). */
export const DEFAULT_TRANSITION_ALT_FT = 5000;

/** Blanket transition altitudes of the neighbouring States, keyed on the
 *  containing FIR's ICAO ident prefix (UK AIP ENR 1.7 "3000 FT except in,
 *  or beneath" the notified TMAs; AIP Espana ENR 1.7 6000 ft nationally,
 *  LE mainland + GC Canaries; 14 CFR 91.121 18 000 ft, the pruatlas KZxx
 *  centres). France is deliberately absent: it publishes TAs per TMA only,
 *  so the 5000 ft default covers it. No GE-prefixed FIR exists (Ceuta /
 *  Melilla sit under GC/LE rows and their aerodromes publish 6000). */
export type BlanketRegion = 'uk' | 'be' | 'es' | 'us';

const BLANKET_TA: { prefix: string; valueFt: number; region: BlanketRegion }[] = [
	{ prefix: 'EG', valueFt: 3000, region: 'uk' },
	// Brussels FIR: 4 500 ft AMSL except the Luxembourg TMA (eAIP ENR 1.7);
	// ELLX publishes its own TA in the airports dataset, which wins.
	{ prefix: 'EB', valueFt: 4500, region: 'be' },
	{ prefix: 'LE', valueFt: 6000, region: 'es' },
	{ prefix: 'GC', valueFt: 6000, region: 'es' },
	{ prefix: 'K', valueFt: 18000, region: 'us' },
];

export interface DerivedTransitionAlt {
	valueFt: number;
	source:
		| { kind: 'aip'; ident: string } // lowest published aerodrome TA
		| { kind: 'blanket'; region: BlanketRegion } // containing-FIR blanket, named by the catalogs
		| { kind: 'default' }; // DEFAULT_TRANSITION_ALT_FT
}

/** The automatic transition altitude for a set of routes, in three tiers:
 *
 *  1. The LOWEST published TA among the airport-anchored waypoints of every
 *     route (flight levels begin at the lowest TA in play, the planning
 *     convention); ties resolve to the alphabetically first ident so the
 *     provenance is deterministic.
 *  2. No aerodrome TA: the lowest blanket value of the FIR-family rows
 *     containing any waypoint. The candidate set is `firIdent(a) != null`
 *     rows, NOT `type === 'FIR'`: the overlay dedup keeps fr's LECB row
 *     typed UIR (shadowing the es/pruatlas FIR rows), and firIdent spans
 *     the whole FIR / UIR / OCA / ARTCC family.
 *  3. Nothing matched (free-waypoint route in France, no airspace data):
 *     the 5000 ft default.
 *
 *  Pure; the reactive wrapper (state/transitionAlt.svelte.ts) memoises it
 *  and supplies the ident resolver. */
export function derivedTransitionAltFt(
	waypointLists: Waypoint[][],
	taByRefId: (refId: string) => number | null,
	airspaces: Airspace[] | null,
): DerivedTransitionAlt {
	let bestFt = Infinity;
	let bestIdent = '';
	const seen = new Set<string>();
	for (const wps of waypointLists) {
		for (const w of wps) {
			if (w.kind !== 'airport' || !w.refId || seen.has(w.refId)) {
				continue;
			}
			seen.add(w.refId);
			const ta = taByRefId(w.refId);
			if (ta === null || ta <= 0) {
				continue;
			}
			if (ta < bestFt || (ta === bestFt && w.refId < bestIdent)) {
				bestFt = ta;
				bestIdent = w.refId;
			}
		}
	}
	if (bestFt !== Infinity) {
		return { valueFt: bestFt, source: { kind: 'aip', ident: bestIdent } };
	}
	if (airspaces) {
		const firs: { row: Airspace; ident: string }[] = [];
		for (const a of airspaces) {
			const ident = firIdent(a);
			if (ident) {
				firs.push({ row: a, ident });
			}
		}
		let blanket: { valueFt: number; region: BlanketRegion } | null = null;
		for (const wps of waypointLists) {
			for (const w of wps) {
				for (const f of firs) {
					const bx = f.row.bbox;
					if (w.lat < bx.minLat || w.lat > bx.maxLat || w.lon < bx.minLon || w.lon > bx.maxLon) {
						continue;
					}
					if (!inAirspace(f.row, w.lat, w.lon)) {
						continue;
					}
					const entry = BLANKET_TA.find((b) => f.ident.startsWith(b.prefix));
					if (entry && (blanket === null || entry.valueFt < blanket.valueFt)) {
						blanket = { valueFt: entry.valueFt, region: entry.region };
					}
				}
			}
		}
		if (blanket) {
			return { valueFt: blanket.valueFt, source: { kind: 'blanket', region: blanket.region } };
		}
	}
	return { valueFt: DEFAULT_TRANSITION_ALT_FT, source: { kind: 'default' } };
}

/** The national cruising-level regime for a set of routes: `US_REGIME` when
 *  any waypoint lies inside a `K`-prefix FIR ring (the ARTCC family, the same
 *  containment test `derivedTransitionAltFt` uses for the US blanket TA), else
 *  `EU_REGIME`. US and European routes never mix for this app's GA aircraft,
 *  so one regime per route-set is sufficient; the FIR-containment walk mirrors
 *  the TA derivation so the two stay consistent. Pure; the reactive wrapper
 *  (state/cruisingRegime.svelte.ts) memoises it. */
export function cruisingRegimeForRoutes(
	waypointLists: Waypoint[][],
	airspaces: Airspace[] | null,
): CruisingRegime {
	if (!airspaces) {
		return EU_REGIME;
	}
	const usFirs: Airspace[] = [];
	for (const a of airspaces) {
		if (firIdent(a)?.startsWith('K')) {
			usFirs.push(a);
		}
	}
	if (usFirs.length === 0) {
		return EU_REGIME;
	}
	for (const wps of waypointLists) {
		for (const w of wps) {
			for (const a of usFirs) {
				const bx = a.bbox;
				if (w.lat < bx.minLat || w.lat > bx.maxLat || w.lon < bx.minLon || w.lon > bx.maxLon) {
					continue;
				}
				if (inAirspace(a, w.lat, w.lon)) {
					return US_REGIME;
				}
			}
		}
	}
	return EU_REGIME;
}
