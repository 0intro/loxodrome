/* The terrain pack state (state/offlineTerrainPacks.svelte.ts) over a mocked
 * packStore and reader, with the real queue: a held pack adopted at boot and
 * read through the source map/terrain.ts is handed, a download that swaps
 * the reader in and asks the failed tiles again, an update that keeps the
 * old file serving, a held or downloaded file that reads as no terrain pack
 * (never committed over the held edition), a delete that lets the reader go
 * before the file does, an edition flagged by its ETag, and the manager's
 * door opening on a held pack on the web. */

import { describe, expect, it, vi } from 'vitest';
import type { TerrainPackSource } from '../src/lib/map/terrain';

interface Store {
	archive: File | null;
	part: number;
	/** How the next download ends: 'unreadable' completes a file that reads
	 *  as no terrain pack, 'vanishing' one gone once committed. */
	mode: 'hang' | 'complete' | 'missing' | 'unreadable' | 'vanishing';
	deleted: string[];
	releaseDelete?: () => void;
	etag?: string | null;
	/** How many of the manifest's reads fail first. */
	listFails?: number;
}

const OLD = new File([new Uint8Array(3000)], 'old');
const NEW = new File([new Uint8Array(4000)], 'new');
/** A held file whose metadata states no coverage. */
const BAD = new File([new Uint8Array(500)], 'bad');

/** The cell 531/365 at z10, every level 6 to 12. */
const META = { 'loxodrome:cellZoom': 10, 'loxodrome:levels': [6, 12], 'loxodrome:cells': [[365, 531, 531]] };

async function fresh(store: Store, opts: { deferDelete?: boolean } = {}) {
	vi.resetModules();
	const seen = { source: null as TerrainPackSource | null, retries: 0 };
	vi.doMock('$lib/ui/wakeLock', () => ({ acquireWakeLock: () => undefined, releaseWakeLock: () => undefined }));
	vi.doMock('$lib/offline/quota', () => ({ quotaAllows: vi.fn(() => Promise.resolve(true)) }));
	vi.doMock('$lib/map/chartOverlays', () => ({ CHART_LAYERS: [], availableChartLayers: () => [] }));
	vi.doMock('$lib/native/platform', () => ({ isNativeApp: () => false }));
	vi.doMock('$lib/map/terrain', () => ({
		setTerrainPackSource: (s: TerrainPackSource | null) => (seen.source = s),
		retryFailedTerrainTiles: () => seen.retries++,
	}));
	vi.doMock('$lib/offline/terrainPackRead', async () => {
		const { parseCoverage } = await import('../src/lib/offline/terrainPacks');
		return {
			openTerrainPack: (f: File) => {
				if (f === BAD) {
					return Promise.reject(new Error('no coverage'));
				}
				const coverage = parseCoverage(META);
				// The tile's one byte names the file it came from.
				return Promise.resolve({ coverage, tile: () => Promise.resolve(new Uint8Array([f.size / 1000]).buffer) });
			},
		};
	});
	vi.doMock('$lib/offline/packStore', async (orig) => {
		const real = await orig<typeof import('../src/lib/offline/packStore')>();
		return {
			...real,
			opfsSupported: () => true,
			listPacks: (family: { dir: string }) => {
				if ((store.listFails ?? 0) > 0) {
					store.listFails = (store.listFails ?? 0) - 1;
					return Promise.reject(new DOMException('manifest.json changed', 'NotReadableError'));
				}
				return Promise.resolve(
					family.dir === 'terrain-packs' && store.archive
						? { fr: { etag: store.etag === undefined ? '"e1"' : store.etag, bytes: store.archive.size, downloadedAt: '2026-11-29T08:00:00.000Z' } }
						: {},
				);
			},
			openPack: (ref: { family: { dir: string } }) =>
				Promise.resolve(ref.family.dir === 'terrain-packs' ? store.archive : null),
			partBytes: () => Promise.resolve(store.part),
			discardPart: () => {
				store.part = 0;
				return Promise.resolve();
			},
			deletePack: (ref: { id: string }) => {
				store.deleted.push(ref.id);
				const done = () => {
					store.archive = null;
					store.part = 0;
				};
				if (opts.deferDelete) {
					return new Promise<void>((res) => {
						store.releaseDelete = () => {
							done();
							res();
						};
					});
				}
				done();
				return Promise.resolve();
			},
			downloadPack: (
				_ref: unknown,
				url: string,
				o: {
					signal?: AbortSignal;
					onProgress?: (p: { received: number; total: number | null }) => void;
					verify?: (part: File) => Promise<void>;
				},
			) => {
				expect(url).toBe('https://charts.loxodrome.fr/terrain-fr/archive');
				if (store.mode === 'missing') {
					return Promise.reject(new real.PackHttpError(404, 'HEAD'));
				}
				store.part = 1000;
				o.onProgress?.({ received: 1000, total: 4000 });
				if (store.mode !== 'hang') {
					// The whole part, read before it commits as the store reads it.
					const file = store.mode === 'unreadable' ? BAD : NEW;
					store.part = file.size;
					o.onProgress?.({ received: file.size, total: file.size });
					return Promise.resolve(o.verify?.(file)).then(() => {
						store.archive = store.mode === 'vanishing' ? null : file;
						store.part = 0;
						return { bytes: file.size, etag: '"e2"' };
					});
				}
				return new Promise((_res, rej) => {
					o.signal?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
				});
			},
		};
	});
	const m = await import('../src/lib/state/offlineTerrainPacks.svelte');
	m.installTerrainPacks();
	await seen.source?.ready;
	return { m, seen };
}

/** What the source answers for a tile under the cell: the file's byte, or
 *  null / undefined as the source says. */
async function served(source: TerrainPackSource | null): Promise<number | null | undefined> {
	if (!source?.covers(12, 2124, 1460)) {
		return undefined;
	}
	const b = await source.read(12, 2124, 1460);
	return b ? new Uint8Array(await b.arrayBuffer())[0] : b;
}

describe('a terrain pack', () => {
	it('is adopted at boot and read through the source the terrain reader holds', async () => {
		const { m, seen } = await fresh({ archive: OLD, part: 0, mode: 'hang', deleted: [] });
		expect(m.offlineTerrainPacks.packs.fr?.status).toBe('ready');
		expect(m.offlineTerrainPacks.packs.fr?.heldBytes).toBe(3000);
		expect(await served(seen.source)).toBe(3);
		expect(seen.source?.covers(12, 2123, 1460)).toBe(false);
		expect(m.terrainPackCovers(10, 531, 365)).toBe(true);
	});

	it('downloads, serves the new file, and asks the failed tiles again', async () => {
		const { m, seen } = await fresh({ archive: null, part: 0, mode: 'complete', deleted: [] });
		expect(await served(seen.source)).toBeUndefined();
		const gen = m.offlineTerrainPacks.gen;
		const retries = seen.retries;
		m.downloadTerrainPack('fr');
		await vi.waitFor(() => expect(m.offlineTerrainPacks.packs.fr?.status).toBe('ready'));
		await vi.waitFor(() => expect(m.offlineTerrainPacks.gen).toBeGreaterThan(gen));
		expect(await served(seen.source)).toBe(4);
		expect(seen.retries).toBeGreaterThan(retries);
		expect(m.offlineTerrainPacks.packs.fr?.heldBytes).toBe(4000);
	});

	it('keeps serving the held file through a paused update', async () => {
		const store: Store = { archive: OLD, part: 0, mode: 'hang', deleted: [] };
		const { m, seen } = await fresh(store);
		m.downloadTerrainPack('fr');
		await vi.waitFor(() => expect(store.part).toBe(1000));
		expect(await served(seen.source)).toBe(3);
		m.cancelTerrainPack('fr');
		await vi.waitFor(() => expect(m.terrainPackRunning('fr')).toBe(false));
		expect(m.offlineTerrainPacks.packs.fr?.status).toBe('ready');
		expect(m.offlineTerrainPacks.packs.fr?.partBytes).toBe(1000);
		expect(await served(seen.source)).toBe(3);
	});

	it('reads a held file that is no terrain pack as a failed download, its bytes kept for Delete', async () => {
		const { m, seen } = await fresh({ archive: BAD, part: 0, mode: 'hang', deleted: [] });
		expect(m.offlineTerrainPacks.packs.fr).toMatchObject({ status: 'error', error: 'download', heldBytes: 500 });
		expect(await served(seen.source)).toBeUndefined();
	});

	it('never commits an update that reads as no terrain pack, the held edition serving on', async () => {
		const store: Store = { archive: OLD, part: 0, mode: 'unreadable', deleted: [] };
		const { m, seen } = await fresh(store);
		const q = await import('../src/lib/state/offlineQueue.svelte');
		m.downloadTerrainPack('fr');
		await vi.waitFor(() => expect(q.offlineQueue.busy).toBe(false));
		expect(store.archive).toBe(OLD);
		expect(m.offlineTerrainPacks.packs.fr).toMatchObject({ status: 'ready', error: 'download', heldBytes: 3000, partBytes: 500 });
		expect(q.offlineQueue.drain.failed).toEqual([{ kind: 'terrainpack', id: 'fr' }]);
		expect(await served(seen.source)).toBe(3);
	});

	it('fails a first download that reads as no terrain pack, its part kept for Retry or Discard', async () => {
		const { m, seen } = await fresh({ archive: null, part: 0, mode: 'unreadable', deleted: [] });
		const q = await import('../src/lib/state/offlineQueue.svelte');
		m.downloadTerrainPack('fr');
		await vi.waitFor(() => expect(q.offlineQueue.busy).toBe(false));
		expect(m.offlineTerrainPacks.packs.fr).toMatchObject({ status: 'error', error: 'download', heldBytes: 0, partBytes: 500 });
		expect(await served(seen.source)).toBeUndefined();
	});

	it('updates a held pack: the new file serves at once, the readers\' gen moved', async () => {
		const store: Store = { archive: OLD, part: 0, mode: 'complete', deleted: [] };
		const { m, seen } = await fresh(store);
		expect(await served(seen.source)).toBe(3);
		const gen = m.offlineTerrainPacks.gen;
		m.downloadTerrainPack('fr');
		await vi.waitFor(() => expect(store.archive).toBe(NEW));
		await vi.waitFor(() => expect(m.offlineTerrainPacks.gen).toBeGreaterThan(gen));
		expect(await served(seen.source)).toBe(4);
		expect(m.offlineTerrainPacks.packs.fr).toMatchObject({ status: 'ready', error: null, heldBytes: 4000, partBytes: 0 });
	});

	it('lets the reader go when the committed file has gone', async () => {
		const store: Store = { archive: OLD, part: 0, mode: 'vanishing', deleted: [] };
		const { m, seen } = await fresh(store);
		const gen = m.offlineTerrainPacks.gen;
		const q = await import('../src/lib/state/offlineQueue.svelte');
		m.downloadTerrainPack('fr');
		await vi.waitFor(() => expect(q.offlineQueue.busy).toBe(false));
		expect(m.offlineTerrainPacks.packs.fr).toMatchObject({ status: 'error', error: 'download', heldBytes: 0 });
		expect(m.offlineTerrainPacks.gen).toBeGreaterThan(gen);
		expect(m.terrainPackCovers(10, 531, 365)).toBe(false);
		expect(await served(seen.source)).toBeUndefined();
	});

	it('keeps a pack held through a pause when the download was asked before the packs were read', async () => {
		// The boot's reading of the packs failed: the row knows no pack yet.
		const { m, seen } = await fresh({ archive: OLD, part: 0, mode: 'hang', deleted: [], listFails: 1 });
		expect(m.offlineTerrainPacks.packs.fr?.status ?? 'none').toBe('none');
		m.downloadTerrainPack('fr');
		await vi.waitFor(() => expect(m.terrainPackRunning('fr')).toBe(true));
		await vi.waitFor(() => expect(m.offlineTerrainPacks.packs.fr?.partBytes).toBe(1000));
		m.cancelTerrainPack('fr');
		await vi.waitFor(() => expect(m.terrainPackRunning('fr')).toBe(false));
		expect(m.offlineTerrainPacks.packs.fr).toMatchObject({ status: 'ready', heldBytes: 3000 });
		expect(await served(seen.source)).toBe(3);
	});

	it('flags no update for a held file that reads as no terrain pack, Retry its way on', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(() => Promise.resolve(new Response(null, { status: 200, headers: { 'Content-Length': '4000', ETag: '"e2"' } }))),
		);
		try {
			const { m } = await fresh({ archive: BAD, part: 0, mode: 'hang', deleted: [] });
			await m.ensureTerrainPackSizes();
			expect(m.offlineTerrainPacks.packs.fr).toMatchObject({ status: 'error', updateAvailable: false });
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('lets the reader go before the file is deleted', async () => {
		const store: Store = { archive: OLD, part: 0, mode: 'hang', deleted: [] };
		const { m, seen } = await fresh(store, { deferDelete: true });
		const gen = m.offlineTerrainPacks.gen;
		const removing = m.removeTerrainPack('fr');
		// The delete has not finished, and the reader has already let go.
		expect(store.deleted).toEqual(['fr']);
		expect(await served(seen.source)).toBeUndefined();
		expect(m.offlineTerrainPacks.gen).toBeGreaterThan(gen);
		store.releaseDelete?.();
		await removing;
		expect(m.offlineTerrainPacks.packs.fr?.status).toBe('none');
	});

	it('says the archive is not published when the worker answers 404', async () => {
		const { m } = await fresh({ archive: null, part: 0, mode: 'missing', deleted: [] });
		m.downloadTerrainPack('fr');
		await vi.waitFor(() => expect(m.offlineTerrainPacks.packs.fr?.error).toBe('unpublished'));
		expect(m.offlineTerrainPacks.packs.fr?.status).toBe('error');
	});

	it('is flagged for a new edition when the worker serves another ETag', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(() => Promise.resolve(new Response(null, { status: 200, headers: { 'Content-Length': '4000', ETag: '"e2"' } }))),
		);
		try {
			const { m } = await fresh({ archive: OLD, part: 0, mode: 'hang', deleted: [] });
			await m.ensureTerrainPackSizes();
			expect(m.offlineTerrainPacks.packs.fr?.updateAvailable).toBe(true);
			expect(m.offlineTerrainPacks.packs.fr?.sizeBytes).toBe(4000);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('opens the offline manager\'s door on the web when a pack is held, and counts its new edition', async () => {
		const { m } = await fresh({ archive: OLD, part: 0, mode: 'hang', deleted: [] });
		const { offlineManagerAvailable, packUpdatesWaiting } = await import('../src/lib/state/offlineModal.svelte');
		expect(offlineManagerAvailable()).toBe(true);
		expect(packUpdatesWaiting()).toBe(0);
		const v = m.offlineTerrainPacks.packs.fr;
		if (v) {
			v.updateAvailable = true;
		}
		expect(packUpdatesWaiting()).toBe(1);
	});
});
