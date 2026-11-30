/* A HELD pack through an update (docs/offline-maps.md, "Updates"). The
 * archive on disk and the transfer are two facts: an update that runs, is
 * paused or fails leaves the pack held, still served, still counted, and
 * the only thing a pilot can throw away mid-update is the new edition's
 * part. Before this was pinned, pausing an update of the 1.6 GB SIA
 * 1:500 000 turned its row into "Paused" with a Discard button that
 * deleted the held archive along with the part.
 *
 * Both families carry the rule, so both are driven here over a mocked
 * packStore (the queue is the real one). */
import { afterEach, describe, expect, it, vi } from 'vitest';

interface Store {
	archive: boolean;
	part: number;
	deleted: string[];
	discarded: string[];
	/** How the next download ends: held open until aborted, failing, or
	 *  completing with the new edition. */
	mode: 'hang' | 'fail' | 'complete';
	/** The held archive's etag in the manifest, '"old"' unless stated: null
	 *  is an archive the reconcile adopted without one. */
	etag?: string | null;
	/** The edition the paused part belongs to. */
	partEtag?: string;
	/** How many of the manifest's reads fail first. */
	listFails?: number;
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
			listPacks: () => {
				if ((store.listFails ?? 0) > 0) {
					store.listFails = (store.listFails ?? 0) - 1;
					return Promise.reject(new DOMException('manifest.json changed', 'NotReadableError'));
				}
				return Promise.resolve(
					current
						? { [id]: { etag: store.etag === undefined ? '"old"' : store.etag, bytes: current.size, downloadedAt: '2026-09-01T00:00:00.000Z' } }
						: {},
				);
			},
			openPack: () => Promise.resolve(current),
			partBytes: () => Promise.resolve(store.part),
			deletePack: (ref: { id: string }) => {
				store.deleted.push(ref.id);
				current = null;
				store.archive = false;
				store.part = 0;
				return Promise.resolve();
			},
			discardPart: (ref: { id: string }) => {
				store.discarded.push(ref.id);
				store.part = 0;
				return Promise.resolve();
			},
			dropStalePart: (ref: { id: string }, serverEtag: string | null) => {
				if (store.part === 0 || serverEtag === store.partEtag) {
					return Promise.resolve(false);
				}
				store.discarded.push(ref.id);
				store.part = 0;
				return Promise.resolve(true);
			},
			downloadPack: async (
				_ref: unknown,
				_url: string,
				o: { signal?: AbortSignal; onProgress?: (p: { received: number; total: number | null }) => void },
			) => {
				store.part = 400;
				o.onProgress?.({ received: 400, total: 2000 });
				if (store.mode === 'fail') {
					throw new Error('connection reset');
				}
				if (store.mode === 'complete') {
					current = NEW;
					store.archive = true;
					store.part = 0;
					store.etag = '"new"';
					return { bytes: 2000, etag: '"new"' };
				}
				await new Promise((_resolve, reject) => {
					o.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
				});
				return { bytes: 0, etag: null };
			},
		};
	});
}

async function charts(store: Store) {
	vi.resetModules();
	mockStore(store, 'fr500');
	// The registry, without the Leaflet it builds layers with.
	vi.doMock('$lib/map/chartOverlays', () => ({
		CHART_LAYERS: [{ id: 'fr500', archive: 'https://charts.loxodrome.fr/fr500/archive' }],
	}));
	const m = await import('../src/lib/state/offlineCharts.svelte');
	const quota = await import('$lib/offline/quota');
	await m.ensureOfflineCharts();
	return { m, quota };
}

describe('a chart pack held through an update', () => {
	it('stays ready and served while the update runs and once it is paused, and Discard drops only the part', async () => {
		const store: Store = { archive: true, part: 0, deleted: [], discarded: [], mode: 'hang' };
		const { m, quota } = await charts(store);
		expect(m.offlineCharts.packs.fr500?.status).toBe('ready');
		expect(m.packFile('fr500')).toBe(OLD);

		m.downloadPack('fr500');
		await vi.waitFor(() => expect(store.part).toBe(400));
		// The free-space check counts what THIS transfer already holds, not
		// the archive it will replace, which stays on disk until the end.
		expect(quota.quotaAllows).toHaveBeenCalledWith(undefined, 0);
		expect(m.offlineCharts.packs.fr500?.status).toBe('ready');
		expect(m.packFile('fr500')).toBe(OLD);

		m.cancelPack('fr500');
		await vi.waitFor(() => expect(m.packRunning('fr500')).toBe(false));
		const v = m.offlineCharts.packs.fr500;
		expect(v?.status).toBe('ready');
		expect(v?.heldBytes).toBe(1000);
		expect(v?.partBytes).toBe(400);
		expect(m.packFile('fr500')).toBe(OLD);

		await m.discardPackPart('fr500');
		expect(store.discarded).toEqual(['fr500']);
		expect(store.deleted).toEqual([]);
		expect(m.offlineCharts.packs.fr500?.status).toBe('ready');
		expect(m.offlineCharts.packs.fr500?.partBytes).toBe(0);
		expect(m.packFile('fr500')).toBe(OLD);
	});

	it('reads the packs again after a boot read that failed, a download failing on its row meanwhile', async () => {
		const store: Store = { archive: true, part: 0, deleted: [], discarded: [], mode: 'complete', listFails: 2 };
		vi.resetModules();
		mockStore(store, 'fr500');
		vi.doMock('$lib/map/chartOverlays', () => ({
			CHART_LAYERS: [{ id: 'fr500', archive: 'https://charts.loxodrome.fr/fr500/archive' }],
		}));
		const m = await import('../src/lib/state/offlineCharts.svelte');
		await expect(m.ensureOfflineCharts()).rejects.toThrow(/changed/);
		// The download reads the packs again, the read fails again, and the
		// row says the download failed.
		m.downloadPack('fr500');
		await vi.waitFor(() => expect(m.offlineCharts.packs.fr500?.error).toBe('download'));
		await m.ensureOfflineCharts();
		expect(m.packFile('fr500')).toBe(OLD);
	});

	it('keeps the pack ready with an error code when the update fails', async () => {
		const store: Store = { archive: true, part: 0, deleted: [], discarded: [], mode: 'fail' };
		const { m } = await charts(store);
		m.downloadPack('fr500');
		await vi.waitFor(() => expect(m.offlineCharts.packs.fr500?.error).toBe('download'));
		expect(m.offlineCharts.packs.fr500?.status).toBe('ready');
		expect(m.packFile('fr500')).toBe(OLD);
	});

	it('swaps the File and bumps gen when the update completes', async () => {
		const store: Store = { archive: true, part: 0, deleted: [], discarded: [], mode: 'complete' };
		const { m } = await charts(store);
		const gen = m.offlineCharts.gen;
		m.downloadPack('fr500');
		await vi.waitFor(() => expect(m.packFile('fr500')).toBe(NEW));
		const v = m.offlineCharts.packs.fr500;
		expect(v?.status).toBe('ready');
		expect(v?.heldBytes).toBe(2000);
		expect(v?.partBytes).toBe(0);
		expect(m.offlineCharts.gen).toBeGreaterThan(gen);
	});

	it('holds the edition its transfer fetched as current, and asks the server again only when told', async () => {
		const store: Store = { archive: true, part: 0, deleted: [], discarded: [], mode: 'complete' };
		let served = '"mid"';
		const heads: (AbortSignal | null | undefined)[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn((_url: string, init?: RequestInit) => {
				heads.push(init?.signal);
				return Promise.resolve(new Response(null, { headers: { 'Content-Length': '2000', ETag: served } }));
			}),
		);
		const { m } = await charts(store);
		await m.ensurePackSizes();
		expect(m.offlineCharts.packs.fr500?.updateAvailable).toBe(true);
		// Bounded: a HEAD that hangs holds no check for good.
		expect(heads[0]).toBeInstanceOf(AbortSignal);
		// The server published "new" between the HEAD and the GET.
		m.downloadPack('fr500');
		await vi.waitFor(() => expect(m.packFile('fr500')).toBe(NEW));
		await m.ensurePackSizes();
		expect(m.offlineCharts.packs.fr500?.updateAvailable).toBe(false);
		expect(heads).toHaveLength(1);
		served = '"newer"';
		await m.ensurePackSizes(true);
		expect(heads).toHaveLength(2);
		expect(m.offlineCharts.packs.fr500?.updateAvailable).toBe(true);
		vi.unstubAllGlobals();
	});

	it('says whether the server answered its asks, a refusal an answer', async () => {
		const store: Store = { archive: true, part: 0, deleted: [], discarded: [], mode: 'complete' };
		let online = false;
		vi.stubGlobal(
			'fetch',
			vi.fn(() => (online ? Promise.resolve(new Response(null, { status: 404 })) : Promise.reject(new TypeError('Failed to fetch')))),
		);
		const { m } = await charts(store);
		expect(await m.ensurePackSizes(true)).toBe(false);
		online = true;
		expect(await m.ensurePackSizes(true)).toBe(true);
		vi.unstubAllGlobals();
	});

	it('drops a paused part of an edition the server no longer serves, at the check', async () => {
		const store: Store = { archive: true, part: 400, partEtag: '"mid"', deleted: [], discarded: [], mode: 'hang' };
		let served = '"mid"';
		vi.stubGlobal(
			'fetch',
			vi.fn(() => Promise.resolve(new Response(null, { headers: { 'Content-Length': '2000', ETag: served } }))),
		);
		const { m } = await charts(store);
		await m.ensurePackSizes();
		expect(m.offlineCharts.packs.fr500?.partBytes).toBe(400);
		served = '"newer"';
		await m.ensurePackSizes(true);
		expect(m.offlineCharts.packs.fr500?.partBytes).toBe(0);
		expect(store.discarded).toEqual(['fr500']);
		vi.unstubAllGlobals();
	});

	it('still reads a first download paused as paused, and Delete removes everything', async () => {
		const store: Store = { archive: false, part: 0, deleted: [], discarded: [], mode: 'hang' };
		const { m } = await charts(store);
		m.downloadPack('fr500');
		await vi.waitFor(() => expect(store.part).toBe(400));
		m.cancelPack('fr500');
		await vi.waitFor(() => expect(m.packRunning('fr500')).toBe(false));
		expect(m.offlineCharts.packs.fr500?.status).toBe('none');
		expect(m.offlineCharts.packs.fr500?.partBytes).toBe(400);
		expect(m.offlineCharts.packs.fr500?.heldBytes).toBe(0);
		await m.removePack('fr500');
		expect(store.deleted).toEqual(['fr500']);
		expect(m.offlineCharts.packs.fr500?.partBytes).toBe(0);
	});
});

async function docs(store: Store) {
	vi.resetModules();
	mockStore(store, 'fr-vac');
	vi.doMock('$lib/offline/docPack', () => ({
		readDocPack: (f: File) =>
			Promise.resolve({ file: f, index: { cycle: null, effective: null, missing: [] } }),
		docCount: () => 3,
	}));
	const m = await import('../src/lib/state/offlineDocs.svelte');
	await m.ensureOfflineDocs();
	return m;
}

describe('a document pack\'s boot read', () => {
	it('is read again after it failed, a download failing on its row meanwhile', async () => {
		const store: Store = { archive: true, part: 0, deleted: [], discarded: [], mode: 'complete', listFails: 2 };
		vi.resetModules();
		mockStore(store, 'fr-vac');
		vi.doMock('$lib/offline/docPack', () => ({
			readDocPack: (f: File) => Promise.resolve({ file: f, index: { cycle: null, effective: null, missing: [] } }),
			docCount: () => 3,
		}));
		const m = await import('../src/lib/state/offlineDocs.svelte');
		await expect(m.ensureOfflineDocs()).rejects.toThrow(/changed/);
		m.downloadDocPack('fr-vac');
		await vi.waitFor(() => expect(m.offlineDocs.packs['fr-vac']?.error).toBe('download'));
		await m.ensureOfflineDocs();
		expect(m.docPackFor('fr-vac')).not.toBeNull();
	});
});

describe('a document pack held through an update', () => {
	it('stays ready and open once its update is paused, and Discard drops only the part', async () => {
		const store: Store = { archive: true, part: 0, deleted: [], discarded: [], mode: 'hang' };
		const m = await docs(store);
		expect(m.offlineDocs.packs['fr-vac']?.status).toBe('ready');
		const held = m.docPackFor('fr-vac');
		expect(held).not.toBeNull();

		m.downloadDocPack('fr-vac');
		await vi.waitFor(() => expect(store.part).toBe(400));
		expect(m.offlineDocs.packs['fr-vac']?.status).toBe('ready');
		m.cancelDocPack('fr-vac');
		await vi.waitFor(() => expect(m.docPackRunning('fr-vac')).toBe(false));
		const v = m.offlineDocs.packs['fr-vac'];
		expect(v?.status).toBe('ready');
		expect(v?.heldBytes).toBe(1000);
		expect(v?.partBytes).toBe(400);
		expect(m.docPackFor('fr-vac')).toBe(held);

		await m.discardDocPackPart('fr-vac');
		expect(store.discarded).toEqual(['fr-vac']);
		expect(store.deleted).toEqual([]);
		expect(m.docPackFor('fr-vac')).toBe(held);
	});
});

/* An archive the boot reconcile ADOPTS has no etag: the app was killed
 * between the archive's rename and the manifest's write. docs/offline-maps.md
 * says the update check then flags it, and every family's check required a
 * known etag first, so such a pack served its edition for good with no "New
 * edition" line and no Update. */
describe('an archive adopted with no etag', () => {
	/** The worker's HEAD: the archive's size and its edition's etag. */
	function serveHead(): void {
		vi.stubGlobal(
			'fetch',
			vi.fn(() =>
				Promise.resolve(new Response(null, { status: 200, headers: { 'Content-Length': '2000', ETag: '"new"' } })),
			),
		);
	}

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('is flagged for a new edition, a chart pack', async () => {
		serveHead();
		const store: Store = { archive: true, part: 0, deleted: [], discarded: [], mode: 'hang', etag: null };
		const { m } = await charts(store);
		await m.ensurePackSizes();
		expect(m.offlineCharts.packs.fr500?.updateAvailable).toBe(true);
	});

	it('is flagged for a new edition, a document pack', async () => {
		serveHead();
		const store: Store = { archive: true, part: 0, deleted: [], discarded: [], mode: 'hang', etag: null };
		const m = await docs(store);
		await m.ensureDocPackSizes();
		expect(m.offlineDocs.packs['fr-vac']?.updateAvailable).toBe(true);
	});

	it('is not flagged while its etag is the server\'s', async () => {
		serveHead();
		const store: Store = { archive: true, part: 0, deleted: [], discarded: [], mode: 'hang', etag: '"new"' };
		const { m } = await charts(store);
		await m.ensurePackSizes();
		expect(m.offlineCharts.packs.fr500?.updateAvailable).toBe(false);
	});
});

/* A deleted pack keeps the size its HEAD learned. The size is HEADed once a
 * session, and the document family's Delete put back a blank view: the row
 * offered its download with no size for the rest of the session, and the
 * queue counted it unknown, where the chart and base-map rows keep theirs. */
describe('a deleted document pack', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('keeps the size the server stated', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(() =>
				Promise.resolve(new Response(null, { status: 200, headers: { 'Content-Length': '2000', ETag: '"old"' } })),
			),
		);
		const store: Store = { archive: true, part: 0, deleted: [], discarded: [], mode: 'hang' };
		const m = await docs(store);
		await m.ensureDocPackSizes();
		expect(m.offlineDocs.packs['fr-vac']?.sizeBytes).toBe(2000);
		await m.removeDocPack('fr-vac');
		expect(store.deleted).toEqual(['fr-vac']);
		expect(m.offlineDocs.packs['fr-vac']?.status).toBe('none');
		expect(m.offlineDocs.packs['fr-vac']?.sizeBytes).toBe(2000);
	});
});
