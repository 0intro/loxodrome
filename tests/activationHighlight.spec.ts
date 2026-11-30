/* The activation hatch draws each row of an activated airspace ID that the
 * map's filters pass, keyed by the row, and a SELECTION names one ROW. Several rows
 * share an id (a MOA parent and its exclusion rows, EIR16's seven, ENAIRE's FIR
 * + UIR + TMA under one letter), and airspaceAt answers with the smallest row
 * containing the point among those drawn.
 *
 * While the hatch took its own clicks the two could not disagree: its handler
 * selected the very key it had stored. Now that clicks are resolved by
 * featureAt, like every other filled area, the highlight has to meet the
 * selection on the ID they share, or a zone selected on the map would leave its
 * stripes unbolded (docs/map-hit-testing.md). */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Airspace } from '$lib/data/airspaces';

/** The stroke-width pokes setPathStrokeWidth lands on each polygon's element,
 *  which is the whole of the selected signal for a hatch. */
interface FakeEl {
	strokeWidth: string | null;
}

const built: { ring: unknown; el: FakeEl }[] = vi.hoisted(() => []);

vi.mock('leaflet', () => {
	const built_ = built;
	class Polygon {
		el: FakeEl = { strokeWidth: null };
		constructor(public ring: unknown) {
			built_.push({ ring, el: this.el });
		}
		addTo(): this {
			return this;
		}
		on(): this {
			return this;
		}
		bringToFront(): this {
			return this;
		}
		getElement(): { setAttribute(name: string, value: string): void } {
			const el = this.el;
			return {
				setAttribute(name: string, value: string) {
					if (name === 'stroke-width') {
						el.strokeWidth = value;
					}
				},
			};
		}
	}
	const L = {
		// emphasisClones pulls in directDrawLayer, which subclasses L.Layer at
		// module scope; this spec never instantiates one.
		Layer: class {},
		Path: Polygon,
		polygon: (ring: unknown) => new Polygon(ring),
		svg: () => ({}),
		canvas: () => ({}),
		DomEvent: { stopPropagation: () => {} },
	};
	return { default: L, ...L };
});

const { renderActivations, highlightActivation, clearActivations, isActivationDrawn } =
	await import('$lib/map/activationLayer');

/** A map stub: the hatch only creates its pane and adds / removes layers. */
const map = {
	getPane: () => ({ style: {} }),
	createPane: () => ({ style: {} }),
	removeLayer: () => {},
} as unknown as import('leaflet').Map;

/** Two rows of ONE id, as a parent and its exclusion ring are filed. */
function row(id: string, name: string): Airspace {
	return {
		id,
		key: `${id}|${name}`,
		name,
		category: 'restricted',
		ring: [
			[48, 2],
			[48, 3],
			[49, 3],
		],
	} as unknown as Airspace;
}

const PARENT = row('LF-R 205', 'R 205 A');
const SUBRING = row('LF-R 205', 'R 205 A2');

beforeEach(() => {
	clearActivations(map);
	built.length = 0;
	// The zone draws its parent row alone, its sibling left out by a filter.
	renderActivations(map, new Set(['LF-R 205']), new Set(), new Map([['LF-R 205', [PARENT]]]));
});

describe('highlightActivation', () => {
	it('draws a hatch on each row the zone draws, and answers by the row', () => {
		expect(built).toHaveLength(1);
		expect([isActivationDrawn(PARENT.key), isActivationDrawn(SUBRING.key), isActivationDrawn('LF-R 205')]).toEqual([true, false, false]);
		// Both rows drawn: two hatches, each answering, both bolded by a
		// selection of either.
		renderActivations(map, new Set(['LF-R 205']), new Set(), new Map([['LF-R 205', [PARENT, SUBRING]]]));
		expect(built).toHaveLength(2);
		expect([isActivationDrawn(PARENT.key), isActivationDrawn(SUBRING.key)]).toEqual([true, true]);
		highlightActivation(SUBRING.key);
		expect(built.map((b) => b.el.strokeWidth)).toEqual(['3', '3']);
		// Later, the zone's two rows are outlined, the bold kept.
		renderActivations(map, new Set(), new Set(['LF-R 205']), new Map([['LF-R 205', [PARENT, SUBRING]]]));
		expect(built.slice(2).map((b) => b.el.strokeWidth)).toEqual(['3', '3']);
		highlightActivation(null);
		expect(built.slice(2).map((b) => b.el.strokeWidth)).toEqual(['1.5', '1.5']);
	});

	it('bolds the stripes for the row the hatch was built from', () => {
		highlightActivation(PARENT.key);
		expect(built[0].el.strokeWidth).toBe('3');
	});

	it('bolds them for a SIBLING row of the same id', () => {
		// The case the click resolver produces: airspaceAt returned the
		// smallest containing row, which is not the one the id index kept.
		highlightActivation(SUBRING.key);
		expect(built[0].el.strokeWidth).toBe('3');
	});

	it('restores the weight when the selection leaves', () => {
		highlightActivation(SUBRING.key);
		highlightActivation(null);
		expect(built[0].el.strokeWidth).toBe('2');
	});

	it("leaves another airspace's hatch alone", () => {
		highlightActivation('LF-R 999|SOMETHING ELSE');
		expect(built[0].el.strokeWidth).toBeNull();
	});
});
