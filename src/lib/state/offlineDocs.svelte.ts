/* Offline AIP document packs: the reactive face over offline/packStore.ts
 * and offline/docPack.ts (docs/offline-maps.md). One pack per document set;
 * a READY pack lets the airport and SUP AIP panels open a PDF with no
 * network, sliced out of the archive on disk.
 *
 * Sibling of state/offlineCharts.svelte.ts, deliberately: the two share the
 * download, the resume, the quota check, the manifest and the one offline
 * queue they are both jobs on, and differ only in what a pack IS read
 * with. Everything here that is not in that file is
 * something documents have and tiles do not: an index of entry names, an
 * AIRAC cycle stamped inside the pack, and the promotion that happens when
 * the pre-release cycle arrives.
 *
 * The update rule is its sibling's: `status` is the ARCHIVE, so a held pack
 * stays 'ready' (and open for the panels) while an update runs, is paused or
 * fails; `heldBytes` and `partBytes` keep the archive and the transfer
 * apart, and Discard drops the part alone.
 *
 * Errors are CODES for the catalogs (docs/i18n.md: state stores no rendered
 * strings). */

import { currentAiracString, nextAiracString } from '$lib/data/airac';
import { pickActiveDataset } from '$lib/data/meta';
import { docCount, readDocPack, type DocPack } from '$lib/offline/docPack';
import { DOC_PACKS, docPackDef, type DocPackId } from '$lib/offline/docPacks';
import {
	deletePack as storeDelete,
	discardPart as storeDiscardPart,
	DOC_PACK_FAMILY,
	downloadPack as storeDownload,
	dropStalePart,
	listPacks,
	openPack,
	opfsSupported,
	PackHttpError,
	partBytes,
	renamePack,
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

/** This module's half of the shared pack store. */
const packRef = (id: DocPackId) => ({ family: DOC_PACK_FAMILY, id });

export type DocPackErrorCode = 'quota' | 'download' | 'unpublished' | 'unsupported';

export interface DocPackView {
	/** The ARCHIVE: 'ready' whenever one is held, an update included;
	 *  'downloading' / 'error' only for a pack with none yet. */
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
	/** Documents the pack carries, 0 until it is open. */
	files: number;
	/** Documents the SIA did not publish when the pack was cut. */
	missing: number;
	/** The AIRAC cycle the pack was cut from, null for a set with no slot. */
	cycle: string | null;
	/** True when `cycle` is no longer the one in force. The pack still opens,
	 *  and the panel label carries the cycle at the tap: an out-of-date plate
	 *  the pilot can see is out of date beats no plate at all, but it must
	 *  never pass for a current one. */
	stale: boolean;
	error: DocPackErrorCode | null;
	/** The HTTP status a failed download answered, null for any other
	 *  failure: the row quotes it, the datasets' rule. */
	errorStatus: number | null;
}

function blankView(): DocPackView {
	return {
		status: 'none',
		progress: 0,
		sizeBytes: null,
		heldBytes: 0,
		partBytes: 0,
		downloadedAt: null,
		updateAvailable: false,
		files: 0,
		missing: 0,
		cycle: null,
		stale: false,
		error: null,
		errorStatus: null,
	};
}

export const offlineDocs = $state<{
	supported: boolean;
	ready: boolean;
	/** Bumped whenever a pack appears, is promoted or disappears; the panels
	 *  read it so an offline marker resolves as soon as a download lands. */
	gen: number;
	packs: Partial<Record<DocPackId, DocPackView>>;
}>({
	supported: opfsSupported(),
	ready: false,
	gen: 0,
	packs: {},
});

/** Open packs (File plus its parsed index), keyed by pack id. Panels resolve
 *  a document synchronously against these; `gen` is the change signal. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- open archives + indexes, never rendered; gen is the signal
const open = new Map<DocPackId, DocPack>();

/** Server size + etag per archive, HEADed once per session. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- session cache behind the reactive views
const remote = new Map<DocPackId, { bytes: number; etag: string | null }>();

/** This document set's job on the offline queue. */
const jobRef = (id: DocPackId): JobRef => ({ kind: 'doc', id });

/** The reactive view for a pack, created on first use. Assign and READ BACK:
 *  a logical-assignment expression evaluates to its right-hand side, so
 *  `return (packs[id] ??= blankView())` hands out the raw object rather than
 *  the $state proxy the store holds, and every mutation through it is lost. */
function view(id: DocPackId): DocPackView {
	offlineDocs.packs[id] ??= blankView();
	return offlineDocs.packs[id];
}

/** An open pack, when it is ready. */
export function docPackFor(id: DocPackId): DocPack | null {
	return open.get(id) ?? null;
}

/** The AIRAC cycles the held packs were cut from, so the extracted-PDF cache
 *  can drop the ones no longer represented. */
export function heldCycles(): string[] {
	const out: string[] = [];
	for (const pack of open.values()) {
		if (pack.index.cycle) {
			out.push(pack.index.cycle);
		}
	}
	return out;
}

/** Open the archive on disk as the held pack. False when there is none,
 *  or none that reads as a pack. */
async function adopt(id: DocPackId, entry: { bytes: number; downloadedAt: string }): Promise<boolean> {
	const f = await openPack(packRef(id));
	if (!f) {
		return false;
	}
	const pack = await readDocPack(f);
	const v = view(id);
	if (!pack) {
		// A file that is not a readable pack is not a pack. Leave it alone
		// rather than delete it: the next download replaces it anyway, and
		// silently discarding a pilot's 195 MB is not ours to do.
		v.status = 'error';
		v.error = 'download';
		return false;
	}
	open.set(id, pack);
	v.status = 'ready';
	v.heldBytes = entry.bytes;
	v.downloadedAt = entry.downloadedAt || null;
	v.files = docCount(pack);
	v.missing = pack.index.missing?.length ?? 0;
	v.cycle = pack.index.cycle ?? null;
	// Superseded is a cycle older than the one in force: a pre-release, its
	// cycle still to come, is the next edition.
	v.stale = v.cycle !== null && v.cycle !== currentAiracString() && v.cycle !== nextAiracString();
	v.error = null;
	v.errorStatus = null;
	return true;
}

/** Whether the held pre-release pack's cycle is in force: pickActiveDataset,
 *  the function that picks a dataset slot from two meta sidecars, fed the two
 *  packs' own `effective` stamps. */
function nextVacInForce(now: number): boolean {
	const next = open.get('fr-vac-next');
	if (!next?.index.effective) {
		return false;
	}
	const current = open.get('fr-vac')?.index.effective ?? null;
	return pickActiveDataset(current, next.index.effective, 'current', 'next', new Date(now)).slot === 'next';
}

/** The Atlas VAC packs a plate may be read from, in the order to try them:
 *  the current pack, then the pre-release once its cycle is in force, which
 *  a session left open across the date needs until the next boot promotes
 *  it. Before that date the pre-release holds NEXT cycle's plates under the
 *  same file names, which no link and no map panel may show for this one. */
export function vacPackIds(now = Date.now()): DocPackId[] {
	return nextVacInForce(now) ? ['fr-vac', 'fr-vac-next'] : ['fr-vac'];
}

/** Promote a held pre-release pack once its cycle has arrived.
 *
 * Once its cycle is in force (nextVacInForce), the pre-release IS the
 * current edition: it moves onto the current id and the edition it
 * supersedes goes with the move. Nothing is retired until that replacement
 * is in hand. */
/* SAFETY, now that a download is a queued job: promotion renames
 * fr-vac-next onto fr-vac, so it must never overlap a run against either.
 * It cannot today, being called from exactly one place, inside
 * ensureOfflineDocs's initPromise at boot, before any UI exists to press
 * Download, and runDocPack awaits that same promise first. That invariant is
 * an ORDERING rather than a type: if promotion ever moves onto a tick (an
 * app left open across an AIRAC turnover is a real case), it must first
 * cancelDownload both doc jobs and await the drain. */
async function promoteIfDue(now: number): Promise<boolean> {
	if (!nextVacInForce(now)) {
		return false;
	}
	if (!(await renamePack(packRef('fr-vac-next'), packRef('fr-vac')))) {
		return false;
	}
	open.delete('fr-vac-next');
	open.delete('fr-vac');
	offlineDocs.packs['fr-vac-next'] = blankView();
	offlineDocs.packs['fr-vac'] = blankView();
	return true;
}

let initPromise: Promise<void> | null = null;

/** Reconcile state from OPFS once per session (App boot; safe to re-call). */
export function ensureOfflineDocs(): Promise<void> {
	if (!offlineDocs.supported) {
		offlineDocs.ready = true;
		return Promise.resolve();
	}
	initPromise ??= (async () => {
		try {
			await reconcile();
			if (await promoteIfDue(Date.now())) {
				await reconcile();
			}
			offlineDocs.gen++;
		} finally {
			offlineDocs.ready = true;
		}
	})().catch((e: unknown) => {
		// A read that failed is read again by the next caller, never kept.
		initPromise = null;
		throw e;
	});
	return initPromise;
}

async function reconcile(): Promise<void> {
	const manifest = await listPacks(DOC_PACK_FAMILY);
	for (const { id } of DOC_PACKS) {
		const entry = manifest[id];
		if (entry) {
			await adopt(id, entry);
		}
		// An update paused in an earlier session left its part beside the
		// held archive: read it either way.
		view(id).partBytes = await partBytes(packRef(id));
	}
}

/** HEAD every archive for size + etag (session-cached); flags updates for
 *  ready packs whose etag no longer matches.
 *
 *  A 404 is expected and is not a failure: the pre-release pack exists only
 *  while the SIA publishes the next cycle's Atlas VAC, which is about a
 *  month in twenty-eight. Its size staying null is what keeps the row from
 *  offering a download of something that is not there. True when the
 *  server answered an ask, or none was needed. */
export async function ensureDocPackSizes(again = false): Promise<boolean> {
	if (!offlineDocs.supported) {
		return true;
	}
	let asked = 0;
	let heard = 0;
	let learned = false;
	await Promise.all(
		DOC_PACKS.map(async ({ id, archive }) => {
			if (remote.has(id) && !(again && open.has(id))) {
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
				learned = true;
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
	/* `remote` is a plain Map, so WHETHER A PACK IS PUBLISHED
	 * (docPackPublished, the pre-release slot's whole test) is not reactive
	 * on its own. Without this bump a derived that asked the question before
	 * the HEAD answered never asked again, and the pre-release VAC row stayed
	 * off the manager for the whole month the SIA publishes it. `gen` already
	 * means "a pack appeared or went"; one becoming KNOWN is that. */
	if (learned) {
		offlineDocs.gen++;
	}
	await ensureOfflineDocs();
	const manifest = await listPacks(DOC_PACK_FAMILY);
	for (const { id } of DOC_PACKS) {
		const entry = manifest[id];
		const known = remote.get(id);
		// A null etag, an archive the reconcile adopted, is flagged too.
		if (entry && known?.etag) {
			view(id).updateAvailable = entry.etag !== known.etag;
		}
	}
	return asked === 0 || heard > 0;
}

/** True when the server publishes this pack at all (the pre-release slot
 *  usually does not). Unknown before the HEAD, which reads as "offer it":
 *  the download's own error is a better answer than hiding the row. */
export function docPackPublished(id: DocPackId): boolean {
	const def = docPackDef(id);
	if (def?.slot !== 'next') {
		return true;
	}
	return remote.has(id);
}

/** INTERNAL: the download itself, run by the offline queue's drain and by
 *  nothing else. The screen wake lock is deliberately NOT here any more: the
 *  queue holds one for the whole drain, so a chart archive gets the same
 *  protection a document pack always had. */
async function runDocPack(
	id: DocPackId,
	archive: string,
	signal: AbortSignal,
	onProgress: (fraction: number, totalBytes?: number | null) => void,
): Promise<JobOutcome> {
	const v = view(id);
	try {
		await ensureOfflineDocs();
	} catch {
		// The packs on the device could not be read: the download fails,
		// on its row.
		v.error = 'download';
		v.errorStatus = null;
		if (!open.has(id)) {
			v.status = 'error';
		}
		return 'failed';
	}
	// At DEQUEUE: the jobs ahead of this one have been writing to the same
	// device while it waited. Already written means this transfer's part; a
	// held archive stays on disk until its replacement is complete.
	if (!(await quotaAllows(remote.get(id)?.bytes, v.partBytes))) {
		v.error = 'quota';
		if (!open.has(id)) {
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

	// A held pack stays 'ready', and open for the panels, through its update.
	if (!open.has(id)) {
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
		v.partBytes = 0;
		if (!(await adopt(id, { bytes: r.bytes, downloadedAt: new Date().toISOString() }))) {
			// The archive committed and reads as no pack, or went missing: a
			// failed download, the edition held before it replaced with it.
			open.delete(id);
			v.status = 'error';
			v.error = 'download';
			v.errorStatus = null;
			offlineDocs.gen++;
			return 'failed';
		}
		if (view(id).status === 'ready') {
			view(id).updateAvailable = false;
		}
		// The edition held is the one the transfer fetched, whatever the HEAD
		// before it saw: one published between the two reads as current.
		remote.set(id, { bytes: r.bytes, etag: r.etag });
		offlineDocs.gen++;
		clearMisses(key);
		return 'done';
	} catch (e) {
		if ((e as DOMException).name === 'AbortError') {
			// Cancel keeps the part: resumable, as a paused download or a
			// paused update beside the held pack.
			v.status = open.has(id) ? 'ready' : 'none';
			v.partBytes = await partBytes(packRef(id)).catch(() => v.partBytes);
			clearMisses(key);
			return 'stopped';
		}
		if (isNetworkLoss(e)) {
			// The network went: the part stays, no error is said, and the queue
			// waits for the network to resume the download where it stopped.
			v.status = open.has(id) ? 'ready' : 'none';
			v.partBytes = await partBytes(packRef(id)).catch(() => v.partBytes);
			if (!missedRun(key, v.partBytes > startPart)) {
				return 'offline';
			}
			// Online, and run after run with no byte: the server answers
			// nothing the browser can read, which no wait cures.
			v.status = open.has(id) ? 'ready' : 'error';
			v.error = 'download';
			v.errorStatus = null;
			return 'failed';
		}
		v.status = open.has(id) ? 'ready' : 'error';
		// A 404 is the server not publishing this pack, not a broken
		// download: say so rather than send the pilot to their settings.
		v.error = e instanceof PackHttpError && e.status === 404 ? 'unpublished' : 'download';
		v.errorStatus = e instanceof PackHttpError ? e.status : null;
		clearMisses(key);
		return 'failed';
	}
}

/** Ask for this document set. Enqueues and returns at once, and the queue
 *  runs it in turn. Synchronous to its last line, like its chart sibling.
 *  `opts.auto` marks the automatic updates' ask. */
export function downloadDocPack(id: DocPackId, opts: { auto?: boolean } = {}): void {
	if (!offlineDocs.supported) {
		const v = view(id);
		v.error = 'unsupported';
		v.status = 'error';
		return;
	}
	const def = docPackDef(id);
	if (!def) {
		return;
	}
	const v = view(id);
	v.error = null;
	v.errorStatus = null;
	enqueueDownload(jobRef(id), {
		sizeBytes: v.sizeBytes,
		localBytes: v.partBytes,
		run: (signal, onProgress) => runDocPack(id, def.archive, signal, onProgress),
		auto: opts.auto,
	});
}

/** Stop this set's download: an abort while it runs (the part survives), a
 *  plain removal while it waits. */
export function cancelDocPack(id: DocPackId): void {
	cancelDownload(jobRef(id));
}

export function docPackQueued(id: DocPackId): boolean {
	return isQueued(jobRef(id));
}

export function docPackQueuePosition(id: DocPackId): number {
	return queuedAt(jobRef(id));
}

export function docPackRunning(id: DocPackId): boolean {
	return isRunning(jobRef(id));
}

export async function removeDocPack(id: DocPackId): Promise<void> {
	// Also drops a WAITING job, or deleting a queued set would leave the
	// queue about to download it again.
	cancelDocPack(id);
	// The panels let go of the archive before it is deleted.
	open.delete(id);
	offlineDocs.gen++;
	await storeDelete(packRef(id));
	offlineDocs.packs[id] = blankView();
	// The size is HEADed once a session, so the blank view takes it back.
	const known = remote.get(id);
	if (known) {
		offlineDocs.packs[id].sizeBytes = known.bytes || null;
	}
	offlineDocs.gen++;
}

/** Throw away the transfer's part and nothing else (see discardPackPart in
 *  the chart sibling). Never called while the transfer runs. */
export async function discardDocPackPart(id: DocPackId): Promise<void> {
	cancelDocPack(id);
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
