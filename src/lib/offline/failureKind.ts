/* What a failed download stands for (docs/offline-maps.md, "The download
 * queue"): the network going away, which the queue waits out and resumes, or
 * anything else, which the row reports. Read by NAME, the one thing a
 * worker's error keeps through postMessage (packTransferClient.ts rebuilds it
 * as a DOMException of that name). Worker-safe and locale-free. */

/** Whether `e` is the network going away: a fetch's TypeError (no route, a
 *  connection reset mid-body), or a body that sent nothing for STALL_MS
 *  (PackStallError, named TimeoutError, as AbortSignal.timeout's reason
 *  is). */
export function isNetworkLoss(e: unknown): boolean {
	const name = (e as { name?: unknown } | null)?.name;
	return name === 'TypeError' || name === 'TimeoutError';
}
