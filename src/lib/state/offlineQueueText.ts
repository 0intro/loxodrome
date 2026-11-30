/* The queue's words, from its one reading (queueFigures): what Offline
 * data's band says while the queue works, and what the shell's download
 * notification says (state/offlineService.svelte.ts). Called inside a
 * $derived, they follow the queue. */

import { formatPackBytes, formatRate } from '$lib/offline/packStore';
import { t } from './i18n.svelte';
import { offlineQueue, type QueueFigures } from './offlineQueue.svelte';

/** What the queue is doing: the job out of how many, or what it waits for. */
export function queueLead(f: QueueFigures): string {
	switch (offlineQueue.wait) {
		case 'network':
			return t.offline.waitingNetworkShort;
		case 'metered':
			return t.offline.waitingWifiLead;
		case 'timeout':
			return t.offline.waitingScreenLead;
		default:
			return t.offline.downloadingOf({ index: f.index, count: f.count });
	}
}

/** The bytes left, then the rate and the time left while bytes come. */
export function queueLine(f: QueueFigures): string {
	const left =
		f.unknown === 0
			? t.offline.left(formatPackBytes(f.left))
			: f.left === 0
				? t.offline.leftUnknownOnly(f.unknown)
				: t.offline.leftUnknown({ size: formatPackBytes(f.left), unknown: f.unknown });
	if (offlineQueue.wait !== null || f.rate === null || f.seconds === null) {
		return left;
	}
	return `${left}, ${formatRate(f.rate)}, ${t.offline.timeLeft(f.seconds)}`;
}

/** What ends the queue's wait, null while it runs. */
export function queueResumes(): string | null {
	switch (offlineQueue.wait) {
		case 'network':
			return t.offline.resumesNetwork;
		case 'metered':
			return t.offline.resumesWifi;
		case 'timeout':
			return t.offline.resumesScreen;
		default:
			return null;
	}
}

/** What a run that ended says: `shown`, the band's line for a few seconds,
 *  when a job completed, and `said`, what a screen reader hears once, its
 *  failures named too (the rows say which). */
export function runEnd(drain: (typeof offlineQueue)['drain']): {
	shown: string | null;
	said: string;
} {
	const shown = drain.done.length > 0 ? t.offline.outcome({ n: drain.done.length, size: formatPackBytes(drain.doneBytes) }) : null;
	const failed = drain.failed.length > 0 ? t.offline.doneFailedTitle(drain.failed.length) : null;
	return { shown, said: [shown, failed].filter((x) => x !== null).join('. ') };
}
