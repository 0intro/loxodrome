/* The offline queue WAITING for the network (state/offlineQueue.svelte.ts): a
 * job whose network went goes back to the head, part kept, and the queue rests
 * until the network is back, asked on `online`, on a return to the screen
 * and by a timer that doubles to its cap. Dropped as a failure, the job
 * would leave the pilot's chart stopped half-way at the aerodrome.
 *
 * The runner is module state, so every case takes a fresh module (the
 * resetModules idiom, tests/offlineQueueRun.spec.ts). */
import { afterEach, describe, expect, it, vi } from 'vitest';

const CHART = { kind: 'chart', id: 'fr500' } as const;
const DOC = { kind: 'doc', id: 'fr-vac' } as const;

async function freshQueue(): Promise<{
	q: typeof import('../src/lib/state/offlineQueue.svelte');
	wake: { acquired: string[]; released: string[] };
}> {
	vi.resetModules();
	const wake = { acquired: [] as string[], released: [] as string[] };
	vi.doMock('$lib/ui/wakeLock', () => ({
		acquireWakeLock: (tag: string) => void wake.acquired.push(tag),
		releaseWakeLock: (tag: string) => void wake.released.push(tag),
	}));
	const q = await import('../src/lib/state/offlineQueue.svelte');
	return { q, wake };
}

type Outcome = 'done' | 'stopped' | 'failed' | 'offline';

/** A job that reports `fraction` and ends with each outcome in turn, the
 *  last one repeating, recording every run. */
function scripted(name: string, outcomes: Outcome[], log: string[], fraction = 0.4) {
	let n = 0;
	return async (_signal: AbortSignal, onProgress: (f: number) => void): Promise<Outcome> => {
		const outcome = outcomes[Math.min(n, outcomes.length - 1)];
		n++;
		log.push(name);
		await Promise.resolve();
		onProgress(fraction);
		return outcome;
	};
}

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('a job whose network went', () => {
	it('goes back to the head with what it holds, and the queue rests', async () => {
		const { q, wake } = await freshQueue();
		const log: string[] = [];
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: scripted('fr500', ['offline'], log) });
		await q.whenDrained();
		expect(log).toEqual(['fr500']);
		expect(q.offlineQueue.wait).toBe('network');
		expect(q.offlineQueue.queue).toEqual([{ kind: 'chart', id: 'fr500', sizeBytes: 1000, localBytes: 400 }]);
		expect(q.isWaiting(CHART)).toBe(true);
		expect(q.offlineQueue.running).toBeNull();
		expect(q.offlineQueue.busy).toBe(true);
		// No screen held on for a network that is not there.
		expect(wake.released).toEqual(['offline-queue']);
	});

	it('holds a job asked for meanwhile behind it, then runs both in order', async () => {
		const { q } = await freshQueue();
		const log: string[] = [];
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: scripted('fr500', ['offline', 'done'], log) });
		await q.whenDrained();
		q.enqueueDownload(DOC, { sizeBytes: 100, localBytes: 0, run: scripted('fr-vac', ['done'], log) });
		await q.whenDrained();
		expect(log).toEqual(['fr500']);
		expect(q.queuedAt(DOC)).toBe(1);
		expect(q.isWaiting(DOC)).toBe(false);

		q.resumeQueue();
		await q.whenDrained();
		expect(log).toEqual(['fr500', 'fr500', 'fr-vac']);
		expect(q.offlineQueue.wait).toBeNull();
		expect(q.offlineQueue.busy).toBe(false);
	});

	it('drops a job that FAILED and goes on, the queue never waiting for it', async () => {
		const { q } = await freshQueue();
		const log: string[] = [];
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: scripted('fr500', ['failed'], log) });
		q.enqueueDownload(DOC, { sizeBytes: 100, localBytes: 0, run: scripted('fr-vac', ['done'], log) });
		await q.whenDrained();
		expect(log).toEqual(['fr500', 'fr-vac']);
		expect(q.offlineQueue.wait).toBeNull();
		expect(q.offlineQueue.queue).toEqual([]);
	});
});

describe('the asks that resume a waiting queue', () => {
	it('stand down while the gate refuses, a flight under way', async () => {
		const { q } = await freshQueue();
		const log: string[] = [];
		let flying = true;
		q.setQueueGate(() => !flying);
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: scripted('fr500', ['offline', 'done'], log) });
		await q.whenDrained();
		q.resumeQueue();
		await q.whenDrained();
		expect(log).toEqual(['fr500']);
		expect(q.offlineQueue.wait).toBe('network');

		flying = false;
		q.resumeQueue();
		await q.whenDrained();
		expect(log).toEqual(['fr500', 'fr500']);
		expect(q.offlineQueue.wait).toBeNull();
	});

	it('come from a timer that doubles at each miss, to its cap', async () => {
		vi.useFakeTimers();
		const { q } = await freshQueue();
		const log: string[] = [];
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: scripted('fr500', ['offline'], log, 0) });
		await vi.advanceTimersByTimeAsync(0);
		expect(log.length).toBe(1);
		let delay = q.RETRY_FIRST_MS;
		for (let miss = 1; miss <= 7; miss++) {
			await vi.advanceTimersByTimeAsync(delay - 1);
			expect(log.length).toBe(miss);
			await vi.advanceTimersByTimeAsync(1);
			expect(log.length).toBe(miss + 1);
			delay = Math.min(q.RETRY_MAX_MS, delay * 2);
		}
		expect(delay).toBe(q.RETRY_MAX_MS);
	});

	it('wait the first delay again once new bytes came', async () => {
		vi.useFakeTimers();
		const { q } = await freshQueue();
		const log: string[] = [];
		const fractions = [0.1, 0.1, 0.3, 0.3];
		let n = 0;
		q.enqueueDownload(CHART, {
			sizeBytes: 1000,
			localBytes: 0,
			run: async (_s, onProgress) => {
				log.push('fr500');
				await Promise.resolve();
				onProgress(fractions[Math.min(n++, fractions.length - 1)]);
				return 'offline';
			},
		});
		await vi.advanceTimersByTimeAsync(0);
		// The first miss: the first delay.
		await vi.advanceTimersByTimeAsync(q.RETRY_FIRST_MS);
		expect(log.length).toBe(2);
		// No new byte (the part restated): twice the delay.
		await vi.advanceTimersByTimeAsync(q.RETRY_FIRST_MS);
		expect(log.length).toBe(2);
		await vi.advanceTimersByTimeAsync(q.RETRY_FIRST_MS);
		expect(log.length).toBe(3);
		// New bytes on that run: back to the first delay.
		await vi.advanceTimersByTimeAsync(q.RETRY_FIRST_MS);
		expect(log.length).toBe(4);
	});

	it('come at once on `online` and on a return to the screen, and stop listening once it runs', async () => {
		const win = new EventTarget();
		const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' });
		vi.stubGlobal('window', win);
		vi.stubGlobal('document', doc);
		const { q } = await freshQueue();
		const log: string[] = [];
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: scripted('fr500', ['offline', 'offline', 'done'], log) });
		await q.whenDrained();
		win.dispatchEvent(new Event('online'));
		await q.whenDrained();
		expect(log).toEqual(['fr500', 'fr500']);
		doc.dispatchEvent(new Event('visibilitychange'));
		await q.whenDrained();
		expect(log).toEqual(['fr500', 'fr500', 'fr500']);
		expect(q.offlineQueue.wait).toBeNull();
		win.dispatchEvent(new Event('online'));
		await q.whenDrained();
		expect(log.length).toBe(3);
	});
});

describe('ending a wait by hand', () => {
	it('Stop all empties the queue and leaves it idle', async () => {
		const { q } = await freshQueue();
		const log: string[] = [];
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: scripted('fr500', ['offline'], log) });
		await q.whenDrained();
		q.stopOfflineQueue();
		expect(q.offlineQueue.queue).toEqual([]);
		expect(q.offlineQueue.wait).toBeNull();
		expect(q.offlineQueue.busy).toBe(false);
		q.resumeQueue();
		await q.whenDrained();
		expect(log).toEqual(['fr500']);
	});

	it('removing the waiting job leaves the queue idle, or still waiting for the one behind', async () => {
		const { q } = await freshQueue();
		const log: string[] = [];
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: scripted('fr500', ['offline'], log) });
		await q.whenDrained();
		q.enqueueDownload(DOC, { sizeBytes: 100, localBytes: 0, run: scripted('fr-vac', ['done'], log) });
		q.cancelDownload(CHART);
		expect(q.offlineQueue.wait).toBe('network');
		expect(q.isWaiting(DOC)).toBe(true);
		q.cancelDownload(DOC);
		expect(q.offlineQueue.queue).toEqual([]);
		expect(q.offlineQueue.wait).toBeNull();
		expect(q.offlineQueue.busy).toBe(false);
		expect(log).toEqual(['fr500']);
	});
});

/** A run that holds until its signal aborts and then ends as `ended`, and
 *  ends `done` on any later run, recording every run. */
function untilAborted(name: string, ended: Outcome, log: string[]) {
	let n = 0;
	return (signal: AbortSignal): Promise<Outcome> => {
		log.push(name);
		if (n++ > 0) {
			return Promise.resolve('done');
		}
		return new Promise<Outcome>((resolve) => signal.addEventListener('abort', () => resolve(ended)));
	};
}

const DATA = { kind: 'data', id: 'site' } as const;

describe('what ends a wait', () => {
	it('asks again by itself once the gate that refused a wait for Wi-Fi opens', async () => {
		vi.useFakeTimers();
		const { q } = await freshQueue();
		const log: string[] = [];
		let metered = true;
		let flying = false;
		q.setMeteredHold(() => metered);
		q.setQueueGate(() => !flying);
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: scripted('fr500', ['done'], log) });
		await vi.advanceTimersByTimeAsync(0);
		expect(q.offlineQueue.wait).toBe('metered');
		// Wi-Fi comes in flight: the change is refused, and comes no second time.
		flying = true;
		metered = false;
		q.resumeQueue();
		await vi.advanceTimersByTimeAsync(0);
		expect(log).toEqual([]);
		flying = false;
		await vi.advanceTimersByTimeAsync(q.RETRY_FIRST_MS);
		expect(log).toEqual(['fr500']);
		expect(q.offlineQueue.wait).toBeNull();
	});

	it('asks a wait for Wi-Fi again on `online`, the metered reading unchanged', async () => {
		const win = new EventTarget();
		vi.stubGlobal('window', win);
		vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
		const { q } = await freshQueue();
		const log: string[] = [];
		let metered = true;
		q.setMeteredHold(() => metered);
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: scripted('fr500', ['done'], log) });
		await q.whenDrained();
		expect(q.offlineQueue.wait).toBe('metered');
		// Airplane mode off at home: Wi-Fi back, the reading never moved.
		metered = false;
		win.dispatchEvent(new Event('online'));
		await q.whenDrained();
		expect(log).toEqual(['fr500']);
		expect(q.offlineQueue.wait).toBeNull();
	});

	it('never rests for the screen while the page shows', async () => {
		const doc = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
		vi.stubGlobal('window', new EventTarget());
		vi.stubGlobal('document', doc);
		const { q } = await freshQueue();
		const log: string[] = [];
		let release: () => void = () => undefined;
		q.enqueueDownload(
			DATA,
			{ sizeBytes: 100, localBytes: 0, run: () => new Promise<Outcome>((r) => (release = () => r('done'))) },
			{ first: true },
		);
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: scripted('fr500', ['done'], log) });
		await vi.waitFor(() => expect(q.isRunning(DATA)).toBe(true));
		// Android's limit comes while the datasets run on, then the pilot
		// opens the app before they end.
		q.pauseForTimeout();
		doc.visibilityState = 'visible';
		release();
		await q.whenDrained();
		expect(log).toEqual(['fr500']);
		expect(q.offlineQueue.wait).toBeNull();
	});

	it('holds a wait for Wi-Fi through an ask while nothing it holds may run', async () => {
		const { q } = await freshQueue();
		const waits: (string | null)[] = [];
		q.setMeteredHold(() => true);
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: scripted('fr500', ['done'], []) });
		await q.whenDrained();
		expect(q.offlineQueue.wait).toBe('metered');
		q.setQueueObserver(() => waits.push(q.offlineQueue.wait));
		// A return to the screen, the phone still on mobile data: the
		// download service is never started for nothing.
		q.resumeQueue();
		await q.whenDrained();
		expect(q.offlineQueue.wait).toBe('metered');
		expect(waits).toEqual([]);
	});

	it('runs once Wi-Fi is back, a rest for the screen owed while hidden', async () => {
		const doc = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
		vi.stubGlobal('window', new EventTarget());
		vi.stubGlobal('document', doc);
		const { q } = await freshQueue();
		const log: string[] = [];
		let metered = true;
		q.setMeteredHold(() => metered);
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: scripted('fr500', ['done'], log) });
		await q.whenDrained();
		expect(q.offlineQueue.wait).toBe('metered');
		// Android's limit reaches the waiting queue, the pilot opens the app
		// on mobile data, and Wi-Fi comes back.
		q.pauseForTimeout();
		doc.visibilityState = 'visible';
		doc.dispatchEvent(new Event('visibilitychange'));
		await q.whenDrained();
		expect(q.offlineQueue.wait).toBe('metered');
		metered = false;
		q.resumeQueue();
		await q.whenDrained();
		expect(log).toEqual(['fr500']);
		expect(q.offlineQueue.wait).toBeNull();
	});

	it('leaves no rest behind when the limit reaches an idle queue', async () => {
		vi.stubGlobal('window', new EventTarget());
		vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'hidden' }));
		const { q } = await freshQueue();
		const log: string[] = [];
		q.pauseForTimeout();
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: scripted('fr500', ['done'], log) });
		await q.whenDrained();
		expect(log).toEqual(['fr500']);
	});

	it('runs the datasets asked during a rest for the screen, the pack resting on', async () => {
		vi.stubGlobal('window', new EventTarget());
		vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'hidden' }));
		const { q } = await freshQueue();
		const log: string[] = [];
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: untilAborted('fr500', 'stopped', log) });
		await vi.waitFor(() => expect(q.isRunning(CHART)).toBe(true));
		q.pauseForTimeout();
		await q.whenDrained();
		expect(q.offlineQueue.wait).toBe('timeout');
		q.enqueueDownload(DATA, { sizeBytes: 100, localBytes: 0, run: scripted('data', ['done'], log) }, { first: true });
		await q.whenDrained();
		expect(log).toEqual(['fr500', 'data']);
		expect(q.offlineQueue.wait).toBe('timeout');
	});
});

describe('the pilot\'s hand', () => {
	it('keeps the pilot\'s pause over the queue\'s own, in either order', async () => {
		for (const order of ['pilot first', 'queue first']) {
			const { q } = await freshQueue();
			const log: string[] = [];
			let metered = false;
			q.setMeteredHold(() => metered);
			q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: untilAborted('fr500', 'stopped', log) });
			await vi.waitFor(() => expect(q.isRunning(CHART)).toBe(true));
			// The phone leaves Wi-Fi as the pilot pauses.
			metered = true;
			if (order === 'pilot first') {
				q.cancelDownload(CHART);
				q.pauseForMetered();
			} else {
				q.pauseForMetered();
				q.cancelDownload(CHART);
			}
			await q.whenDrained();
			expect(log, order).toEqual(['fr500']);
			expect(q.offlineQueue.queue, order).toEqual([]);
			expect(q.offlineQueue.busy, order).toBe(false);
		}
	});

	it('reads the network going as the pilot pauses as a pause', async () => {
		const { q } = await freshQueue();
		const log: string[] = [];
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: untilAborted('fr500', 'offline', log) });
		await vi.waitFor(() => expect(q.isRunning(CHART)).toBe(true));
		q.cancelDownload(CHART);
		await q.whenDrained();
		expect(q.offlineQueue.wait).toBeNull();
		expect(q.offlineQueue.queue).toEqual([]);
	});

	it('waits for Wi-Fi when the run its hold stopped says the network went', async () => {
		const { q } = await freshQueue();
		const log: string[] = [];
		let metered = false;
		q.setMeteredHold(() => metered);
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: untilAborted('fr500', 'offline', log) });
		await vi.waitFor(() => expect(q.isRunning(CHART)).toBe(true));
		metered = true;
		q.pauseForMetered();
		await q.whenDrained();
		expect(q.offlineQueue.wait).toBe('metered');
		expect(q.offlineQueue.queue.map((j) => j.id)).toEqual(['fr500']);
	});

	it('reads a stopped datasets job as stopped, never failed', async () => {
		const { q } = await freshQueue();
		q.enqueueDownload(
			DATA,
			{
				sizeBytes: 100,
				localBytes: 0,
				run: (signal) =>
					new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
			},
			{ first: true },
		);
		await vi.waitFor(() => expect(q.isRunning(DATA)).toBe(true));
		q.stopOfflineQueue();
		await q.whenDrained();
		expect(q.offlineQueue.drain.failed).toEqual([]);
	});

	it('starts each run of downloads at the first delay', async () => {
		vi.useFakeTimers();
		const { q } = await freshQueue();
		const log: string[] = [];
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: scripted('fr500', ['offline'], log, 0) });
		await vi.advanceTimersByTimeAsync(0);
		await vi.advanceTimersByTimeAsync(q.RETRY_FIRST_MS);
		await vi.advanceTimersByTimeAsync(2 * q.RETRY_FIRST_MS);
		expect(log.length).toBe(3);
		q.stopOfflineQueue();
		q.enqueueDownload(DOC, { sizeBytes: 100, localBytes: 0, run: scripted('fr-vac', ['offline'], log, 0) });
		await vi.advanceTimersByTimeAsync(0);
		expect(log.length).toBe(4);
		await vi.advanceTimersByTimeAsync(q.RETRY_FIRST_MS);
		expect(log.length).toBe(5);
	});
});

describe('an automatic update and a flight', () => {
	it('leaves a wait for the network once a flight is under way', async () => {
		const { q } = await freshQueue();
		const log: string[] = [];
		let flying = false;
		q.setQueueGate(() => !flying);
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: scripted('fr500', ['offline'], log), auto: true });
		await q.whenDrained();
		expect(q.offlineQueue.wait).toBe('network');
		flying = true;
		q.resumeQueue();
		await q.whenDrained();
		expect(q.offlineQueue.queue).toEqual([]);
		expect(q.offlineQueue.wait).toBeNull();
		expect(q.offlineQueue.busy).toBe(false);
	});

	it('leaves the queue when the network goes in flight, the pilot\'s job waiting on', async () => {
		const { q } = await freshQueue();
		const log: string[] = [];
		let flying = false;
		q.setQueueGate(() => !flying);
		let cut: () => void = () => undefined;
		const lost = (): Promise<Outcome> => {
			log.push('fr500');
			return new Promise<Outcome>((r) => (cut = () => r('offline')));
		};
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: lost, auto: true });
		q.enqueueDownload(DOC, { sizeBytes: 100, localBytes: 0, run: scripted('fr-vac', ['offline'], log) });
		await vi.waitFor(() => expect(q.isRunning(CHART)).toBe(true));
		flying = true;
		cut();
		await q.whenDrained();
		expect(log).toEqual(['fr500', 'fr-vac']);
		expect(q.offlineQueue.queue.map((j) => j.id)).toEqual(['fr-vac']);
		expect(q.offlineQueue.wait).toBe('network');
	});

	it('stands down, the running one stopped and the queued ones gone, the pilot\'s job going on', async () => {
		const { q } = await freshQueue();
		const log: string[] = [];
		// Its abort reaches the run as the network's loss: the stop decides.
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: untilAborted('fr500', 'offline', log), auto: true });
		q.enqueueDownload({ kind: 'chart', id: 'us500' }, { sizeBytes: 2000, localBytes: 0, run: scripted('us500', ['done'], log), auto: true });
		q.enqueueDownload(DOC, { sizeBytes: 100, localBytes: 0, run: scripted('fr-vac', ['done'], log) });
		await vi.waitFor(() => expect(q.isRunning(CHART)).toBe(true));
		q.standDownAutoJobs();
		await q.whenDrained();
		expect(log).toEqual(['fr500', 'fr-vac']);
		expect(q.offlineQueue.queue).toEqual([]);
		expect(q.offlineQueue.wait).toBeNull();
		expect(q.autoDeclined(CHART)).toBe(false);
	});
});

describe('the network misses', () => {
	it('start over at the pilot\'s ask, a removal, Stop all and the stand-down', async () => {
		for (const way of ['ask', 'removal', 'stop all', 'stand-down'] as const) {
			const { q } = await freshQueue();
			const misses = await import('../src/lib/offline/networkMisses');
			const log: string[] = [];
			q.enqueueDownload(DOC, { sizeBytes: 100, localBytes: 0, run: untilAborted('fr-vac', 'stopped', log) });
			q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: scripted('fr500', ['done'], log), auto: true });
			for (let i = 1; i < misses.NETWORK_MISSES; i++) {
				misses.missedRun('chart/fr500', false);
			}
			if (way === 'ask') {
				q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: scripted('fr500', ['done'], log) });
			} else if (way === 'removal') {
				q.cancelDownload(CHART);
			} else if (way === 'stop all') {
				q.stopOfflineQueue();
			} else {
				q.standDownAutoJobs();
			}
			expect(misses.missedRun('chart/fr500', false), way).toBe(false);
			q.stopOfflineQueue();
			await q.whenDrained();
		}
	});
});

describe('what the queue tells and keeps', () => {
	it('goes on past an observer that throws', async () => {
		const { q } = await freshQueue();
		const log: string[] = [];
		q.setQueueObserver(() => {
			throw new Error('seam');
		});
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: scripted('fr500', ['done'], log) });
		await q.whenDrained();
		expect(log).toEqual(['fr500']);
		expect(q.offlineQueue.busy).toBe(false);
	});

	it('tells the observer of a job asked or removed while the queue waits', async () => {
		const { q } = await freshQueue();
		const log: string[] = [];
		let told = 0;
		q.setQueueObserver(() => told++);
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: scripted('fr500', ['offline'], log) });
		await q.whenDrained();
		const waiting = told;
		q.enqueueDownload(DOC, { sizeBytes: 100, localBytes: 0, run: scripted('fr-vac', ['done'], log) });
		expect(told).toBeGreaterThan(waiting);
		const asked = told;
		q.cancelDownload(DOC);
		expect(told).toBeGreaterThan(asked);
	});

	it('requeues with what the run said it holds, less after a restart', async () => {
		const { q } = await freshQueue();
		const log: string[] = [];
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 900, run: scripted('fr500', ['offline'], log, 0.1) });
		await q.whenDrained();
		expect(q.offlineQueue.queue[0]?.localBytes).toBe(100);
	});

	it('keeps the part it had when the run said nothing', async () => {
		const { q } = await freshQueue();
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 900, run: () => Promise.resolve('offline') });
		await q.whenDrained();
		expect(q.offlineQueue.queue[0]?.localBytes).toBe(900);
	});
});
