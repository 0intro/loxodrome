/* The route field parks text typed while the datasets load
 * (RouteTextField.svelte): text typed before the airports land waits behind
 * "Datasets still loading", is applied once they land, and is parked again
 * until the navaids land, when it is applied once more. Its dataset effect
 * must wake on those two flags alone. The apply reads the route and
 * setRouteFromText writes it, so an apply the effect tracked woke the effect
 * on its own write, and re-parked text applied again on every pass: a
 * thousand passes, then Svelte's effect_update_depth_exceeded. The
 * component's own effect and applyRouteText run here over $state stand-ins
 * (tests/helpers/componentCode.ts), the effects really running
 * (tests/env/webnode.ts). */

import { flushSync, untrack } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { looksLikeCoordToken } from '$lib/route/coordToken';
import { componentCode, run } from './helpers/componentCode';
import { mountEffect, parkState, type ParkState } from './helpers/routeTextParkHost.svelte';

const field = componentCode('src/lib/components/tabs/route/RouteTextField.svelte');

interface Field {
	s: ParkState;
	/** What onRouteInput does with the text typed. */
	type: (text: string) => void;
	parked: () => string | null;
	/** The texts setRouteFromText was handed, in order. */
	applied: string[];
	stop: () => void;
}

let stops: (() => void)[] = [];

afterEach(() => {
	for (const stop of stops) {
		stop();
	}
	stops = [];
});

function mount(): Field {
	const s = parkState();
	const applied: string[] = [];
	const code = run<{ effect: () => void; type: (text: string) => void; parked: () => string | null }>(
		{
			...s,
			untrack,
			looksLikeCoordToken,
			mapState: { center: { lat: 48.8, lng: 2.3 } },
			activeRoute: () => s.route,
			// What the real one does to the route: one waypoint per token,
			// handed back as a new list.
			setRouteFromText: (text: string) => {
				applied.push(text);
				s.route.waypoints = text
					.split(/\s+/)
					.filter(Boolean)
					.map((_, i) => ({ lat: 48 + i, lon: 2 }));
				return { unresolved: [] };
			},
			resolveWaypointToken: () => null,
			fitRoute: () => {},
		},
		`let routeText = '';
		let caret = 0;
		let buildErr = null;
		let pendingText = null;
		let pendingSerial = -1;
		${field.declarations('tokenAt', 'routeCoordSig', 'applyRouteText')};
		return {
			effect: ${field.callback('$effect', 'pendingText !== null')},
			type: (text) => applyRouteText(text),
			parked: () => pendingText,
		};`,
	);
	const stop = mountEffect(code.effect);
	stops.push(stop);
	flushSync();
	return { s, type: code.type, parked: code.parked, applied, stop };
}

describe('the route field typed while the datasets load', () => {
	it('applies the parked text once as the airports land, and once as the navaids land', () => {
		const f = mount();
		f.type('LFPN LFAQ');
		expect([f.applied, f.parked()]).toEqual([[], 'LFPN LFAQ']);
		f.s.dataState.airportsLoaded = true;
		flushSync();
		expect([f.applied, f.parked()]).toEqual([['LFPN LFAQ'], 'LFPN LFAQ']);
		f.s.dataState.navaidsLoaded = true;
		flushSync();
		expect([f.applied, f.parked()]).toEqual([['LFPN LFAQ', 'LFPN LFAQ'], null]);
	});

	it('wakes on the two flags alone while the navaids load', () => {
		const f = mount();
		f.type('LFPN LFAQ');
		f.s.dataState.airportsLoaded = true;
		flushSync();
		// The route written elsewhere (the map, the list) and the history moved.
		f.s.route.waypoints = [{ lat: 47, lon: 1 }];
		f.s.routeHistory.serial++;
		flushSync();
		expect([f.applied, f.parked()]).toEqual([['LFPN LFAQ'], 'LFPN LFAQ']);
	});
});
