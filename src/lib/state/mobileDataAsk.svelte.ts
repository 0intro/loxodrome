/* The one question before a download on mobile data (docs/offline-maps.md,
 * "Mobile data"): every door that starts a pack or the terrain asks it here,
 * and its host (components/MobileDataAsk.svelte, in App) shows it. The
 * datasets never ask: their first-start question already names their size. */

import type { JobRef } from '$lib/offline/downloadQueue';
import { consentMetered } from './offlineQueue.svelte';
import { meteredHold } from './offlineNetwork.svelte';

/** Below this, a download starts on mobile data without the question. */
export const MOBILE_DATA_ASK_BYTES = 20_000_000;

export const mobileDataAsk = $state<{ refs: readonly JobRef[]; bytes: number | null; start: (() => void) | null }>({
	refs: [],
	bytes: null,
	start: null,
});

/** Start the downloads of `refs` now, or once the pilot answers Download:
 *  on mobile data, the preference off and no yes given for them, `bytes` or
 *  an unknown size asks first. Less starts as allowed, and the answer
 *  Download allows the jobs it names, this run: a job asked for later asks
 *  again. */
export function askBeforeMobileData(refs: readonly JobRef[], bytes: number | null, start: () => void): void {
	if (!refs.some(meteredHold)) {
		start();
		return;
	}
	if (bytes !== null && bytes < MOBILE_DATA_ASK_BYTES) {
		consentMetered(refs);
		start();
		return;
	}
	mobileDataAsk.refs = refs;
	mobileDataAsk.bytes = bytes;
	mobileDataAsk.start = start;
}

export function answerMobileData(download: boolean): void {
	const { refs, start } = mobileDataAsk;
	mobileDataAsk.refs = [];
	mobileDataAsk.start = null;
	if (download && start !== null) {
		consentMetered(refs);
		start();
	}
}
