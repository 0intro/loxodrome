/* The regional terrain packs on the device: the reactive face over
 * offline/packStore.ts for the archives cmd/terrainpack builds
 * (offline/terrainPacks.ts). A READY pack is read before the pins and the
 * network by map/terrain.ts, through the source installTerrainPacks hands
 * it, so the profile, the minimum altitudes, the shading and the terrain
 * alerts answer offline anywhere inside the pack.
 *
 * Sibling of state/offlineBasemaps.svelte.ts, deliberately: the same
 * download, resume, quota check, manifest and offline queue, the archive
 * held 'ready' through its update, `heldBytes` and `partBytes` apart. What
 * differs is what a pack IS read with: an open reader per held file, its
 * coverage read off the metadata. A downloaded edition is opened before it
 * replaces the held one, so one this app cannot read never does: the run
 * fails, the held edition serves on, and the part waits for Retry or
 * Discard. A held file that reads as no terrain pack serves nothing and is a
 * failed download, the document packs' rule, its Retry and Delete standing.
 *
 * Downloading is the Android shell's, as every pack's (the rows gate the
 * offer). Serving is platform-blind. The NOTAM Viewer never imports this
 * module, and pmtiles arrives with the first held pack (terrainPackRead.ts,
 * lazily). Errors are CODES for the catalogs. */

import { TERRAIN_PACKS, covers, packedTile, type HeldTerrainPack, type TerrainPackId } from '$lib/offline/terrainPacks';
import {
	TERRAIN_PACK_FAMILY,
	deletePack as storeDelete,
	discardPart as storeDiscardPart,
	downloadPack as storeDownload,
	dropStalePart,
	listPacks,
	openPack,
	opfsSupported,
	PackHttpError,
	partBytes,
} from '$lib/offline/packStore';
import { HEAD_MS } from '$lib/offline/packTransfer';
import { isNetworkLoss } from '$lib/offline/failureKind';
import { clearMisses, missedRun } from '$lib/offline/networkMisses';
import { quotaAllows } from '$lib/offline/quota';
import { retryFailedTerrainTiles, setTerrainPackSource } from '$lib/map/terrain';
import {
	cancelDownload,
	enqueueDownload,
	isQueued,
	isRunning,
	queuedAt,
	type JobOutcome,
} from '$lib/state/offlineQueue.svelte';
import { jobKey, type JobRef } from '$lib/offline/downloadQueue';
import type { PackErrorCode } from '$lib/state/offlineCharts.svelte';

const packRef = (id: TerrainPackId) => ({ family: TERRAIN_PACK_FAMILY, id });

export interface TerrainPackView {
	/** The ARCHIVE: 'ready' whenever one is held, an update included,
	 *  'downloading' and 'error' only for a pack with none yet. */
	status: 'none' | 'downloading' | 'ready' | 'error';
	/** 0..1 while downloading. */
	progress: number;
	/** Archive size on the server (from HEAD), null until known. */
	sizeBytes: number | null;
	/** The held archive's size, 0 when none: what Delete frees. */
	heldBytes: number;
	/** The transfer's resumable part, 0 when none: what Discard frees. */
	partBytes: number;
	downloadedAt: string | null;
	updateAvailable: boolean;
	error: PackErrorCode | null;
	/** The HTTP status a failed download answered, null for any other
	 *  failure: the row quotes it, the datasets' rule. */
	errorStatus: number | null;
}

function blankView(): TerrainPackView {
	return {
		status: 'none',
		progress: 0,
		sizeBytes: null,
		heldBytes: 0,
		partBytes: 0,
		downloadedAt: null,
		updateAvailable: false,
		error: null,
		errorStatus: null,
	};
}

export const offlineTerrainPacks = $state<{
	supported: boolean;
	ready: boolean;
	/** Bumped whenever the packs being read change: the pins' plan key and
	 *  every reading of what a plan holds offline follow it. */
	gen: number;
	packs: Partial<Record<TerrainPackId, TerrainPackView>>;
}>({
	supported: opfsSupported(),
	ready: false,
	gen: 0,
	packs: {},
});

/** The open readers, one per held pack that reads. A plain Map on purpose:
 *  `gen` alone says it changed. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- readers for map/terrain.ts, never rendered, gen the signal
const readers = new Map<TerrainPackId, HeldTerrainPack>();

/** Server size + etag per archive, HEADed once per session. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- session cache behind the reactive views
const remote = new Map<TerrainPackId, { bytes: number; etag: string | null }>();

const jobRef = (id: TerrainPackId): JobRef => ({ kind: 'terrainpack', id });

/** The reactive view, created on first use. Assign and READ BACK (see the
 *  chart sibling's view() for why). */
function view(id: TerrainPackId): TerrainPackView {
	offlineTerrainPacks.packs[id] ??= blankView();
	return offlineTerrainPacks.packs[id];
}

/** The packs being read now, in the catalogue's order. */
function heldReaders(): HeldTerrainPack[] {
	return TERRAIN_PACKS.flatMap(({ id }) => readers.get(id) ?? []);
}

/** Whether a held pack covers a tile: the terrain reader asks it first,
 *  and the plan's pins leave such tiles to the pack. Not reactive: read it
 *  where `offlineTerrainPacks.gen` is tracked. */
export function terrainPackCovers(z: number, x: number, y: number): boolean {
	return heldReaders().some((p) => covers(p.coverage, z, x, y));
}

/** The readers changed: the terrain reader asks the tiles it failed on at
 *  once, and every reading that follows `gen` reads again. */
function readersChanged(): void {
	offlineTerrainPacks.gen++;
	retryFailedTerrainTiles();
}

/** Open a held file's reader: false when the file reads as no terrain
 *  pack, its metadata stating no coverage. */
async function openReader(id: TerrainPackId, f: File): Promise<boolean> {
	const { openTerrainPack } = await import('$lib/offline/terrainPackRead');
	try {
		readers.set(id, await openTerrainPack(f, `terrainpack:${id}:${f.lastModified}`));
		return true;
	} catch {
		readers.delete(id);
		return false;
	}
}

/** A held file that reads as no terrain pack is no pack: it serves nothing,
 *  and its row is a failed download, the document packs' rule, its Delete
 *  kept. The next download replaces it, Retry rather than Update. */
function failRead(v: TerrainPackView): void {
	v.status = 'error';
	v.error = 'download';
	v.errorStatus = null;
	v.updateAvailable = false;
}

let initPromise: Promise<void> | null = null;

/** Reconcile state from OPFS once per session and open the held packs'
 *  readers: the App's boot, and any caller after it. */
export function ensureOfflineTerrainPacks(): Promise<void> {
	if (!offlineTerrainPacks.supported) {
		offlineTerrainPacks.ready = true;
		return Promise.resolve();
	}
	initPromise ??= (async () => {
		try {
			const manifest = await listPacks(TERRAIN_PACK_FAMILY);
			for (const { id } of TERRAIN_PACKS) {
				const entry = manifest[id];
				const v = view(id);
				if (entry) {
					const f = await openPack(packRef(id));
					if (f) {
						v.heldBytes = entry.bytes;
						v.downloadedAt = entry.downloadedAt || null;
						if (await openReader(id, f)) {
							v.status = 'ready';
						} else {
							failRead(v);
						}
					}
				}
				v.partBytes = await partBytes(packRef(id));
			}
			readersChanged();
		} finally {
			offlineTerrainPacks.ready = true;
		}
	})().catch((e: unknown) => {
		// A read that failed is read again by the next caller, never kept.
		initPromise = null;
		throw e;
	});
	return initPromise;
}

/** Hand map/terrain.ts the held packs, from the App's boot. Its `ready`
 *  settles once the reconcile has opened what the device holds, so the
 *  first terrain read after an offline boot finds them. */
export function installTerrainPacks(): void {
	setTerrainPackSource({
		ready: ensureOfflineTerrainPacks().catch(() => undefined),
		covers: terrainPackCovers,
		read: (z, x, y) => packedTile(heldReaders(), z, x, y),
	});
}

/** HEAD every archive for size + etag, once a session, and flag an update
 *  for each pack that reads and whose etag no longer matches: a held file
 *  that reads as no pack takes Retry. A 404 leaves the size unknown: the
 *  archive is not published yet. True when the server answered an ask, or
 *  none was needed. */
export async function ensureTerrainPackSizes(again = false): Promise<boolean> {
	if (!offlineTerrainPacks.supported) {
		return true;
	}
	let asked = 0;
	let heard = 0;
	await Promise.all(
		TERRAIN_PACKS.map(async ({ id, archive }) => {
			if (remote.has(id) && !(again && view(id).status === 'ready')) {
				return;
			}
			asked++;
			try {
				const r = await fetch(archive, { method: 'HEAD', signal: AbortSignal.timeout(HEAD_MS) });
				heard++;
				if (!r.ok) {
					return;
				}
				const bytes = Number(r.headers.get('Content-Length')) || 0;
				const etag = r.headers.get('ETag');
				remote.set(id, { bytes, etag });
				const v = view(id);
				v.sizeBytes = bytes || null;
				if (v.partBytes > 0 && !isQueued(jobRef(id)) && !isRunning(jobRef(id)) && (await dropStalePart(packRef(id), etag))) {
					v.partBytes = 0;
				}
			} catch {
				/* offline or worker down: sizes stay unknown */
			}
		}),
	);
	await ensureOfflineTerrainPacks();
	const manifest = await listPacks(TERRAIN_PACK_FAMILY);
	for (const { id } of TERRAIN_PACKS) {
		const entry = manifest[id];
		const known = remote.get(id);
		// A null etag, an archive the reconcile adopted, is flagged too.
		if (entry && known?.etag && view(id).status === 'ready') {
			view(id).updateAvailable = entry.etag !== known.etag;
		}
	}
	return asked === 0 || heard > 0;
}

/** INTERNAL: the download, run by the offline queue's drain and by nothing
 *  else. */
async function runTerrainPack(
	id: TerrainPackId,
	archive: string,
	signal: AbortSignal,
	onProgress: (fraction: number, totalBytes?: number | null) => void,
): Promise<JobOutcome> {
	const v = view(id);
	try {
		await ensureOfflineTerrainPacks();
	} catch {
		v.error = 'download';
		v.errorStatus = null;
		if (v.status !== 'ready') {
			v.status = 'error';
		}
		return 'failed';
	}
	// Read after the reconcile, which may just have adopted the held file.
	const wasHeld = v.status === 'ready' && v.heldBytes > 0;
	// At DEQUEUE, counting this transfer's part as written, never the held
	// archive, which stays on disk until the new one is complete.
	if (!(await quotaAllows(remote.get(id)?.bytes, v.partBytes))) {
		v.error = 'quota';
		if (!wasHeld) {
			v.status = 'error';
		}
		return 'failed';
	}
	try {
		void navigator.storage.persist?.();
	} catch {
		/* not supported */
	}
	if (!wasHeld) {
		v.status = 'downloading';
	}
	v.error = null;
	v.errorStatus = null;
	v.progress = v.sizeBytes ? Math.min(1, v.partBytes / v.sizeBytes) : 0;
	const key = jobKey(jobRef(id));
	const startPart = v.partBytes;
	try {
		const r = await storeDownload(packRef(id), archive, {
			signal,
			onProgress: ({ received, total }) => {
				v.partBytes = received;
				const denom = total ?? v.sizeBytes;
				v.progress = denom ? Math.min(1, received / denom) : 0;
				onProgress(v.progress, total);
			},
			// An edition this app cannot read never replaces the held one.
			verify: async (part) => {
				const { openTerrainPack } = await import('$lib/offline/terrainPackRead');
				// A part that reads as no pack is no network loss, whatever its
				// error's name (a gzip stream rejects with a TypeError).
				await openTerrainPack(part, `terrainpack:${id}:part`).catch((e: unknown) => {
					// i18n-ignore: wire/internal diagnostic, stays EN (docs/i18n.md rule 7)
					throw new Error(`terrain pack ${id}: the download reads as no pack`, { cause: e });
				});
			},
		});
		// The commit has replaced the held archive, whose reader no longer
		// reads: the new one serves once its metadata reads.
		readers.delete(id);
		v.partBytes = 0;
		const f = await openPack(packRef(id));
		v.heldBytes = f ? r.bytes : 0;
		if (!f || !(await openReader(id, f))) {
			// The archive committed and reads as no terrain pack, or went
			// missing: a failed download, the edition held before it replaced
			// with it.
			failRead(v);
			readersChanged();
			return 'failed';
		}
		v.status = 'ready';
		v.downloadedAt = new Date().toISOString();
		v.updateAvailable = false;
		// The edition held is the one the transfer fetched, whatever the HEAD
		// before it saw.
		remote.set(id, { bytes: r.bytes, etag: r.etag });
		v.sizeBytes = r.bytes;
		readersChanged();
		clearMisses(key);
		return 'done';
	} catch (e) {
		if ((e as DOMException).name === 'AbortError') {
			v.status = wasHeld ? 'ready' : 'none';
			v.partBytes = await partBytes(packRef(id)).catch(() => v.partBytes);
			clearMisses(key);
			return 'stopped';
		}
		if (isNetworkLoss(e)) {
			v.status = wasHeld ? 'ready' : 'none';
			v.partBytes = await partBytes(packRef(id)).catch(() => v.partBytes);
			if (!missedRun(key, v.partBytes > startPart)) {
				return 'offline';
			}
			v.status = wasHeld ? 'ready' : 'error';
			v.error = 'download';
			v.errorStatus = null;
			return 'failed';
		}
		v.status = wasHeld ? 'ready' : 'error';
		v.error = e instanceof PackHttpError && e.status === 404 ? 'unpublished' : 'download';
		v.errorStatus = e instanceof PackHttpError ? e.status : null;
		clearMisses(key);
		return 'failed';
	}
}

/** Ask for a terrain pack. Enqueues and returns at once. `opts.auto` marks
 *  the automatic updates' ask. */
export function downloadTerrainPack(id: TerrainPackId, opts: { auto?: boolean } = {}): void {
	const v = view(id);
	if (!offlineTerrainPacks.supported) {
		v.error = 'unsupported';
		v.status = 'error';
		return;
	}
	const def = TERRAIN_PACKS.find((d) => d.id === id);
	if (!def) {
		return;
	}
	v.error = null;
	v.errorStatus = null;
	enqueueDownload(jobRef(id), {
		sizeBytes: v.sizeBytes,
		localBytes: v.partBytes,
		run: (signal, onProgress) => runTerrainPack(id, def.archive, signal, onProgress),
		auto: opts.auto,
	});
}

/** Pause the running download (the part survives) or drop a waiting one. */
export function cancelTerrainPack(id: TerrainPackId): void {
	cancelDownload(jobRef(id));
}

export function terrainPackQueued(id: TerrainPackId): boolean {
	return isQueued(jobRef(id));
}

export function terrainPackQueuePosition(id: TerrainPackId): number {
	return queuedAt(jobRef(id));
}

export function terrainPackRunning(id: TerrainPackId): boolean {
	return isRunning(jobRef(id));
}

/** Delete a held pack. The reader goes first, so no terrain read meets a
 *  file being removed, then the file. */
export async function removeTerrainPack(id: TerrainPackId): Promise<void> {
	cancelTerrainPack(id);
	readers.delete(id);
	readersChanged();
	await storeDelete(packRef(id));
	offlineTerrainPacks.packs[id] = blankView();
	const known = remote.get(id);
	if (known) {
		offlineTerrainPacks.packs[id].sizeBytes = known.bytes || null;
	}
}

/** Throw away the transfer's part and nothing else. Never called while the
 *  transfer runs. */
export async function discardTerrainPackPart(id: TerrainPackId): Promise<void> {
	cancelTerrainPack(id);
	await storeDiscardPart(packRef(id));
	const v = view(id);
	v.partBytes = 0;
	v.progress = 0;
	if (v.status !== 'ready') {
		v.status = 'none';
		v.error = null;
		v.errorStatus = null;
	}
}
