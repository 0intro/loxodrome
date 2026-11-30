/* The map's SIGMET words follow every settled attempt
 * (state/sigmets.svelte.ts sigmetMapOutage and sigmetMapRecovered), read
 * through deriveds as SigmetOutage.svelte reads them. Each answer is plain
 * bookkeeping a settle bumps `seq` over, so an answer that returned before
 * reading `seq` would hold its first value for good: the recovery would
 * never be said. The client runtime tracks (tests/env/webnode.ts). */

import { flushSync } from 'svelte';
import { describe, expect, it, vi } from 'vitest';

vi.mock('$lib/weather/awc', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/weather/awc')>()),
	fetchIsigmets: vi.fn(),
	fetchAirsigmets: vi.fn(),
}));

// The data module first: its module effect reads the NOTAM tick (the
// sigmetHover spec's order).
import '$lib/state/data.svelte';
import { fetchAirsigmets, fetchIsigmets } from '$lib/weather/awc';
import { ensureSigmets, sigmets } from '$lib/state/sigmets.svelte';
import { watchSigmetMap } from './helpers/sigmetMapHost.svelte';

const TTL_MS = 5 * 60_000;
/** The cache's promise chain has run to its end, and the deriveds read. */
async function settle(): Promise<void> {
	await new Promise((r) => setTimeout(r, 0));
	flushSync();
}

describe('the map’s SIGMET words', () => {
	it('follow every settle, the recovery said for one attempt', async () => {
		const intl = vi.mocked(fetchIsigmets);
		const us = vi.mocked(fetchAirsigmets);
		sigmets.showOnMap = true;
		const w = watchSigmetMap(null);
		try {
			// Read before any attempt settles, as the map reads them at boot.
			expect([w.outage(), w.recovered()]).toEqual([null, false]);

			intl.mockRejectedValue(new Error('Failed to fetch'));
			us.mockResolvedValue([]);
			ensureSigmets();
			await settle();
			expect([w.outage(), w.recovered()]).toEqual([{ sinceMs: 0, feed: null }, false]);

			intl.mockResolvedValue([]);
			ensureSigmets(Date.now() + TTL_MS);
			await settle();
			expect([w.outage(), w.recovered()]).toEqual([null, true]);

			ensureSigmets(Date.now() + TTL_MS);
			await settle();
			expect([w.outage(), w.recovered()]).toEqual([null, false]);
		} finally {
			w.stop();
		}
	});
});
