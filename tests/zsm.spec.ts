/* The raptor zones (ZSM, data/zsm.ts, map/zsmLayer.ts): a zone the STAC's
 * file marks active holds from its record's date to its species' last day
 * of season (the DREAL Nouvelle-Aquitaine's principles of October 2025),
 * its label reads feet then metres, and the layer draws and hits only the
 * zones it was handed, the smallest under a point first, none with the
 * toggle off, its fills faded as one pane under edges of their own. Over
 * the shipped fr-zsm.json too. Its panel groups the
 * heights as the label does, in both languages (docs/i18n.md: an aviation
 * value is invariant). */

import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { resolveActivity } from '$lib/data/activity';
import { PARIS_DAYS } from '$lib/data/civilDays';
import { feetOf, loadZsm, seasonEnd, zsmActiveIn, zsmLabel, zsmRules, type Zsm } from '$lib/data/zsm';
import { ringAreaM2, ringBbox } from '$lib/notam/geometry';
import { AREA_PANE_Z } from '$lib/map/areaRank';
import { ZSM_FILL_ALPHA, ZSM_INK, ZSM_SWATCH } from '$lib/map/palette';

/** The options of a polygon the layer builds. */
interface PolyOpts {
	pane?: string;
	stroke?: boolean;
	fill?: boolean;
	fillColor?: string;
	fillOpacity?: number;
	color?: string;
	weight?: number;
}

// What the layer asks of Leaflet: the options of each polygon it builds,
// the groups it clears.
const leafletCalls = vi.hoisted(() => ({ polygons: [] as PolyOpts[], clear: 0 }));
vi.mock('leaflet', () => {
	const group = () => {
		const g = {
			addTo: () => g,
			remove: () => g,
			clearLayers: () => {
				leafletCalls.clear++;
				return g;
			},
		};
		return g;
	};
	const L = {
		// directDrawLayer subclasses L.Layer at module scope.
		Layer: class {},
		layerGroup: group,
		polygon: (_ring: unknown, opts: PolyOpts = {}) => {
			leafletCalls.polygons.push(opts);
			return { addTo: () => undefined };
		},
		marker: () => ({ addTo: () => undefined }),
		divIcon: () => ({}),
		latLng: (lat: number, lng: number) => ({ lat, lng }),
	};
	return { default: L, ...L };
});

const { highlightZsm, setZsmVisible, setZsmZones, zsmAreaAt } = await import('$lib/map/zsmLayer');

function square(id: string, lat: number, lon: number, size: number, over: Partial<Zsm> = {}): Zsm {
	const h = size / 2;
	const ring: [number, number][] = [
		[lat - h, lon - h],
		[lat - h, lon + h],
		[lat + h, lon + h],
		[lat + h, lon - h],
		[lat - h, lon - h],
	];
	return { id, name: id, species: 'Gypaète barbu', taxon: '2852', active: true, topM: 2110, overflyM: 3110, modified: '2026-10-31', ring, bbox: ringBbox(ring), areaM2: ringAreaM2(ring), ...over };
}

// A map with one pane object per name, so a test reads what the layer set
// on its panes.
function fakeMap(): import('leaflet').Map {
	const panes = new Map<string, { style: Record<string, string> }>();
	return {
		getPane: (name: string) => panes.get(name),
		createPane: (name: string) => {
			const pane = { style: {} };
			panes.set(name, pane);
			return pane;
		},
		on: () => undefined,
		off: () => undefined,
		hasLayer: () => false,
		getZoom: () => 9,
		latLngToLayerPoint: () => ({ x: 0, y: 0 }),
	} as unknown as import('leaflet').Map;
}

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

describe('a zone of major sensitivity', () => {
	it('holds from its record over the new year to its season’s end', () => {
		expect(seasonEnd('Gypaète barbu', '2026-10-31')).toBe('2027-08-31');
		expect(seasonEnd('Gypaète barbu', '2027-03-02')).toBe('2027-08-31');
		expect(seasonEnd('Vautour percnoptère', '2027-03-01')).toBe('2027-09-15');
		expect(seasonEnd('Unknown bird', '2026-10-31')).toBeUndefined();
		const z = square('a', 44.9, 6.7, 0.1);
		expect(zsmRules(z)).toEqual([{ mode: 'firm', date: '2026-10-31', dateTo: '2027-08-31', civil: PARIS_DAYS }]);
		expect(zsmRules({ ...z, active: false })).toEqual([]);
		// From the local midnight, 23:00Z the evening before in winter.
		expect(zsmRules({ ...z, species: 'Unknown bird' })).toEqual([{ mode: 'firm', startMs: day('2026-10-31') - 3_600_000 }]);
		expect(zsmActiveIn(z, day('2026-10-30') + 22.5 * 3_600_000, day('2026-10-30') + 22.5 * 3_600_000)).toBe(false);
		expect(zsmActiveIn(z, day('2026-10-30') + 23.5 * 3_600_000, day('2026-10-30') + 23.5 * 3_600_000)).toBe(true);
		expect(zsmActiveIn(z, day('2026-11-23'), day('2026-11-23'))).toBe(true);
		expect(zsmActiveIn(z, day('2027-08-31') + 3_600_000, day('2027-08-31') + 3_600_000)).toBe(true);
		expect(zsmActiveIn(z, day('2027-09-01') + 3_600_000, day('2027-09-02'))).toBe(false);
		expect(zsmActiveIn(z, day('2026-10-01'), day('2026-10-30'))).toBe(false);
		expect(zsmActiveIn({ ...z, active: false }, day('2026-11-23'), day('2026-11-23'))).toBe(false);
	});

	// The alerts read a zone through the activity model, the map through
	// zsmActiveIn: both hold a species with no season end from its record on.
	it('holds a species with no season end from its record on, in the alerts as on the map', () => {
		const z = square('b', 44.9, 6.7, 0.1, { species: 'Unknown bird' });
		const at = (ms: number) => [zsmActiveIn(z, ms, ms), resolveActivity({ rules: zsmRules(z), briefed: false }, ms, ms).state];
		expect(at(day('2026-10-31') + 3_600_000)).toEqual([true, 'active']);
		expect(at(day('2027-06-01') + 12 * 3_600_000)).toEqual([true, 'active']);
		expect(at(day('2026-10-30') + 12 * 3_600_000)).toEqual([false, 'inactive']);
	});

	it('labels its overflight height in feet, then metres, the feet never below the height', () => {
		// 3 110 m is 10 203.4 ft, and 3 048 m 10 000 ft exactly.
		expect(feetOf(3110)).toBe(10210);
		expect(feetOf(3048)).toBe(10000);
		expect(zsmLabel(3110)).toBe('10 210 ft (3 110 m)');
		expect(zsmLabel(950)).toBe('3 120 ft (950 m)');
		const doc = JSON.parse(readFileSync('public/data/fr-zsm.json', 'utf8')) as { fields: string[]; rows: unknown[][] };
		const col = doc.fields.indexOf('overflyM');
		for (const m of doc.rows.map((r) => Number(r[col]))) {
			expect(feetOf(m) * 0.3048).toBeGreaterThanOrEqual(m - 1e-9);
			expect(feetOf(m) * 0.3048).toBeLessThan(m + 3.048);
		}
	});
});

describe('the layer', () => {
	const big = square('big', 44.9, 6.7, 0.2);
	const small = square('small', 44.9, 6.7, 0.05);
	const far = square('far', 42.9, 0.3, 0.05);

	it('hits the smallest zone it drew under a point, none with the toggle off', () => {
		setZsmZones(fakeMap(), [big, small, far]);
		setZsmVisible(false);
		expect(zsmAreaAt(44.9, 6.7)).toBeNull();
		setZsmVisible(true);
		expect(zsmAreaAt(44.9, 6.7)?.zone.id).toBe('small');
		expect(zsmAreaAt(44.97, 6.77)?.zone.id).toBe('big');
		expect(zsmAreaAt(45.5, 6.7)).toBeNull();
		setZsmZones(fakeMap(), [far]);
		expect(zsmAreaAt(44.9, 6.7)).toBeNull();
	});

	// The map hands the layer the zones active at the viewed minute, a new
	// list each minute: the same zones cost no rebuild and no new labels.
	it('builds a set of zones once, however often the viewed minute asks', () => {
		const map = fakeMap();
		setZsmZones(map, [big, small, far]);
		setZsmVisible(true);
		const built = leafletCalls.polygons.length;
		const { clear } = leafletCalls;
		setZsmZones(map, [big, small, far]);
		setZsmVisible(true);
		expect([leafletCalls.polygons.length, leafletCalls.clear]).toEqual([built, clear]);
		// A zone is two paths, its fill and its edge.
		setZsmZones(map, [far]);
		expect(leafletCalls.polygons.length).toBe(built + 2);
	});

	// The fills are opaque in a pane faded as a whole, so the chart shows
	// through and overlapping zones read as one tone. The edges keep their
	// ink in a pane of their own.
	it('fades its fills as one layer, under edges of their own', () => {
		const map = fakeMap();
		const from = leafletCalls.polygons.length;
		setZsmZones(map, [big, small]);
		const built = leafletCalls.polygons.slice(from);
		const fills = built.filter((o) => o.pane === 'zsm');
		const edges = built.filter((o) => o.pane === 'zsm-edges');
		expect([fills.length, edges.length, built.length]).toEqual([2, 2, 4]);
		for (const o of fills) {
			expect(o).toMatchObject({ stroke: false, fillColor: ZSM_INK, fillOpacity: 1 });
		}
		for (const o of edges) {
			expect(o).toMatchObject({ fill: false, color: ZSM_INK, weight: 1 });
		}
		expect(map.getPane('zsm')?.style.opacity).toBe(String(ZSM_FILL_ALPHA));
		expect(map.getPane('zsm-edges')?.style.opacity).toBeUndefined();
	});

	// The fill lies under the terrain shading and the radar, which matter
	// most over the mountains the zones cover. The edges are lines, drawn
	// over both as the airspace lines are.
	it('lies under the terrain shading and the radar, its edges over them', () => {
		const paneZ = (file: string, name = 'PANE_Z') => Number(new RegExp(`const ${name} = '(\\d+)'`).exec(readFileSync(file, 'utf8'))?.[1]);
		const fill = paneZ('src/lib/map/zsmLayer.ts');
		const edge = paneZ('src/lib/map/zsmLayer.ts', 'EDGE_PANE_Z');
		const terrain = paneZ('src/lib/map/terrainAwareLayer.ts');
		const radar = paneZ('src/lib/map/radarLayer.ts');
		const airspaces = Number(/createPane\('airspaces'\)\.style\.zIndex = '(\d+)'/.exec(readFileSync('src/lib/map/airspaceLayer.ts', 'utf8'))?.[1]);
		expect(fill).toBeLessThan(Math.min(terrain, radar));
		expect(edge).toBeGreaterThan(Math.max(terrain, radar));
		expect(edge).toBeLessThan(airspaces);
		expect(AREA_PANE_Z.zsm).toBe(fill);
	});

	// A selected zone draws whatever the toggle: its fill joins the faded
	// pane, so it keeps its resting look with the layer off, under a heavy
	// edge. Flipping the toggle leaves it as it is.
	it('draws the selected zone in its resting look whatever the toggle', () => {
		setZsmZones(fakeMap(), [big]);
		setZsmVisible(true);
		const from = leafletCalls.polygons.length;
		highlightZsm(big);
		expect(leafletCalls.polygons.slice(from)).toEqual([
			expect.objectContaining({ pane: 'zsm', stroke: false, fillColor: ZSM_INK, fillOpacity: 1 }),
			expect.objectContaining({ pane: 'zsm-edges', fill: false, color: ZSM_INK, weight: 3 }),
		]);
		const built = leafletCalls.polygons.length;
		setZsmVisible(false);
		setZsmVisible(true);
		expect(leafletCalls.polygons.length).toBe(built);
		highlightZsm(null);
	});

	// The swatch in the Layers tab and the map's menu shows what the map
	// shows: the ink at the fill's opacity over the swatch's background.
	it('keys the zones by the ink at the fill’s opacity', () => {
		expect(ZSM_SWATCH).toBe('color-mix(in srgb, #D9314C 35%, transparent)');
	});
});

// A sidecar that fails reads as none: its envelope unknown, the zones load
// wherever the map is, as every dataset with no envelope does.
describe('the sidecar', () => {
	it('reads a sidecar that fails as no envelope, so the zones load', async () => {
		vi.resetModules();
		vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));
		try {
			const z = await import('$lib/state/zsm.svelte');
			expect(z.zsmWanted()).toBe(false);
			z.ensureZsmMeta();
			await vi.waitFor(() => expect(z.zsmWanted()).toBe(true));
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('reads a sidecar that failed again once the zones land, and only then', async () => {
		// A session that started with no data at all (an Android store
		// still empty) has every read fail first: once the zones land, the
		// sidecar is asked again, so the panel names the edition and the
		// envelope gates the load.
		vi.resetModules();
		const meta = { generatedAt: '2026-11-23T11:44:13.986Z', source: 's', edition: '2026-11-01', zoneCount: 1, activeCount: 1, bbox: [6.2, 44.8, 6.3, 44.9] };
		const doc = {
			fields: ['id', 'name', 'species', 'taxon', 'active', 'topM', 'overflyM', 'modified', 'ring'],
			rows: [['zsm:1', 'Le Rompeau', 'Gypaète barbu', 'Gypaetus barbatus', true, 2110, 3110, '2026-11-01', [[44.8, 6.2], [44.8, 6.3], [44.9, 6.3], [44.8, 6.2]]]],
		};
		let metaAsks = 0;
		const json = (body: unknown): Response => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
		vi.stubGlobal(
			'fetch',
			vi.fn((url: string) => {
				if (url.endsWith('/fr-zsm.meta.json')) {
					metaAsks++;
					return metaAsks === 1 ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve(json(meta));
				}
				return Promise.resolve(json(doc));
			}),
		);
		try {
			const z = await import('$lib/state/zsm.svelte');
			z.ensureZsmMeta();
			await vi.waitFor(() => expect(z.zsmState.metaRead).toBe(true));
			z.ensureZsmMeta();
			expect([metaAsks, z.zsmState.meta]).toEqual([1, null]);
			await z.ensureZsm();
			await vi.waitFor(() => expect(z.zsmState.meta?.edition).toBe('2026-11-01'));
			expect(metaAsks).toBe(2);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	// Once the zones are in, nothing else asks for the sidecar: a read that
	// fails then is the retry schedule's, quiet since the zones are there.
	const META = { generatedAt: '2026-11-23T11:44:13.986Z', source: 's', edition: '2026-11-01', zoneCount: 1, activeCount: 1, bbox: [6.2, 44.8, 6.3, 44.9] };
	const DOC = {
		fields: ['id', 'name', 'species', 'taxon', 'active', 'topM', 'overflyM', 'modified', 'ring'],
		rows: [['zsm:1', 'Le Rompeau', 'Gypaète barbu', 'Gypaetus barbatus', true, 2110, 3110, '2026-11-01', [[44.8, 6.2], [44.8, 6.3], [44.9, 6.3], [44.8, 6.2]]]],
	};
	const json = (body: unknown): Response => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

	/** The sidecar's answers in turn, a function holding one until the
	 *  case lets it go, then the zones' document every time. */
	function serve(answers: (() => Promise<Response>)[]): { asks: () => number } {
		let asks = 0;
		vi.stubGlobal(
			'fetch',
			vi.fn((url: string) => {
				if (url.endsWith('/fr-zsm.meta.json')) {
					const answer = answers[Math.min(asks, answers.length - 1)];
					asks++;
					return answer();
				}
				return Promise.resolve(json(DOC));
			}),
		);
		return { asks: () => asks };
	}

	it('asks again, through the schedule, for a sidecar failing after the zones landed', async () => {
		vi.resetModules();
		let fail: () => void = () => {};
		const site = serve([
			() => new Promise<Response>((_, reject) => (fail = () => reject(new TypeError('Failed to fetch')))),
			() => Promise.resolve(json(META)),
		]);
		const retry = await import('$lib/state/dataRetry.svelte');
		try {
			const z = await import('$lib/state/zsm.svelte');
			z.ensureZsmMeta();
			await z.ensureZsm();
			fail();
			await vi.waitFor(() => expect(z.zsmState.metaRead).toBe(true));
			expect([site.asks(), retry.dataRetry.pending.map((p) => [p.key, p.quiet])]).toEqual([1, [['zsm-meta', true]]]);
			await retry.retryDataNow();
			expect([site.asks(), z.zsmState.meta?.edition, retry.dataRetry.pending]).toEqual([2, '2026-11-01', []]);
		} finally {
			retry.resetDataRetryForTest();
			vi.unstubAllGlobals();
		}
	});

	it('asks again for a sidecar whose second read failed too', async () => {
		vi.resetModules();
		const refuse = (): Promise<Response> => Promise.reject(new TypeError('Failed to fetch'));
		const site = serve([refuse, refuse, () => Promise.resolve(json(META))]);
		const retry = await import('$lib/state/dataRetry.svelte');
		try {
			const z = await import('$lib/state/zsm.svelte');
			z.ensureZsmMeta();
			await vi.waitFor(() => expect(z.zsmState.metaRead).toBe(true));
			await z.ensureZsm();
			await vi.waitFor(() => expect(site.asks()).toBe(2));
			await vi.waitFor(() => expect(retry.dataRetry.pending.map((p) => p.key)).toEqual(['zsm-meta']));
			await retry.retryDataNow();
			expect([site.asks(), z.zsmState.meta?.edition]).toEqual([3, '2026-11-01']);
		} finally {
			retry.resetDataRetryForTest();
			vi.unstubAllGlobals();
		}
	});
});

// The right-click list reads the period and the level band, as its other
// areas do (links-and-toggles.md), whatever the layer shows.
describe('the zones over a point', () => {
	it('lists a zone active in the period and reaching into the level band', async () => {
		vi.resetModules();
		const ring = [
			[44.8, 6.2],
			[44.8, 6.3],
			[44.9, 6.3],
			[44.9, 6.2],
			[44.8, 6.2],
		];
		const doc = {
			fields: ['id', 'name', 'species', 'taxon', 'active', 'topM', 'overflyM', 'modified', 'ring'],
			rows: [['zsm:1', 'Le Rompeau', 'Gypaète barbu', 'Gypaetus barbatus', true, 2110, 3110, '2026-11-01', ring]],
		};
		vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify(doc), { status: 200, headers: { 'content-type': 'application/json' } }))));
		vi.useFakeTimers({ toFake: ['Date'] });
		try {
			const z = await import('$lib/state/zsm.svelte');
			const { filter } = await import('$lib/state/filter.svelte');
			await z.ensureZsm();
			vi.setSystemTime(Date.UTC(2026, 10, 24, 10));
			const at = () => z.zsmZonesAt(44.85, 6.25).map((x) => x.id);
			expect(at()).toEqual(['zsm:1']);
			// 3 110 m is 10 203 ft.
			filter.altitude = { enabled: true, floor: 11_000, ceiling: 20_000 };
			expect(at()).toEqual([]);
			filter.altitude = { enabled: true, floor: 9_000, ceiling: 20_000 };
			expect(at()).toEqual(['zsm:1']);
			filter.altitude = { enabled: false, floor: 9_000, ceiling: 20_000 };
			// The season ends on 31 August 2027.
			vi.setSystemTime(Date.UTC(2027, 8, 15, 10));
			expect(at()).toEqual([]);
		} finally {
			vi.useRealTimers();
			vi.unstubAllGlobals();
		}
	});
});

// A failed read is the raptor zones' own, which the banner names apart
// from the parks and reserves.
describe('a failed read', () => {
	it('files its retry under the raptor zones', async () => {
		vi.resetModules();
		vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response('busy', { status: 503 }))));
		try {
			const z = await import('$lib/state/zsm.svelte');
			const r = await import('$lib/state/dataRetry.svelte');
			await z.ensureZsm().catch(() => undefined);
			expect(r.dataRetry.pending.map((v) => v.group)).toContain('zsm');
			const { describeMissing } = await import('$lib/format/dataRetry');
			const { en } = await import('$lib/i18n/en');
			const { fr } = await import('$lib/i18n/fr');
			for (const [m, words] of [
				[en, 'raptor sensitivity zones'],
				[fr, 'zones de sensibilité majeure'],
			] as const) {
				expect(describeMissing([{ group: 'zsm', parts: [] }], { sentence: m.common.dataRetry, groups: m.common.dataRetryGroups, publishers: m.layers.publisherNames })).toContain(words);
			}
		} finally {
			vi.unstubAllGlobals();
		}
	});
});

describe('the shipped zones', () => {
	it('read whole, each with a closed ring and a height over its highest point', async () => {
		const fetchMock = vi.fn(() => Promise.resolve(new Response(readFileSync('public/data/fr-zsm.json', 'utf8'), { status: 200, headers: { 'content-type': 'application/json' } })));
		vi.stubGlobal('fetch', fetchMock);
		const zones = await loadZsm();
		vi.unstubAllGlobals();
		expect(zones.length).toBeGreaterThan(100);
		expect(new Set(zones.map((z) => z.id)).size).toBe(zones.length);
		for (const z of zones) {
			expect(z.ring.length, z.id).toBeGreaterThanOrEqual(4);
			expect(z.overflyM - z.topM, z.id).toBe(1000);
			expect(z.modified, z.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		}
	});
});

describe('the panel', () => {
	// The panel judges the viewed time, the planned flight or a typed period,
	// and says which.
	it('says the zone inactive over the span it judged', async () => {
		const { render } = await import('svelte/server');
		const { default: ZsmDetail } = await import('$lib/components/detail/ZsmDetail.svelte');
		const { filter } = await import('$lib/state/filter.svelte');
		const { i18n } = await import('$lib/state/i18n.svelte');
		const zone = square('Le Rompeau', 44.82, 6.234, 0.01);
		const saved = { ...filter.window };
		try {
			// After the season, which ends on 31 August 2027.
			Object.assign(filter.window, { mode: 'custom', fromDate: '2027-09-10', fromTime: '00:00', toDate: '2027-09-12', toTime: '23:59' });
			i18n.locale = 'en';
			expect(render(ZsmDetail, { props: { zone } }).body).toContain('Inactive over the period.');
			i18n.locale = 'fr';
			expect(render(ZsmDetail, { props: { zone } }).body).toContain('Inactive sur la période.');
		} finally {
			Object.assign(filter.window, saved);
			i18n.locale = 'en';
		}
	});

	it('groups the heights and joins their units as the label does, in both languages', async () => {
		const { render } = await import('svelte/server');
		const { default: ZsmDetail } = await import('$lib/components/detail/ZsmDetail.svelte');
		const { i18n } = await import('$lib/state/i18n.svelte');
		const zone = square('Le Rompeau', 44.82, 6.234, 0.01);
		try {
			for (const locale of ['en', 'fr'] as const) {
				i18n.locale = locale;
				const { body } = render(ZsmDetail, { props: { zone } });
				expect(body, locale).toContain('10\u202f210\u202fft (3\u202f110\u202fm)');
				expect(body, locale).toContain('2\u202f110\u202fm');
			}
		} finally {
			i18n.locale = 'en';
		}
	});

	// AIP France ENR 5.6-1 (AIRAC AMDT 01/25) states no height: it varies
	// with the aircraft type, and the AIP sends the pilot to the STAC, whose
	// figure the note gives as the STAC's.
	it("credits the overflight height to the STAC, the AIP's recommendation stating none", async () => {
		const { render } = await import('svelte/server');
		const { default: ZsmDetail } = await import('$lib/components/detail/ZsmDetail.svelte');
		const { i18n } = await import('$lib/state/i18n.svelte');
		const zone = square('Le Rompeau', 44.82, 6.234, 0.01);
		const said = { en: 'varies with the aircraft type, which the STAC gives', fr: 'variable selon le type d’aéronef, que donne le STAC' };
		try {
			for (const locale of ['en', 'fr'] as const) {
				i18n.locale = locale;
				const { body } = render(ZsmDetail, { props: { zone } });
				expect(body, locale).toContain('ENR 5.6-1');
				expect(body, locale).toContain(said[locale]);
			}
		} finally {
			i18n.locale = 'en';
		}
	});
});

