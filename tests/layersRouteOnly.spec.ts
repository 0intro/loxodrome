/* The Layers tab under "Show only route airspaces"
 * (components/tabs/LayersTab.svelte): the category boxes and the SUP AIP and
 * raptor zone layers' boxes, which the filter overrides, are disabled while
 * it applies, the zones' each under a status line saying why. The tab reads
 * the window at load, so its source is read here, as the other Layers specs
 * read it. */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = readFileSync('src/lib/components/tabs/LayersTab.svelte', 'utf8');

/** The `<input>` bound to `binding`, and the markup from it to the row
 *  after its label. */
function row(binding: string): { input: string; after: string } {
	const at = src.indexOf(`bind:checked={${binding}}`);
	const start = src.lastIndexOf('<input', at);
	const end = src.indexOf('</label>', at);
	return { input: src.slice(start, src.indexOf('/>', at) + 2), after: src.slice(end, src.indexOf('<label', end + 1)) };
}

describe('the Layers tab under the route filter', () => {
	it('disables the boxes it overrides', () => {
		for (const binding of ['layers.airspace[cat]', 'layers.supaip', 'layers.zsm']) {
			expect([binding, row(binding).input]).toEqual([binding, expect.stringContaining('disabled={routeAirspaceFilterActive()}')]);
		}
	});

	it('says why under each zone layer, naming it', () => {
		for (const [binding, line] of [
			['layers.supaip', 'routeOnlySupaip'],
			['layers.zsm', 'routeOnlyZsm'],
		]) {
			const said = new RegExp(`\\{#if routeAirspaceFilterActive\\(\\)\\}\\s*<p class="status">\\{t\\.layers\\.${line}\\}</p>`);
			expect([binding, row(binding).after]).toEqual([binding, expect.stringMatching(said)]);
		}
	});
});
