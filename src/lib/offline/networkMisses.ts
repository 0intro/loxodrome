/* The runs of each job that ended on the network's loss without a byte, the
 * browser online (docs/offline-maps.md, "The download queue"). A server
 * whose error page carries no CORS header (a Worker's exception page) or a
 * TLS failure reaches fetch as the same TypeError as a lost route, and the
 * queue would wait for that job for good, every job behind it held. So
 * after NETWORK_MISSES such runs in a row the job's module reports a
 * failure instead, which the row offers to retry. Locale-free. */

/** Runs in a row, the waits between them doubling from 15 s: the last
 *  comes about 8 minutes after the first. */
export const NETWORK_MISSES = 6;

const misses = new Map<string, number>();

/** Count a run of `key` that ended on the network's loss, `progressed` when
 *  it got bytes. True when the job is to fail instead: the browser online
 *  and NETWORK_MISSES runs in a row with no byte. A byte, or the browser
 *  offline, proves the network and starts the count over. */
export function missedRun(key: string, progressed: boolean): boolean {
	if (progressed || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
		misses.delete(key);
		return false;
	}
	const n = (misses.get(key) ?? 0) + 1;
	if (n >= NETWORK_MISSES) {
		misses.delete(key);
		return true;
	}
	misses.set(key, n);
	return false;
}

/** A run of `key` that ended otherwise: the count starts over. */
export function clearMisses(key: string): void {
	misses.delete(key);
}
