/* Which airspace rows the map shows, and which the painting of a rectangle
 * draws (map/airspaceLayer.ts). The boundaries are painted with their
 * decorations (airspaceDecoLayer.ts), so there is no Leaflet polygon per row
 * and no cull: what must hold is what the painting is handed and when it is
 * told to paint again.
 *
 *   - airspacesToPaint answers exactly the rows the filters and the
 *     categories show whose bbox meets the window, largest first and equal
 *     areas in dataset order, none at the zoom floor nor a world past the
 *     seam: held to a brute-force reading of the same rules over random
 *     filter states and windows
 *   - it hands back the same array while nothing changed and the window
 *     stays near, a new one when a filter changes the rows
 *   - the hit-test asks the filters and the category toggle, never where
 *     the map happens to be pointing ("left-click stays visibility-gated"),
 *     and a flight plan buffer zone (FBZ) is left out of the painting and the
 *     hit-test, its category on, and cloned when it is selected
 *   - every emphasised key has its clone, drawn or not, re-cloned when a
 *     republished dataset replaces its row, and a dashed clone is stroked
 *     whole and unsimplified, as the painting strokes it over the clone
 *   - the repaint listener is told when what is drawn changes other than by
 *     the view: a filter that changes the rows of the rectangle last
 *     painted, an emphasis, a NOTAM's linked set, a republished dataset, and
 *     never of a pan, a zoom, a resize, or a change that leaves the rows as
 *     they were.
 *
 * Vitest runs in `environment: 'node'`: Leaflet is stood in by the handful
 * of calls the clones make, and the map by a viewport, a zoom and its panes. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Airspace } from '$lib/data/airspaces';
import type { AirspaceCategory, Publisher } from '$lib/state/layers.svelte';
import { bandIntersects, fromTriple } from '$lib/vertical/limits';
import { ringAreaM2 } from '$lib/notam/geometry';
import { AREA_PANE_Z, bestArea } from '$lib/map/areaRank';
import { ACTIVATION_STROKE } from '$lib/map/palette';

interface FakePoly {
	ring: [number, number][];
	opts: Record<string, unknown>;
	onMap: boolean;
}

let polys: FakePoly[] = [];

vi.mock('leaflet', () => {
	// A real class, because emphasisClones tests `instanceof L.Path` before
	// re-fronting a clone.
	class Path {
		fake: FakePoly;
		constructor(ring: [number, number][], opts: Record<string, unknown>) {
			this.fake = { ring, opts, onMap: false };
			polys.push(this.fake);
		}
		addTo(): this {
			this.fake.onMap = true;
			return this;
		}
		bringToFront(): this {
			return this;
		}
		getElement(): null {
			return null;
		}
	}
	const L = {
		// emphasisClones pulls in directDrawLayer, which subclasses L.Layer at
		// module scope.
		Layer: class {},
		Path,
		svg: () => ({}),
		polygon: (ring: [number, number][], opts: Record<string, unknown>) => new Path(ring, opts),
	};
	return { default: L, ...L };
});

const activated = vi.hoisted(() => new Set<string>());
vi.mock('$lib/map/activationLayer', () => ({ isActivationDrawn: (id: string) => activated.has(id) }));
vi.mock('$lib/map/navContactLayer', () => ({ navContactKeys: () => new Set<string>() }));
vi.mock('$lib/map/navAlertLayer', () => ({ navAlertKeys: () => new Set<string>() }));

const {
	CATEGORIES,
	airspaceAreaAt,
	airspaceAt,
	airspaceCaptions,
	airspacesToPaint,
	captionOnlyAirspaces,
	buildAirspaceLayer,
	clearAirspaceLayer,
	highlightAirspace,
	highlightAirspaces,
	linkedAirspaceKeys,
	setAirspaceAltitudeFilter,
	setAirspaceCategory,
	setAirspacePublisher,
	setAirspaceRepaintListener,
	setLinkedAirspaces,
	setRouteAirspaceFilter,
	setAirspaceCaptions,
	setShownAirspaces,
	updateAirspaceViewport,
} = await import('$lib/map/airspaceLayer');

/** A square zone of `size` degrees centred on (lat, lon). */
function zone(id: string, lat: number, lon: number, size = 0.2, over: Partial<Airspace> = {}): Airspace {
	const h = size / 2;
	return {
		id,
		key: id,
		name: id,
		type: 'CTR',
		airClass: 'D',
		subtype: '',
		category: 'controlled',
		source: 'fr',
		upper: null,
		ring: [
			[lat - h, lon - h],
			[lat - h, lon + h],
			[lat + h, lon + h],
			[lat + h, lon - h],
		],
		bbox: { minLat: lat - h, maxLat: lat + h, minLon: lon - h, maxLon: lon + h },
		area: size * size,
		vLower: null,
		vUpper: null,
		...over,
	} as unknown as Airspace;
}

/** A map that is only a viewport, a zoom and its panes. */
function fakeMap(lat: number, lon: number, zoom = 9, span = 1) {
	const panes: Record<string, { style: Record<string, string> }> = {};
	const map = {
		lat,
		lon,
		zoom,
		span,
		getZoom: () => map.zoom,
		getPane: (n: string) => panes[n],
		createPane: (n: string) => (panes[n] ??= { style: {} }),
		removeLayer: (l: { fake?: FakePoly }) => {
			if (l.fake) {
				l.fake.onMap = false;
			}
			return map;
		},
	};
	return map as unknown as L.Map & { lat: number; lon: number; zoom: number; span: number };
}

/** The viewport of a fake map as the window a painting asks for. */
function viewWindow(m: { lat: number; lon: number; span: number }) {
	return { minLat: m.lat - m.span / 2, maxLat: m.lat + m.span / 2, minLon: m.lon - m.span / 2, maxLon: m.lon + m.span / 2 };
}

/** Whether a row's bbox meets a window. */
function meets(a: Airspace, w: ReturnType<typeof viewWindow>): boolean {
	return a.bbox.maxLon >= w.minLon && a.bbox.minLon <= w.maxLon && a.bbox.maxLat >= w.minLat && a.bbox.minLat <= w.maxLat;
}

const ids = (rows: readonly Airspace[]): string[] => rows.map((a) => a.id);
const inView = (rows: readonly Airspace[], w: ReturnType<typeof viewWindow>): string[] => ids(rows.filter((a) => meets(a, w)));

/** Every filter back to its default, every category off but `on`. */
function defaults(on: AirspaceCategory[] = ['controlled']): void {
	for (const c of CATEGORIES) {
		setAirspaceCategory(c, on.includes(c));
	}
	setAirspaceAltitudeFilter(null);
	for (const p of ['fr', 'uk', 'es'] as Publisher[]) {
		setAirspacePublisher(p, true);
	}
	setRouteAirspaceFilter(null);
}

// Paris, and a zone far enough east that a z9 viewport never sees both.
const NEAR = zone('LFPARIS', 48.8, 2.3);
const FAR = zone('LFSTRAS', 48.6, 7.8);
// FL 115 to FL 195 beside LFPARIS: the one row a low level band hides.
const HIGH = zone('LFHIGH', 48.8, 2.45, 0.1, { vLower: fromTriple(['STD', '115', 'FL']), vUpper: fromTriple(['STD', '195', 'FL']) });
const SIV = zone('LFSIV', 48.9, 2.2, 0.3, { type: 'SIV', category: 'siv' });
const UK = zone('EGUK', 48.7, 2.1, 0.05, { source: 'uk' });

describe('the rows a painting draws', () => {
	let map: ReturnType<typeof fakeMap>;

	beforeEach(() => {
		clearAirspaceLayer();
		polys = [];
		map = fakeMap(48.8, 2.3);
		defaults();
		buildAirspaceLayer(map, [NEAR, FAR, HIGH, SIV, UK]);
	});

	it('are the rows the filters and the categories show in the window, in stacking order', () => {
		const w = viewWindow(map);
		// Largest first: NEAR (0.04) then HIGH (0.01) then UK (0.0025); the SIV
		// category is off, and FAR is out of the window.
		expect(inView(airspacesToPaint(9, w), w)).toEqual(['LFPARIS', 'LFHIGH', 'EGUK']);
		setAirspaceCategory('siv', true);
		expect(inView(airspacesToPaint(9, w), w)).toEqual(['LFSIV', 'LFPARIS', 'LFHIGH', 'EGUK']);
		setAirspacePublisher('uk', false);
		setAirspaceAltitudeFilter({ floor: 0, ceiling: 5000 });
		expect(inView(airspacesToPaint(9, w), w)).toEqual(['LFSIV', 'LFPARIS']);
		// The route filter shows its rows whatever their category, and gives
		// the categories back as they were when it clears.
		setAirspaceCategory('siv', false);
		setAirspaceAltitudeFilter(null);
		setRouteAirspaceFilter(new Set(['LFSIV', 'LFHIGH']));
		expect(inView(airspacesToPaint(9, w), w)).toEqual(['LFSIV', 'LFHIGH']);
		setRouteAirspaceFilter(null);
		expect(inView(airspacesToPaint(9, w), w)).toEqual(['LFPARIS', 'LFHIGH']);
	});

	it('draw a route row whatever the level band and its publisher say', () => {
		const w = viewWindow(map);
		// The band hides LFHIGH and the UK box EGUK, until the route keeps them.
		setAirspacePublisher('uk', false);
		setAirspaceAltitudeFilter({ floor: 0, ceiling: 5000 });
		expect(inView(airspacesToPaint(9, w), w)).toEqual(['LFPARIS']);
		setRouteAirspaceFilter(new Set(['LFHIGH', 'EGUK']));
		expect(inView(airspacesToPaint(9, w), w)).toEqual(['LFHIGH', 'EGUK']);
		// Cleared, both filters stand again.
		setRouteAirspaceFilter(null);
		expect(inView(airspacesToPaint(9, w), w)).toEqual(['LFPARIS']);
	});

	it('are none at the zoom floor, none a world past the seam, and this side of it astride', () => {
		expect(airspacesToPaint(4, viewWindow(map))).toEqual([]);
		const w = viewWindow(map);
		expect(airspacesToPaint(9, { ...w, minLon: w.minLon + 360, maxLon: w.maxLon + 360 })).toEqual([]);
		buildAirspaceLayer(map, [NEAR, zone('NZZCH', -43.5, 179.8, 0.2)]);
		expect(ids(airspacesToPaint(9, { minLat: -44, maxLat: -43, minLon: 179.5, maxLon: 180.5 }))).toEqual(['NZZCH']);
	});

	it('stack rows of one area in dataset order, whatever order the index returns', () => {
		// Enough of them for the index's bulk load to shuffle equal boxes.
		const same = Array.from({ length: 40 }, (_, i) => zone(`LF${String(i).padStart(2, '0')}`, 48.8, 2.3, 0.1));
		buildAirspaceLayer(map, same);
		expect(ids(airspacesToPaint(9, viewWindow(map)))).toEqual(ids(same));
		const reversed = [...same].reverse();
		buildAirspaceLayer(map, reversed);
		expect(ids(airspacesToPaint(9, viewWindow(map)))).toEqual(ids(reversed));
	});

	it('are the same array while the rows stand and the window stays near, a new one otherwise', () => {
		const w = viewWindow(map);
		const first = airspacesToPaint(9, w);
		// A pan of a quarter of the window: within the rectangle queried.
		expect(airspacesToPaint(9, { ...w, minLon: w.minLon + map.span / 4, maxLon: w.maxLon + map.span / 4 })).toBe(first);
		// A setter that leaves the rows as they were keeps the array.
		setAirspacePublisher('es', false);
		expect(airspacesToPaint(9, w)).toBe(first);
		// One that changes them makes a new one.
		setAirspacePublisher('uk', false);
		const second = airspacesToPaint(9, w);
		expect(second).not.toBe(first);
		expect(ids(second)).toEqual(['LFPARIS', 'LFHIGH']);
		// A window past the rectangle queries again.
		expect(airspacesToPaint(9, { ...w, minLon: w.minLon + 2 * map.span, maxLon: w.maxLon + 2 * map.span })).not.toBe(second);
	});

	it('are exactly what the rules show, whatever the filters and the window', () => {
		let seed = 7;
		const rnd = (): number => {
			seed = (seed * 1103515245 + 12345) % 2147483648;
			return seed / 2147483648;
		};
		const cats = ['controlled', 'restricted', 'activity', 'siv', 'fir'] as const;
		const field: Airspace[] = [];
		for (let i = 0; i < 160; i++) {
			const high = rnd() < 0.3;
			field.push(
				zone(`Z${i}`, 48 + rnd() * 2, 1.5 + rnd() * 2, 0.02 + rnd() * 0.3, {
					category: cats[i % cats.length],
					source: rnd() < 0.2 ? 'uk' : 'fr',
					vLower: high ? fromTriple(['STD', '115', 'FL']) : null,
					vUpper: high ? fromTriple(['STD', '195', 'FL']) : null,
				}),
			);
		}
		buildAirspaceLayer(map, field);
		// The rules, read over every row by brute force.
		const state = { cats: new Set<string>(['controlled']), pubs: { fr: true, uk: true } as Record<string, boolean>, band: null as { floor: number; ceiling: number } | null, route: null as Set<string> | null };
		// While the route filter applies, the route alone decides.
		const shown = (a: Airspace): boolean =>
			state.route
				? state.route.has(a.key)
				: (!state.band || bandIntersects(a.vLower, a.vUpper, state.band)) &&
					state.pubs[a.source] &&
					state.cats.has(a.category);
		for (let step = 0; step < 300; step++) {
			const r = rnd();
			if (r < 0.3) {
				const c = cats[Math.floor(rnd() * cats.length)];
				const on = rnd() < 0.5;
				setAirspaceCategory(c, on);
				if (on) {
					state.cats.add(c);
				} else {
					state.cats.delete(c);
				}
			} else if (r < 0.45) {
				const p = rnd() < 0.5 ? 'fr' : 'uk';
				const on = rnd() < 0.6;
				setAirspacePublisher(p, on);
				state.pubs[p] = on;
			} else if (r < 0.6) {
				state.band = rnd() < 0.5 ? null : { floor: 0, ceiling: 3000 + rnd() * 10000 };
				setAirspaceAltitudeFilter(state.band);
			} else if (r < 0.7) {
				state.route = rnd() < 0.5 ? null : new Set(field.filter(() => rnd() < 0.3).map((a) => a.key));
				setRouteAirspaceFilter(state.route);
			} else {
				map.lat = 48 + rnd() * 2;
				map.lon = 1.5 + rnd() * 2;
				map.span = 0.3 + rnd() * 1.2;
			}
			const w = viewWindow(map);
			const want = field
				.map((a, i) => ({ a, i }))
				.filter(({ a }) => shown(a) && meets(a, w))
				.sort((x, y) => y.a.area - x.a.area || x.i - y.i)
				.map(({ a }) => a.id);
			expect(inView(airspacesToPaint(9, w), w), `step ${step}`).toEqual(want);
		}
	});

	it('hit-tests at the zoom floor only what is drawn there', () => {
		// At zoom 4 and below the painting and the clones' pane draw nothing,
		// while the activation hatch and the closed, contact and alert
		// overlays draw at every zoom: a click on a hatched zone there found
		// nothing, or the NOTAM drawn with it.
		setLinkedAirspaces([SIV]);
		map.zoom = 5;
		expect(airspaceAt(map, 48.8, 2.3)?.id).toBe('LFPARIS');
		expect(airspaceAt(map, 49, 2.1)?.id).toBe('LFSIV');
		map.zoom = 4;
		expect(airspaceAt(map, 48.8, 2.3)).toBeNull();
		expect(airspaceAt(map, 49, 2.1)).toBeNull();
		activated.add('LFSIV');
		try {
			expect(airspaceAt(map, 49, 2.1)?.id).toBe('LFSIV');
		} finally {
			activated.clear();
		}
	});

	it('hit-test a row the filters and the toggle allow, wherever the map is', () => {
		expect(airspaceAt(map, 48.8, 2.3)?.id).toBe('LFPARIS');
		// Far from the view: the hit-test never asks where the map points.
		expect(airspaceAt(map, 48.6, 7.8)?.id).toBe('LFSTRAS');
		setAirspaceCategory('controlled', false);
		expect(airspaceAt(map, 48.8, 2.3)).toBeNull();
		map.zoom = 4;
		setAirspaceCategory('controlled', true);
		expect(airspaceAt(map, 48.8, 2.3)).toBeNull();
	});
});

describe('the footprint of a hit', () => {
	// A FIR's ring whose southern edge is a coastline of 200 vertices: their
	// mean latitude lies far south of the middle of the bbox. A FIR-wide
	// SIGMET draws this same ring and measures it with ringAreaM2.
	const coast = Array.from({ length: 200 }, (_, i): [number, number] => [46, 4 - (4 * i) / 199]);
	const ring: [number, number][] = [...coast, [51, 0], [51, 4]];
	const FIR = zone('LFXX', 48.5, 2, 5, {
		type: 'FIR',
		category: 'fir',
		ring,
		bbox: { minLat: 46, maxLat: 51, minLon: 0, maxLon: 4 },
		area: 20,
	});
	let map: ReturnType<typeof fakeMap>;

	beforeEach(() => {
		clearAirspaceLayer();
		map = fakeMap(48.5, 2);
		defaults(['fir']);
		buildAirspaceLayer(map, [FIR]);
	});

	it('is the ring measured as the other area kinds measure theirs', () => {
		const hit = airspaceAreaAt(map, 48.5, 2);
		expect(hit?.airspace.id).toBe('LFXX');
		expect(Math.abs(hit!.areaM2 / ringAreaM2(ring) - 1)).toBeLessThan(1e-9);
	});

	it('ties with the SIGMET drawn over the same ring, which takes the click', () => {
		const hit = airspaceAreaAt(map, 48.5, 2)!;
		const winner = bestArea([
			{ hit: 'airspace', areaM2: hit.areaM2, z: AREA_PANE_Z.airspace },
			{ hit: 'sigmet', areaM2: ringAreaM2(ring), z: AREA_PANE_Z.sigmet },
		]);
		expect(winner).toBe('sigmet');
	});
});

describe('a flight plan buffer zone', () => {
	// LF-R 45 S2's buffer, 800 ft ASFC to FL 065, around an activity zone of
	// the same family under it.
	const FBZ = zone('LFR45S2Z', 48.8, 2.3, 0.3, { type: 'FBZ', category: 'activity' });
	const GLIDER = zone('LFGLIDE', 48.8, 2.3, 0.05, { type: 'GLIDER', category: 'activity' });
	let map: ReturnType<typeof fakeMap>;

	beforeEach(() => {
		clearAirspaceLayer();
		polys = [];
		map = fakeMap(48.8, 2.3);
		defaults(['activity']);
		buildAirspaceLayer(map, [FBZ, GLIDER]);
	});

	it('is painted nowhere, its category on', () => {
		expect(ids(airspacesToPaint(9, viewWindow(map)))).toEqual(['LFGLIDE']);
	});

	it('takes no click: the point inside it alone answers nothing', () => {
		expect(airspaceAt(map, 48.8, 2.3)?.id).toBe('LFGLIDE');
		expect(airspaceAt(map, 48.9, 2.4)).toBeNull();
	});

	it('is cloned when the panel selects it', () => {
		highlightAirspace('LFR45S2Z');
		expect(polys.filter((p) => p.onMap).map((p) => p.ring)).toEqual([FBZ.ring]);
	});
});

describe('a zone a NOTAM of the period concerns, that may be active now', () => {
	// LF-R 602 under R3135/26: may be active now, activated from tomorrow.
	const R602 = zone('LFR602', 48.8, 2.3, 0.05, { type: 'R', category: 'restricted' });
	let map: ReturnType<typeof fakeMap>;

	beforeEach(() => {
		clearAirspaceLayer();
		polys = [];
		map = fakeMap(48.8, 2.3);
		defaults();
		buildAirspaceLayer(map, [NEAR, R602]);
	});

	it('is painted and takes the click whatever its category, and only while in the set', () => {
		const w = viewWindow(map);
		expect(inView(airspacesToPaint(9, w), w)).toEqual(['LFPARIS']);
		setShownAirspaces(new Set(['LFR602']));
		expect(inView(airspacesToPaint(9, w), w)).toEqual(['LFPARIS', 'LFR602']);
		expect(airspaceAt(map, 48.8, 2.3)?.id).toBe('LFR602');
		setShownAirspaces(new Set());
		expect(inView(airspacesToPaint(9, w), w)).toEqual(['LFPARIS']);
		expect(airspaceAt(map, 48.8, 2.3)?.id).toBe('LFPARIS');
	});
});

describe('a zone a later activation outlines, captioned', () => {
	// LF-R 174 under R2724/26 on a Saturday: dashed until Monday 00:00Z.
	const R174 = zone('LFR174', 48.8, 2.3, 0.05, { type: 'R', category: 'restricted' });
	// One id on two rows, as EIR16's seven: the activation layer outlines
	// each row the filters pass, its parent first.
	const PART1 = { ...zone('EIR16', 48.82, 2.32, 0.02, { type: 'R', category: 'restricted' }), key: 'EIR16|1' };
	const PART2 = { ...zone('EIR16', 48.78, 2.28, 0.02, { type: 'R', category: 'restricted' }), key: 'EIR16|2' };
	const byId = new Map([
		['LFR174', [R174]],
		['EIR16', [PART1, PART2]],
	]);
	let map: ReturnType<typeof fakeMap>;

	beforeEach(() => {
		clearAirspaceLayer();
		polys = [];
		map = fakeMap(48.8, 2.3);
		defaults();
		buildAirspaceLayer(map, [NEAR, R174, PART1, PART2]);
	});

	afterEach(() => {
		setAirspaceCaptions(new Map(), new Map());
		setAirspaceRepaintListener(null);
	});

	it('has its label painted alone while its category hides it, and only while captioned', () => {
		const w = viewWindow(map);
		let told = 0;
		setAirspaceRepaintListener(() => told++);
		expect(captionOnlyAirspaces(9, w, true)).toEqual([]);
		setAirspaceCaptions(new Map([['LFR174', '24 Nov 00:00Z']]), byId);
		expect([captionOnlyAirspaces(9, w, true).map((a) => a.id), airspaceCaptions().get('LFR174')?.text, told]).toEqual([
			['LFR174'],
			'24 Nov 00:00Z',
			1,
		]);
		// The same texts again tell nothing.
		setAirspaceCaptions(new Map([['LFR174', '24 Nov 00:00Z']]), byId);
		expect(told).toBe(1);
		// Where its label hides, nothing of it is painted: below the label's
		// zoom, or with the designator labels off.
		expect([captionOnlyAirspaces(8, w, true), captionOnlyAirspaces(9, w, false)]).toEqual([[], []]);
		// Its category on, the painting's rows carry it, with its caption.
		setAirspaceCategory('restricted', true);
		expect([captionOnlyAirspaces(9, w, true), inView(airspacesToPaint(9, w), w)]).toEqual([[], ['LFPARIS', 'LFR174', 'EIR16', 'EIR16']]);
		// Its outline hit-tests as the activation layer's, never through the
		// caption: with its category off the click stays where it was.
		setAirspaceCategory('restricted', false);
		expect(airspaceAt(map, 48.8, 2.3)?.id).toBe('LFPARIS');
	});

	it("captions the parent of the rows the outline draws, in its category's activation ink", () => {
		const w = viewWindow(map);
		setAirspaceCaptions(new Map([['EIR16', '14:00Z']]), byId);
		expect(captionOnlyAirspaces(9, w, true).map((a) => a.key)).toEqual(['EIR16|1']);
		expect([...airspaceCaptions().keys()]).toEqual(['EIR16|1']);
		expect(airspaceCaptions().get('EIR16|1')?.ink).toBe(ACTIVATION_STROKE.restricted);
		// A filter leaving the parent out, the caption goes on the next.
		setAirspaceCaptions(new Map([['EIR16', '14:00Z']]), new Map([['EIR16', [PART2]]]));
		expect([...airspaceCaptions().keys()]).toEqual(['EIR16|2']);
	});

	it('hit-tests the rows the outline draws, an undrawn sibling passing the click through', () => {
		// The outline on EIR16's first row alone: a click inside the second
		// reaches the controlled zone drawn under it.
		activated.add('EIR16|1');
		try {
			expect([airspaceAt(map, 48.82, 2.32)?.key, airspaceAt(map, 48.78, 2.28)?.key]).toEqual(['EIR16|1', 'LFPARIS']);
			activated.add('EIR16|2');
			expect(airspaceAt(map, 48.78, 2.28)?.key).toBe('EIR16|2');
		} finally {
			activated.clear();
		}
	});
});

describe('the emphasis clones', () => {
	let map: ReturnType<typeof fakeMap>;
	const CTR = zone('LFCTR', 48.75, 2.4, 0.1, { type: 'CTR' });
	const TMA = zone('LFTMA', 48.7, 2.2, 0.4, { type: 'TMA' });

	beforeEach(() => {
		clearAirspaceLayer();
		polys = [];
		map = fakeMap(48.8, 2.3);
		defaults();
		buildAirspaceLayer(map, [NEAR, FAR, CTR, TMA, SIV]);
	});

	const live = (): FakePoly[] => polys.filter((p) => p.onMap);

	it('clone every emphasised key, drawn or not, and let each go with its emphasis', () => {
		// NEAR is drawn, FAR out of view, SIV's category off: each is cloned.
		highlightAirspaces(['LFPARIS', 'LFSTRAS', 'LFSIV']);
		expect(live().map((p) => p.ring)).toEqual([NEAR.ring, FAR.ring, SIV.ring]);
		highlightAirspace('LFPARIS');
		expect(live().map((p) => p.ring)).toEqual([NEAR.ring]);
		highlightAirspace(null);
		expect(live()).toEqual([]);
	});

	it('stroke a dashed clone whole and unsimplified, as the painting strokes it', () => {
		highlightAirspaces(['LFCTR', 'LFTMA']);
		const [ctr, tma] = live();
		expect(ctr.opts).toMatchObject({ dashArray: '21 4', noClip: true, smoothFactor: 0 });
		expect(tma.opts.noClip).toBeUndefined();
		expect(tma.opts.smoothFactor).toBeUndefined();
	});

	it('re-clone an emphasised row a republished dataset replaces', () => {
		highlightAirspace('LFPARIS');
		const moved = zone('LFPARIS', 48.9, 2.3);
		buildAirspaceLayer(map, [moved, FAR]);
		expect(live().map((p) => p.ring)).toEqual([moved.ring]);
	});

	it('draw the linked set requested before the build, and name it to the painting', () => {
		clearAirspaceLayer();
		polys = [];
		setLinkedAirspaces([NEAR, SIV]);
		expect(linkedAirspaceKeys().size).toBe(0);
		buildAirspaceLayer(map, [NEAR, FAR, SIV]);
		expect(live().map((p) => p.ring)).toEqual([NEAR.ring, SIV.ring]);
		expect([...linkedAirspaceKeys()].sort()).toEqual(['LFPARIS', 'LFSIV']);
		setLinkedAirspaces(null);
		expect(live()).toEqual([]);
		expect(linkedAirspaceKeys().size).toBe(0);
	});

	it('hide with their pane at the zoom floor', () => {
		updateAirspaceViewport(map);
		expect(map.getPane('airspaces')?.style.display).toBe('');
		map.zoom = 4;
		updateAirspaceViewport(map);
		expect(map.getPane('airspaces')?.style.display).toBe('none');
	});
});

describe('the repaint listener', () => {
	let map: ReturnType<typeof fakeMap>;
	let told = 0;

	/** What the painting does: ask for the rows of the rectangle it covers. */
	const paint = (): readonly Airspace[] => airspacesToPaint(map.zoom, viewWindow(map));

	beforeEach(() => {
		clearAirspaceLayer();
		polys = [];
		map = fakeMap(48.8, 2.3);
		defaults();
		buildAirspaceLayer(map, [NEAR, FAR, HIGH]);
		told = 0;
		setAirspaceRepaintListener(() => told++);
		paint();
	});

	/** How many times the listener was told since the last ask. */
	const sinceLast = (): number => {
		const n = told;
		told = 0;
		return n;
	};

	it('is told once per filter change that changes what is drawn, and not otherwise', () => {
		setAirspaceAltitudeFilter({ floor: 0, ceiling: 5000 });
		expect(ids(paint())).toEqual(['LFPARIS']);
		expect(sinceLast()).toBe(1);
		// The same band again, as a new object: nothing drawn changes.
		setAirspaceAltitudeFilter({ floor: 0, ceiling: 5000 });
		expect(sinceLast()).toBe(0);
		setAirspaceAltitudeFilter(null);
		expect(sinceLast()).toBe(1);

		setAirspacePublisher('fr', false);
		expect(sinceLast()).toBe(1);
		setAirspacePublisher('fr', false);
		expect(sinceLast()).toBe(0);
		setAirspacePublisher('fr', true);
		expect(sinceLast()).toBe(1);
		// A publisher with nothing in view changes nothing drawn.
		setAirspacePublisher('uk', false);
		expect(sinceLast()).toBe(0);

		setAirspaceCategory('controlled', false);
		expect(sinceLast()).toBe(1);
		setAirspaceCategory('controlled', false);
		expect(sinceLast()).toBe(0);
		setAirspaceCategory('controlled', true);
		expect(sinceLast()).toBe(1);

		// Every row in view is on the route: nothing drawn changes.
		setRouteAirspaceFilter(new Set(['LFPARIS', 'LFHIGH']));
		expect(ids(paint())).toEqual(['LFPARIS', 'LFHIGH']);
		expect(sinceLast()).toBe(0);
		setRouteAirspaceFilter(new Set(['LFPARIS']));
		expect(sinceLast()).toBe(1);
		// A route edit that leaves the same keys: a new set, nothing drawn changes.
		setRouteAirspaceFilter(new Set(['LFPARIS']));
		expect(sinceLast()).toBe(0);
		setRouteAirspaceFilter(null);
		expect(sinceLast()).toBe(1);
	});

	it('is told of a change when nothing has been painted yet', () => {
		clearAirspaceLayer();
		buildAirspaceLayer(map, [NEAR, FAR, HIGH]);
		setAirspaceRepaintListener(() => told++);
		sinceLast();
		setAirspacePublisher('uk', false);
		expect(sinceLast()).toBe(1);
	});

	it('is never told of a pan, a zoom or a resize, which the painting repaints on by itself', () => {
		map.lon = 7.8;
		map.lat = 48.6;
		updateAirspaceViewport(map);
		expect(ids(paint())).toEqual(['LFSTRAS']);
		map.zoom = 4;
		updateAirspaceViewport(map);
		expect(paint()).toEqual([]);
		map.zoom = 9;
		map.span = 3;
		updateAirspaceViewport(map);
		expect(sinceLast()).toBe(0);
	});

	it('is told of a change of emphasis, and not of the same one again', () => {
		highlightAirspace('LFPARIS');
		expect(sinceLast()).toBe(1);
		highlightAirspace('LFPARIS');
		expect(sinceLast()).toBe(0);
		// A row out of view still paints, unconditionally.
		highlightAirspace('LFSTRAS');
		expect(sinceLast()).toBe(1);
		highlightAirspace(null);
		expect(sinceLast()).toBe(1);
	});

	it('is told of a change of the linked set, and not of the same set again', () => {
		setLinkedAirspaces([NEAR]);
		expect(sinceLast()).toBe(1);
		setLinkedAirspaces([NEAR]);
		expect(sinceLast()).toBe(0);
		setLinkedAirspaces([NEAR, HIGH]);
		expect(sinceLast()).toBe(1);
		setLinkedAirspaces(null);
		expect(sinceLast()).toBe(1);
		setLinkedAirspaces([]);
		expect(sinceLast()).toBe(0);
	});

	it('is told of a republished dataset, and not of the same array again', () => {
		const rows = [NEAR, FAR, HIGH, zone('LFNEW', 48.8, 2.35, 0.1)];
		buildAirspaceLayer(map, rows);
		expect(sinceLast()).toBe(1);
		buildAirspaceLayer(map, rows);
		expect(sinceLast()).toBe(0);
		expect(ids(paint())).toEqual(['LFPARIS', 'LFHIGH', 'LFNEW']);
	});

	it('is dropped with the layer, so a rebuilt one notifies nobody until a new listener registers', () => {
		clearAirspaceLayer();
		buildAirspaceLayer(fakeMap(48.8, 2.3), [NEAR, FAR, HIGH]);
		setAirspacePublisher('fr', false);
		highlightAirspace('LFPARIS');
		expect(sinceLast()).toBe(0);
	});
});
