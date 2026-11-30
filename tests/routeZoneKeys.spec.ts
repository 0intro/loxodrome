/* The temporary zones "Show only route airspaces" draws
 * (state/routeAirspaces.svelte.ts routeSupZoneKeys, routeZsmKeys): the
 * shipped supplements' zones and raptor zones a route's planned path enters,
 * read through the alerts' volumes, under the default margins (2 NM, 200 ft). */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadSupAip } from '$lib/data/supaip';
import { loadZsm } from '$lib/data/zsm';
import { routeSupZoneKeys, routeZsmKeys } from '$lib/state/routeAirspaces.svelte';
import type { Route, Waypoint } from '$lib/state/route.svelte';

/** Read a shipped dataset through the app's own loader. */
async function shipped<T>(file: string, load: () => Promise<T>): Promise<T> {
	const body = readFileSync(`public/data/${file}`, 'utf8');
	const fetch = globalThis.fetch;
	globalThis.fetch = () => Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'application/json' } }));
	try {
		return await load();
	} finally {
		globalThis.fetch = fetch;
	}
}

const sups = await shipped('fr-supaip.json', () => loadSupAip());
const zones = await shipped('fr-zsm.json', () => loadZsm());

let nextId = 0;
/** A route of two free points at `alt` feet. The drawn line leaves the
 *  ground at its first and comes down to it at its last, about 318 ft a NM,
 *  so each route runs far enough out for the line to reach its level over
 *  the zone. */
function level(lat: number, lon0: number, lon1: number, alt: number): Route {
	const wp = (lon: number): Waypoint => ({ id: `w${nextId++}`, lat, lon, kind: 'free', alt, altAuto: false });
	return { id: `route-${nextId++}`, name: null, waypoints: [wp(lon0), wp(lon1)], selectedWaypointId: null };
}

describe("the supplements' zones on a route", () => {
	// ZRT 'BLOIS' (SUP 153/2026), FL 50 to FL 110, from 0.93 E to 1.36 E:
	// west to east across it, 30 NM each side.
	const BLOIS = 'metropole-2026-153#0';

	it('takes a zone the line enters, and passes one it flies under', () => {
		expect(routeSupZoneKeys([level(47.6, 0.18, 2.11, 6000)], sups).has(BLOIS)).toBe(true);
		expect(routeSupZoneKeys([level(47.6, 0.18, 2.11, 3000)], sups).has(BLOIS)).toBe(false);
	});

	it('keeps its answer while nothing moves', () => {
		const routes = [level(47.6, 0.18, 2.11, 6000)];
		expect(routeSupZoneKeys(routes, sups)).toBe(routeSupZoneKeys(routes, sups));
	});
});

describe('the raptor zones on a route', () => {
	// Râteau Vieux, to be overflown at 3930 m (12,894 ft), about 6.46 E:
	// west to east across it, 50 NM each side.
	const RATEAU = 'zsm:5475';

	it('takes a zone the line flies through under its height, and passes one it overflies', () => {
		expect(routeZsmKeys([level(45.108, 5.28, 7.65, 12000)], zones).has(RATEAU)).toBe(true);
		expect(routeZsmKeys([level(45.108, 5.28, 7.65, 13500)], zones).has(RATEAU)).toBe(false);
	});
});
