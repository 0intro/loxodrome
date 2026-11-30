/* "Show only route airspaces": the airspaces the routes' planned paths
 * enter, and the sets as the map applies them.
 *
 * `routeAirspaceKeys` computes the airspaces' set, `routeSupZoneKeys` and
 * `routeZsmKeys` the supplements' zones' and the raptor zones', each route
 * judged on the line its profile draws (route/routeProfile.ts
 * routeAltitudePath over the route's terrain, the aircraft's gradients and
 * the aerodromes' elevations, route/pathVolumes.ts), so the map and the
 * profile judge on one line, the map's volumes widened by the margins in force
 * (airspaceMargin): a volume the line passes within them of counts too.
 * MapView calls them from its filter effects.
 *
 * `setRouteOnlyAirspaces` and `setRouteOnlyZones` publish the sets beside
 * setRouteAirspaceFilter, null while the filter is off. With it on, the map
 * draws exactly these, whatever the categories, the level band, the
 * publisher boxes and the SUP AIP and raptor zone layers: the profiles'
 * on-map scope (profile.svelte.ts) counts them, the zones' states
 * (zoneStates.svelte.ts) take each airspace's layer as on, and the
 * supplements' drawing (supaip.svelte.ts drawnSupZones) the zones'. The
 * NOTAM Viewer leaves them null. */

import type { Airspace } from '$lib/data/airspaces';
import type { SupAip } from '$lib/data/supaip';
import type { Zsm } from '$lib/data/zsm';
import type { TerrainSample } from '$lib/map/terrain';
import { supaipVolumes, zsmVolumes, type AlertVolume } from '$lib/nav/alertVolumes';
import { airspacesOnPath, volumesOnRoute, type PathMargin } from '$lib/route/pathVolumes';
import type { RoutePathInput } from '$lib/route/routeProfile';
import { effectiveClimbGradFtPerNM, effectiveDescentGradFtPerNM } from './aircraft.svelte';
import { airportByIdent } from './data.svelte';
import { airspaceMargin, type Route } from './route.svelte';
import { routeTerrainSamples } from './routeTerrain.svelte';

const routeOnly = $state<{
	keys: ReadonlySet<string> | null;
	sups: ReadonlySet<string> | null;
	zsm: ReadonlySet<string> | null;
}>({ keys: null, sups: null, zsm: null });

export function setRouteOnlyAirspaces(keys: ReadonlySet<string> | null): void {
	routeOnly.keys = keys;
}

/** The airspace keys the route filter draws, null while it is off. */
export function routeOnlyAirspaces(): ReadonlySet<string> | null {
	return routeOnly.keys;
}

/** Publish the supplements' zones (supZoneKey) and the raptor zones (their
 *  ids) the route filter draws, null while it is off. */
export function setRouteOnlyZones(sups: ReadonlySet<string> | null, zsm: ReadonlySet<string> | null): void {
	routeOnly.sups = sups;
	routeOnly.zsm = zsm;
}

/** The supplements' zones the route filter draws, null while it is off. */
export function routeOnlySupZones(): ReadonlySet<string> | null {
	return routeOnly.sups;
}

/** The raptor zones the route filter draws, null while it is off. */
export function routeOnlyZsm(): ReadonlySet<string> | null {
	return routeOnly.zsm;
}

/** The last answer over one list and what it was computed from, kept while
 *  its inputs stand still: an effect another tracked read re-runs gets the
 *  same set back. */
interface Held {
	sig: string;
	list: readonly unknown[];
	terrains: (TerrainSample[] | null)[];
	keys: Set<string>;
}

/** The union over `routes` of what `onRoute` keeps along each route's
 *  planned path. Reads every input before its cache check (each route's
 *  waypoints and terrain, the margins, the gradients, the aerodromes'
 *  revision through airportByIdent), so a caller's effect tracks an edit
 *  made in place. */
function unionOnRoutes(
	slot: { held: Held | null },
	routes: readonly Route[],
	list: readonly unknown[],
	onRoute: (route: Route, input: RoutePathInput, margin: PathMargin) => Set<string>,
): Set<string> {
	const terrains = routes.map((r) => routeTerrainSamples(r.id, r.waypoints));
	const margin = airspaceMargin();
	const climb = effectiveClimbGradFtPerNM();
	const descent = effectiveDescentGradFtPerNM();
	const sig = [
		margin.lateralNM,
		margin.verticalFt,
		climb ?? '',
		descent ?? '',
		...routes.map(
			(r) =>
				(r.alternate ? 'alternate:' : 'trip:') +
				r.waypoints
					.map((w) => `${w.lat},${w.lon},${w.alt},${w.kind},${w.refId ?? ''},${w.refId ? (airportByIdent(w.refId)?.elevFt ?? '') : ''}`)
					.join(';'),
		),
	].join('|');
	const held = slot.held;
	if (
		held &&
		held.sig === sig &&
		held.list === list &&
		held.terrains.length === terrains.length &&
		held.terrains.every((t, i) => t === terrains[i])
	) {
		return held.keys;
	}
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a plain answer, published whole
	const keys = new Set<string>();
	for (const [i, route] of routes.entries()) {
		// A plain copy: the walks scan the samples once per span, and a read
		// through the store's proxy is tracked (158 ms against 10 for the
		// default margin from Toussus to Nice). The memo keeps the proxy.
		const terrain = terrains[i];
		const input: RoutePathInput = {
			terrain: terrain ? $state.snapshot(terrain) : [],
			airportElevFt: (ident) => airportByIdent(ident)?.elevFt ?? null,
			climbGradFtPerNM: climb,
			descentGradFtPerNM: descent,
			alternate: route.alternate,
		};
		for (const key of onRoute(route, input, margin)) {
			keys.add(key);
		}
	}
	slot.held = { sig, list, terrains, keys };
	return keys;
}

const airspaceSlot: { held: Held | null } = { held: null };
const supSlot: { held: Held | null } = { held: null };
const zsmSlot: { held: Held | null } = { held: null };

/** The union of the airspaces the routes' planned paths enter. */
export function routeAirspaceKeys(routes: readonly Route[], airspaces: readonly Airspace[]): Set<string> {
	return unionOnRoutes(airspaceSlot, routes, airspaces, (route, input, margin) =>
		airspacesOnPath(route.waypoints, airspaces, input, margin),
	);
}

// The volumes of the last list each kind was asked about, rebuilt only when
// its dataset is published again.
let supVolumes: { sups: SupAip[] | null; volumes: AlertVolume[] } = { sups: null, volumes: [] };
let zsmVolumesHeld: { zones: readonly Zsm[] | null; volumes: AlertVolume[] } = { zones: null, volumes: [] };

/** The union of the supplements' zones (`sups`, every one published) the
 *  routes' planned paths enter, by supZoneKey. The volumes are the alerts'
 *  and the profile's (nav/alertVolumes.ts supaipVolumes), each zone whole:
 *  its exclusion sectors cut it in the alerts alone. */
export function routeSupZoneKeys(routes: readonly Route[], sups: SupAip[] | null): Set<string> {
	if (supVolumes.sups !== sups) {
		supVolumes = { sups, volumes: sups ? supaipVolumes(sups) : [] };
	}
	const { volumes } = supVolumes;
	return unionOnRoutes(supSlot, routes, volumes, (route, input, margin) =>
		volumesOnRoute(route.waypoints, volumes, input, margin),
	);
}

/** The union of the raptor zones (`zones`, every one loaded) the routes'
 *  planned paths enter, by id: from the surface to the height to overfly
 *  each at (nav/alertVolumes.ts zsmVolumes). */
export function routeZsmKeys(routes: readonly Route[], zones: readonly Zsm[] | null): Set<string> {
	if (zsmVolumesHeld.zones !== zones) {
		zsmVolumesHeld = { zones, volumes: zones ? zsmVolumes(zones) : [] };
	}
	const { volumes } = zsmVolumesHeld;
	return unionOnRoutes(zsmSlot, routes, volumes, (route, input, margin) =>
		volumesOnRoute(route.waypoints, volumes, input, margin),
	);
}
