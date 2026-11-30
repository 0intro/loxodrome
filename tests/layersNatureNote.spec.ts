/* The Layers tab's nature group (components/tabs/LayersTab.svelte): its
 * zoom note sits under the parks and the bird reserves, the rows it covers,
 * and the raptor zones, drawn at every zoom, come after it. */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('the nature group', () => {
	it('sets its zoom note above the raptor zones', () => {
		const src = readFileSync('src/lib/components/tabs/LayersTab.svelte', 'utf8');
		const note = src.indexOf('t.layers.visibleFromZoom(NATURE_MIN_ZOOM)');
		const bird = src.indexOf('layers.nature.bird');
		const zsm = src.indexOf('bind:checked={layers.zsm}');
		expect([bird, note, zsm].every((i) => i > 0)).toBe(true);
		expect(bird).toBeLessThan(note);
		expect(note).toBeLessThan(zsm);
	});
});
