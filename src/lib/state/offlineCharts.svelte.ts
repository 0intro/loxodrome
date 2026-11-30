/* Offline chart packs: the reactive face over offline/packStore.ts
 * (docs/offline-maps.md). One pack per chart layer that publishes an
 * archive; a READY pack makes MapView build that chart from the local
 * PMTiles instead of the network (the `gen` counter is the swap signal the
 * chart-stack effect reads). A download is a job on the one offline queue
 * (state/offlineQueue.svelte.ts), so asking for several is a tap each and
 * they run in order; cancel keeps the part file, so the next attempt
 * resumes where it stopped.
 *
 * The archive on disk and the transfer are two facts and the view keeps
 * them apart: `status` is the ARCHIVE (a held pack stays 'ready' while an
 * update runs, is paused or fails, and keeps serving the map), `heldBytes`
 * its size, `partBytes` the transfer's resumable part. Folding the two into
 * one figure was what let pausing an update read as "Paused" with a Discard
 * that deleted the held edition along with the part.
 *
 * Errors are CODES for the catalogs (docs/i18n.md: state stores no rendered
 * strings). */

import { CHART_LAYERS } from '$lib/map/chartOverlays';
import type { ChartLayerId } from '$lib/state/layers.svelte';
import {
	CHART_PACK_FAMILY,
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
import {
	cancelDownload,
	enqueueDownload,
	isQueued,
	isRunning,
	queuedAt,
	type JobOutcome,
} from '$lib/state/offlineQueue.svelte';
import { jobKey, type JobRef } from '$lib/offline/downloadQueue';

/** This module's half of the shared pack store: every call names the chart
 *  family, the AIP document packs being the other one. */
const packRef = (id: ChartLayerId) => ({ family: CHART_PACK_FAMILY, id });

export type PackErrorCode = 'quota' | 'download' | 'unpublished' | 'unsupported';

export interface PackView {
	/** The ARCHIVE: 'ready' whenever one is held, an update included;
	 *  'downloading' / 'error' only for a pack with none yet. */
	status: 'none' | 'downloading' | 'ready' | 'error';
	/** 0..1 while downloading. */
	progress: number;
	/** Archive size on the server (from HEAD), null until known. */
	sizeBytes: number | null;
	/** The held archive's size, 0 when none: what Delete frees. */
	heldBytes: number;
	/** The transfer's resumable part, 0 when none: what Discard frees and
	 *  where a resumed download starts. */
	partBytes: number;
	downloadedAt: string | null;
	updateAvailable: boolean;
	error: PackErrorCode | null;
	/** The HTTP status a failed download answered, null for any other
	 *  failure: the row quotes it, the datasets' rule. */
	errorStatus: number | null;
}

function blankView(): PackView {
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

export const offlineCharts = $state<{
	supported: boolean;
	ready: boolean;
	/** Bumped whenever a pack appears or disappears; MapView's chart-stack
	 *  effect reads it and swaps the live layers. */
	gen: number;
	packs: Partial<Record<ChartLayerId, PackView>>;
}>({
	supported: opfsSupported(),
	ready: false,
	gen: 0,
	packs: {},
});

/** Open Files for ready packs, keyed by chart id. Layer construction is
 *  synchronous, so the Files are pre-opened here and read via packFile(). */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- File handles for the map layer, never rendered; gen is the signal
const files = new Map<ChartLayerId, File>();

/** Server size + etag per archive, HEADed once per session. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- session cache behind the reactive views
const remote = new Map<ChartLayerId, { bytes: number; etag: string | null }>();

/** This chart's job on the offline queue. */
const jobRef = (id: ChartLayerId): JobRef => ({ kind: 'chart', id });

/** The reactive view for a chart, created on first use. Assign and READ BACK:
 *  a logical-assignment expression evaluates to its right-hand side, so
 *  `return (packs[id] ??= blankView())` hands out the raw object rather than
 *  the $state proxy the store holds, and every mutation through it is lost
 *  (Svelte's own assignment_value_stale warning). */
function view(id: ChartLayerId): PackView {
	offlineCharts.packs[id] ??= blankView();
	return offlineCharts.packs[id];
}

/** The chart defs that publish an archive (the manager's list). */
export function packableCharts(): { id: ChartLayerId; archive: string }[] {
	return CHART_LAYERS.flatMap((d) =>
		d.archive !== undefined ? [{ id: d.id, archive: d.archive }] : [],
	);
}

/** The local archive for a chart, when its pack is ready. */
export function packFile(id: ChartLayerId): File | null {
	return files.get(id) ?? null;
}

let initPromise: Promise<void> | null = null;

/** Reconcile state from OPFS once per session (App boot; safe to re-call). */
export function ensureOfflineCharts(): Promise<void> {
	if (!offlineCharts.supported) {
		offlineCharts.ready = true;
		return Promise.resolve();
	}
	initPromise ??= (async () => {
		try {
			const manifest = await listPacks(CHART_PACK_FAMILY);
			for (const { id } of packableCharts()) {
				const entry = manifest[id];
				const v = view(id);
				if (entry) {
					const f = await openPack(packRef(id));
					if (f) {
						files.set(id, f);
						v.status = 'ready';
						v.heldBytes = entry.bytes;
						v.downloadedAt = entry.downloadedAt || null;
					}
				}
				// An update paused in an earlier session left its part
				// beside the held archive: read it either way.
				v.partBytes = await partBytes(packRef(id));
			}
			offlineCharts.gen++;
		} finally {
			offlineCharts.ready = true;
		}
	})().catch((e: unknown) => {
		// A read that failed is read again by the next caller, never kept.
		initPromise = null;
		throw e;
	});
	return initPromise;
}

/** HEAD every archive for size + etag (session-cached); flags updates for
 *  ready packs whose etag no longer matches. `again` asks the held packs'
 *  editions anew, the automatic updates' later checks. True when the
 *  server answered an ask, or none was needed: offline, nothing is
 *  learned. */
export async function ensurePackSizes(again = false): Promise<boolean> {
	if (!offlineCharts.supported) {
		return true;
	}
	let asked = 0;
	let heard = 0;
	await Promise.all(
		packableCharts().map(async ({ id, archive }) => {
			if (remote.has(id) && !(again && files.has(id))) {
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
	await ensureOfflineCharts();
	const manifest = await listPacks(CHART_PACK_FAMILY);
	for (const { id } of packableCharts()) {
		const entry = manifest[id];
		const known = remote.get(id);
		// A null etag, an archive the reconcile adopted, is flagged too.
		if (entry && known?.etag) {
			view(id).updateAvailable = entry.etag !== known.etag;
		}
	}
	return asked === 0 || heard > 0;
}

/** INTERNAL: the download itself, run by the offline queue's drain and by
 *  nothing else. Everything that used to guard it (the one-at-a-time flag,
 *  the abort controller) now lives in the queue; what stays here is what
 *  only this module knows, namely what a chart pack IS. */
async function runChartPack(
	id: ChartLayerId,
	archive: string,
	signal: AbortSignal,
	onProgress: (fraction: number, totalBytes?: number | null) => void,
): Promise<JobOutcome> {
	const v = view(id);
	try {
		await ensureOfflineCharts();
	} catch {
		// The packs on the device could not be read: the download fails,
		// on its row.
		v.error = 'download';
		v.errorStatus = null;
		if (!files.has(id)) {
			v.status = 'error';
		}
		return 'failed';
	}
	// At DEQUEUE, not at the tap: three jobs ahead of this one may have just
	// written 4 GB, so the headroom has to be read the moment before the
	// stream opens. What counts as already written is this transfer's PART:
	// an update's held archive stays on disk until the new one is complete.
	if (!(await quotaAllows(remote.get(id)?.bytes, v.partBytes))) {
		v.error = 'quota';
		if (!files.has(id)) {
			v.status = 'error';
		}
		return 'failed';
	}
	try {
		// Best-effort durability; denied in the Android WebView, where OPFS
		// already lives inside the app's own data directory.
		void navigator.storage.persist?.();
	} catch {
		/* not supported */
	}

	// A held pack stays 'ready' through its update: the map keeps serving
	// the old File until the new one is in place, and the queue says the
	// transfer is running.
	if (!files.has(id)) {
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
		});
		const f = await openPack(packRef(id));
		if (!f) {
			// i18n-ignore: wire/internal diagnostic, stays EN (docs/i18n.md rule 7)
			throw new Error('pack missing after download');
		}
		files.set(id, f);
		v.status = 'ready';
		v.heldBytes = r.bytes;
		v.partBytes = 0;
		v.downloadedAt = new Date().toISOString();
		v.updateAvailable = false;
		// The edition held is the one the transfer fetched, whatever the HEAD
		// before it saw: one published between the two reads as current.
		remote.set(id, { bytes: r.bytes, etag: r.etag });
		v.sizeBytes = r.bytes;
		offlineCharts.gen++;
		clearMisses(key);
		return 'done';
	} catch (e) {
		if ((e as DOMException).name === 'AbortError') {
			// Cancel keeps the part: resumable. The row reads it back as a
			// paused download, or as a paused UPDATE beside a held pack.
			v.status = files.has(id) ? 'ready' : 'none';
			v.partBytes = await partBytes(packRef(id)).catch(() => v.partBytes);
			clearMisses(key);
			return 'stopped';
		}
		if (isNetworkLoss(e)) {
			// The network went: the part stays, no error is said, and the queue
			// waits for the network to resume the download where it stopped.
			v.status = files.has(id) ? 'ready' : 'none';
			v.partBytes = await partBytes(packRef(id)).catch(() => v.partBytes);
			if (!missedRun(key, v.partBytes > startPart)) {
				return 'offline';
			}
			// Online, and run after run with no byte: the server answers
			// nothing the browser can read, which no wait cures.
			v.status = files.has(id) ? 'ready' : 'error';
			v.error = 'download';
			v.errorStatus = null;
			return 'failed';
		}
		v.status = files.has(id) ? 'ready' : 'error';
		// A 404 is the server not publishing this pack, not a broken
		// download: say so rather than send the pilot to their settings.
		v.error = e instanceof PackHttpError && e.status === 404 ? 'unpublished' : 'download';
		v.errorStatus = e instanceof PackHttpError ? e.status : null;
		clearMisses(key);
		return 'failed';
	}
}

/** Ask for this chart's pack. Enqueues and returns at once, so tapping five
 *  charts queues five; the queue runs them in order, one at a time.
 *  Synchronous to its last line on purpose: an await here would reopen the
 *  window in which two taps both got through. `opts.auto` marks the
 *  automatic updates' ask. */
export function downloadPack(id: ChartLayerId, opts: { auto?: boolean } = {}): void {
	if (!offlineCharts.supported) {
		view(id).error = 'unsupported';
		view(id).status = 'error';
		return;
	}
	const def = CHART_LAYERS.find((d) => d.id === id);
	const archive = def?.archive;
	if (archive === undefined) {
		return;
	}
	const v = view(id);
	v.error = null;
	v.errorStatus = null;
	enqueueDownload(jobRef(id), {
		sizeBytes: v.sizeBytes,
		localBytes: v.partBytes,
		run: (signal, onProgress) => runChartPack(id, archive, signal, onProgress),
		auto: opts.auto,
	});
}

/** Stop this chart's download: an abort while it runs (the part survives, so
 *  it is a pause), a plain removal while it waits. */
export function cancelPack(id: ChartLayerId): void {
	cancelDownload(jobRef(id));
}

/** Whether this chart is waiting its turn, and where. */
export function packQueued(id: ChartLayerId): boolean {
	return isQueued(jobRef(id));
}

export function packQueuePosition(id: ChartLayerId): number {
	return queuedAt(jobRef(id));
}

export function packRunning(id: ChartLayerId): boolean {
	return isRunning(jobRef(id));
}

export async function removePack(id: ChartLayerId): Promise<void> {
	// Also drops a WAITING job: without it, deleting a queued pack would
	// leave the queue about to download it again.
	cancelPack(id);
	// The map lets go of the File BEFORE it is deleted, so the chart swaps
	// to the network rather than reading a file that is no longer there.
	files.delete(id);
	offlineCharts.gen++;
	await storeDelete(packRef(id));
	const v = view(id);
	v.status = 'none';
	v.progress = 0;
	v.heldBytes = 0;
	v.partBytes = 0;
	v.downloadedAt = null;
	v.updateAvailable = false;
	v.error = null;
	v.errorStatus = null;
}

/** Throw away the transfer's part and nothing else: a paused first
 *  download goes back to nothing, a paused update leaves the held edition
 *  exactly as it was. Never called while the transfer runs (the row offers
 *  Pause then), so no writer is open on the part. */
export async function discardPackPart(id: ChartLayerId): Promise<void> {
	cancelPack(id);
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
