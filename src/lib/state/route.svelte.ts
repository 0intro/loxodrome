/* Flight-route state. The user can draw several routes (each a list of waypoints
 * placed freely or snapped to an airport / navaid); `routes` holds them all plus
 * which one is active, and `routeSettings` holds the corridor / cruise / altitude /
 * wind settings shared by every route. Only the active route is edited; the
 * nav-log and vertical-profile read the active route; the map draws all of them;
 * the NOTAM fetch unions every route's corridor. The routes and the planning
 * settings persist across reloads through state/routePersist.ts (the route-file
 * grammar in localStorage, restored at boot; a ?file= URL wins over it); the view
 * state (previews, selection), the undo history and the ids stay session-only.
 *
 * Coordinates are stored as `lat` / `lon` to match the data layer (Airport.lon,
 * Navaid.lon), the geodesy helpers and the autorouter fetch. Leaflet's
 * `e.latlng.lng` is the same longitude value; callers pass it as the `lon`
 * argument (positional), and `[wp.lat, wp.lon]` feeds Leaflet directly. */

import { DEFAULT_AERODROME_RADIUS_NM, DEFAULT_CORRIDOR_RADIUS_NM } from '$lib/route/notamCorridor';
import { SOFIA_MAX_RADIUS_NM } from '$lib/sofia/client';
import { equirectangularDistanceM } from '$lib/notam/geometry';
import type { LatLon } from '$lib/notam/types';
import { NM_TO_METERS } from '$lib/notam/units';
import { cruisingRegimeForRoutes } from '$lib/route/airspaces';
import { computeCruiseAltitudes, type CruisingRegime } from '$lib/route/cruisingLevels';
import { parseCoordToken, formatGarminCoord } from '$lib/route/coordToken';
import { decimalYearFromDate } from '$lib/route/magnetic';
import { reconstructPositions } from '$lib/route/reconstruct';
import {
	chooseAnchors,
	routeAnchors,
	routeStrays,
	type AnchorItem,
	type WaypointResolver,
} from '$lib/route/anchorChoice';
import {
	addRouteTo,
	removeRouteFrom,
	setActiveIn,
	moveRouteIn,
	moveRouteToIn,
	departureSlot,
	type RouteListState,
} from '$lib/route/routeList';
import { insertDirectTo } from '$lib/route/directTo';
import { orderedTrips } from '$lib/aircraft/trips';
import { windAloft } from './windAloft.svelte';
import { filter, followRouteRules } from './filter.svelte';
import { readItem, removeItem, writeItem } from './persist';
import type { Airspace } from '$lib/data/airspaces';
import { normalizePlanName, type LoadedRoute, type LoadedSettings } from '$lib/route/yaml';

export type WaypointKind = 'free' | 'airport' | 'navaid';

export interface Waypoint {
	/** Session-unique id (a monotonic counter; see newId). */
	id: string;
	lat: number;
	lon: number;
	kind: WaypointKind;
	/** Airport ICAO (upper-case) or Navaid.id when anchored; absent for free. */
	refId?: string | undefined;
	/** ICAO / navaid ident, shown in the list and on the marker. */
	ident?: string | undefined;
	/** Airport / navaid name. */
	label?: string | undefined;
	/** Navaid frequency label (from navaidFreqLabel); absent for airports/free. */
	freq?: string | undefined;
	/** Altitude in feet of the leg LEAVING this waypoint (per-leg model): leg i
	 *  (wp[i] -> wp[i+1]) flies at wp[i].alt. Seeded from defaultAltitudeFt,
	 *  editable. Unused on the last waypoint (it has no outbound leg). */
	alt: number;
	/** True while the leg altitude is auto-managed by the VFR Class A rule (see
	 *  applyAutoAltitudes); set false the moment the user edits this leg's
	 *  altitude, after which it is never auto-overwritten until reset. */
	altAuto: boolean;
	/** Manual wind override for the leg LEAVING this waypoint (per-leg model,
	 *  like alt): direction the wind blows FROM (° true) and speed (kt). Both
	 *  absent = automatic (the forecast when enabled, else the global manual
	 *  wind). Set together via setWaypointWind, cleared via clearWaypointWind;
	 *  round-trips as leg.wind_dir / leg.wind_speed in the route file. */
	windDirDeg?: number | undefined;
	windSpeedKt?: number | undefined;
	/** Free-text nav-log note for this waypoint; round-trips as `notes`. */
	notes?: string | undefined;
	/** Manual frequencies for this waypoint's nav-log cell (multi-line free
	 *  text, one frequency per line). Absent = automatic (the airport radios +
	 *  enroute contact lines computed by the sheet). Set via setWaypointFreqs
	 *  (typing the automatic content or clearing hands the cell back to auto),
	 *  reverted via clearWaypointFreqs; round-trips as `frequencies_manual` in
	 *  the route file (the `frequencies` snapshot stays saved-only). */
	freqsManual?: string | undefined;
	/** True when this free waypoint's position was dead-reckoned from a saved leg
	 *  course + distance on load (a name-only waypoint with no coords); it is an
	 *  approximation, drawn with a dashed pin. Cleared once the user drags or
	 *  re-snaps the point. Session-only: never written on save (a re-save bakes the
	 *  reconstructed coords in as an ordinary free point). */
	estimated?: boolean | undefined;
	/** True when the pilot chose this waypoint's FEATURE: a snap on the map, a
	 *  context-menu add or insert, a Direct-To, an autocomplete pick. Such a
	 *  waypoint keeps its feature through every edit of the route field, where
	 *  one resolved from text is chosen again from the route around it each
	 *  time (route/anchorChoice.ts): an identifier can name several features,
	 *  and the text says only which identifier. Cleared by a drag off the
	 *  feature. Session-only: never written on save. */
	picked?: boolean | undefined;
}

/** Fields needed to add a waypoint anchored to an airport or navaid. */
export interface WaypointAnchor {
	lat: number;
	lon: number;
	kind: 'airport' | 'navaid';
	refId: string;
	ident: string;
	label?: string | undefined;
	freq?: string | undefined;
}

/** A snap target for placing or moving a waypoint: the position and identity to
 *  copy onto it. Either a nearby airport / navaid feature (an anchored kind with
 *  refId / ident) or an existing route waypoint reused at its own spot, a free
 *  custom point included (kind 'free', label = its name). A WaypointAnchor is a
 *  WaypointSnap, so the feature-resolution paths still produce a valid snap. */
export interface WaypointSnap {
	lat: number;
	lon: number;
	kind: WaypointKind;
	refId?: string | undefined;
	ident?: string | undefined;
	label?: string | undefined;
	freq?: string | undefined;
}

/** One drawn route. */
export interface Route {
	/** Session-unique id (`route-N`, monotonic; never reused). */
	id: string;
	/** Custom tab-label override; null derives the label from the endpoints. */
	name: string | null;
	waypoints: Waypoint[];
	selectedWaypointId: string | null;
	/** Alternate (diversion) route: attaches to the nearest preceding
	 *  non-alternate route (interleave convention trip 1, alternate 1,
	 *  trip 2, ...). Absent = a trip. */
	alternate?: boolean | undefined;
}

/** Cap on the number of routes (palette size + NOTAM fetch cost). */
export const MAX_ROUTES = 6;

/** The cruise speed (kt) planned with when neither the flight plan nor the
 *  selected aircraft states one: no plane selected, or a data sheet without
 *  a cruise section. Shown in grey like any automatic speed. */
export const DEFAULT_CRUISE_KT = 100;

/** The route workspace: every drawn route, the active one, and the plan's own
 *  descriptive name. Invariant: list is non-empty and activeId always names a
 *  member.
 *
 *  `planName` is the plan's IDENTITY, not route content, and it sits
 *  deliberately outside the undo history (recordUndo below) and outside
 *  planSig (state/activePlan.svelte.ts): the catalog rename writes the stored
 *  row and this field in ONE action, so undoing one half, or reading the pair
 *  as an unstored edit, could only ever desynchronise them. An undo or a redo
 *  across a load clears it (crossLoad). */
export const routes = $state<{ list: Route[]; activeId: string; planName: string | null }>({
	list: [{ id: 'route-1', name: null, waypoints: [], selectedWaypointId: null }],
	activeId: 'route-1',
	planName: null,
});

const AIRSPACES_ON_ROUTE_KEY = 'loxodrome:airspaces-on-route';
const AIRSPACE_MARGIN_NM_KEY = 'loxodrome:airspace-margin-nm';
const AIRSPACE_MARGIN_FT_KEY = 'loxodrome:airspace-margin-ft';
const MIN_ALT_DANGER_KEY = 'loxodrome:min-alt-danger';
const FLIGHT_PARAMS_OPEN_KEY = 'loxodrome:flight-params-open';

/** How far beside the route, and over or under its path, an airspace still
 *  counts as the route's under "Show only route airspaces", by default: UK
 *  AIP ENR 1.4-1 §1.3 recommends planning "not closer than 2 NM from the
 *  boundary" and "at least 200 FT" above or below, the CAA's "Take 2"
 *  (CAP 1535), the one figure the official texts give. */
export const DEFAULT_AIRSPACE_MARGIN_NM = 2;
export const DEFAULT_AIRSPACE_MARGIN_FT = 200;
/** The widest margins the boxes take. */
export const MAX_AIRSPACE_MARGIN_NM = 10;
export const MAX_AIRSPACE_MARGIN_FT = 2000;

/** A stored margin within 0 and `max`, else null (the default). */
function storedMargin(key: string, max: number): number | null {
	const raw = readItem(key);
	const v = raw === null ? NaN : Number(raw);
	return Number.isFinite(v) && v >= 0 && v <= max ? v : null;
}

/** Settings shared by every route (the nav log / profile / NOTAM fetch read
 *  these, not the per-route waypoints). */
export const routeSettings = $state<{
	/** The NOTAM corridor's half-width (NM), which the route NOTAM fetch,
	 *  the briefing verdict, the route NOTAM filter, the plan's SIGMETs and
	 *  the terrain pins read. */
	corridorRadiusNM: number;
	/** The radius (NM) a SOFIA briefing scans around each route's departure
	 *  and destination, 1 to SOFIA_MAX_RADIUS_NM. */
	aerodromeRadiusNM: number;
	/** Transient: the corridor-width field is focused, so the map previews the
	 *  active route's corridor band. Driven by the input's focus/blur, not a
	 *  planning setting and not serialized. */
	corridorPreview: boolean;
	/** Corridor half-width (NM each side of track) for the per-leg
	 *  minimum-safe-altitude terrain / obstacle scan. */
	minAltCorridorRadiusNM: number;
	/** Transient: the MSA-corridor field is focused, so the map previews the
	 *  active route's MSA corridor band. Driven by the field's focus, not
	 *  serialized. */
	minAltCorridorPreview: boolean;
	/** The flight plan's own cruise speed (kt), a manual override: null =
	 *  automatic, the selected aircraft's speed (state/aircraft.svelte.ts
	 *  automaticCruiseSpeedKt), which the Route tab shows in grey. Round-trips
	 *  as the file's `settings.cruise_speed`, written only when set. */
	cruiseSpeedKt: number | null;
	/** The selected aircraft's cruise setting the plan flies, by its name in
	 *  the sheet (aircraft/schema.ts CruiseSetting); null = the sheet's
	 *  default. Round-trips as `settings.cruise_setting`, written only when
	 *  set. */
	cruiseSetting: string | null;
	/** The plan's own fuel flow (L/h), beside its own speed: null = the
	 *  setting's. Round-trips as `settings.cruise_consumption`, written only
	 *  when set. */
	cruiseConsumptionLph: number | null;
	/** Altitude (ft) each auto leg uses by default (and the cap ceiling under the
	 *  VFR Class A rule). */
	defaultAltitudeFt: number;
	/** Flight rules. When on (VFR), an auto leg that crosses Class A is capped to
	 *  the Class A floor; when off (IFR), the rule is disabled. Also picks the
	 *  column of the table of cruising levels (VFR +500 ft) when the
	 *  semicircular option is on. */
	vfr: boolean;
	/** Semicircular cruising levels (ICAO Annex 2 / SERA Appendix 3, applicable
	 *  per SERA.5005(g) above 3000 ft over the surface): auto legs snap to the
	 *  level for their magnetic track, manually set legs are flagged in the UI,
	 *  never rewritten. Round-trips through the route file's settings block. */
	semicircular: boolean;
	/** Transition altitude (ft) manual override; null = automatic, the lowest
	 *  AIP TA among the aerodromes any route touches, else the containing
	 *  FIRs' blanket value, else 5000 ft (`state/transitionAlt.svelte.ts`;
	 *  every display surface reads `effectiveTransitionAltFt()`). Planned
	 *  levels above the effective TA are flown, shown and edited as flight
	 *  levels. */
	transitionAltitudeFt: number | null;
	/** The plan's manual wind: direction the wind blows FROM (° true) and
	 *  speed (kt). Every leg flies it under a Manual wind source
	 *  (windAloft.useForecastForLegs off), only the legs the forecast misses
	 *  under a Forecast one; a leg's own override beats it either way. Null
	 *  leaves those legs' MH and ETE/W blank. Round-trips as the file's
	 *  `settings.wind_dir` / `wind_speed`, written only as a pair. */
	windDirDeg: number | null;
	windSpeedKt: number | null;
	/** Display preference, persisted under a key of its own and never in the
	 *  workspace doc (docs/preferences.md): when on, the map shows only the
	 *  airspaces the routes fly through, hiding the rest and overriding the
	 *  Layers-tab airspace category toggles, which say so while it applies
	 *  (routeAirspaceFilterActive). Written through setAirspacesOnRouteOnly. */
	airspacesOnRouteOnly: boolean;
	/** Display preferences, persisted like airspacesOnRouteOnly: how far
	 *  beside the route (NM) and over or under its path (ft) an airspace still
	 *  counts as the route's. Null is the default in force
	 *  (DEFAULT_AIRSPACE_MARGIN_NM / _FT), the box's grey placeholder. Read
	 *  through airspaceMargin(), written through setAirspaceMarginNM / Ft. */
	airspaceMarginNM: number | null;
	airspaceMarginFt: number | null;
	/** Transient: while the lateral margin box is focused, the radius (NM)
	 *  the map previews beside the active route, the value being typed (an
	 *  emptied box the default it hands back), null otherwise. Driven by the
	 *  box, not serialized. */
	airspaceMarginPreview: number | null;
	/** Display preference, persisted like airspacesOnRouteOnly: when on, the
	 *  map highlights the cells of the active route's minimum-altitude corridor
	 *  where the terrain / obstacle minimum safe altitude (+500 ft) exceeds the
	 *  planned leg altitude, i.e. the patches where flying the planned level
	 *  busts the clearance floor. Additive, so it hides nothing. Written
	 *  through setMinAltDangerOn. */
	minAltDangerOn: boolean;
	/** Display preference, persisted like airspacesOnRouteOnly: the Route
	 *  tab's Flight parameters unfolded, the automatic values' rows shown
	 *  rather than the one line naming them. Written through
	 *  setFlightParamsOpen. */
	flightParamsOpen: boolean;
	/** When on, the nav log lists each airport waypoint's published COM frequencies
	 *  (any active frequency-change NOTAM applied) under its report banner and saves
	 *  them in the route file. Default on. */
	airportFreqsInNavlog: boolean;
	/** When on, the nav log lists each leg's controlling / FIS frequencies (Class A
	 *  IFR / B / C / D / E IFR, SIV, RMZ) under its from-waypoint and saves them in
	 *  the route file. Default on. */
	enrouteFreqsInNavlog: boolean;
	/** When on, the nav log shows the VOR radial banner in each waypoint's notes cell:
	 *  the tuned station (ident + frequency) and the QDR / QDM magnetic radial of the
	 *  leg leaving it. Saved in the route file. Default on. */
	vorRadialsInNavlog: boolean;
}>({
	corridorRadiusNM: DEFAULT_CORRIDOR_RADIUS_NM,
	aerodromeRadiusNM: DEFAULT_AERODROME_RADIUS_NM,
	corridorPreview: false,
	minAltCorridorRadiusNM: 5,
	minAltCorridorPreview: false,
	cruiseSpeedKt: null,
	cruiseSetting: null,
	cruiseConsumptionLph: null,
	defaultAltitudeFt: 2000,
	vfr: true,
	semicircular: true,
	transitionAltitudeFt: null,
	windDirDeg: null,
	windSpeedKt: null,
	airspacesOnRouteOnly: readItem(AIRSPACES_ON_ROUTE_KEY) === 'on',
	airspaceMarginNM: storedMargin(AIRSPACE_MARGIN_NM_KEY, MAX_AIRSPACE_MARGIN_NM),
	airspaceMarginFt: storedMargin(AIRSPACE_MARGIN_FT_KEY, MAX_AIRSPACE_MARGIN_FT),
	airspaceMarginPreview: null,
	minAltDangerOn: readItem(MIN_ALT_DANGER_KEY) === 'on',
	flightParamsOpen: readItem(FLIGHT_PARAMS_OPEN_KEY) === 'on',
	airportFreqsInNavlog: true,
	enrouteFreqsInNavlog: true,
	vorRadialsInNavlog: true,
});

/** Set the route's flight-rules flag and drive the NOTAM Flight-rules filter to
 *  match: VFR hides IFR-only NOTAMs, IFR hides VFR-only. The single entry point
 *  so the Route-tab toggle and a loaded route file behave the same. autorouter's
 *  API can't filter by traffic and SOFIA still fetches both, so this is purely
 *  the (client-side) display filter, applied uniformly to every NOTAM source.
 *
 *  The Filters popover can PIN the filter to a value of its own, which then
 *  persists (filter.svelte.ts setTrafficMode). A 'gesture' (the Route tab, a
 *  file opened or a plan activated that states its rules) hands the filter
 *  back to the route; a
 *  'restore' (the boot reading the stored workspace back, Restore default
 *  settings re-deriving it) leaves a pin standing, or a pinned pick would be
 *  overwritten at every boot with a stored route. */
export function setRouteVfr(vfr: boolean, drive: 'gesture' | 'restore' = 'gesture'): void {
	routeSettings.vfr = vfr;
	followRouteRules(vfr, drive === 'gesture');
}

/** Show only the airspaces the routes fly through, or every category ticked
 *  in Layers again, and remember the choice (stored only while on). */
export function setAirspacesOnRouteOnly(on: boolean): void {
	routeSettings.airspacesOnRouteOnly = on;
	if (on) {
		writeItem(AIRSPACES_ON_ROUTE_KEY, 'on');
	} else {
		removeItem(AIRSPACES_ON_ROUTE_KEY);
		// The margin's row goes with the filter, a focused box with it,
		// which fires no blur.
		routeSettings.airspaceMarginPreview = null;
	}
}

/** Set how far beside the route an airspace still counts as the route's,
 *  0 to MAX_AIRSPACE_MARGIN_NM, or null for the default. The default itself
 *  typed is the default: it stores nothing. */
export function setAirspaceMarginNM(nm: number | null): void {
	setMargin('airspaceMarginNM', AIRSPACE_MARGIN_NM_KEY, nm, DEFAULT_AIRSPACE_MARGIN_NM, MAX_AIRSPACE_MARGIN_NM);
}

/** Set how far over or under the route's path an airspace still counts as
 *  the route's, 0 to MAX_AIRSPACE_MARGIN_FT, or null for the default. */
export function setAirspaceMarginFt(ft: number | null): void {
	setMargin('airspaceMarginFt', AIRSPACE_MARGIN_FT_KEY, ft, DEFAULT_AIRSPACE_MARGIN_FT, MAX_AIRSPACE_MARGIN_FT);
}

function setMargin(
	field: 'airspaceMarginNM' | 'airspaceMarginFt',
	key: string,
	v: number | null,
	dflt: number,
	max: number,
): void {
	if (v !== null && !(Number.isFinite(v) && v >= 0 && v <= max)) {
		return;
	}
	const kept = v === dflt ? null : v;
	routeSettings[field] = kept;
	if (kept === null) {
		removeItem(key);
	} else {
		writeItem(key, String(kept));
	}
}

/** The margins in force under "Show only route airspaces". */
export function airspaceMargin(): { lateralNM: number; verticalFt: number } {
	return {
		lateralNM: routeSettings.airspaceMarginNM ?? DEFAULT_AIRSPACE_MARGIN_NM,
		verticalFt: routeSettings.airspaceMarginFt ?? DEFAULT_AIRSPACE_MARGIN_FT,
	};
}

/** Highlight the terrain above the route, or not, and remember it. */
export function setMinAltDangerOn(on: boolean): void {
	routeSettings.minAltDangerOn = on;
	if (on) {
		writeItem(MIN_ALT_DANGER_KEY, 'on');
	} else {
		removeItem(MIN_ALT_DANGER_KEY);
	}
}

/** Set the NOTAM corridor's half-width, from the Route tab's Planning options
 *  or beside the NOTAMs tab's route fetch, either source: any width above
 *  zero. */
export function setCorridorRadiusNM(nm: number): void {
	if (Number.isFinite(nm) && nm > 0) {
		routeSettings.corridorRadiusNM = nm;
	}
}

/** Set the radius a SOFIA briefing scans around each route's departure and
 *  destination: a whole number of NM from 1 to the most SOFIA accepts. */
export function setAerodromeRadiusNM(nm: number): void {
	if (Number.isInteger(nm) && nm >= 1 && nm <= SOFIA_MAX_RADIUS_NM) {
		routeSettings.aerodromeRadiusNM = nm;
	}
}

/** Unfold the Route tab's Flight parameters, or fold them back to the line
 *  naming what is in force, and remember it (stored only while open). */
export function setFlightParamsOpen(open: boolean): void {
	routeSettings.flightParamsOpen = open;
	if (open) {
		writeItem(FLIGHT_PARAMS_OPEN_KEY, 'on');
	} else {
		removeItem(FLIGHT_PARAMS_OPEN_KEY);
	}
}

/** Is the route-only airspace filter overriding the Layers-tab categories
 *  right now: switched on, with a route of two waypoints or more to fly
 *  through? MapView's filter effect and the Layers tab's indicator read the
 *  same answer. */
export function routeAirspaceFilterActive(): boolean {
	return routeSettings.airspacesOnRouteOnly && routes.list.some((r) => r.waypoints.length >= 2);
}

/** Put the Route tab's display preferences back to their defaults (off,
 *  folded, the margins at their defaults), in place, storage included
 *  (Restore default settings). */
export function restoreRouteViewDefaults(): void {
	setAirspacesOnRouteOnly(false);
	setAirspaceMarginNM(null);
	setAirspaceMarginFt(null);
	setMinAltDangerOn(false);
	setFlightParamsOpen(false);
}

/** True while the flight-rules filter mirrors the planned route: nothing pins
 *  it, a route with at least two waypoints exists and routeSettings.vfr
 *  matches the current traffic mode (the setRouteVfr coupling above). The
 *  NOTAMs-tab chip and the Filters popover mark the dimension "set by your
 *  route" on it; purely informative, no filter behavior rides on it. Lives
 *  here, not in filter.svelte.ts, which this module imports. */
export function routeDrivesTrafficMode(): boolean {
	if (filter.trafficPinned || filter.trafficMode === 'all') {
		return false;
	}
	if (!routes.list.some((r) => r.waypoints.length >= 2)) {
		return false;
	}
	return routeSettings.vfr === (filter.trafficMode === 'vfr');
}

// Session-unique ids. Monotonic counters, not crypto.randomUUID: ids never
// leave the session (the persisted workspace stores none; loadRoutes mints
// fresh ones on restore), so counters are collision-free, need no secure
// context, and are debuggable. Plain module variables, intentionally not
// reactive. Waypoint ids are global across routes (so markers never collide);
// route ids never reused.
let nextWaypointId = 1;
function newId(): string {
	return `wp-${nextWaypointId++}`;
}
let nextRouteId = 2; // route-1 is seeded above
function newRouteId(): string {
	return `route-${nextRouteId++}`;
}

// --- undo / redo history (session-only) -------------------------------------
// The whole route workspace is small (a few routes of a few waypoints), so the
// simplest robust undo is to snapshot all of `routes` before each action and
// restore it on undo. $state.snapshot returns a plain deep clone (never aliased
// to the live state), so stored snapshots can't be mutated by later edits.
interface RoutesSnapshot {
	list: Route[];
	activeId: string;
	/** The action this entry takes back or replays is a load (loadRoutes),
	 *  which replaced the whole plan. */
	load: boolean;
}
export const UNDO_CAP = 100;
const undoStack: RoutesSnapshot[] = [];
const redoStack: RoutesSnapshot[] = [];
// The open field-edit session: consecutive recordUndo() calls with the same
// non-null key coalesce into the session's first snapshot (a burst of keystrokes,
// or an altitude drag, is one undo step). A different key, or a null (discrete)
// key, starts a fresh entry. Plain module var, intentionally not reactive.
let coalesceKey: string | null = null;

/** Reactive mirror of the undo / redo stack depth, so the route panel's undo /
 *  redo buttons can enable / disable (the stacks are plain arrays a $derived
 *  can't observe). `serial` counts every change to the history's top: a new
 *  step, an undo, a redo. Whoever offers to undo ONE edit (the map's undo
 *  chip, state/undoChip.svelte.ts) holds the serial that edit left, and the
 *  top is still that edit exactly while the serial has not moved; the depth
 *  cannot say so, capped as it is and back where it was after an undo and a
 *  fresh edit. */
export const routeHistory = $state({ canUndo: false, canRedo: false, serial: 0 });
function syncHistory(): void {
	routeHistory.canUndo = undoStack.length > 0;
	routeHistory.canRedo = redoStack.length > 0;
	routeHistory.serial++;
}

/** Snapshot the workspace before a mutation. `key` groups a field-edit session;
 *  null (a discrete action) never coalesces. `load` marks a load's step. */
function recordUndo(key: string | null = null, load = false): void {
	if (key !== null && key === coalesceKey) {
		return; // same field-edit session continues; keep its first snapshot
	}
	// The list and the active tab, never `routes` whole: the plan name is
	// identity (see the routes declaration) and snapshotting it would restore it
	// silently, undoRoute writing back these two fields alone.
	undoStack.push({ list: $state.snapshot(routes.list), activeId: routes.activeId, load });
	if (undoStack.length > UNDO_CAP) {
		undoStack.shift();
	}
	redoStack.length = 0;
	coalesceKey = key;
	syncHistory();
}

/** Step back one action; false when there is nothing to undo. */
export function undoRoute(): boolean {
	const prev = undoStack.pop();
	if (!prev) {
		return false;
	}
	const before = tripRouteIds(routes.list);
	redoStack.push({ list: $state.snapshot(routes.list), activeId: routes.activeId, load: prev.load });
	routes.list = prev.list;
	routes.activeId = prev.activeId;
	coalesceKey = null;
	syncHistory();
	noteTrips(before);
	if (prev.load) {
		crossLoad();
	}
	return true;
}

/** Re-apply the last undone action; false when there is nothing to redo. */
export function redoRoute(): boolean {
	const next = redoStack.pop();
	if (!next) {
		return false;
	}
	const before = tripRouteIds(routes.list);
	undoStack.push({ list: $state.snapshot(routes.list), activeId: routes.activeId, load: next.load });
	routes.list = next.list;
	routes.activeId = next.activeId;
	coalesceKey = null;
	syncHistory();
	noteTrips(before);
	if (next.load) {
		crossLoad();
	}
	return true;
}

let loadCrossedListener: (() => void) | null = null;

/** Register the ONE listener told when an undo or a redo crosses a load
 *  (state/activePlan.svelte.ts, which this module must not import, detaches
 *  the provenance). */
export function onLoadCrossed(fn: () => void): void {
	loadCrossedListener = fn;
}

/** The history restores the routes alone, so an undo or a redo across a
 *  load puts one plan's routes under the other's name, settings, workbook
 *  and provenance: no saved plan. The name goes, and the listener detaches
 *  the provenance, so a Save forks a new entry rather than write the routes
 *  over the entry the load came from. */
function crossLoad(): void {
	routes.planName = null;
	loadCrossedListener?.();
}

// --- the trips, told to the flight prep ---------------------------------------

/** The trip routes' ids in trip order (orderedTrips). */
function tripRouteIds(list: readonly Route[]): string[] {
	return orderedTrips(list).map((t) => t.route.id);
}

/** Told the trip routes' ids, in trip order, before and after an action
 *  that changed which routes are trips or their order. */
export type TripsListener = (before: readonly string[], after: readonly string[]) => void;

let tripsListener: TripsListener | null = null;

/** Register the ONE listener told when an action changes the trips: a
 *  reorder, a remove, an added route, the alternate tick, Direct-To, Clear
 *  all, an undo, a redo. The flight prep's per-trip inputs follow their
 *  route through it (state/flightPrep.svelte.ts), which keeps this module
 *  free of the flight prep. A load replaces the plan together with its own
 *  flight prep and tells nobody. */
export function onTripsChange(fn: TripsListener): void {
	tripsListener = fn;
}

/** Tell the listener when the trips differ from `before`. */
function noteTrips(before: readonly string[]): void {
	const after = tripRouteIds(routes.list);
	if (after.length !== before.length || after.some((id, i) => id !== before[i])) {
		tripsListener?.(before, after);
	}
}

/** The active route. Invariant holds, so the list[0] fallback is a non-null
 *  guard that also keeps the return type non-nullable. */
export function activeRoute(): Route {
	return routes.list.find((r) => r.id === routes.activeId) ?? routes.list[0];
}

/** Add a new empty route and make it active (no-op at MAX_ROUTES). Returns the
 *  now-active route. */
export function addRoute(): Route {
	recordUndo();
	const before = tripRouteIds(routes.list);
	const r: Route = { id: newRouteId(), name: null, waypoints: [], selectedWaypointId: null };
	const next = addRouteTo({ list: routes.list, activeId: routes.activeId }, r, MAX_ROUTES);
	routes.list = next.list;
	routes.activeId = next.activeId;
	noteTrips(before);
	return activeRoute();
}

/** Remove a route (refuses to drop the last one); the previous neighbour becomes
 *  active when the active route is removed. */
export function removeRoute(id: string): void {
	recordUndo();
	const before = tripRouteIds(routes.list);
	const next = removeRouteFrom({ list: routes.list, activeId: routes.activeId }, id);
	routes.list = next.list;
	routes.activeId = next.activeId;
	noteTrips(before);
}

/** Activate a route by id (no-op if it isn't in the list). */
export function setActiveRoute(id: string): void {
	routes.activeId = setActiveIn({ list: routes.list, activeId: routes.activeId }, id).activeId;
}

/** Move the active route by `delta` positions in the list, clamped to the
 *  ends. Reports whether another route became active. */
export function stepActiveRoute(delta: number): boolean {
	const i = routes.list.findIndex((r) => r.id === routes.activeId);
	if (i < 0) {
		return false;
	}
	const j = Math.max(0, Math.min(routes.list.length - 1, i + delta));
	if (j === i) {
		return false;
	}
	setActiveRoute(routes.list[j].id);
	return true;
}

/** Move route `id` one slot earlier (-1) or later (1): a trip with its
 *  alternate, an alternate from trip to trip (route/routeList.ts
 *  routeSlots), nothing above `floor`. One undo step; a step that moves
 *  nothing records none. The active route is unchanged. */
export function moveRoute(id: string, delta: -1 | 1, floor = 0): void {
	commitMove(moveRouteIn({ list: routes.list, activeId: routes.activeId }, id, delta, floor));
}

/** Move route `id`, a trip with its alternate, to slot `gap`, one
 *  routeSlots gave. One undo step. */
export function moveRouteTo(id: string, gap: number): void {
	commitMove(moveRouteToIn({ list: routes.list, activeId: routes.activeId }, id, gap));
}

function commitMove(next: RouteListState<Route>): void {
	if (next.list === routes.list) {
		return;
	}
	recordUndo();
	const before = tripRouteIds(routes.list);
	routes.list = next.list;
	noteTrips(before);
}

/** Set a route's custom label; blank reverts to the endpoint-derived label. */
/** Name the whole PLAN (the catalog's rename, state/activePlan.renamePlan).
 *  Records NO undo step, see the routes declaration; blank hands the plan back
 *  to its derived chain. */
export function setPlanName(name: string | null): void {
	routes.planName = normalizePlanName(name);
}

export function renameRoute(id: string, name: string): void {
	const r = routes.list.find((x) => x.id === id);
	if (r) {
		recordUndo(`rename:${id}`);
		r.name = name.trim() === '' ? null : name;
	}
}

/** Flag / unflag a route as an alternate (diversion). Flagged, it moves
 *  right after the trip it diverts from, the one arriving where it departs
 *  (route/routeList.ts departureSlot), when that trip holds no alternate
 *  yet and lies past `floor`; a route with no point yet stays where it is.
 *  One undo step. */
export function setRouteAlternate(id: string, on: boolean, floor = 0): void {
	const r = routes.list.find((x) => x.id === id);
	if (!r || (r.alternate ?? false) === on) {
		return;
	}
	recordUndo();
	const before = tripRouteIds(routes.list);
	r.alternate = on ? true : undefined;
	const gap = on ? departureSlot(routes.list, id, floor) : null;
	if (gap !== null) {
		routes.list = moveRouteToIn({ list: routes.list, activeId: routes.activeId }, id, gap).list;
	}
	noteTrips(before);
}

/** Whether another route can be added. */
export function canAddRoute(): boolean {
	return routes.list.length < MAX_ROUTES;
}

/** Whether route `id` is a trip holding no alternate, with room for one. */
export function canAddAlternate(id: string): boolean {
	return canAddRoute() && orderedTrips(routes.list).some((t) => t.route.id === id && t.alternate === null);
}

/** A new alternate for trip `tripId`, bound to it by construction: right
 *  after the trip (insertDirectTo's arithmetic), departing from the trip's
 *  destination, made active for the pilot to type the alternate aerodrome.
 *  Null where canAddAlternate says no. One undo step. */
export function addAlternate(tripId: string): Route | null {
	if (!canAddAlternate(tripId)) {
		return null;
	}
	recordUndo();
	const trip = routes.list.find((r) => r.id === tripId)!;
	const end = trip.waypoints[trip.waypoints.length - 1];
	const r: Route = {
		id: newRouteId(),
		name: null,
		waypoints: end
			? [
					{
						id: newId(),
						lat: end.lat,
						lon: end.lon,
						kind: end.kind,
						refId: end.refId,
						ident: end.ident,
						label: end.label,
						freq: end.freq,
						alt: routeSettings.defaultAltitudeFt,
						altAuto: true,
						picked: end.picked,
					},
				]
			: [],
		selectedWaypointId: null,
		alternate: true,
	};
	routes.list = insertDirectTo(routes.list, tripId, r);
	routes.activeId = r.id;
	return r;
}

/** Direct-To (route/directTo.ts): an ALTERNATE route from the present
 *  position to `target`, inserted right after the route being flown so it
 *  attaches to that trip, the flown route untouched. ONE undo step. Null at
 *  MAX_ROUTES (the caller says so). The caller pins the fold onto the new
 *  route (setNavRoutePin), which this module cannot import. */
export function directTo(
	target: WaypointSnap,
	from: { lat: number; lon: number },
	flownRouteId: string,
): Route | null {
	if (routes.list.length >= MAX_ROUTES) {
		return null;
	}
	recordUndo();
	const here: Waypoint = {
		id: newId(),
		lat: from.lat,
		lon: from.lon,
		kind: 'free',
		alt: routeSettings.defaultAltitudeFt,
		altAuto: true,
	};
	const there: Waypoint = {
		id: newId(),
		lat: target.lat,
		lon: target.lon,
		kind: target.kind,
		refId: target.refId,
		ident: target.ident,
		label: target.label,
		freq: target.freq,
		alt: routeSettings.defaultAltitudeFt,
		altAuto: true,
		picked: target.kind !== 'free' ? true : undefined,
	};
	const r: Route = {
		id: newRouteId(),
		name: null,
		waypoints: [here, there],
		selectedWaypointId: null,
		alternate: true,
	};
	const before = tripRouteIds(routes.list);
	routes.list = insertDirectTo(routes.list, flownRouteId, r);
	noteTrips(before);
	return r;
}

/** Append a free waypoint at (lat, lon) to the active route. Returns it. */
export function addWaypoint(lat: number, lon: number): Waypoint {
	recordUndo();
	const wp: Waypoint = {
		id: newId(),
		lat,
		lon,
		kind: 'free',
		alt: routeSettings.defaultAltitudeFt,
		altAuto: true,
	};
	activeRoute().waypoints.push(wp);
	return wp;
}

/** Append a waypoint from a snap target: an airport / navaid anchor, or an existing
 *  waypoint reused at its coords (a free point included), all at the target's spot. */
export function addWaypointFromSnap(s: WaypointSnap): Waypoint {
	recordUndo();
	const wp: Waypoint = {
		id: newId(),
		lat: s.lat,
		lon: s.lon,
		kind: s.kind,
		refId: s.refId,
		ident: s.ident,
		label: s.label,
		freq: s.freq,
		alt: routeSettings.defaultAltitudeFt,
		altAuto: true,
		picked: s.kind !== 'free' ? true : undefined,
	};
	activeRoute().waypoints.push(wp);
	return wp;
}

/** Insert a waypoint after `index` (index < 0 unshifts to the front) in the
 *  active route. Splitting a leg keeps that leg's altitude: the new waypoint
 *  inherits the from-waypoint's alt (so both halves fly the same level) unless
 *  the caller supplies one; a front-unshift falls back to defaultAltitudeFt. The
 *  split also inherits altAuto so both halves stay auto (and get re-capped) or
 *  stay manual together; an explicit alt is treated as manual. */
export function insertWaypointAfter(
	index: number,
	fields: Omit<Waypoint, 'id' | 'alt' | 'altAuto'> & { alt?: number },
): Waypoint {
	recordUndo();
	const r = activeRoute();
	const wp: Waypoint = {
		...fields,
		id: newId(),
		alt: fields.alt ?? r.waypoints[index]?.alt ?? routeSettings.defaultAltitudeFt,
		altAuto: fields.alt !== undefined ? false : (r.waypoints[index]?.altAuto ?? true),
		// A split leg keeps its wind override on both halves (the alt rule).
		windDirDeg: fields.windDirDeg ?? r.waypoints[index]?.windDirDeg,
		windSpeedKt: fields.windSpeedKt ?? r.waypoints[index]?.windSpeedKt,
		// Every caller inserts a feature the pilot chose (a snap, a menu row).
		picked: fields.picked ?? (fields.kind !== 'free' ? true : undefined),
	};
	const at = Math.max(0, Math.min(r.waypoints.length, index + 1));
	r.waypoints.splice(at, 0, wp);
	return wp;
}

/** Move a waypoint to (lat, lon). Dragging an ANCHORED waypoint off its anchor
 *  un-anchors it (kind -> free, drops refId/ident/label/freq); re-snapping is an
 *  explicit follow-up by the caller. A free waypoint keeps its custom name across
 *  moves. The altitude is preserved. */
export function moveWaypoint(id: string, lat: number, lon: number): void {
	const wp = activeRoute().waypoints.find((w) => w.id === id);
	if (!wp) {
		return;
	}
	recordUndo();
	wp.lat = lat;
	wp.lon = lon;
	// A dragged point is placed deliberately: no longer a dead-reckoned estimate.
	wp.estimated = undefined;
	wp.picked = undefined;
	if (wp.kind !== 'free') {
		wp.kind = 'free';
		wp.refId = undefined;
		wp.ident = undefined;
		wp.label = undefined;
		wp.freq = undefined;
	}
}

/** Re-place an existing waypoint onto a snap target (used when a drag ends on a
 *  feature or another waypoint). Copies the target's coords + identity in one
 *  write: an airport / navaid anchor, or a free point (kind 'free', anchor fields
 *  cleared, the target's name kept). Altitude preserved. */
export function setWaypointFromSnap(id: string, s: WaypointSnap): void {
	const wp = activeRoute().waypoints.find((w) => w.id === id);
	if (!wp) {
		return;
	}
	recordUndo();
	wp.lat = s.lat;
	wp.lon = s.lon;
	wp.kind = s.kind;
	wp.refId = s.refId;
	wp.ident = s.ident;
	wp.label = s.label;
	wp.freq = s.freq;
	// Re-snapped onto a real target: no longer a dead-reckoned estimate.
	wp.estimated = undefined;
	wp.picked = s.kind !== 'free' ? true : undefined;
}

/** The highest planned level the route mutators accept (ft): FL 660, the UTA
 *  ceiling and the top of the cruising-level tables the planner models
 *  (docs/cruising-levels.md). Clamping here keeps an FL-mode input typo
 *  (feet entered as a flight level, so x100) from planning a million-foot
 *  cruise. Loaded YAML altitudes are not clamped (tolerant loader; the
 *  badges report). */
export const MAX_LEG_ALT_FT = 66000;

/** Set a waypoint's planned altitude (feet), clamped into
 *  [0, MAX_LEG_ALT_FT]. A user edit locks the leg manual (altAuto = false)
 *  so the VFR Class A rule no longer touches it until reset, EXCEPT when the
 *  (clamped) value equals the leg's current auto target (`autoTargetFt`, the
 *  VFR Class A rule's value for this leg): typing the auto altitude hands the
 *  leg back to auto, exactly as the reset control does, so the manual cue never
 *  lingers on a leg that already sits at its computed altitude. */
export function setWaypointAltitude(id: string, ft: number, autoTargetFt?: number): void {
	const wp = activeRoute().waypoints.find((w) => w.id === id);
	if (wp) {
		recordUndo(`alt:${id}`);
		const alt = Math.min(Math.max(0, ft), MAX_LEG_ALT_FT);
		wp.alt = alt;
		wp.altAuto = autoTargetFt !== undefined && alt === autoTargetFt;
	}
}

/** Set a leg's manual wind override (direction the wind blows FROM, ° true,
 *  plus speed in kt). The leg stops following the forecast / global wind
 *  until cleared; repeated edits coalesce into one undo step (the alt idiom). */
export function setWaypointWind(id: string, dirDeg: number, speedKt: number): void {
	const wp = activeRoute().waypoints.find((w) => w.id === id);
	if (wp) {
		recordUndo(`wind:${id}`);
		wp.windDirDeg = dirDeg;
		wp.windSpeedKt = speedKt;
	}
}

/** Hand a leg's wind back to automatic (the forecast when enabled, else the
 *  global manual wind). */
export function clearWaypointWind(id: string): void {
	const wp = activeRoute().waypoints.find((w) => w.id === id);
	if (wp && (wp.windDirDeg !== undefined || wp.windSpeedKt !== undefined)) {
		recordUndo();
		wp.windDirDeg = undefined;
		wp.windSpeedKt = undefined;
	}
}

/** Hand a leg back to the VFR Class A auto rule (clears a manual override); the
 *  recompute effect re-caps its altitude on the next tick. */
export function resetWaypointAltitudeAuto(id: string): void {
	const wp = activeRoute().waypoints.find((w) => w.id === id);
	if (wp) {
		recordUndo();
		wp.altAuto = true;
	}
}

/** Apply the auto-altitude rules to a route's AUTO legs in place. */
function applyAutoAltitudesTo(
	wps: Waypoint[],
	vfr: boolean,
	airspaces: Airspace[] | null,
	legMinElevFt: readonly (number | null)[],
	timeYears: number,
	regime: CruisingRegime,
): void {
	if (wps.length < 2) {
		return;
	}
	const targets = computeCruiseAltitudes(wps, {
		vfr,
		defaultFt: routeSettings.defaultAltitudeFt,
		classA: airspaces,
		semicircular: routeSettings.semicircular,
		legMinElevFt,
		timeYears,
		regime,
	});
	for (let i = 0; i + 1 < wps.length; i++) {
		if (!wps[i].altAuto) {
			continue;
		}
		// Unconditional assignment on purpose: a wps[i].alt read here (even
		// in a guard) would be tracked by MapView's recompute effect, which
		// is keyed on geometry only; reading alt would re-trigger it once
		// per re-level and on every manual altitude edit. Svelte 5's proxied
		// set already skips notification when the value is unchanged.
		wps[i].alt = targets[i];
	}
}

/** Apply the auto-altitude rules (the VFR Class A cap, plus the semicircular
 *  cruising levels when the option is on) to every route's AUTO legs. Manual
 *  legs (altAuto false) are never touched. Driven by a recompute effect in
 *  MapView keyed on the routes' geometry, the VFR flag, the default altitude,
 *  the semicircular option, the airspace-load state and the shared route
 *  terrain; never reads wp.alt, so writing alt here cannot re-trigger that
 *  effect. `airspaces` is null until the dataset loads (no cap yet);
 *  `legMinElevByRoute` carries each route's per-leg minimum ground elevation
 *  (absent / missing legs count as unknown -> sea level, conservative). */
export function applyAutoAltitudes(
	vfr: boolean,
	airspaces: Airspace[] | null,
	legMinElevByRoute?: Record<string, readonly (number | null)[]>,
	yearOverride?: number,
): void {
	// new Date() read once for the magnetic-model year; tests pass yearOverride.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- one-shot read, not state
	const year = yearOverride ?? decimalYearFromDate(new Date());
	const regime = cruisingRegimeForRoutes(
		routes.list.map((r) => r.waypoints),
		airspaces,
	);
	for (const r of routes.list) {
		applyAutoAltitudesTo(r.waypoints, vfr, airspaces, legMinElevByRoute?.[r.id] ?? [], year, regime);
	}
}

/** Set a free waypoint's custom name (shown in the list and the nav log). Blank
 *  clears it back to "Custom point". Stored verbatim so typing spaces doesn't
 *  fight the cursor. */
export function setWaypointName(id: string, name: string): void {
	const wp = activeRoute().waypoints.find((w) => w.id === id);
	if (!wp) {
		return;
	}
	recordUndo(`name:${id}`);
	wp.label = name.trim() === '' ? undefined : name;
}

/** Set a waypoint's nav-log note. Stored verbatim; blank clears it. */
export function setWaypointNotes(id: string, notes: string): void {
	const wp = activeRoute().waypoints.find((w) => w.id === id);
	if (!wp) {
		return;
	}
	recordUndo(`notes:${id}`);
	wp.notes = notes === '' ? undefined : notes;
}

/** Set a waypoint's manual nav-log frequencies. Trailing whitespace is
 *  trimmed (keeps the YAML block scalar plain and stops an invisible
 *  "auto text + final Enter" override); blank text, or text equal to the
 *  cell's automatic content (`autoText`, as the sheet renders it), hands
 *  the cell back to auto, the setWaypointAltitude idiom. The editor
 *  commits once on blur, so an unchanged commit records no undo step. */
export function setWaypointFreqs(id: string, text: string, autoText?: string): void {
	const wp = activeRoute().waypoints.find((w) => w.id === id);
	if (!wp) {
		return;
	}
	const next = text.replace(/\s+$/, '');
	const value = next === '' || next === autoText ? undefined : next;
	if (value === wp.freqsManual) {
		return;
	}
	recordUndo();
	wp.freqsManual = value;
}

/** Hand a waypoint's nav-log frequencies back to automatic. */
export function clearWaypointFreqs(id: string): void {
	const wp = activeRoute().waypoints.find((w) => w.id === id);
	if (wp && wp.freqsManual !== undefined) {
		recordUndo();
		wp.freqsManual = undefined;
	}
}

/** Move the waypoint at `from` to index `to` (both clamped) in the active route. */
export function reorderWaypoint(from: number, to: number): void {
	const r = activeRoute();
	const n = r.waypoints.length;
	if (from < 0 || from >= n) {
		return;
	}
	const dst = Math.max(0, Math.min(n - 1, to));
	if (dst === from) {
		return;
	}
	recordUndo();
	const [wp] = r.waypoints.splice(from, 1);
	r.waypoints.splice(dst, 0, wp);
}

/** Remove a waypoint from the active route; clears the selection if it was it. */
export function removeWaypoint(id: string): void {
	const r = activeRoute();
	// No step for a waypoint the route does not hold: an undo that changes
	// nothing reads as a broken one, and the map's undo chip must never
	// stand over an older edit (state/undoChip.svelte.ts).
	if (!r.waypoints.some((w) => w.id === id)) {
		return;
	}
	recordUndo();
	r.waypoints = r.waypoints.filter((w) => w.id !== id);
	if (r.selectedWaypointId === id) {
		r.selectedWaypointId = null;
	}
}

/** Drop every waypoint of the active route (leaves settings as the user set them). */
export function clearRoute(): void {
	recordUndo();
	const r = activeRoute();
	r.waypoints = [];
	r.selectedWaypointId = null;
}

/** Reset the workspace to the one empty route a session starts with; the shared
 *  settings stay as the user set them, like clearRoute. The route takes a FRESH
 *  id, so the per-route caches keyed on it (terrain, wind, live progress) can't
 *  serve the cleared route's entries to the new one. */
export function clearAllRoutes(): void {
	recordUndo();
	const before = tripRouteIds(routes.list);
	const r: Route = { id: newRouteId(), name: null, waypoints: [], selectedWaypointId: null };
	routes.list = [r];
	routes.activeId = r.id;
	routes.planName = null;
	noteTrips(before);
}

// A hand-typed token reuses an existing free point within this (~11 m).
const COORD_EPS = 1e-4;

/** Whether a coordinate token names this free point: the field prints a free
 *  point at 6 significant figures (formatGarminCoord), so from 100° of
 *  longitude the text carries 3 decimals, a rounding of up to 5e-4 that
 *  COORD_EPS alone would read as another point, dropping its name, altitude
 *  and notes at every keystroke. */
function samePrintedPoint(w: LatLon, c: LatLon): boolean {
	return (
		formatGarminCoord(w.lat, w.lon) === formatGarminCoord(c.lat, c.lon) ||
		(Math.abs(w.lat - c.lat) <= COORD_EPS && Math.abs(w.lon - c.lon) <= COORD_EPS)
	);
}

/** Split a route string into tokens: whitespace-separated, with comma-joined
 *  ident lists ("LFPL,LFAI") expanded but coordinate tokens (which contain commas)
 *  kept whole. */
export function tokenizeRoute(text: string): string[] {
	const out: string[] = [];
	for (const part of text.trim().split(/\s+/).filter(Boolean)) {
		if (parseCoordToken(part)) {
			out.push(part);
		} else {
			for (const t of part.split(',').filter(Boolean)) {
				out.push(t);
			}
		}
	}
	return out;
}

/** Whether an identifier survives the field as one token: tokenizeRoute splits
 *  on whitespace and commas (IE "RIVERSTOWN VILLAGE", IT "MJNW1=PASSO DEL
 *  TURCHINO" hold them), and reads a coordinate as a position. */
export function isTokenSafeIdent(ident: string): boolean {
	return !/[\s,]/.test(ident) && parseCoordToken(ident) === null;
}

/** Whether the field prints this waypoint as its identifier; a free point,
 *  and one whose identifier the field cannot carry, print as positions. */
function printsIdent(w: Waypoint): w is Waypoint & { ident: string } {
	return w.kind !== 'free' && !!w.ident && isTokenSafeIdent(w.ident);
}

/** Serialise the active route to a string for the two-way add field: an ident per
 *  anchored waypoint, a Garmin Pilot coordinate token per free point and per
 *  identifier the field cannot carry. */
export function serializeRoute(): string {
	return activeRoute()
		.waypoints.map((w) => (printsIdent(w) ? w.ident : formatGarminCoord(w.lat, w.lon)))
		.join(' ');
}

/** A named free point the route field places by its coordinate token (a town
 *  picked from the suggestions). */
export interface FreePointPick {
	kind: 'free';
	lat: number;
	lon: number;
	label?: string | undefined;
}

/** The autocomplete pick the route field applies with its text: the token at
 *  `index` names exactly this feature (route/anchorChoice.ts, `keep`). An
 *  identifier token takes an anchor; a coordinate token takes a named free
 *  point, or the anchor of an identifier the field cannot carry
 *  (isTokenSafeIdent), at the position the token prints. */
export interface RouteTextPin {
	index: number;
	anchor: WaypointAnchor | FreePointPick;
}

/** Give a waypoint the identity a coordinate token's pin names, at the pin's
 *  own position (the token carries it rounded). */
function applyCoordPin(w: Waypoint, pin: WaypointAnchor | FreePointPick): void {
	w.lat = pin.lat;
	w.lon = pin.lon;
	w.label = pin.label;
	if (pin.kind === 'free') {
		w.kind = 'free';
		w.refId = undefined;
		w.ident = undefined;
		w.freq = undefined;
		w.picked = undefined;
		return;
	}
	w.kind = pin.kind;
	w.refId = pin.refId;
	w.ident = pin.ident;
	w.freq = pin.freq;
	w.picked = true;
}

interface TextChoice {
	/** Per token: the free point's position, or null for an identifier. */
	coords: (LatLon | null)[];
	/** Per token: the feature an identifier names, null when none. */
	anchors: (WaypointAnchor | null)[];
	/** Per token: the current waypoint it reuses (id, alt, notes survive). */
	reuse: (Waypoint | null)[];
}

/** Resolve the route field's tokens against the waypoints they replace.
 *  Each token is first matched to the waypoint it reuses, in order: one the
 *  field prints as a position (a free point, an identifier it cannot carry)
 *  by its coordinates, an identifier first-in first-out by itself (so a
 *  closed LFPL ... LFPL route reconciles in order). Then the identifiers are
 *  chosen together, by the route around them (chooseAnchors): one the pilot
 *  picked (a `picked` waypoint, the `pin`) keeps its feature, every other is
 *  chosen again on each edit, which is what moves a point typed before the
 *  navaids loaded off the airport it first resolved to once they have. */
function chooseTextAnchors(
	tokens: readonly string[],
	current: readonly Waypoint[],
	resolve: WaypointResolver,
	opts: { near?: LatLon | null | undefined; pin?: RouteTextPin | undefined },
): TextChoice {
	// Transient local indexes, not reactive state.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const anchored = new Map<string, Waypoint[]>();
	const byPosition: Waypoint[] = [];
	for (const w of current) {
		if (!printsIdent(w)) {
			byPosition.push(w);
		} else {
			const k = w.ident.toUpperCase();
			const q = anchored.get(k);
			if (q) {
				q.push(w);
			} else {
				anchored.set(k, [w]);
			}
		}
	}
	const coords: (LatLon | null)[] = [];
	const reuse: (Waypoint | null)[] = [];
	const items: AnchorItem[] = [];
	for (let i = 0; i < tokens.length; i++) {
		const coord = parseCoordToken(tokens[i]);
		if (coord) {
			const at = byPosition.findIndex((w) => samePrintedPoint(w, coord));
			coords.push(coord);
			reuse.push(at >= 0 ? byPosition.splice(at, 1)[0] : null);
			items.push(coord);
			continue;
		}
		const w = anchored.get(tokens[i].toUpperCase())?.shift() ?? null;
		coords.push(null);
		reuse.push(w);
		const pinned = opts.pin && opts.pin.index === i ? opts.pin.anchor : null;
		const pin = pinned && pinned.kind !== 'free' ? pinned : null;
		const keep = pin
			? { lat: pin.lat, lon: pin.lon, kind: pin.kind, refId: pin.refId }
			: w && w.picked && w.kind !== 'free'
				? { lat: w.lat, lon: w.lon, kind: w.kind, refId: w.refId }
				: undefined;
		items.push({ ident: tokens[i], keep });
	}
	return { coords, anchors: chooseAnchors(items, resolve, opts.near), reuse };
}

/** The position the route field's token `index` stands for, as the route
 *  resolves it: a coordinate token's own, an identifier's chosen feature. For
 *  the autocomplete's proximity order (the fix flown from); an identifier
 *  naming one feature is answered without weighing the route. */
export function routeTokenPosition(
	text: string,
	index: number,
	resolve: WaypointResolver,
): LatLon | null {
	const tokens = tokenizeRoute(text);
	const tok = tokens[index];
	if (tok === undefined) {
		return null;
	}
	const coord = parseCoordToken(tok);
	if (coord) {
		return coord;
	}
	const cands = resolve.candidates ? resolve.candidates(tok) : null;
	const a =
		cands && cands.length > 1
			? chooseTextAnchors(tokens, activeRoute().waypoints, resolve, {}).anchors[index]
			: cands
				? (cands[0] ?? null)
				: resolve(tok);
	return a ? { lat: a.lat, lon: a.lon } : null;
}

/** Replace the active route from a route string (the two-way add field). Each
 *  token is an ICAO / navaid ident or a free point in any coordinate notation.
 *  Existing waypoints are reused in order so `id` / `alt` / `notes` survive an
 *  edit: anchored matched by ident, free by coords. Identifiers are chosen
 *  together by the route around them (chooseTextAnchors), `near` (the map
 *  centre) deciding only a route with no certain point and `pin` the
 *  autocomplete's pick. Tokens that resolve to nothing are returned in
 *  `unresolved` and left out of the route. */
export function setRouteFromText(
	text: string,
	resolve: WaypointResolver,
	opts: { near?: LatLon | null | undefined; pin?: RouteTextPin | undefined } = {},
): { unresolved: string[] } {
	recordUndo(`text:${routes.activeId}`);
	const r = activeRoute();
	const tokens = tokenizeRoute(text);
	const { coords, anchors, reuse } = chooseTextAnchors(tokens, r.waypoints, resolve, opts);
	const next: Waypoint[] = [];
	const unresolved: string[] = [];
	for (let i = 0; i < tokens.length; i++) {
		const coord = coords[i];
		const kept = reuse[i];
		if (coord) {
			const w: Waypoint = kept ?? {
				id: newId(),
				lat: coord.lat,
				lon: coord.lon,
				kind: 'free',
				alt: routeSettings.defaultAltitudeFt,
				altAuto: true,
			};
			const pin = opts.pin?.index === i ? opts.pin.anchor : null;
			if (pin && samePrintedPoint(pin, coord)) {
				applyCoordPin(w, pin);
			}
			next.push(w);
			continue;
		}
		const anchor = anchors[i];
		if (!anchor) {
			unresolved.push(tokens[i]);
			continue;
		}
		// Still the pilot's own pick when the pin named it, or when a picked
		// waypoint kept its feature; anything the route chose is not.
		const pinned = opts.pin?.index === i;
		const picked =
			pinned ||
			(kept?.picked === true && kept.refId === anchor.refId && kept.kind === anchor.kind)
				? true
				: undefined;
		if (kept) {
			// Keep id/alt/notes/freqsManual; refresh the anchor metadata in case
			// data moved, or the route now names another feature.
			kept.lat = anchor.lat;
			kept.lon = anchor.lon;
			kept.kind = anchor.kind;
			kept.refId = anchor.refId;
			kept.ident = anchor.ident;
			kept.label = anchor.label;
			kept.freq = anchor.freq;
			kept.picked = picked;
			next.push(kept);
		} else {
			next.push({
				id: newId(),
				lat: anchor.lat,
				lon: anchor.lon,
				kind: anchor.kind,
				refId: anchor.refId,
				ident: anchor.ident,
				label: anchor.label,
				freq: anchor.freq,
				alt: routeSettings.defaultAltitudeFt,
				altAuto: true,
				picked,
			});
		}
	}

	r.waypoints = next;
	if (r.selectedWaypointId && !next.some((w) => w.id === r.selectedWaypointId)) {
		r.selectedWaypointId = null;
	}
	return { unresolved };
}

// A free-point name that is really just a "lat, lon" display string (the writer's
// fallback when a free point has no custom label); not a user label.
const COORD_NAME_RE = /^-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?$/;

/** Replace the whole workspace with the loaded routes (open-file semantics).
 *  Anchored waypoints (with an `ident`) resolve via `resolve`, a route's idents
 *  chosen together by the route around them (route/anchorChoice.ts; fresh
 *  coords / refId / freq / label from current data); free
 *  waypoints (lat/lon, no ident) keep their stored coordinates + name. A name-only
 *  waypoint (no ident, no coords) is dead-reckoned from a resolved neighbour using
 *  its saved leg course + distance and flagged `estimated` (its name is listed in
 *  `reconstructed`); one that can't be placed is listed in `dropped` alongside any
 *  ident that no longer resolves, and an ident placed far off its route, its one
 *  candidate a far namesake, in `far` (strayAnchors). Routes past MAX_ROUTES are
 *  dropped (`truncated`).
 *  A `settings` block applies its stated keys to `routeSettings` (absent keys
 *  keep the session values); loaded altitudes are never rewritten here, the
 *  MapView effect re-levels the auto legs and redraws. `year` (for the
 *  magnetic model) is injectable for tests. `opts.restoring` marks the boot's
 *  restore of the stored workspace, which is not the pilot's gesture: its
 *  flight rules leave a pinned NOTAM filter standing (setRouteVfr). */
export function loadRoutes(
	parsed: {
		routes: LoadedRoute[];
		planName?: string | undefined;
		settings?: LoadedSettings | undefined;
	},
	resolve: WaypointResolver,
	yearOverride?: number,
	opts: { restoring?: boolean | undefined } = {},
): { dropped: string[]; truncated: boolean; reconstructed: string[]; far: string[] } {
	recordUndo(null, true);
	if (parsed.settings) {
		const s = parsed.settings;
		if (s.vfr !== undefined) {
			// A file the pilot opened is a gesture; the boot's restore of the
			// stored workspace is not, and leaves a pinned filter standing.
			setRouteVfr(s.vfr, opts.restoring === true ? 'restore' : 'gesture');
		}
		if (s.semicircular !== undefined) {
			routeSettings.semicircular = s.semicircular;
		}
		// Absent (or malformed) transition_altitude, cruise_speed or wind =
		// automatic: the settings keys where absence states a value (clear
		// the override, or the manual wind the plan does not have), mirroring
		// the fuel plan's final_reserve convention.
		routeSettings.transitionAltitudeFt = s.transitionAltitudeFt ?? null;
		routeSettings.cruiseSpeedKt = s.cruiseSpeedKt ?? null;
		routeSettings.cruiseSetting = s.cruiseSetting ?? null;
		routeSettings.cruiseConsumptionLph = s.cruiseConsumptionLph ?? null;
		routeSettings.windDirDeg = s.windDirDeg ?? null;
		routeSettings.windSpeedKt = s.windSpeedKt ?? null;
		if (s.windForecast !== undefined) {
			windAloft.useForecastForLegs = s.windForecast;
		}
		if (s.temperatureTas !== undefined) {
			windAloft.tempTas = s.temperatureTas;
		}
	}
	// new Date() read once for the magnetic-model year; tests pass yearOverride.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not reactive state
	const year = yearOverride ?? decimalYearFromDate(new Date());
	const dropped: string[] = [];
	const reconstructed: string[] = [];
	const far: string[] = [];
	const truncated = parsed.routes.length > MAX_ROUTES;
	const list: Route[] = [];
	for (const sr of parsed.routes.slice(0, MAX_ROUTES)) {
		// Phase A: resolve anchored idents + free coords. The idents are chosen
		// together, by the route around them (route/anchorChoice.ts): one naming
		// several features (BOV, KCIR) takes the one this route passes. `known[i]`
		// is the position of waypoint i, or null for an unresolved ident (a
		// barrier) or a name-only target. Everything stays indexed by source
		// position.
		const anchors = routeAnchors(sr.waypoints, resolve);
		for (const i of routeStrays(sr.waypoints, anchors, resolve)) {
			const ident = sr.waypoints[i].ident;
			if (ident) {
				far.push(ident);
			}
		}
		const known: (LatLon | null)[] = sr.waypoints.map((sw, i) => {
			const a = anchors[i];
			if (a) {
				return { lat: a.lat, lon: a.lon };
			}
			return sw.lat !== undefined && sw.lon !== undefined ? { lat: sw.lat, lon: sw.lon } : null;
		});
		// Phase B: dead-reckon the name-only waypoints from resolved neighbours.
		const pos = reconstructPositions(sr.waypoints, known, year);
		// Phase C: build the waypoints.
		const waypoints: Waypoint[] = [];
		for (let i = 0; i < sr.waypoints.length; i++) {
			const sw = sr.waypoints[i];
			const alt = sw.altitude ?? routeSettings.defaultAltitudeFt;
			const altAuto = sw.auto ?? true;
			const label = sw.name && !COORD_NAME_RE.test(sw.name) ? sw.name : undefined;
			if (sw.ident) {
				const a = anchors[i];
				if (!a) {
					dropped.push(sw.ident);
					continue;
				}
				waypoints.push({
					id: newId(),
					lat: a.lat,
					lon: a.lon,
					kind: a.kind,
					refId: a.refId,
					ident: a.ident,
					label: a.label,
					freq: a.freq,
					alt,
					altAuto,
					windDirDeg: sw.windDirDeg,
					windSpeedKt: sw.windSpeedKt,
					notes: sw.notes,
					freqsManual: sw.freqsManual,
				});
			} else if (sw.lat !== undefined && sw.lon !== undefined) {
				waypoints.push({
					id: newId(),
					lat: sw.lat,
					lon: sw.lon,
					kind: 'free',
					label,
					alt,
					altAuto,
					windDirDeg: sw.windDirDeg,
					windSpeedKt: sw.windSpeedKt,
					notes: sw.notes,
					freqsManual: sw.freqsManual,
				});
			} else {
				// Name-only: placed approximately by dead reckoning, or dropped.
				const p = pos[i];
				if (!p) {
					dropped.push(sw.name ?? '(unnamed)');
					continue;
				}
				waypoints.push({
					id: newId(),
					lat: p.lat,
					lon: p.lon,
					kind: 'free',
					label,
					alt,
					altAuto,
					windDirDeg: sw.windDirDeg,
					windSpeedKt: sw.windSpeedKt,
					notes: sw.notes,
					freqsManual: sw.freqsManual,
					estimated: true,
				});
				if (sw.name) {
					reconstructed.push(sw.name);
				}
			}
		}
		list.push({
			id: newRouteId(),
			name: sr.name,
			waypoints,
			selectedWaypointId: null,
			alternate: sr.alternate ? true : undefined,
		});
	}
	// Keep the non-empty invariant if the file had no usable routes.
	if (list.length === 0) {
		list.push({ id: newRouteId(), name: null, waypoints: [], selectedWaypointId: null });
	}
	routes.list = list;
	routes.activeId = list[0].id;
	// Unconditional: a file with no name must clear the previous plan's, the
	// workspace being replaced whole.
	routes.planName = normalizePlanName(parsed.planName);
	return { dropped, truncated, reconstructed, far };
}

export function selectWaypoint(id: string | null): void {
	activeRoute().selectedWaypointId = id;
}

export function waypointById(id: string): Waypoint | undefined {
	return activeRoute().waypoints.find((w) => w.id === id);
}

/** Per-leg great-circle distances (NM) of the active route. */
export function legDistancesNM(): number[] {
	const wps = activeRoute().waypoints;
	const out: number[] = [];
	for (let i = 0; i + 1 < wps.length; i++) {
		out.push(
			equirectangularDistanceM(wps[i].lat, wps[i].lon, wps[i + 1].lat, wps[i + 1].lon) /
				NM_TO_METERS,
		);
	}
	return out;
}

/** Total distance (NM) of the active route. */
export function totalDistanceNM(): number {
	return legDistancesNM().reduce((s, d) => s + d, 0);
}

/** Estimated total time in minutes at the given cruise speed, or null when
 *  unset. Takes the speed as a parameter (callers pass the effective value
 *  from aircraft.svelte.ts) so this module never imports aircraft state. */
export function estimatedTimeMin(cruiseKt: number | null): number | null {
	if (!cruiseKt || cruiseKt <= 0) {
		return null;
	}
	return (totalDistanceNM() / cruiseKt) * 60;
}

/** True when the active route returns to its start (>= 3 waypoints, first == last). */
export function routeIsClosed(): boolean {
	const wps = activeRoute().waypoints;
	if (wps.length < 3) {
		return false;
	}
	const a = wps[0];
	const b = wps[wps.length - 1];
	return Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lon - b.lon) < 1e-6;
}
