/* The expiry of the data in use is judged again on the minute tick
 * (state/data.svelte.ts, its effect over notamState.tick): a session left
 * open across the date turns dataState.dataExpired on, which the expiry
 * notices read, without a reload. The module's effect runs as the app runs
 * it, over a clock the case moves. */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from './helpers/storage';

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('the data in use', () => {
	it('expires at the first minute tick past its date', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(Date.UTC(2026, 10, 25, 23, 59, 30));
		vi.stubGlobal('localStorage', memoryStorage());
		vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
		const { flushSync } = await import('svelte');
		const { dataState, setDataValidity } = await import('$lib/state/data.svelte');
		const { notamState } = await import('$lib/state/notam.svelte');
		setDataValidity('2026-11-26T00:00:00.000Z');
		flushSync();
		expect(dataState.dataExpired).toBe(false);
		vi.setSystemTime(Date.UTC(2026, 10, 26, 0, 0, 30));
		notamState.tick += 1;
		flushSync();
		expect(dataState.dataExpired).toBe(true);
	});
});
