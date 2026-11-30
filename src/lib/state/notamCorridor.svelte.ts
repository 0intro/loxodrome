/* Reactive wrapper for the route-corridor NOTAM filter.
 *
 * Bridges the pure geometry (route/notamCorridor.ts) into the
 * filteredNotams() chokepoint without an import cycle: this module reads the
 * route and dataset state, filteredNotams() passes the NOTAM set in.
 * Memoised per the state/memoSelector.ts contract, so the heavy scan
 * reruns only when an input actually changed (waypoint drags mutate
 * lat/lon in place many times a second; the signature catches each move,
 * same cadence as the airspace route filter's MapView effect). */

import type { Notam } from '$lib/notam/types';
import {
	corridorNotamIds,
	type FirWideRule,
} from '$lib/route/notamCorridor';
import { SOFIA_TOKEN_ROUNDING_NM, sofiaWidthNM } from '$lib/sofia/client';
import { airportLookup, dataState, getAirspaces } from './data.svelte';
import { filter } from './filter.svelte';
import { memoised } from './memoSelector';
import { routeSettings, type Route } from './route.svelte';
import { drawnRoutes, planAerodromeIdents, routeEnds } from './planAerodromes';

/** How FIR-wide NOTAMs (Q) radius 999 / no radius) behave under the filter:
 *  kept iff the corridor reaches one of the NOTAM's own FIRs, failing open
 *  on unknown FIRs. The one-line switch for the other variants. */
const FIR_WIDE_RULE: FirWideRule = 'fir-cross';

const memo = memoised(
	// Reading every waypoint's lat/lon and kind both tracks the drag
	// mutations and keys the memo (a route's first and last aerodrome are
	// its ends). airportLookup's index is non-reactive, so the datasets'
	// revisions stand in for them, bumped by every publish where the loaded
	// flags flip once (a FIR ring landing late must be crossed).
	(_notams: Notam[], parsedAt: number, radius: number, ring: number, routed: Route[], whole: string[]) =>
		`${parsedAt}|${radius}|${ring}|${dataState.revision.airspaces}|${dataState.revision.airports}|` +
		routed
			.map((r) => r.waypoints.map((w) => `${w.lat},${w.lon},${w.kind},${w.ident ?? ''}`).join(';'))
			.join('#') +
		`|${whole.join(',')}`,
	(notams, _parsedAt, radius, ring, routed, whole) =>
		corridorNotamIds(
			notams,
			routed.map((r) => r.waypoints),
			{
				halfWidthNM: radius,
				firWideRule: FIR_WIDE_RULE,
				airspaces: getAirspaces(),
				lookupAirport: dataState.airportsLoaded ? airportLookup : null,
				// What SOFIA returns for this plan stays whatever it draws: it
				// is asked sofiaWidthNM around the route's tokens, which sit up
				// to the token rounding off the drawn route, and scans the
				// radius around each route's departure and destination.
				qCircle: {
					widthNM: sofiaWidthNM(radius) + SOFIA_TOKEN_ROUNDING_NM,
					radiusNM: ring + SOFIA_TOKEN_ROUNDING_NM,
					ends: routed.flatMap(routeEnds),
				},
				whole,
			},
		),
);

/** Ids of the NOTAMs relevant to any route's corridor, or null when the
 *  filter is inactive (filter.notamsOnRouteOnly off, or no route with >= 2
 *  waypoints), in which case filteredNotams() skips the clause entirely. The NOTAM set and
 *  its parse stamp come from the caller (notamState) so this module never
 *  imports notam.svelte. */
export function routeCorridorNotamIds(
	notams: Notam[],
	parsedAt: number,
): ReadonlySet<string> | null {
	if (!filter.notamsOnRouteOnly) {
		return null;
	}
	const routed = drawnRoutes();
	if (routed.length === 0) {
		return null;
	}
	return memo(
		notams,
		parsedAt,
		routeSettings.corridorRadiusNM,
		routeSettings.aerodromeRadiusNM,
		routed,
		planAerodromeIdents(),
	);
}
