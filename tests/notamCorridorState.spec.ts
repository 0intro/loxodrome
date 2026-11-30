/* What the plan feeds the route filter (state/notamCorridor.svelte.ts
 * routeCorridorNotamIds): SOFIA's own selection for it stays whatever a
 * NOTAM draws, at the width SOFIA is asked, the radius scanned around each
 * route's departure and destination, and every aerodrome the briefing
 * holds whole, the performance page's included. Each input keys the memo. */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseNotams } from '$lib/notam';
import type { Route, Waypoint } from '$lib/state/route.svelte';

const { routeCorridorNotamIds } = await import('$lib/state/notamCorridor.svelte');
const { filter } = await import('$lib/state/filter.svelte');
const { routes, routeSettings } = await import('$lib/state/route.svelte');
const { flightPrep } = await import('$lib/state/flightPrep.svelte');

const wp = (id: string, lat: number, lon: number, ident?: string): Waypoint =>
	({ id, lat, lon, kind: ident ? 'airport' : 'free', ident, alt: 2500, altAuto: true }) as unknown as Waypoint;

// Toussus (LFPN) to Orleans (LFOZ), about 51 NM due south.
const ROUTE: Route = {
	id: 'r1',
	name: null,
	waypoints: [wp('a', 48.75, 2.11, 'LFPN'), wp('b', 47.9, 2.16, 'LFOZ')],
	selectedWaypointId: null,
};

const NOTAMS = parseNotams(`A1001/26 NOTAMN
Q) LFFF/QWPLW/IV/BO/W/000/115/4724N00210E001
A) LFFF B) 2611010000 C) 2612310000
E) PJE 30 NM SOUTH OF LFOZ.

A1002/26 NOTAMN
Q) LFFF/QMRLC/IV/NBO/A/000/999/4923N00111E005
A) LFOP B) 2611010000 C) 2612310000
E) RWY 04/22 CLSD.

A1003/26 NOTAMN
Q) LFFF/QWPLW/IV/BO/W/000/115/4820N00233E001
A) LFFF B) 2611010000 C) 2612310000
E) PJE 16 NM EAST OF THE ROUTE.`);

const kept = (parsedAt: number) => [...(routeCorridorNotamIds(NOTAMS, parsedAt) ?? [])].sort();

beforeEach(() => {
	filter.notamsOnRouteOnly = true;
	routes.list = [ROUTE];
	routeSettings.corridorRadiusNM = 15;
	routeSettings.aerodromeRadiusNM = 30;
	flightPrep.perf.manualIcaos = [];
});

afterEach(() => {
	filter.notamsOnRouteOnly = false;
	routes.list = [];
	routeSettings.aerodromeRadiusNM = 30;
	flightPrep.perf.manualIcaos = [];
});

describe('the route filter over the plan', () => {
	it('is off without the toggle or a route of two waypoints', () => {
		filter.notamsOnRouteOnly = false;
		expect(routeCorridorNotamIds(NOTAMS, 1)).toBeNull();
		filter.notamsOnRouteOnly = true;
		routes.list = [{ ...ROUTE, waypoints: ROUTE.waypoints.slice(0, 1) }];
		expect(routeCorridorNotamIds(NOTAMS, 1)).toBeNull();
	});

	it('keeps what SOFIA selects at its width and around the ends, at the radius set', () => {
		// A1001's Q) circle reaches 29 NM from LFOZ, A1003's 15.5 NM from the
		// route: SOFIA's 16 NM corridor holds it, the drawn 15 alone would not.
		expect(kept(1)).toEqual(['A1001/26', 'A1003/26']);
		routeSettings.aerodromeRadiusNM = 10;
		expect(kept(1)).toEqual(['A1003/26']);
	});

	it('keeps what is filed under an aerodrome the performance page adds', () => {
		expect(kept(2)).not.toContain('A1002/26');
		flightPrep.perf.manualIcaos = ['lfop'];
		expect(kept(2)).toContain('A1002/26');
	});
});
