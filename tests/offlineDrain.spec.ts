/* What the whole queue says while it works (state/offlineQueue.svelte.ts
 * queueFigures): the job it is on out of how many this run holds, the
 * bytes still owed, the share done, and its rate. The run is counted from
 * the first job asked of an idle queue until it is idle again, a wait for
 * the network included.
 *
 * The runner is module state, so every case takes a fresh module. */
import { afterEach, describe, expect, it, vi } from 'vitest';

const A = { kind: 'chart', id: 'fr500' } as const;
const B = { kind: 'chart', id: 'fr250' } as const;
const C = { kind: 'doc', id: 'fr-vac' } as const;

async function freshQueue(): Promise<typeof import('../src/lib/state/offlineQueue.svelte')> {
	vi.resetModules();
	vi.doMock('$lib/ui/wakeLock', () => ({ acquireWakeLock: () => undefined, releaseWakeLock: () => undefined }));
	return import('../src/lib/state/offlineQueue.svelte');
}

/** A job held open until released, reporting `fraction` first. */
function held(fraction: number) {
	let release!: (o: 'done' | 'failed' | 'offline') => void;
	const done = new Promise<'done' | 'failed' | 'offline'>((r) => (release = r));
	return {
		release: (o: 'done' | 'failed' | 'offline' = 'done') => release(o),
		run: async (_s: AbortSignal, onProgress: (f: number) => void) => {
			onProgress(fraction);
			return done;
		},
	};
}

afterEach(() => {
	vi.useRealTimers();
});

describe('the figures of a run', () => {
	it('count the job it is on out of how many, and the share of the known bytes done', async () => {
		const q = await freshQueue();
		const a = held(0.5);
		const b = held(0);
		q.enqueueDownload(A, { sizeBytes: 1000, localBytes: 0, run: a.run });
		q.enqueueDownload(B, { sizeBytes: 3000, localBytes: 0, run: b.run });
		q.enqueueDownload(C, { sizeBytes: null, localBytes: 0, run: () => Promise.resolve('done' as const) });
		await vi.waitFor(() => expect(q.offlineQueue.progress).toBe(0.5));
		let f = q.queueFigures();
		expect([f.index, f.count]).toEqual([1, 3]);
		expect(f.left).toBe(500 + 3000);
		expect(f.unknown).toBe(1);
		expect(f.fraction).toBeCloseTo(500 / 4000);

		a.release('done');
		await vi.waitFor(() => expect(q.isRunning(B)).toBe(true));
		f = q.queueFigures();
		expect([f.index, f.count]).toEqual([2, 3]);
		expect(f.fraction).toBeCloseTo(1000 / 4000);

		b.release('failed');
		await q.whenDrained();
		expect(q.offlineQueue.drain.settled).toBe(3);
		// A failed job's bytes stay out of the done ones, and it is named apart.
		expect(q.offlineQueue.drain.doneBytes).toBe(1000);
		expect(q.offlineQueue.drain.done).toEqual([A, C]);
		expect(q.offlineQueue.drain.failed).toEqual([B]);
	});

	it('grow by a job asked for mid-run, and shrink by one removed', async () => {
		const q = await freshQueue();
		const a = held(0.1);
		q.enqueueDownload(A, { sizeBytes: 1000, localBytes: 0, run: a.run });
		await vi.waitFor(() => expect(q.isRunning(A)).toBe(true));
		q.enqueueDownload(B, { sizeBytes: 1000, localBytes: 0, run: held(0).run });
		expect(q.queueFigures().count).toBe(2);
		q.cancelDownload(B);
		expect(q.queueFigures().count).toBe(1);
		a.release();
		await q.whenDrained();
	});

	it('hold through a wait for the network, the kept part counted done, and start again once idle', async () => {
		const q = await freshQueue();
		const a = held(0.4);
		q.enqueueDownload(A, { sizeBytes: 1000, localBytes: 0, run: a.run });
		await vi.waitFor(() => expect(q.isRunning(A)).toBe(true));
		a.release('offline');
		await q.whenDrained();
		const f = q.queueFigures();
		expect(q.offlineQueue.wait).toBe('network');
		expect([f.index, f.count]).toEqual([1, 1]);
		expect(f.left).toBe(600);
		expect(f.fraction).toBeCloseTo(0.4);
		q.stopOfflineQueue();
		q.enqueueDownload(B, { sizeBytes: 500, localBytes: 0, run: () => Promise.resolve('done' as const) });
		await q.whenDrained();
		expect(q.offlineQueue.drain).toEqual({ settled: 1, done: [B], doneBytes: 500, failed: [] });
	});
});

describe('a job queued before its size was known', () => {
	it('takes the size its transfer reports, for the figures and the run\'s bytes', async () => {
		const q = await freshQueue();
		let report!: (f: number, total?: number | null) => void;
		let release!: () => void;
		q.enqueueDownload(A, {
			sizeBytes: null,
			localBytes: 0,
			run: (_s, onProgress) => {
				report = onProgress;
				return new Promise<'done'>((r) => (release = () => r('done')));
			},
		});
		await vi.waitFor(() => expect(q.isRunning(A)).toBe(true));
		expect(q.queueFigures().unknown).toBe(1);
		report(0.25, 826_000_000);
		const f = q.queueFigures();
		expect(f.unknown).toBe(0);
		expect(f.left).toBe(619_500_000);
		expect(f.fraction).toBeCloseTo(0.25);
		release();
		await q.whenDrained();
		expect(q.offlineQueue.drain.doneBytes).toBe(826_000_000);
	});
});

describe('the rate of the running job', () => {
	it('is read from its progress, and taken back once no byte comes', async () => {
		vi.useFakeTimers({ now: 0 });
		const q = await freshQueue();
		let report!: (f: number) => void;
		q.enqueueDownload(A, {
			sizeBytes: 10_000_000,
			localBytes: 0,
			run: (_s, onProgress) => {
				report = onProgress;
				return new Promise(() => undefined);
			},
		});
		await vi.advanceTimersByTimeAsync(0);
		for (let s = 1; s <= 4; s++) {
			await vi.advanceTimersByTimeAsync(1000);
			report(s / 10);
		}
		expect(q.offlineQueue.rate).toBe(1_000_000);
		expect(q.queueFigures().seconds).toBeCloseTo(6);
		await vi.advanceTimersByTimeAsync(11_000);
		expect(q.offlineQueue.rate).toBeNull();
		expect(q.queueFigures().seconds).toBeNull();
	});
});
