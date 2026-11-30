/* How a pack download ended, as each family reads it for the queue
 * (offline/failureKind.ts, the four pack modules): the network going away
 * (a fetch's TypeError, a body that stalled) keeps the part and says no
 * error, and the queue waits to resume it. A server's refusal stays a
 * failure the row reports. Were both read as 'download', a pilot who lost
 * the signal on the way to the aerodrome would find a failed chart.
 *
 * Driven over a mocked packStore, the queue the real one. */
import { describe, expect, it, vi } from 'vitest';

import { PackHttpError } from '$lib/offline/packTransfer';

interface Store {
	archive: boolean;
	part: number;
	/** How the next download ends: 'refused' is a TypeError before any
	 *  byte, what a server's error page without a CORS header looks like. */
	mode: 'lost' | 'stall' | 'http' | 'complete' | 'refused';
}

const OLD = new File([new Uint8Array(1000)], 'old');
const NEW = new File([new Uint8Array(2000)], 'new');

function mockStore(store: Store, id: string): void {
	vi.doMock('$lib/ui/wakeLock', () => ({
		acquireWakeLock: () => undefined,
		releaseWakeLock: () => undefined,
	}));
	vi.doMock('$lib/offline/quota', () => ({ quotaAllows: vi.fn(() => Promise.resolve(true)) }));
	vi.doMock('$lib/offline/packStore', async (orig) => {
		const real = await orig<typeof import('../src/lib/offline/packStore')>();
		let current: File | null = store.archive ? OLD : null;
		return {
			...real,
			opfsSupported: () => true,
			listPacks: () =>
				Promise.resolve(current ? { [id]: { etag: '"old"', bytes: current.size, downloadedAt: '2026-09-01T00:00:00.000Z' } } : {}),
			openPack: () => Promise.resolve(current),
			partBytes: () => Promise.resolve(store.part),
			downloadPack: async (
				_ref: unknown,
				_url: string,
				o: { onProgress?: (p: { received: number; total: number | null }) => void },
			) => {
				if (store.mode === 'refused') {
					throw new TypeError('Failed to fetch');
				}
				store.part = 400;
				o.onProgress?.({ received: 400, total: 2000 });
				await Promise.resolve();
				switch (store.mode) {
					case 'lost':
						throw new TypeError('Failed to fetch');
					case 'stall':
						// The worker's failure as packTransferClient rebuilds it.
						throw new DOMException('archive sent nothing for 30000 ms', 'TimeoutError');
					case 'http':
						throw new PackHttpError(503, 'GET');
					default:
						current = NEW;
						store.archive = true;
						store.part = 0;
						return { bytes: 2000, etag: '"new"' };
				}
			},
		};
	});
}

async function charts(store: Store) {
	vi.resetModules();
	mockStore(store, 'fr500');
	vi.doMock('$lib/map/chartOverlays', () => ({
		CHART_LAYERS: [{ id: 'fr500', archive: 'https://charts.loxodrome.fr/fr500/archive' }],
	}));
	const m = await import('../src/lib/state/offlineCharts.svelte');
	const q = await import('../src/lib/state/offlineQueue.svelte');
	await m.ensureOfflineCharts();
	return { m, q };
}

describe('a chart download the network interrupts', () => {
	it('keeps its part, says no error, and waits at the queue head', async () => {
		const store: Store = { archive: false, part: 0, mode: 'lost' };
		const { m, q } = await charts(store);
		m.downloadPack('fr500');
		await vi.waitFor(() => expect(q.offlineQueue.wait).toBe('network'));
		const v = m.offlineCharts.packs.fr500;
		expect(v?.status).toBe('none');
		expect(v?.partBytes).toBe(400);
		expect(v?.error).toBeNull();
		expect(m.packQueuePosition('fr500')).toBe(0);
		expect(q.isWaiting({ kind: 'chart', id: 'fr500' })).toBe(true);
	});

	it('reads a stalled body the same way', async () => {
		const store: Store = { archive: false, part: 0, mode: 'stall' };
		const { m, q } = await charts(store);
		m.downloadPack('fr500');
		await vi.waitFor(() => expect(q.offlineQueue.wait).toBe('network'));
		expect(m.offlineCharts.packs.fr500?.error).toBeNull();
	});

	it('keeps a held edition served through an interrupted update', async () => {
		const store: Store = { archive: true, part: 0, mode: 'lost' };
		const { m, q } = await charts(store);
		m.downloadPack('fr500');
		await vi.waitFor(() => expect(q.offlineQueue.wait).toBe('network'));
		expect(m.offlineCharts.packs.fr500?.status).toBe('ready');
		expect(m.packFile('fr500')).toBe(OLD);
	});

	it('completes once the network is back', async () => {
		const store: Store = { archive: false, part: 0, mode: 'lost' };
		const { m, q } = await charts(store);
		m.downloadPack('fr500');
		await vi.waitFor(() => expect(q.offlineQueue.wait).toBe('network'));
		store.mode = 'complete';
		q.resumeQueue();
		await vi.waitFor(() => expect(m.packFile('fr500')).toBe(NEW));
		expect(m.offlineCharts.packs.fr500?.status).toBe('ready');
		expect(q.offlineQueue.wait).toBeNull();
		expect(q.offlineQueue.busy).toBe(false);
	});
});

describe('a chart download the server refuses', () => {
	it('stays a failure the row reports, and the queue does not wait', async () => {
		const store: Store = { archive: false, part: 0, mode: 'http' };
		const { m, q } = await charts(store);
		m.downloadPack('fr500');
		await vi.waitFor(() => expect(m.offlineCharts.packs.fr500?.error).toBe('download'));
		expect(m.offlineCharts.packs.fr500?.status).toBe('error');
		await q.whenDrained();
		expect(q.offlineQueue.wait).toBeNull();
		expect(q.offlineQueue.queue).toEqual([]);
	});
});

describe('a chart server that answers nothing the browser can read, online', () => {
	it('fails after NETWORK_MISSES runs with no byte, and the queue moves on', async () => {
		const store: Store = { archive: false, part: 0, mode: 'refused' };
		const { m, q } = await charts(store);
		const { NETWORK_MISSES } = await import('../src/lib/offline/networkMisses');
		m.downloadPack('fr500');
		for (let run = 1; run < NETWORK_MISSES; run++) {
			await vi.waitFor(() => expect(q.offlineQueue.wait).toBe('network'));
			expect(m.offlineCharts.packs.fr500?.error).toBeNull();
			q.resumeQueue();
		}
		await vi.waitFor(() => expect(m.offlineCharts.packs.fr500?.error).toBe('download'));
		expect(m.offlineCharts.packs.fr500?.status).toBe('error');
		await q.whenDrained();
		expect(q.offlineQueue.wait).toBeNull();
		expect(q.offlineQueue.drain.failed).toEqual([{ kind: 'chart', id: 'fr500' }]);
	});
});

describe('the other families', () => {
	it('a document pack waits with its part', async () => {
		vi.resetModules();
		const store: Store = { archive: false, part: 0, mode: 'lost' };
		mockStore(store, 'fr-vac');
		vi.doMock('$lib/offline/docPack', () => ({
			readDocPack: (f: File) => Promise.resolve({ file: f, index: { cycle: null, effective: null, missing: [] } }),
			docCount: () => 3,
		}));
		const m = await import('../src/lib/state/offlineDocs.svelte');
		const q = await import('../src/lib/state/offlineQueue.svelte');
		await m.ensureOfflineDocs();
		m.downloadDocPack('fr-vac');
		await vi.waitFor(() => expect(q.offlineQueue.wait).toBe('network'));
		expect(m.offlineDocs.packs['fr-vac']?.partBytes).toBe(400);
		expect(m.offlineDocs.packs['fr-vac']?.error).toBeNull();
	});

	it('a document pack that reads as no pack once committed is a failed download', async () => {
		vi.resetModules();
		const store: Store = { archive: false, part: 0, mode: 'complete' };
		mockStore(store, 'fr-vac');
		vi.doMock('$lib/offline/docPack', () => ({
			readDocPack: () => Promise.resolve(null),
			docCount: () => 0,
		}));
		const m = await import('../src/lib/state/offlineDocs.svelte');
		const q = await import('../src/lib/state/offlineQueue.svelte');
		await m.ensureOfflineDocs();
		m.downloadDocPack('fr-vac');
		await vi.waitFor(() => expect(q.offlineQueue.busy).toBe(false));
		expect(m.offlineDocs.packs['fr-vac']).toMatchObject({ status: 'error', error: 'download' });
		expect(q.offlineQueue.drain.failed).toEqual([{ kind: 'doc', id: 'fr-vac' }]);
		expect(q.offlineQueue.drain.done).toEqual([]);
	});

	it('a base-map pack waits with its part', async () => {
		vi.resetModules();
		const store: Store = { archive: false, part: 0, mode: 'lost' };
		mockStore(store, 'planign');
		const m = await import('../src/lib/state/offlineBasemaps.svelte');
		const q = await import('../src/lib/state/offlineQueue.svelte');
		await m.ensureOfflineBasemaps();
		m.downloadBasemapPack('planign');
		await vi.waitFor(() => expect(q.offlineQueue.wait).toBe('network'));
		expect(m.offlineBasemaps.packs.planign?.partBytes).toBe(400);
		expect(m.offlineBasemaps.packs.planign?.error).toBeNull();
	});

	it('a terrain pack waits with its part, its held edition serving', async () => {
		vi.resetModules();
		const store: Store = { archive: true, part: 0, mode: 'lost' };
		mockStore(store, 'fr');
		vi.doMock('$lib/offline/terrainPackRead', async () => {
			const { parseCoverage } = await import('../src/lib/offline/terrainPacks');
			// The cell 531/365, levels 6 to 12.
			const coverage = parseCoverage({ 'loxodrome:cellZoom': 10, 'loxodrome:levels': [6, 12], 'loxodrome:cells': [[365, 531, 531]] });
			return { openTerrainPack: () => Promise.resolve({ coverage, tile: () => Promise.resolve(undefined) }) };
		});
		const m = await import('../src/lib/state/offlineTerrainPacks.svelte');
		const q = await import('../src/lib/state/offlineQueue.svelte');
		await m.ensureOfflineTerrainPacks();
		m.downloadTerrainPack('fr');
		await vi.waitFor(() => expect(q.offlineQueue.wait).toBe('network'));
		expect(m.offlineTerrainPacks.packs.fr).toMatchObject({ status: 'ready', partBytes: 400, error: null });
		expect(m.terrainPackCovers(10, 531, 365)).toBe(true);
	});
});
