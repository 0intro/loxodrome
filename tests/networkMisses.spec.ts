/* A job's runs that ended on the network's loss without a byte, the browser
 * online (offline/networkMisses.ts): a server's error page without a CORS
 * header reads as a lost network, and the queue would wait for that job for
 * good. After NETWORK_MISSES such runs in a row its module fails it. A
 * byte, or the browser offline, starts the count over. */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { NETWORK_MISSES, clearMisses, missedRun } from '$lib/offline/networkMisses';

afterEach(() => {
	vi.unstubAllGlobals();
	clearMisses('chart/fr500');
});

describe('the misses', () => {
	it('fail a job at the NETWORK_MISSES-th run in a row with no byte, then count again', () => {
		vi.stubGlobal('navigator', { onLine: true });
		for (let n = 1; n < NETWORK_MISSES; n++) {
			expect(missedRun('chart/fr500', false), `run ${n}`).toBe(false);
		}
		expect(missedRun('chart/fr500', false)).toBe(true);
		expect(missedRun('chart/fr500', false)).toBe(false);
	});

	it('start over at a byte, at the browser offline, and at another end', () => {
		vi.stubGlobal('navigator', { onLine: true });
		for (let n = 1; n < NETWORK_MISSES; n++) {
			missedRun('chart/fr500', false);
		}
		missedRun('chart/fr500', true);
		expect(missedRun('chart/fr500', false)).toBe(false);
		for (let n = 1; n < NETWORK_MISSES; n++) {
			missedRun('chart/fr500', false);
		}
		vi.stubGlobal('navigator', { onLine: false });
		expect(missedRun('chart/fr500', false)).toBe(false);
		vi.stubGlobal('navigator', { onLine: true });
		for (let n = 1; n < NETWORK_MISSES - 1; n++) {
			missedRun('chart/fr500', false);
		}
		clearMisses('chart/fr500');
		expect(missedRun('chart/fr500', false)).toBe(false);
	});
});
