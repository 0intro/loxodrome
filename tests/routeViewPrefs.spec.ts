/* The Route tab's two display preferences persist under keys of their own,
 * never inside the route workspace doc (state/route.svelte.ts,
 * docs/preferences.md): a cleared or replaced plan must not take a display
 * choice with it. The route-only airspace filter overrides the Layers-tab
 * categories, so it answers, once, whether it applies right now; the map's
 * filter effect and the Layers tab's indicator both read that answer. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage, type MemoryStorage } from './helpers/storage';

let ls: MemoryStorage;

beforeEach(() => {
	vi.resetModules();
	ls = memoryStorage();
	vi.stubGlobal('localStorage', ls);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('the route display preferences', () => {
	it('persist each under its own key, and nothing while off', async () => {
		const r = await import('$lib/state/route.svelte');
		r.setAirspacesOnRouteOnly(true);
		r.setAirspaceMarginNM(0.5);
		r.setAirspaceMarginFt(0);
		r.setMinAltDangerOn(true);
		r.setFlightParamsOpen(true);
		expect(ls.dump()).toEqual({
			'loxodrome:airspaces-on-route': 'on',
			'loxodrome:airspace-margin-nm': '0.5',
			'loxodrome:airspace-margin-ft': '0',
			'loxodrome:min-alt-danger': 'on',
			'loxodrome:flight-params-open': 'on',
		});
		vi.resetModules();
		const again = await import('$lib/state/route.svelte');
		expect(again.routeSettings.airspacesOnRouteOnly).toBe(true);
		expect(again.airspaceMargin()).toEqual({ lateralNM: 0.5, verticalFt: 0 });
		expect(again.routeSettings.minAltDangerOn).toBe(true);
		expect(again.routeSettings.flightParamsOpen).toBe(true);
		again.restoreRouteViewDefaults();
		expect(again.routeSettings.airspacesOnRouteOnly).toBe(false);
		expect(again.airspaceMargin()).toEqual({ lateralNM: 2, verticalFt: 200 });
		expect(again.routeSettings.minAltDangerOn).toBe(false);
		expect(again.routeSettings.flightParamsOpen).toBe(false);
		expect(ls.dump()).toEqual({});
	});

	it('keep a margin typed at its default, or out of range, as the default', async () => {
		const r = await import('$lib/state/route.svelte');
		r.setAirspaceMarginNM(2);
		r.setAirspaceMarginFt(200);
		expect(ls.dump()).toEqual({});
		r.setAirspaceMarginNM(11);
		r.setAirspaceMarginFt(-1);
		expect(r.airspaceMargin()).toEqual({ lateralNM: 2, verticalFt: 200 });
		ls.setItem('loxodrome:airspace-margin-nm', 'wide');
		vi.resetModules();
		const again = await import('$lib/state/route.svelte');
		expect(again.routeSettings.airspaceMarginNM).toBeNull();
	});

	it('apply the airspace filter only with a route to fly through', async () => {
		const r = await import('$lib/state/route.svelte');
		r.setAirspacesOnRouteOnly(true);
		expect(r.routeAirspaceFilterActive()).toBe(false);
		r.loadRoutes(
			{
				routes: [
					{
						name: 'A to B',
						waypoints: [
							{ name: 'A', lat: 48.6, lon: 2.3 },
							{ name: 'B', lat: 48.9, lon: 2.6 },
						],
					},
				],
			},
			() => null,
		);
		expect(r.routeAirspaceFilterActive()).toBe(true);
		r.setAirspacesOnRouteOnly(false);
		expect(r.routeAirspaceFilterActive()).toBe(false);
	});

	it('take the margin preview off with the filter, whose row goes with it', async () => {
		const r = await import('$lib/state/route.svelte');
		r.setAirspacesOnRouteOnly(true);
		r.routeSettings.airspaceMarginPreview = 3;
		r.setAirspacesOnRouteOnly(false);
		expect(r.routeSettings.airspaceMarginPreview).toBeNull();
	});

	it('show the margin row in the Route tab only while the filter is on', async () => {
		// The tab reads the window at load: its source is read here.
		const { readFileSync } = await import('node:fs');
		const src = readFileSync('src/lib/components/tabs/RouteTab.svelte', 'utf8');
		const open = src.indexOf('{#if routeSettings.airspacesOnRouteOnly}');
		const row = src.slice(open, src.indexOf('{/if}', open));
		expect([open > 0, row.includes('airspaceMarginNMAria'), row.includes('airspaceMarginFtAria'), row.includes('disabled')]).toEqual([true, true, true, false]);
	});

	it('show the NOTAM corridor row in no block, whatever the route NOTAM filter', async () => {
		// The route NOTAM fetch, the briefing verdict, the plan's SIGMETs and
		// the terrain pins read the corridor too: the filter is one reader.
		// The blocks above each place the label is drawn, read off the parse.
		const { readFileSync } = await import('node:fs');
		const { parse } = await import('svelte/compiler');
		const src = readFileSync('src/lib/components/tabs/RouteTab.svelte', 'utf8');
		const found: string[][] = [];
		const walk = (v: unknown, blocks: string[]): void => {
			if (Array.isArray(v)) {
				for (const c of v) {
					walk(c, blocks);
				}
				return;
			}
			if (v === null || typeof v !== 'object') {
				return;
			}
			const n = v as { type?: string; expression?: { start: number; end: number } };
			if (n.type === 'ExpressionTag' && n.expression && src.slice(n.expression.start, n.expression.end) === 't.route.notamCorridor') {
				found.push(blocks);
			}
			const inner = n.type?.endsWith('Block') ? [...blocks, n.type] : blocks;
			for (const [k, c] of Object.entries(n)) {
				if (k !== 'metadata') {
					walk(c, inner);
				}
			}
		};
		walk(parse(src, { modern: true }).fragment, []);
		expect(found).toEqual([[]]);
	});
});
