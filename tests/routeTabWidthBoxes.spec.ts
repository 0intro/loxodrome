/* The Route tab's two width boxes set their width as typed, each through a
 * setter that refuses some figures: the NOTAM corridor's any width at or
 * below zero, an emptied box among them, the minimum-altitude corridor's
 * any under 1 NM. A box left on a refused figure settles on change to the
 * width in force, as NumberRow's do. The settling runs here over stand-ins
 * (tests/helpers/componentCode.ts). */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { componentCode, run } from './helpers/componentCode';

const FILE = 'src/lib/components/tabs/RouteTab.svelte';
const tab = componentCode(FILE);
const src = readFileSync(FILE, 'utf8');

/** The source of the input bound to `value`. */
function input(value: string): string {
	const at = src.indexOf(`value={${value}}`);
	expect(at, value).toBeGreaterThan(0);
	return src.slice(src.lastIndexOf('<input', at), src.indexOf('/>', at));
}

describe('the Route tab width boxes', () => {
	it('show the width in force when left on a refused figure', () => {
		const settle = run<(e: unknown, inForce: number) => void>({}, `${tab.declarations('settleWidth')};\nreturn settleWidth;`);
		const boxes = ['0', '', '0.5', '15', '15.0'].map((value) => ({ value }));
		for (const box of boxes) {
			settle({ currentTarget: box }, 15);
		}
		expect(boxes.map((b) => b.value)).toEqual(['15', '15', '15', '15', '15.0']);
	});

	it('settle each box to its own width', () => {
		for (const width of ['routeSettings.corridorRadiusNM', 'routeSettings.minAltCorridorRadiusNM']) {
			expect(input(width), width).toContain(`onchange={(e) => settleWidth(e, ${width})}`);
		}
	});
});
