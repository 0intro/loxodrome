/* The native boot gate (src/lib/native/init.ts, docs/data-updates.md "The
 * check"): the generation the store holds is read at once, a local read,
 * and the datasets' check and the held packs' editions start once the
 * recorder's reconcile has settled, either way, so a relaunch in flight
 * finds nav.recording set before anything asks the site or the chart
 * server, or after RECONCILE_WAIT_MS when it never does, unless a flight
 * was under way when the app went away. The web starts none. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
	held: vi.fn(() => Promise.resolve({ state: 'none' })),
	started: vi.fn(() => Promise.resolve()),
	packs: vi.fn(() => Promise.resolve()),
	nav: { recording: false },
	/** What flightUnderWay answers: a flight the app went away in. */
	underWay: false,
	settle: null as { resolve: () => void; reject: (e: unknown) => void } | null,
}));

vi.mock('@capacitor/app', () => ({ App: { addListener: vi.fn(), minimizeApp: vi.fn() } }));
vi.mock('$lib/state/dataUpdate.svelte', () => ({ holdDataSession: h.held, startDataUpdates: h.started }));
vi.mock('$lib/state/offlineAutoUpdate.svelte', () => ({ checkThenUpdate: h.packs, installOfflineAutoUpdate: vi.fn() }));
vi.mock('$lib/state/navRecording.svelte', () => ({
	nav: h.nav,
	flightUnderWay: () => h.underWay,
	reconcileNativeRecording: () =>
		new Promise<void>((resolve, reject) => {
			h.settle = { resolve, reject };
		}),
}));
vi.mock('$lib/ui/flightScreen', () => ({ leaveFlightScreen: vi.fn() }));
vi.mock('$lib/state/offlineService.svelte', () => ({ installOfflineService: vi.fn() }));

beforeEach(() => {
	h.held.mockClear();
	h.started.mockClear();
	h.packs.mockClear();
	h.underWay = false;
	h.settle = null;
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('the native boot gate', () => {
	it.each(['resolves', 'rejects'] as const)('starts the datasets and the packs once the reconcile %s', async (how) => {
		vi.stubGlobal('window', { Capacitor: {} });
		const { initNativeApp } = await import('$lib/native/init');
		initNativeApp();
		await new Promise((r) => setTimeout(r, 0));
		// The store's generation at once, the network after the reconcile.
		expect([h.held.mock.calls.length, h.started.mock.calls.length, h.packs.mock.calls.length]).toEqual([1, 0, 0]);
		if (how === 'resolves') {
			h.settle?.resolve();
		} else {
			h.settle?.reject(new Error('journal'));
		}
		await vi.waitFor(() => expect([h.started.mock.calls.length, h.packs.mock.calls.length]).toEqual([1, 1]));
	});

	it('starts them after RECONCILE_WAIT_MS when the reconcile never settles', async () => {
		vi.useFakeTimers();
		try {
			vi.stubGlobal('window', { Capacitor: {} });
			const { initNativeApp, RECONCILE_WAIT_MS } = await import('$lib/native/init');
			initNativeApp();
			await vi.advanceTimersByTimeAsync(RECONCILE_WAIT_MS - 1);
			expect([h.started.mock.calls.length, h.packs.mock.calls.length]).toEqual([0, 0]);
			await vi.advanceTimersByTimeAsync(1);
			expect([h.started.mock.calls.length, h.packs.mock.calls.length]).toEqual([1, 1]);
		} finally {
			vi.useRealTimers();
		}
	});

	it('holds them past RECONCILE_WAIT_MS for a relaunch with a flight under way', async () => {
		vi.useFakeTimers();
		try {
			vi.stubGlobal('window', { Capacitor: {} });
			h.underWay = true;
			const { initNativeApp, RECONCILE_WAIT_MS } = await import('$lib/native/init');
			initNativeApp();
			await vi.advanceTimersByTimeAsync(RECONCILE_WAIT_MS * 6);
			expect([h.started.mock.calls.length, h.packs.mock.calls.length]).toEqual([0, 0]);
			h.settle?.resolve();
			await vi.advanceTimersByTimeAsync(0);
			expect([h.started.mock.calls.length, h.packs.mock.calls.length]).toEqual([1, 1]);
		} finally {
			vi.useRealTimers();
		}
	});

	it('starts nothing on the web', async () => {
		vi.stubGlobal('window', {});
		const { initNativeApp } = await import('$lib/native/init');
		initNativeApp();
		await new Promise((r) => setTimeout(r, 0));
		expect(h.settle).toBeNull();
		expect([h.started.mock.calls.length, h.packs.mock.calls.length]).toEqual([0, 0]);
	});
});
