/* The held packs' editions at the Android application's start
 * (state/offlineModal.svelte.ts checkPackEditions, docs/data-updates.md):
 * the packs on the device are read first, and the chart server is asked
 * only for the families holding one, never in flight. */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
	const family = () => ({
		state: { packs: {} as Record<string, { status: string; updateAvailable?: boolean } | undefined>, supported: true },
		listed: vi.fn(() => Promise.resolve()),
		asked: vi.fn(() => Promise.resolve(true)),
	});
	return { charts: family(), docs: family(), basemaps: family(), terrain: family(), nav: { recording: false } };
});

vi.mock('$lib/map/chartOverlays', () => ({ CHART_LAYERS: [], availableChartLayers: () => [] }));
vi.mock('$lib/state/offlineCharts.svelte', () => ({
	offlineCharts: h.charts.state,
	ensureOfflineCharts: h.charts.listed,
	ensurePackSizes: h.charts.asked,
}));
vi.mock('$lib/state/offlineDocs.svelte', () => ({
	offlineDocs: h.docs.state,
	ensureOfflineDocs: h.docs.listed,
	ensureDocPackSizes: h.docs.asked,
}));
vi.mock('$lib/state/offlineBasemaps.svelte', () => ({
	offlineBasemaps: h.basemaps.state,
	ensureOfflineBasemaps: h.basemaps.listed,
	ensureBasemapPackSizes: h.basemaps.asked,
}));
vi.mock('$lib/state/offlineTerrainPacks.svelte', () => ({
	offlineTerrainPacks: h.terrain.state,
	ensureOfflineTerrainPacks: h.terrain.listed,
	ensureTerrainPackSizes: h.terrain.asked,
}));
vi.mock('$lib/state/navRecording.svelte', () => ({ nav: h.nav, flightUnderWay: () => h.nav.recording }));
vi.mock('$lib/state/dataUpdate.svelte', () => ({ dataUpdateWaiting: () => false }));

const { checkPackEditions } = await import('$lib/state/offlineModal.svelte');

const families = [h.charts, h.docs, h.basemaps, h.terrain];

beforeEach(() => {
	for (const f of families) {
		f.state.packs = {};
		f.listed.mockClear();
		f.asked.mockClear();
	}
	h.nav.recording = false;
});

describe('a start of the Android application', () => {
	it('reads the packs it holds, and asks the chart server nothing while it holds none', async () => {
		await checkPackEditions();
		expect(families.map((f) => f.listed.mock.calls.length)).toEqual([1, 1, 1, 1]);
		expect(families.map((f) => f.asked.mock.calls.length)).toEqual([0, 0, 0, 0]);
	});

	it('asks the editions of each family holding a pack, and of no other', async () => {
		h.docs.state.packs['fr-sup-fr'] = { status: 'ready' };
		h.charts.state.packs.fr500 = { status: 'none' };
		h.terrain.state.packs.fr = { status: 'ready' };
		await checkPackEditions();
		expect(families.map((f) => f.asked.mock.calls.length)).toEqual([0, 1, 0, 1]);
	});

	it('says whether every family holding a pack was answered, and nothing in flight', async () => {
		h.charts.state.packs.fr500 = { status: 'ready' };
		h.docs.state.packs['fr-vac'] = { status: 'ready' };
		h.docs.asked.mockImplementationOnce(() => Promise.resolve(false));
		expect(await checkPackEditions()).toBe(false);
		expect(await checkPackEditions()).toBe(true);
		h.nav.recording = true;
		expect(await checkPackEditions()).toBe(false);
	});

	it('asks nothing in flight, a recording that starts while it reads the packs included', async () => {
		h.charts.state.packs.fr500 = { status: 'ready' };
		let listed: () => void = () => {};
		h.docs.listed.mockImplementationOnce(() => new Promise<void>((r) => (listed = r)));
		const check = checkPackEditions();
		h.nav.recording = true;
		listed();
		await check;
		expect(families.map((f) => f.asked.mock.calls.length)).toEqual([0, 0, 0, 0]);
	});
});
