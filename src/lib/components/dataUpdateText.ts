/* The datasets' update in the reading language (docs/data-updates.md), one
 * wording for the strip (DataBanner.svelte) and Offline data
 * (OfflineModal.svelte), and the strip's one notice. Reads the reactive
 * catalog and state, so call it from a template or a $derived. */

import { describeChanges } from '$lib/format/dataUpdate';
import { formatPackBytes } from '$lib/offline/packStore';
import type { DownloadFailure } from '$lib/offline/dataDownload';
import { dataState } from '$lib/state/data.svelte';
import { DATA_JOB, dataBusy, dataUpdate, reloadPending } from '$lib/state/dataUpdate.svelte';
import { i18n, t } from '$lib/state/i18n.svelte';
import { openOffline, packUpdatesWaiting } from '$lib/state/offlineModal.svelte';
import { isRunning } from '$lib/state/offlineQueue.svelte';
import { pwa, reloadApp } from '$lib/state/pwa.svelte';

const STORE_URL = 'https://play.google.com/store/apps/details?id=fr.loxodrome.app';

/** What an update brings: its families, each with its publishers, a
 *  source that is no publisher named by its region. */
export function changesText(names: readonly string[]): string {
	const regions = new Intl.DisplayNames([i18n.locale], { type: 'region', fallback: 'none' });
	return describeChanges(names, {
		groups: { ...t.common.dataRetryGroups, terrain: t.common.dataTerrain },
		publishers: t.layers.publisherNames,
		regionName: (code) => (/^[a-z]{2}$/.test(code) ? regions.of(code.toUpperCase()) : undefined),
		more: t.common.dataChangesMore,
	});
}

/** Why a download stopped: the HTTP status as the wire frames it, else the
 *  app's own conclusion, the data retry banner's rule. */
export function failureText(f: { kind: DownloadFailure; status: number | null }): string {
	return f.status !== null ? `HTTP ${f.status}` : t.common.dataFailure[f.kind];
}

/** What the last check found, as a sentence: the data current, the site
 *  unreached, or its answer with no manifest it could read. Null for an
 *  update found or no check. */
export function checkOutcomeText(): string | null {
	const c = t.common;
	switch (dataUpdate.checkOutcome) {
		case 'current':
			return c.dataCurrent;
		case 'unreachable':
			return c.dataUnreachable;
		case 'refused':
			return dataUpdate.checkStatus !== null ? c.dataCheckStatus(dataUpdate.checkStatus) : c.dataCheckUnreadable;
		default:
			return null;
	}
}

/** Whether the offer fetches back what the store's own generation lost: a
 *  read found its content missing, and the site serves that build. */
function repairs(): boolean {
	return dataUpdate.offer !== null && dataUpdate.offer.builtAt === dataUpdate.stored?.builtAt;
}

/** One state of the strip: its sentence, its button, and what a dismissal
 *  holds back, which changes whenever the sentence says something new: a
 *  download's progress and failure are each download's own
 *  (dataUpdate.downloads), so a dismissed failure that comes back after a
 *  Retry shows again. */
export interface DataNotice {
	key: string;
	text: string;
	action?: { label: string; busyLabel?: string; busy?: boolean; run: () => void };
}

const day = (iso: string | null): string => (iso ?? '').slice(0, 10);

/** The strip's one notice, in this order: a format this application cannot
 *  read, the download waiting or under way, no data, a failure, the reload
 *  a committed generation waits for, an update the site serves, data past
 *  its cycle, then new editions of the offline packs held. `download` is
 *  the strip's Download, Update and Retry. */
export function dataNotice(download: () => void): DataNotice | null {
	const c = t.common;
	const { phase, offer } = dataUpdate;
	if (phase === 'off') {
		return null;
	}
	const expired = dataState.dataExpired ? c.dataExpiredInUse(day(dataState.validUntil)) : null;
	if (phase === 'too-old') {
		return {
			key: `too-old:${expired ?? ''}`,
			text: expired ? `${expired} ${c.dataTooOld}` : c.dataTooOld,
			action: { label: c.updateApp, run: () => void window.open(STORE_URL, '_blank', 'noopener,noreferrer') },
		};
	}
	if (phase === 'unavailable') {
		return { key: 'unavailable', text: c.dataUnavailable };
	}
	const n = dataUpdate.downloads;
	if (dataBusy()) {
		if (!isRunning(DATA_JOB)) {
			return { key: `queued:${n}`, text: c.dataQueued };
		}
		if (dataUpdate.settling) {
			return { key: `waiting:${n}`, text: c.dataWaiting };
		}
		const p = dataUpdate.progress;
		return { key: `downloading:${n}`, text: c.dataDownloading(p && p.total > 0 ? Math.floor((p.done / p.total) * 100) : 0) };
	}
	const size = offer ? formatPackBytes(offer.changes.wire) : null;
	if (phase === 'none') {
		return {
			key: 'none',
			text: size ? c.dataNoneSize(size) : c.dataNone,
			action: { label: c.dataDownload, run: download },
		};
	}
	if (phase === 'failed') {
		const why = dataUpdate.failure === null ? '' : failureText(dataUpdate.failure);
		return { key: `failed:${n}:${why}`, text: c.dataFailed(why), action: { label: c.retryNow, run: download } };
	}
	if (reloadPending()) {
		return {
			key: `ready:${dataUpdate.stored?.builtAt ?? ''}`,
			text: c.dataReady,
			action: { label: c.reload, busyLabel: c.reloading, busy: pwa.busy, run: () => void reloadApp() },
		};
	}
	if (phase === 'available' && offer && size) {
		const what = changesText(offer.changes.names);
		const date = day(offer.asOf);
		const line = repairs()
			? c.dataMissing({ what, size })
			: offer.cycle
				? c.dataAvailableCycle({ date, cycle: offer.cycle, what, size })
				: c.dataAvailable({ date, what, size });
		return {
			key: `available:${offer.builtAt}:${expired ?? ''}`,
			text: expired ? `${expired} ${line}` : line,
			action: { label: c.updateApp, run: download },
		};
	}
	if (expired) {
		// Past its cycle with nothing newer known: Update asks again, and the
		// outcome joins the sentence.
		const outcome = checkOutcomeText();
		return {
			key: `expired:${expired}:${dataUpdate.checkOutcome ?? ''}`,
			text: outcome ? `${expired} ${outcome}` : expired,
			action: { label: c.updateApp, run: download },
		};
	}
	// New editions of the packs the device holds, which the start's size
	// HEADs found (checkPackEditions).
	const packs = packUpdatesWaiting();
	return packs > 0
		? { key: `packs:${packs}`, text: c.packsNew(packs), action: { label: c.packsView, run: () => openOffline() } }
		: null;
}
