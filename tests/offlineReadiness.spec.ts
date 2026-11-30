/* What the planned flight keeps offline (offline/readiness.ts the fold,
 * components/offline/ReadinessLine.svelte its words). Each item is held,
 * partly held, missing, or live by nature, and the verdict names what a
 * download can cure, each a link to its row, and the briefing. */
import { render } from 'svelte/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readinessItems, readinessNeeds, readinessVerdict, shareStatus, type ReadinessFacts } from '$lib/offline/readiness';

vi.mock('$lib/map/chartOverlays', () => ({
	CHART_LAYERS: [
		{ id: 'fr500', label: 'SIA OACI 1/500 000', archive: 'https://charts.example/fr500/archive' },
		{ id: 'fr250', label: 'SIA 1/250 000', archive: 'https://charts.example/fr250/archive' },
		{ id: 'swiss', label: 'Swiss ICAO chart' },
	],
}));
vi.mock('$lib/map/baseLayers', () => ({
	baseLayerDef: (id: string) => ({ id, label: id === 'planign' ? 'Plan IGN' : 'OpenStreetMap' }),
}));

const { i18n, t } = await import('$lib/state/i18n.svelte');
const { default: ReadinessLine } = await import('$lib/components/offline/ReadinessLine.svelte');

const facts = (f: Partial<ReadinessFacts> = {}): ReadinessFacts => ({
	charts: [{ id: 'fr500', packable: true, held: true }],
	basemap: { id: 'planign', pack: true, held: true, viewed: true },
	terrain: { held: 881, total: 881 },
	vac: { held: 3, total: 3 },
	data: { held: true, cycle: '2611', expired: false },
	briefing: { kept: true, at: Date.now() - 2 * 3_600_000, covers: true },
	...f,
});

const text = (h: string): string =>
	h
		.replace(/<!--[^]*?-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/[ \t\r\n]+/g, ' ')
		.replace(/ ([,.])/g, '$1')
		.trim();

afterEach(() => {
	i18n.locale = 'en';
});

describe('the fold', () => {
	it('says a share all, some or none held', () => {
		expect([shareStatus(881, 881), shareStatus(412, 881), shareStatus(0, 881)]).toEqual(['ready', 'partial', 'missing']);
	});

	it('reads each chart held, missing, or live when it publishes no pack', () => {
		const items = readinessItems(
			facts({
				charts: [
					{ id: 'fr500', packable: true, held: true },
					{ id: 'fr250', packable: true, held: false },
					{ id: 'swiss', packable: false, held: false },
				],
			}),
		);
		expect(items.filter((i) => i.kind === 'chart').map((i) => i.status)).toEqual(['ready', 'missing', 'live']);
	});

	it('reads the base layer by its pack, a layer with none live whatever its cache keeps', () => {
		const status = (basemap: ReadinessFacts['basemap']) =>
			readinessItems(facts({ basemap })).find((i) => i.kind === 'basemap')?.status;
		expect(status({ id: 'planign', pack: true, held: true, viewed: true })).toBe('ready');
		expect(status({ id: 'planign', pack: true, held: false, viewed: true })).toBe('missing');
		expect(status({ id: 'osm', pack: false, held: false, viewed: true })).toBe('live');
	});

	it('leaves out terrain and plates with nothing to read, and keeps the weather live', () => {
		const kinds = readinessItems(facts({ terrain: null, vac: null })).map((i) => i.kind);
		expect(kinds).toEqual(['chart', 'basemap', 'data', 'briefing', 'weather']);
	});

	it('reads the briefing missing with none kept, partly held when it falls short of the flight', () => {
		const status = (briefing: ReadinessFacts['briefing']) =>
			readinessItems(facts({ briefing })).find((i) => i.kind === 'briefing')?.status;
		expect(status({ kept: false, at: null, covers: false })).toBe('missing');
		expect(status({ kept: true, at: 0, covers: false })).toBe('partial');
		expect(status({ kept: true, at: 0, covers: true })).toBe('ready');
	});

	it('claims nothing ready while a reading is to land, and names what it knows missing', () => {
		const known = readinessItems(facts({ terrain: null, vac: null }));
		expect(readinessVerdict(known, true)).toBe('checking');
		expect(readinessVerdict(known, false)).toBe('ready');
		const short = readinessItems(facts({ terrain: null, vac: null, briefing: { kept: false, at: null, covers: false } }));
		expect(readinessVerdict(short, true)).toBe('needs');
	});

	it('names what is missing or partly held, in the line\'s order', () => {
		const needs = readinessNeeds(
			readinessItems(
				facts({
					charts: [{ id: 'fr250', packable: true, held: false }],
					terrain: { held: 412, total: 881 },
					briefing: { kept: false, at: null, covers: false },
				}),
			),
		);
		expect(needs.map((i) => i.kind)).toEqual(['chart', 'terrain', 'briefing']);
	});
});

describe('the line', () => {
	it('says a plan ready to fly offline, the live data\'s caveat beside it', () => {
		const t = text(render(ReadinessLine, { props: { items: readinessItems(facts()), onGo: () => undefined } }).body);
		expect(t).toContain('Ready to fly offline.');
		expect(t).toContain('Weather, SIGMET and winds always need a connection.');
		expect(t).toContain('SIA OACI 1/500 000, on this device');
		expect(t).toContain('Plan IGN, to zoom level 13');
		expect(t).toContain('VAC charts, 3 of 3 aerodromes');
		expect(t).toContain('Aeronautical data, AIRAC 2611');
	});

	it('says it checks until the readings land, and speaks the verdict\'s kind alone', () => {
		const spoken = (b: string): string[] =>
			[...b.matchAll(/role="status"[^>]*>([^]*?)<\/p>/g)].map((m) => m[1].replace(/<!--[^]*?-->/g, '').trim());
		const known = readinessItems(facts({ terrain: null, vac: null }));
		const h = render(ReadinessLine, { props: { items: known, checking: true, onGo: () => undefined } }).body;
		expect(text(h)).toContain('Checking what this plan keeps offline…');
		expect(text(h)).not.toContain('Ready to fly offline');
		// One live region whatever the verdict, saying its kind: a terrain
		// sweep moving its count says nothing again.
		expect(spoken(h)).toEqual(['']);
		const needs = readinessItems(facts({ terrain: { held: 412, total: 881 } }));
		expect(spoken(render(ReadinessLine, { props: { items: needs, onGo: () => undefined } }).body)).toEqual(['Needs a connection.']);
		expect(spoken(render(ReadinessLine, { props: { items: readinessItems(facts()), onGo: () => undefined } }).body)).toEqual([
			'Ready to fly offline.',
		]);
	});

	it('reads expired data as partly ready, named in the verdict', () => {
		const items = readinessItems(facts({ data: { held: true, cycle: '2610', expired: true } }));
		const t1 = text(render(ReadinessLine, { props: { items, onGo: () => undefined } }).body);
		expect(t1).toContain('Needs a connection: aeronautical data.');
		expect(t1).toContain('Aeronautical data, AIRAC 2610, expired');
	});

	it('says what the map keeps offline when nothing else is missing', () => {
		const render1 = (f: Partial<ReadinessFacts>): string =>
			text(render(ReadinessLine, { props: { items: readinessItems(facts(f)), onGo: () => undefined } }).body);
		// No chart held, the base layer's viewed tiles alone.
		expect(render1({ charts: [], basemap: { id: 'osm', pack: false, held: false, viewed: true } })).toContain(
			'Ready to fly offline, the map showing the tiles you have viewed.',
		);
		// A base layer nothing keeps (Google, Bing).
		expect(render1({ charts: [], basemap: { id: 'google', pack: false, held: false, viewed: false } })).toContain(
			'Ready to fly offline, the map online only.',
		);
		// A chart held: the map is offline.
		expect(render1({ basemap: { id: 'osm', pack: false, held: false, viewed: true } })).toContain('Ready to fly offline.');
	});

	it('links only what the surface shows now', () => {
		const items = readinessItems(facts({ data: { held: false, cycle: null, expired: false } }));
		const shown = render(ReadinessLine, { props: { items, onGo: () => undefined } }).body;
		expect(shown.match(/<button type="button" class="link/g)).toHaveLength(1);
		const hidden = render(ReadinessLine, { props: { items, onGo: () => undefined, canGo: (i: { kind: string }) => i.kind !== 'data' } }).body;
		expect(hidden.match(/<button type="button" class="link/g)).toBeNull();
	});

	it('names what still needs a connection, a link for what a download cures', () => {
		const items = readinessItems(
			facts({
				charts: [{ id: 'fr250', packable: true, held: false }],
				terrain: { held: 412, total: 881 },
				briefing: { kept: false, at: null, covers: false },
			}),
		);
		const h = render(ReadinessLine, { props: { items, onGo: () => undefined } }).body;
		expect(text(h)).toContain('Needs a connection: SIA 1/250 000, terrain (412 of 881 tiles), NOTAM briefing.');
		expect(h.match(/<button type="button" class="link/g)).toHaveLength(2);
		expect(h).toMatch(/aria-expanded="false"[^>]*aria-controls="offline-ready-list"/);
		i18n.locale = 'fr';
		const fr = text(render(ReadinessLine, { props: { items, onGo: () => undefined } }).body);
		expect(fr).toContain('Nécessite une connexion : SIA 1/250 000, relief (412 tuiles sur 881), briefing NOTAM.');
		// French keeps 0 and 1 singular.
		expect(t.offline.readyTerrain({ held: 0, total: 538 })).toBe('Relief, 0 tuile sur 538');
		i18n.locale = 'en';
		expect(t.offline.readyTerrain({ held: 0, total: 1 })).toBe('Terrain, 0 of 1 tile');
	});
});

describe('the refresh', () => {
	it('keeps the terrain\'s reading when the plates\' atlas fails to load', async () => {
		vi.resetModules();
		const terrain = { cov: 'unread' as { held: number; total: number } | null | 'unread' };
		vi.doMock('$lib/state/offlineTerrain.svelte', () => ({
			planCoverage: () => terrain.cov,
			refreshPlanCoverage: () => {
				terrain.cov = { held: 0, total: 538 };
				return Promise.resolve();
			},
		}));
		vi.doMock('$lib/state/adCharts.svelte', () => ({
			ensureFrAdCharts: () => Promise.reject(new Error('no aeronautical data on this device')),
			frVacForIdent: () => null,
		}));
		vi.doMock('$lib/state/offlineDocs.svelte', () => ({ ensureOfflineDocs: () => Promise.resolve(), offlineDocs: { packs: {} } }));
		vi.doMock('$lib/state/route.svelte', () => ({ routes: { list: [] } }));
		vi.doMock('$lib/state/briefing.svelte', () => ({ briefingVerdictNow: () => ({ source: 'none', at: null, reasons: [] }) }));
		const rd = await import('../src/lib/state/offlineReadiness.svelte');
		expect(rd.readinessReading()).toBe(true);
		await rd.refreshReadiness();
		expect(rd.readinessFacts().terrain).toEqual({ held: 0, total: 538 });
		expect(rd.offlineReadiness.vac).toBeNull();
		expect(rd.readinessReading()).toBe(false);
	});

	it('counts no plate from a superseded atlas', async () => {
		vi.resetModules();
		vi.doMock('$lib/state/offlineTerrain.svelte', () => ({
			planCoverage: () => null,
			refreshPlanCoverage: () => Promise.resolve(),
		}));
		vi.doMock('$lib/state/adCharts.svelte', () => ({ ensureFrAdCharts: () => Promise.resolve(), frVacForIdent: () => 'LFPN' }));
		const docs = { packs: { 'fr-vac': { stale: true } } as Record<string, { stale: boolean }> };
		vi.doMock('$lib/state/offlineDocs.svelte', () => ({ ensureOfflineDocs: () => Promise.resolve(), offlineDocs: docs }));
		vi.doMock('$lib/aircraft/trips', () => ({ orderedTrips: () => [], orphanAlternates: () => [] }));
		vi.doMock('$lib/aircraft/aerodromes', () => ({ tripWxStops: () => [{ icao: 'LFPN' }] }));
		vi.doMock('$lib/offline/docNames', () => ({ vacDocNameFor: () => 'LFPN.pdf' }));
		vi.doMock('$lib/state/aipDocOpen', () => ({ storedDoc: () => ({}) }));
		vi.doMock('$lib/state/route.svelte', () => ({ routes: { list: [] } }));
		vi.doMock('$lib/state/briefing.svelte', () => ({ briefingVerdictNow: () => ({ source: 'none', at: null, reasons: [] }) }));
		const rd = await import('../src/lib/state/offlineReadiness.svelte');
		await rd.refreshReadiness();
		expect(rd.offlineReadiness.vac).toEqual({ held: 0, total: 1 });
		docs.packs['fr-vac'] = { stale: false };
		await rd.refreshReadiness();
		expect(rd.offlineReadiness.vac).toEqual({ held: 1, total: 1 });
	});

	it('keeps the newest reading when an older one lands after it', async () => {
		vi.resetModules();
		const loads: (() => void)[] = [];
		let held = true;
		vi.doMock('$lib/state/offlineTerrain.svelte', () => ({
			planCoverage: () => null,
			refreshPlanCoverage: () => Promise.resolve(),
		}));
		vi.doMock('$lib/state/adCharts.svelte', () => ({
			ensureFrAdCharts: () => new Promise<void>((r) => loads.push(r)),
			frVacForIdent: () => 'LFPN',
		}));
		vi.doMock('$lib/state/offlineDocs.svelte', () => ({ ensureOfflineDocs: () => Promise.resolve(), offlineDocs: { packs: {} } }));
		vi.doMock('$lib/aircraft/trips', () => ({ orderedTrips: () => [], orphanAlternates: () => [] }));
		vi.doMock('$lib/aircraft/aerodromes', () => ({ tripWxStops: () => [{ icao: 'LFPN' }] }));
		vi.doMock('$lib/offline/docNames', () => ({ vacDocNameFor: () => 'LFPN.pdf' }));
		vi.doMock('$lib/state/aipDocOpen', () => ({ storedDoc: () => (held ? {} : null) }));
		vi.doMock('$lib/state/route.svelte', () => ({ routes: { list: [] } }));
		vi.doMock('$lib/state/briefing.svelte', () => ({ briefingVerdictNow: () => ({ source: 'none', at: null, reasons: [] }) }));
		const rd = await import('../src/lib/state/offlineReadiness.svelte');
		const older = rd.refreshReadiness();
		const newer = rd.refreshReadiness();
		await vi.waitFor(() => expect(loads.length).toBe(2));
		expect(rd.readinessReading()).toBe(true);
		// The newer reading lands first, the plate held, then the older one,
		// read before the plate came.
		loads[1]?.();
		await newer;
		expect(rd.offlineReadiness.vac).toEqual({ held: 1, total: 1 });
		expect(rd.readinessReading()).toBe(false);
		held = false;
		loads[0]?.();
		await older;
		expect(rd.offlineReadiness.vac).toEqual({ held: 1, total: 1 });
		expect(rd.readinessReading()).toBe(false);
	});
});
