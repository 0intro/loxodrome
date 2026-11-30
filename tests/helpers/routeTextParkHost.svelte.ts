/* The reactive stand-ins RouteTextField's dataset effect runs over in
 * tests/routeTextPark.client.spec.ts: the datasets' two flags, the history
 * serial and the active route, each a $state, and a root to run the
 * component's own effect in. */

export interface ParkState {
	dataState: { airportsLoaded: boolean; navaidsLoaded: boolean };
	routeHistory: { serial: number };
	route: { waypoints: { lat: number; lon: number }[] };
}

export function parkState(): ParkState {
	const dataState = $state({ airportsLoaded: false, navaidsLoaded: false });
	const routeHistory = $state({ serial: 0 });
	const route = $state<ParkState['route']>({ waypoints: [] });
	return { dataState, routeHistory, route };
}

/** Run `fn` as an $effect in a root of its own, and return its teardown. */
export function mountEffect(fn: () => void): () => void {
	return $effect.root(() => {
		$effect(fn);
	});
}
