/* The pieces an Offline data row is worded from (rowView.ts): its press,
 * the queue's word on its job, and the lines a queued or waiting job says.
 * The surface and the Route tab's terrain row share them. */

import type { JobRef } from '$lib/offline/downloadQueue';
import { formatPackBytes } from '$lib/offline/packStore';
import { t } from '$lib/state/i18n.svelte';
import { isQueued, isRunning, isWaiting, offlineQueue, queuedAt } from '$lib/state/offlineQueue.svelte';
import type { RowAction } from './rowView';

/** A size for a line, or '' while it is unknown. */
export const sizeText = (n: number | null | undefined): string => (n ? formatPackBytes(n) : '');

/** What a transfer holds so far, nothing said as 0 MB: formatPackBytes
 *  floors a size at 1 MB, and sizeText says nothing of none. */
export const doneText = (n: number): string => (n > 0 ? formatPackBytes(n) : '0 MB');

export function press(
	kind: RowAction['kind'],
	label: string,
	run: () => void,
	ring: RowAction['ring'],
	tone: RowAction['tone'],
	fraction: number | null = 0,
): RowAction {
	return { kind, label, run, ring, tone, fraction };
}

/** The queue's word on one job, for the fold (offline/managerRows.ts). */
export function word(ref: JobRef): { running: boolean; queued: boolean; waiting: boolean } {
	return { running: isRunning(ref), queued: isQueued(ref), waiting: isWaiting(ref) };
}

/** A waiting job's line: the network's loss, Wi-Fi's, or the screen's. */
export function waitLine(kept: { pct: number; done: string; total: string }): string {
	switch (offlineQueue.wait) {
		case 'metered':
			return t.offline.waitingWifi(kept);
		case 'timeout':
			return t.offline.paused(kept);
		default:
			return t.offline.waitingNetwork(kept);
	}
}

/** The short waiting line, the terrain's and the datasets'. */
export function waitShort(): string {
	switch (offlineQueue.wait) {
		case 'metered':
			return t.offline.waitingWifiShort;
		case 'timeout':
			return t.offline.waitingScreenLead;
		default:
			return t.offline.waitingNetworkShort;
	}
}

/** A queued job's line: how many jobs come before it, the running one
 *  among them. */
export function queuedLine(ref: JobRef, size: string): string {
	const ahead = queuedAt(ref) + (offlineQueue.running === null ? 0 : 1);
	return [ahead > 0 ? t.offline.queuedAt(ahead) : t.offline.queued, size].filter(Boolean).join(', ');
}
