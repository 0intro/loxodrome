/* The plan's aerodromes as a SOFIA request reads them (state/planAerodromes.ts):
 * each route's alternates (`alt[]`, eight at most, the performance page's on
 * the first route SOFIA can brief), the SOFIA options' list and the route
 * filter's, all read from the routes a fetch briefs, and the options' Add. */

import { afterEach, describe, expect, it } from 'vitest';
import type { Route, Waypoint } from '$lib/state/route.svelte';

const { addPlanAlternate, drawnRoutes, planAerodromeIdents, planAlternates, routeAlternates } = await import(
	'$lib/state/planAerodromes'
);
const { routes } = await import('$lib/state/route.svelte');
const { flightPrep, removeManualAerodrome } = await import('$lib/state/flightPrep.svelte');

let n = 0;
const wp = (ident?: string): Waypoint =>
	({ id: `w${n++}`, lat: 48 + n / 100, lon: 2, kind: ident ? 'airport' : 'free', ident, alt: 2500, altAuto: true }) as unknown as Waypoint;
const route = (id: string, ...idents: (string | undefined)[]): Route => ({
	id,
	name: null,
	waypoints: idents.map(wp),
	selectedWaypointId: null,
});

const PASSED = ['LFAA', 'LFAB', 'LFAC', 'LFAD', 'LFAE', 'LFAF', 'LFAG', 'LFAH', 'LFAI', 'LFAJ'];

afterEach(() => {
	routes.list = [];
	flightPrep.perf.manualIcaos = [];
});

describe('the alternates each request asks', () => {
	it('passed aerodromes, and the added ones on the first route SOFIA can brief, eight at most', () => {
		routes.list = [
			route('free', undefined, undefined),
			route('r1', 'LFPN', ...PASSED, 'LFOZ'),
			route('r2', 'LFOZ', 'LFOT'),
			route('lone', 'LFXX'),
		];
		flightPrep.perf.manualIcaos = ['LFOP', 'lfoz', 'LF01'];
		expect(drawnRoutes().map((r) => r.id)).toEqual(['free', 'r1', 'r2']);
		expect(routeAlternates(drawnRoutes())).toEqual([[], PASSED.slice(0, 8), []]);
		// The fold lists what the requests ask, then LFOP, past the cap and
		// asked by name. LFOZ ends a route, LF01 is no location indicator.
		expect(planAlternates()).toEqual([
			...PASSED.slice(0, 8).map((ident) => ({ ident, added: false })),
			{ ident: 'LFOP', added: true },
		]);
		// The filter keeps what the briefing holds whole: the lone waypoint's
		// field is no route's.
		expect(planAerodromeIdents()).toEqual(['LFPN', 'LFOZ', 'LFOT', ...PASSED.slice(0, 8), 'LFOP']);
	});
});

describe('the options’ Add', () => {
	const known = (id: string) => id !== 'LFZZ';

	it('adds a field SOFIA can brief, and says why it refuses another', () => {
		routes.list = [route('r1', 'LFPN', 'LFOZ')];
		expect(addPlanAlternate('LF01', known)).toBe('noIcao');
		expect(addPlanAlternate(' lfpn ', known)).toBe('end');
		expect(addPlanAlternate('LFZZ', known)).toBe('unknown');
		expect(flightPrep.perf.manualIcaos).toEqual([]);
		expect(addPlanAlternate('lfob', known)).toBe('added');
		expect(flightPrep.perf.manualIcaos).toEqual(['LFOB']);
	});

	it('takes an aerodrome back whatever its letter case', () => {
		flightPrep.perf.manualIcaos = ['lfob', 'LFOP'];
		removeManualAerodrome('LFOB');
		expect(flightPrep.perf.manualIcaos).toEqual(['LFOP']);
		removeManualAerodrome('lfop');
		expect(flightPrep.perf.manualIcaos).toEqual([]);
	});
});
