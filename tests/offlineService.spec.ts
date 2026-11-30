/* The shell's download service as the queue's observer
 * (state/offlineService.svelte.ts): a run's first job starts it while the
 * page shows, its notification follows the queue at most once a second, a
 * wait keeps it WAIT_KEEP_MS before a notice takes its place, and the run's
 * end stops it. While it runs the screen may sleep. Its Stop all, Android's
 * time limit and a tap reach the queue and the surface.
 *
 * The plugin is a fake behind a mocked native/downloads, and every case
 * takes fresh modules: the queue and the service are module state. */
import { afterEach, describe, expect, it, vi } from 'vitest';

const CHART = { kind: 'chart', id: 'fr500' } as const;
const DOC = { kind: 'doc', id: 'fr-vac' } as const;

interface Fake {
	/** How the next starts end. */
	outcome: 'up' | 'stopped' | 'refused';
	/** The next start's answer, held by the case, then `outcome` again. */
	next: Promise<'up' | 'stopped' | 'refused'> | null;
	/** A service another page left running when this one loads. */
	stale: boolean;
	asks: number;
	starts: { title: string; text: string; progress: number; stopLabel: string }[];
	updates: { title: string; text: string; progress: number }[];
	stops: ({ title: string; text: string; doneChannel?: string } | undefined)[];
	handlers: Record<string, () => void>;
	opened: number;
	wake: string[];
}

async function fresh(visible = true, stale = false) {
	vi.resetModules();
	const doc = Object.assign(new EventTarget(), {
		visibilityState: visible ? 'visible' : 'hidden',
		documentElement: { lang: 'en' },
	});
	vi.stubGlobal('window', new EventTarget());
	vi.stubGlobal('document', doc);
	const fake: Fake = { outcome: 'up', next: null, stale, asks: 0, starts: [], updates: [], stops: [], handlers: {}, opened: 0, wake: [] };
	vi.doMock('$lib/ui/wakeLock', () => ({
		acquireWakeLock: () => void fake.wake.push('acquire'),
		releaseWakeLock: () => void fake.wake.push('release'),
	}));
	vi.doMock('$lib/native/downloads', () => ({
		startDownloadService: (o: Fake['starts'][number]) => {
			fake.starts.push(o);
			const next = fake.next;
			fake.next = null;
			return next ?? Promise.resolve(fake.outcome);
		},
		updateDownloadService: (w: Fake['updates'][number]) => {
			fake.updates.push(w);
			return Promise.resolve();
		},
		downloadServiceRunning: () => Promise.resolve(fake.stale),
		stopDownloadService: (notice?: Fake['stops'][number]) => {
			fake.stops.push(notice);
			return Promise.resolve();
		},
		askDownloadNotifications: () => {
			fake.asks++;
			return Promise.resolve();
		},
		onDownloadEvent: (event: string, fn: () => void) => {
			fake.handlers[event] = fn;
			return Promise.resolve();
		},
	}));
	vi.doMock('$lib/state/offlineModal.svelte', () => ({ openOffline: () => void fake.opened++ }));
	vi.doMock('$lib/state/offlineJobName', () => ({ jobName: (r: { id: string }) => r.id }));
	const q = await import('../src/lib/state/offlineQueue.svelte');
	const s = await import('../src/lib/state/offlineService.svelte');
	s.installOfflineService();
	const show = (v: boolean): void => {
		doc.visibilityState = v ? 'visible' : 'hidden';
		doc.dispatchEvent(new Event('visibilitychange'));
	};
	return { q, s, fake, show };
}

/** A job held open until released, reporting through `report`. */
function held() {
	let release!: (o: 'done' | 'offline') => void;
	let report!: (f: number) => void;
	const end = new Promise<'done' | 'offline'>((r) => (release = r));
	return {
		release: (o: 'done' | 'offline' = 'done') => release(o),
		report: (f: number) => report(f),
		run: (signal: AbortSignal, onProgress: (f: number) => void): Promise<'done' | 'offline' | 'stopped'> => {
			report = onProgress;
			return Promise.race([
				end,
				new Promise<'stopped'>((r) => signal.addEventListener('abort', () => r('stopped'))),
			]);
		},
	};
}

const settle = async (): Promise<void> => {
	for (let i = 0; i < 5; i++) {
		await Promise.resolve();
	}
};

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('a run of downloads', () => {
	it('starts the service at its first job, lets the screen sleep, and stops it at its end', async () => {
		const { q, s, fake } = await fresh();
		const a = held();
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: a.run });
		await settle();
		expect(fake.starts).toHaveLength(1);
		expect(fake.starts[0]).toMatchObject({ title: 'Downloading 1 of 1', stopLabel: 'Stop all downloads' });
		expect(s.offlineService.running).toBe(true);
		// The drain's screen lock, given back once the service runs.
		expect(fake.wake).toEqual(['acquire', 'release']);
		a.release();
		await q.whenDrained();
		await settle();
		expect(fake.stops).toEqual([undefined]);
		expect(s.offlineService.running).toBe(false);
		expect(fake.wake).toEqual(['acquire', 'release']);
	});

	it('waits for the page to show before it starts, the system refusing a start from the background', async () => {
		const { q, fake, show } = await fresh(false);
		const a = held();
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: a.run });
		await settle();
		expect(fake.starts).toHaveLength(0);
		show(true);
		await settle();
		expect(fake.starts).toHaveLength(1);
		a.release();
		await q.whenDrained();
	});

	it('adopts no service its stop took down while it started, a run begun since starting its own', async () => {
		const { q, s, fake, show } = await fresh();
		let answer!: (o: 'up' | 'stopped' | 'refused') => void;
		fake.next = new Promise((r) => (answer = r));
		const a = held();
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: a.run });
		await settle();
		expect(fake.starts).toHaveLength(1);
		// The run ends hidden while the start is out: its notice stops the
		// service, and a job asked then begins the next run.
		show(false);
		a.release();
		await q.whenDrained();
		await settle();
		expect(fake.stops).toHaveLength(1);
		const b = held();
		q.enqueueDownload(DOC, { sizeBytes: 1000, localBytes: 0, run: b.run });
		await settle();
		answer('stopped');
		await settle();
		expect(s.offlineService.running).toBe(false);
		// On screen again, the run starts its own.
		show(true);
		await settle();
		expect(fake.starts).toHaveLength(2);
		expect(s.offlineService.running).toBe(true);
		b.release();
		await q.whenDrained();
	});

	it('asks again after a refused start only once the page shows again, the screen held meanwhile', async () => {
		const { q, fake, show } = await fresh();
		fake.outcome = 'refused';
		const a = held();
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: a.run });
		await settle();
		a.report(0.1);
		a.report(0.2);
		await settle();
		expect(fake.starts).toHaveLength(1);
		expect(fake.wake).toEqual(['acquire']);
		fake.outcome = 'up';
		show(false);
		show(true);
		await settle();
		expect(fake.starts).toHaveLength(2);
		a.release();
		await q.whenDrained();
	});
});

describe('the notification', () => {
	it('follows the queue at most once a second, with the words at its send', async () => {
		vi.useFakeTimers({ now: 0 });
		const { q, s, fake } = await fresh();
		const a = held();
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: a.run });
		await vi.advanceTimersByTimeAsync(0);
		for (let i = 1; i <= 20; i++) {
			a.report(i / 40);
			await vi.advanceTimersByTimeAsync(100);
		}
		// Two seconds of reports, ten a second.
		expect(fake.updates.length).toBeGreaterThanOrEqual(1);
		expect(fake.updates.length).toBeLessThanOrEqual(2);
		await vi.advanceTimersByTimeAsync(s.UPDATE_MS);
		expect(fake.updates.at(-1)?.progress).toBe(50);
		a.release();
		await vi.advanceTimersByTimeAsync(0);
	});

	it('stays through a wait for the network, then hands over to a notice', async () => {
		vi.useFakeTimers({ now: 0 });
		const { q, s, fake, show } = await fresh();
		const a = held();
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: a.run });
		await vi.advanceTimersByTimeAsync(0);
		show(false);
		a.report(0.4);
		a.release('offline');
		await vi.advanceTimersByTimeAsync(0);
		expect(q.offlineQueue.wait).toBe('network');
		expect(s.offlineService.running).toBe(true);
		await vi.advanceTimersByTimeAsync(s.WAIT_KEEP_MS - 1_000);
		expect(fake.stops).toEqual([]);
		await vi.advanceTimersByTimeAsync(1_000);
		expect(fake.stops).toEqual([{ title: 'Waiting for the network', text: 'Open Loxodrome to resume.' }]);
		expect(s.offlineService.running).toBe(false);
		q.stopOfflineQueue();
	});

	it('leaves the wait to the band on screen, posting no notice', async () => {
		vi.useFakeTimers({ now: 0 });
		const { q, s, fake } = await fresh();
		const a = held();
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: a.run });
		await vi.advanceTimersByTimeAsync(0);
		a.report(0.4);
		a.release('offline');
		await vi.advanceTimersByTimeAsync(s.WAIT_KEEP_MS);
		expect(fake.stops).toEqual([undefined]);
		expect(s.offlineService.running).toBe(false);
		q.stopOfflineQueue();
	});

	it('stops a service an earlier page left running, quietly', async () => {
		const { fake } = await fresh(true, true);
		await settle();
		expect(fake.stops).toEqual([undefined]);
		expect(fake.starts).toEqual([]);
	});
});

describe('the shell\'s events', () => {
	it('stand the queue down at the notification\'s Stop all', async () => {
		const { q, s, fake } = await fresh();
		const a = held();
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: a.run });
		q.enqueueDownload(DOC, { sizeBytes: 100, localBytes: 0, run: held().run });
		await settle();
		fake.handlers.stopAll();
		await q.whenDrained();
		expect(q.offlineQueue.busy).toBe(false);
		expect(q.offlineQueue.queue).toEqual([]);
		expect(s.offlineService.running).toBe(false);
	});

	it('rest the queue at Android\'s time limit while the page is hidden, until it shows', async () => {
		const { q, fake, show } = await fresh();
		const log: string[] = [];
		let n = 0;
		q.enqueueDownload(CHART, {
			sizeBytes: 1000,
			localBytes: 0,
			run: (signal, onProgress) => {
				log.push(`run ${++n}`);
				onProgress(0.3);
				return n === 1
					? new Promise((r) => signal.addEventListener('abort', () => r('stopped')))
					: Promise.resolve('done');
			},
		});
		await settle();
		show(false);
		fake.handlers.timeout();
		await settle();
		expect(q.offlineQueue.wait).toBe('timeout');
		expect(q.offlineQueue.queue).toEqual([{ kind: 'chart', id: 'fr500', sizeBytes: 1000, localBytes: 300 }]);
		expect(log).toEqual(['run 1']);
		show(true);
		await q.whenDrained();
		await settle();
		expect(log).toEqual(['run 1', 'run 2']);
		expect(q.offlineQueue.busy).toBe(false);
	});

	it('start the service again on screen at Android\'s time limit, its count starting over in front', async () => {
		const { q, s, fake } = await fresh();
		const a = held();
		q.enqueueDownload(CHART, { sizeBytes: 1000, localBytes: 0, run: a.run });
		await settle();
		fake.handlers.timeout();
		await settle();
		expect(q.offlineQueue.wait).toBeNull();
		expect(q.isRunning(CHART)).toBe(true);
		expect(fake.starts).toHaveLength(2);
		expect(s.offlineService.running).toBe(true);
		expect(fake.wake).toEqual(['acquire', 'release', 'acquire', 'release']);
		a.release();
		await q.whenDrained();
	});

	it('open Offline data at a tap', async () => {
		const { fake } = await fresh();
		fake.handlers.open();
		expect(fake.opened).toBe(1);
	});
});

describe('the run\'s end', () => {
	/** A job that resolves at once with `outcome`. */
	const quick = (outcome: 'done' | 'failed') => () => Promise.resolve(outcome);

	it('says what a run did when the page is hidden, once, and nothing on screen', async () => {
		const { q, fake, show } = await fresh();
		const a = held();
		q.enqueueDownload(CHART, { sizeBytes: 48_000_000, localBytes: 0, run: a.run });
		q.enqueueDownload(DOC, { sizeBytes: 177_000_000, localBytes: 0, run: quick('done') });
		await settle();
		show(false);
		a.release();
		await q.whenDrained();
		await settle();
		expect(fake.stops).toEqual([
			{ title: '2 downloads complete, 225 MB', text: 'fr500, fr-vac', doneChannel: 'Downloads complete' },
		]);
		// The page shows and hides again: the run was said once.
		show(true);
		show(false);
		await settle();
		expect(fake.stops).toHaveLength(1);
		// A run that ends on screen leaves the saying to the band.
		show(true);
		q.enqueueDownload(DOC, { sizeBytes: 100, localBytes: 0, run: quick('done') });
		await q.whenDrained();
		await settle();
		expect(fake.stops.at(-1)).toBeUndefined();
	});

	it('names the failures beside what completed, or alone', async () => {
		const { q, fake, show } = await fresh(false);
		q.enqueueDownload(CHART, { sizeBytes: 1_000_000, localBytes: 0, run: quick('done') });
		q.enqueueDownload(DOC, { sizeBytes: 1_000_000, localBytes: 0, run: quick('failed') });
		await q.whenDrained();
		await settle();
		expect(fake.stops.at(-1)).toMatchObject({ title: '1 download complete, 1 MB', text: 'fr500. Failed: fr-vac.' });
		q.enqueueDownload(DOC, { sizeBytes: 1_000_000, localBytes: 0, run: quick('failed') });
		await q.whenDrained();
		await settle();
		expect(fake.stops.at(-1)).toMatchObject({ title: '1 download failed', text: 'fr-vac' });
		show(true);
	});

	it('asks for notifications at the session\'s first pack, never for the datasets', async () => {
		const { q, fake } = await fresh();
		q.enqueueDownload({ kind: 'data', id: 'datasets' }, { sizeBytes: 100, localBytes: 0, run: quick('done') });
		await q.whenDrained();
		await settle();
		expect(fake.asks).toBe(0);
		q.enqueueDownload(CHART, { sizeBytes: 100, localBytes: 0, run: quick('done') });
		q.enqueueDownload(DOC, { sizeBytes: 100, localBytes: 0, run: quick('done') });
		await q.whenDrained();
		await settle();
		expect(fake.asks).toBe(1);
	});
});
