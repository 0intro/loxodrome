/* The plan's aerodromes as a SOFIA request reads them: which waypoint goes
 * out as an aerodrome ident, each route's departure and destination, the
 * alternate or overflown aerodromes it asks whole (`alt[]`), and the lists
 * the NOTAMs tab's SOFIA options and the route filter read. One definition
 * for the fetch (routeNotamFetch.ts), the filter, the fold and the verdict,
 * kept apart from the fetch's network code. */

import { latLonToSofiaToken, narrowRouteAlternates, type NarrowRoutePoint } from '$lib/sofia/client';
import { addManualAerodrome, addedAerodromes, isLocationIndicator } from './flightPrep.svelte';
import { routes, type Route, type Waypoint } from './route.svelte';

/** A route waypoint as a SOFIA `route[]` token. Only aerodromes go in by ICAO
 *  ident (the ident anchors SOFIA's aerodrome NOTAM scan, and is the only thing
 *  it accepts at either end of a route); navaids and free points go in by
 *  coordinate. SOFIA rejects some navaid idents outright (e.g. PMN -> a generic
 *  "Votre requête n'a pas abouti"), but reliably accepts a coordinate token for
 *  any intermediate point, and every waypoint carries resolved coordinates.
 *  buildNarrowRouteBody upper-cases the ident (SOFIA is case-sensitive).
 *
 *  Which points are aerodromes rides along, since that is what decides where
 *  `narrowRouteTokens` can anchor the ends. */
export function waypointPoint(w: Waypoint): NarrowRoutePoint {
	const ident = w.ident?.trim();
	return w.kind === 'airport' && ident
		? { token: ident, aerodrome: true }
		: { token: latLonToSofiaToken(w.lat, w.lon), aerodrome: false };
}

/** Does a route carry an aerodrome for SOFIA to anchor its PIB on? */
export function sofiaBriefsRoute(route: Route): boolean {
	return route.waypoints.some((w) => waypointPoint(w).aerodrome);
}

/** A waypoint's aerodrome ident, upper-cased as SOFIA reads it. */
function identOf(w: Waypoint): string {
	return waypointPoint(w).token.toUpperCase();
}

/** A route's departure and destination as its request anchors on them
 *  (narrowRouteTokens): its first and last aerodrome, by ident and
 *  position. SOFIA briefs them whole and scans the radius around them. */
export function routeEnds(route: Route): { ident: string; lat: number; lon: number }[] {
	const ads = route.waypoints.filter((w) => waypointPoint(w).aerodrome);
	if (ads.length === 0) {
		return [];
	}
	return [ads[0], ads[ads.length - 1]].map((w) => ({ ident: identOf(w), lat: w.lat, lon: w.lon }));
}

/** The idents of a route's departure and destination. */
export function routeEndIdents(route: Route): string[] {
	return routeEnds(route).map((e) => e.ident);
}

/** The routes a fetch briefs: those of two waypoints or more. */
export function drawnRoutes(): Route[] {
	return routes.list.filter((r) => r.waypoints.length >= 2);
}

/** Each route's alternate or overflown aerodromes as its request asks them
 *  (`alt[]`, narrowRouteAlternates): the aerodromes it passes between its
 *  ends, and on the first route SOFIA can brief the performance page's added
 *  ones, eight at most. An added one past that is asked by name after the
 *  routes (aerodromesOwed). */
export function routeAlternates(drawn: readonly Route[]): string[][] {
	const carrier = drawn.findIndex(sofiaBriefsRoute);
	const added = addedAerodromes();
	return drawn.map((r, i) => {
		const passed = r.waypoints.filter((w) => waypointPoint(w).aerodrome).map(identOf).slice(1, -1);
		return narrowRouteAlternates(routeEndIdents(r), [...passed, ...(i === carrier ? added : [])]);
	});
}

/** The plan's alternate or overflown aerodromes as the NOTAMs tab's SOFIA
 *  options list them, each once: what the requests ask whole beside the
 *  routes' ends, then the performance page's added aerodromes none of them
 *  carries, which the briefing asks by name. `added` marks the ones the pilot
 *  can take back. */
export function planAlternates(): { ident: string; added: boolean }[] {
	const drawn = drawnRoutes();
	const ends = new Set(drawn.flatMap(routeEndIdents));
	const added = addedAerodromes();
	const out: { ident: string; added: boolean }[] = [];
	for (const id of [...routeAlternates(drawn).flat(), ...added]) {
		if (!ends.has(id) && !out.some((a) => a.ident === id)) {
			out.push({ ident: id, added: added.includes(id) });
		}
	}
	return out;
}

/** Every aerodrome the plan's briefing holds whole: the drawn routes' ends,
 *  the alternates their requests ask, and the performance page's added ones,
 *  asked by name where no request carries them. */
export function planAerodromeIdents(): string[] {
	const drawn = drawnRoutes();
	return [...new Set([...drawn.flatMap(routeEndIdents), ...routeAlternates(drawn).flat(), ...addedAerodromes()])];
}

/** What adding an aerodrome to the plan's alternates did: added to the
 *  performance page's list, or refused, as an ident with no location
 *  indicator SOFIA reads (`noIcao`), one no airport carries (`unknown`), or
 *  a route's own departure or destination, which its request briefs whole
 *  already (`end`). */
export type AlternateAdd = 'added' | 'noIcao' | 'unknown' | 'end';

/** Add an aerodrome to the plan's alternates, the performance page's list,
 *  where SOFIA can brief it: `known` says whether an airport carries the
 *  ident. */
export function addPlanAlternate(icao: string, known: (ident: string) => boolean): AlternateAdd {
	const id = icao.trim().toUpperCase();
	if (!isLocationIndicator(id)) {
		return 'noIcao';
	}
	if (drawnRoutes().some((r) => routeEndIdents(r).includes(id))) {
		return 'end';
	}
	if (!known(id)) {
		return 'unknown';
	}
	addManualAerodrome(id);
	return 'added';
}
