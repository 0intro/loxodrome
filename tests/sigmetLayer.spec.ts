/* The SIGMET overlay draws once per set of advisories (map/sigmetLayer.ts
 * syncSigmetLayer). MapView's draw effect runs at every selection and every
 * minute tick, over the same advisories: those restyle the polygons the
 * selection left and reached and build none. A refetch's new records and a
 * FIR's rows arriving rebuild, largest first. */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type L from 'leaflet';
import { fromIsigmet, type Sigmet } from '$lib/weather/sigmet';

interface Made {
	rings: unknown;
	style: L.PathOptions;
	restyled: L.PathOptions[];
}

const made = vi.hoisted(() => ({ polygons: [] as Made[], clears: 0 }));

vi.mock('leaflet', () => {
	class Polygon {
		rec: Made;
		constructor(rings: unknown, style: L.PathOptions) {
			this.rec = { rings, style, restyled: [] };
			made.polygons.push(this.rec);
		}
		addTo(): this {
			return this;
		}
		setStyle(style: L.PathOptions): this {
			this.rec.restyled.push(style);
			return this;
		}
	}
	const L = {
		polygon: (rings: unknown, style: L.PathOptions) => new Polygon(rings, style),
		layerGroup: () => ({
			addTo() {
				return this;
			},
			clearLayers() {
				made.clears++;
				return this;
			},
		}),
	};
	return { default: L, ...L };
});
vi.mock('$lib/map/focus', () => ({ flyToBoundsVisible: vi.fn() }));

const { syncSigmetLayer, clearSigmetLayer } = await import('$lib/map/sigmetLayer');

const map = {
	getPane: () => ({ style: {} }),
	createPane: () => ({ style: {} }),
} as unknown as L.Map;

/** A square advisory of `half` degrees around 48 N 2 E. */
function advisory(series: string, half: number): Sigmet {
	return fromIsigmet({
		icaoId: 'LFPW',
		firId: 'LFFF',
		seriesId: series,
		hazard: 'TS',
		coords: [
			{ lat: 48 - half, lon: 2 - half },
			{ lat: 48 - half, lon: 2 + half },
			{ lat: 48 + half, lon: 2 + half },
			{ lat: 48 + half, lon: 2 - half },
		],
		validTimeFrom: 1795897200,
		validTimeTo: 1795911600,
	});
}

const BIG = advisory('1', 2);
const SMALL = advisory('2', 0.5);
const item = (s: Sigmet) => ({ sigmet: s, rings: s.rings });

beforeEach(() => {
	clearSigmetLayer();
	made.polygons.length = 0;
	made.clears = 0;
});

describe('the SIGMET overlay', () => {
	it('draws the largest first, the selected one highlighted', () => {
		syncSigmetLayer(map, [item(SMALL), item(BIG)], SMALL.id);
		const drawnAs = (s: Sigmet) => s.rings.map((r) => [r]);
		expect(made.polygons.map((p) => p.rings)).toEqual([drawnAs(BIG), drawnAs(SMALL)]);
		expect(made.polygons.map((p) => p.style.weight)).toEqual([2, 3]);
	});

	it('restyles what a selection left and reached, and builds nothing', () => {
		syncSigmetLayer(map, [item(BIG), item(SMALL)], null);
		const [big, small] = made.polygons;
		syncSigmetLayer(map, [item(BIG), item(SMALL)], SMALL.id);
		syncSigmetLayer(map, [item(BIG), item(SMALL)], BIG.id);
		expect(made.polygons).toHaveLength(2);
		expect(made.clears).toBe(1);
		expect(small.restyled.map((s) => s.weight)).toEqual([3, 2]);
		expect(big.restyled.map((s) => s.weight)).toEqual([3]);
		expect(big.restyled[0].fillOpacity).toBe(0.25);
	});

	it('leaves the minute tick’s same advisories as drawn', () => {
		syncSigmetLayer(map, [item(BIG), item(SMALL)], BIG.id);
		syncSigmetLayer(map, [item(BIG), item(SMALL)], BIG.id);
		expect(made.polygons).toHaveLength(2);
		expect(made.polygons.every((p) => p.restyled.length === 0)).toBe(true);
	});

	it('rebuilds for a refetch’s records', () => {
		syncSigmetLayer(map, [item(BIG), item(SMALL)], null);
		syncSigmetLayer(map, [item({ ...BIG }), item({ ...SMALL })], null);
		expect([made.polygons.length, made.clears]).toEqual([4, 2]);
	});

	it('redraws a FIR-wide advisory as its FIR’s rows load, and only then', () => {
		const wide = fromIsigmet({
			icaoId: 'LFPW',
			firId: 'LFFF',
			seriesId: '3',
			hazard: 'TS',
			coords: null,
			validTimeFrom: 1795897200,
			validTimeTo: 1795911600,
		});
		const [fir, uir] = [BIG.rings[0], SMALL.rings[0]];
		syncSigmetLayer(map, [{ sigmet: wide, rings: [] }], null);
		expect(made.polygons).toHaveLength(0);
		syncSigmetLayer(map, [{ sigmet: wide, rings: [fir] }], null);
		syncSigmetLayer(map, [{ sigmet: wide, rings: [fir, uir] }], null);
		expect(made.polygons).toHaveLength(2);
		// sigmetRings hands the same rows in a new list at every call.
		syncSigmetLayer(map, [{ sigmet: wide, rings: [fir, uir] }], null);
		expect(made.polygons).toHaveLength(2);
		// A dataset republished hands new rows, as many.
		syncSigmetLayer(map, [{ sigmet: wide, rings: [[...fir], [...uir]] }], null);
		expect(made.polygons).toHaveLength(3);
	});

	it('starts afresh on a rebuilt map', () => {
		syncSigmetLayer(map, [item(BIG)], null);
		clearSigmetLayer();
		syncSigmetLayer(map, [item(BIG)], null);
		expect(made.polygons).toHaveLength(2);
	});
});
