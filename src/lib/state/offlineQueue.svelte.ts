/* The one offline download queue's runner (docs/offline-maps.md, "The
 * download queue"): the $state the rows read, the ONE drain, the ONE abort
 * and the ONE wake lock.
 *
 * It knows nothing about charts, documents or terrain: a job carries the
 * closure that runs it, which is what keeps the imports strictly one way
 * (the job modules -> here -> offline/downloadQueue.ts -> nothing) and
 * what makes a job's payload resolve when it RUNS rather than when it is
 * queued. It replaces three separate ad-hoc mutexes whose rule was
 * one-directional, whose flags were read a full three awaits before they
 * were written, and whose refusal was a silent `return`.
 *
 * Errors are the owning module's business: this file renders nothing and
 * stores no codes.
 */

import {
	enqueue,
	enqueueFirst,
	jobKey,
	queuePosition,
	queuedBytes,
	removeJob,
	requeueHead,
	sameJob,
	type JobKey,
	type JobKind,
	type JobRef,
	type QueueJob,
} from '$lib/offline/downloadQueue';
import { clearMisses } from '$lib/offline/networkMisses';
import { addSample, rateOf, secondsLeft, type RateSample } from '$lib/offline/transferRate';
import { acquireWakeLock, releaseWakeLock } from '$lib/ui/wakeLock';

/** How a job ended, as the module that ran it read its own failure, since
 *  only it can map an error onto a file on disk:
 *  - 'done': the job did its work,
 *  - 'stopped': its signal aborted, the part kept,
 *  - 'failed': it did not, and the module has said why in its own view,
 *  - 'offline': the network went or the body stalled, the part kept, and the
 *    queue waits for the network to resume it.
 *  A run that resolves with nothing is 'done' and one that throws 'failed':
 *  the datasets' job reads that way, its own resume beside this one. */
export type JobOutcome = 'done' | 'stopped' | 'failed' | 'offline';

/** What a module hands the queue. Its progress may carry the job's whole
 *  size in bytes once its transfer knows it: a job queued before its size
 *  was asked takes it then. */
export type JobRun = (
	signal: AbortSignal,
	onProgress: (fraction: number, totalBytes?: number | null) => void,
) => Promise<JobOutcome | void>;

/** What a resting queue waits for before it runs again: the network,
 *  Wi-Fi (a pack or the terrain held off mobile data, the policy's
 *  `meteredHold`), or the page back on screen (Android's time limit stopped
 *  the shell's download service, `pauseForTimeout`). */
export type QueueWait = 'network' | 'metered' | 'timeout';

/** The first wait before asking the network again, doubled at each miss to
 *  RETRY_MAX_MS. `online` and a return to the screen ask at once. */
export const RETRY_FIRST_MS = 15_000;
export const RETRY_MAX_MS = 300_000;

/** One holder tag for the WHOLE drain. ui/wakeLock.ts refcounts by tag, so
 *  acquiring twice and releasing once would silently strand the lock; the
 *  `draining` latch below is what guarantees the pair stays balanced. */
const WAKE_TAG = 'offline-queue';

export const offlineQueue = $state<{
	/** Jobs waiting, head first. The RUNNING job is NOT in here. */
	queue: QueueJob[];
	/** What the drain is running, null when idle. */
	running: JobRef | null;
	/** 0..1 for the running job. A mirror: each module writes its own richer
	 *  progress (bytes, tile counts) into its own view from the same
	 *  callback. One fraction is all a queue-level line can honestly show,
	 *  the three kinds not measuring the same thing. */
	progress: number;
	/** True from the first enqueue until the queue is empty again, a wait
	 *  included. For the UI only: the re-entrancy guard is `draining`, which
	 *  is not reactive. */
	busy: boolean;
	/** What the queue waits for, its head the job that was interrupted;
	 *  null while it runs or is empty. */
	wait: QueueWait | null;
	/** The running job's size, null when not known: its bytes are the
	 *  progress times this. */
	runningSize: number | null;
	/** Bytes per second the running job is taking, null until measured and
	 *  once it stalls (offline/transferRate.ts). */
	rate: number | null;
	/** What this run of downloads has settled, from the first job asked of
	 *  an idle queue until it is idle again, waits included: how many jobs,
	 *  the ones that completed and their bytes, and the ones that failed. */
	drain: { settled: number; done: JobRef[]; doneBytes: number; failed: JobRef[] };
}>({
	queue: [],
	running: null,
	progress: 0,
	busy: false,
	wait: null,
	runningSize: null,
	rate: null,
	drain: { settled: 0, done: [], doneBytes: 0, failed: [] },
});

/** The running job's rate samples, and the clock that reads them again
 *  while no byte comes, so a stall loses its figure. */
let samples: RateSample[] = [];
let rateTimer: ReturnType<typeof setInterval> | null = null;

// eslint-disable-next-line svelte/prefer-svelte-reactivity -- run closures, never rendered
const runs = new Map<JobKey, JobRun>();

/* The re-entrancy guard, in two parts on purpose. `draining` is the
 * SYNCHRONOUS latch: it is set between the test and any call, in the same
 * tick, which is exactly what the three flags this replaces could not do
 * (each was read, then written one to three awaits later). `drain` is only
 * the join handle haltDownloads() awaits. */
let draining = false;
let drain: Promise<void> | null = null;
let running: AbortController | null = null;
let stopped = false;

/* The wait's machinery: one timer and two listeners, held only while the
 * queue waits, and the delay the next miss doubles. */
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelay = RETRY_FIRST_MS;
let listening = false;

/** Whether the queue may resume now. The shell's boot installs the flight
 *  rule (main.ts, state/offlineNetwork.svelte.ts). The queue
 *  itself stays blind to what a flight is, and with no gate it resumes
 *  whenever it is asked to. */
let gate: () => boolean = () => true;

export function setQueueGate(g: () => boolean): void {
	gate = g;
}

/** A job as the mobile-data rule reads it: an automatic update's never
 *  runs on mobile data. */
export type HeldJob = JobRef & { auto?: boolean | undefined };

/** Whether this pack or terrain job must wait for Wi-Fi. The boot installs
 *  the mobile-data rule (state/offlineNetwork.svelte.ts). The datasets' job
 *  never waits for it. */
let meteredHold: (job: HeldJob) => boolean = () => false;

export function setMeteredHold(h: (job: HeldJob) => boolean): void {
	meteredHold = h;
}

/** The jobs the pilot allowed on mobile data, this run alone: each yes
 *  names its jobs, and the run's end forgets them. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- read by the drain and the hold, never rendered
const consented = new Set<JobKey>();

export function meteredConsented(ref: JobRef): boolean {
	return consented.has(jobKey(ref));
}

/** The automatic updates the pilot paused, stopped or discarded this
 *  session: not asked again until the pilot asks for them. */
// eslint-disable-next-line svelte/prefer-svelte-reactivity -- read when the updates are asked, never rendered
const declined = new Set<JobKey>();

export function autoDeclined(ref: JobRef): boolean {
	return declined.has(jobKey(ref));
}

/** Leave this pack's new edition to the pilot for the session: what the
 *  surface's Discard says of an update's part. */
export function declineAuto(ref: JobRef): void {
	declined.add(jobKey(ref));
}

/** The running job's queue entry, its flag read where the state's
 *  `running` names the job alone. */
let runningJob: QueueJob | null = null;

/** Told after each step a notification would show: a job's start and its
 *  bytes, a wait, the run's end. The shell's download service
 *  listens (state/offlineService.svelte.ts) and reads the state itself, so
 *  the queue stays blind to it. */
let observer: (() => void) | null = null;

export function setQueueObserver(o: (() => void) | null): void {
	observer = o;
}

function changed(): void {
	try {
		observer?.();
	} catch {
		/* An observer that throws must not stop the downloads it watches. */
	}
}

/** Whether something outside the page keeps the downloads going with the
 *  screen off (the shell's download service). While it does, the drain lets
 *  the screen sleep. */
let keptAwake = false;

export function setKeptAwake(on: boolean): void {
	if (keptAwake === on) {
		return;
	}
	keptAwake = on;
	if (!draining) {
		return;
	}
	if (on) {
		releaseWakeLock(WAKE_TAG);
	} else {
		acquireWakeLock(WAKE_TAG);
	}
}

/** Android's time limit stopped the download service while the page was
 *  hidden: the next pack or terrain job waits for the screen. */
let restUntilVisible = false;

function pageVisible(): boolean {
	return typeof document === 'undefined' || document.visibilityState === 'visible';
}

/** Why the drain aborted the running job itself, rather than the pilot. */
let abortedFor: QueueWait | 'auto' | null = null;

/** The phone left Wi-Fi, or mobile data stopped being allowed: the running
 *  pack or terrain job, unless the pilot allowed it, stops, its part kept,
 *  goes back to the head, and the queue waits for Wi-Fi or the pilot's yes.
 *  The datasets' job runs on. */
export function pauseForMetered(): void {
	const job = runningJob;
	if (job !== null && job.kind !== 'data' && running !== null && !running.signal.aborted && meteredHold(job)) {
		abortedFor = 'metered';
		running.abort();
	}
}

/** Android's time limit stopped the download service with the page hidden:
 *  the running pack or terrain job stops, its part kept, goes back to the
 *  head, and the queue rests until the page shows again. The datasets' job
 *  runs on. */
export function pauseForTimeout(): void {
	if (!offlineQueue.busy) {
		// No run to rest: a service a reloaded page left behind timed out.
		return;
	}
	restUntilVisible = true;
	const job = offlineQueue.running;
	if (job !== null && job.kind !== 'data' && running !== null && !running.signal.aborted) {
		abortedFor = 'timeout';
		running.abort();
	}
}

/** The pilot's yes to mobile data, for this run: for the jobs a press asked
 *  for, or with none named for every job the queue holds now (the band's
 *  Continue on mobile data). A job asked for later asks again. A queue that
 *  waited for Wi-Fi goes on with the jobs now allowed: at the press's
 *  enqueue, or at once for Continue. */
export function consentMetered(refs?: readonly JobRef[]): void {
	const named = refs ?? [...offlineQueue.queue, ...(runningJob === null ? [] : [runningJob])].filter((j) => !j.auto);
	for (const r of named) {
		consented.add(jobKey(r));
	}
	if (refs === undefined) {
		resumeByPilot();
	}
}

/** Whether `j` may run now, as the drain judges it: the datasets always, a
 *  pack or the terrain unless the screen's rest (owed while the page stays
 *  hidden) or a hold for Wi-Fi keeps it. */
function runnableNow(j: QueueJob): boolean {
	const resting = restUntilVisible && !pageVisible();
	return j.kind === 'data' || (!resting && !meteredHold(j));
}

/** The pilot's own way out of a wait for Wi-Fi (Continue on mobile data,
 *  the preference turned on): it passes the flight gate, as a press does,
 *  the gate holding back the automatic asks alone. */
export function resumeByPilot(): void {
	if (offlineQueue.wait === 'metered' && offlineQueue.queue.some(runnableNow)) {
		endWait();
		kick();
	}
}

/** Stand the automatic updates down: a flight begins, or the preference is
 *  turned off. A running one stops, its part kept, and the queued ones
 *  leave the queue, for the next unmetered network between flights to ask
 *  again. */
export function standDownAutoJobs(): void {
	dropQueuedAuto();
	if (runningJob?.auto === true && running !== null && !running.signal.aborted) {
		abortedFor = 'auto';
		running.abort();
	}
	settleIdle();
}

function dropQueuedAuto(): void {
	const auto = offlineQueue.queue.filter((j) => j.auto === true);
	if (auto.length === 0) {
		return;
	}
	for (const j of auto) {
		runs.delete(jobKey(j));
		clearMisses(jobKey(j));
	}
	offlineQueue.queue = offlineQueue.queue.filter((j) => j.auto !== true);
	changed();
}

/** Whether this exact job is the one being run right now. */
export function isRunning(ref: JobRef): boolean {
	const r = offlineQueue.running;
	return r !== null && sameJob(r, ref);
}

/** 0-based place among the WAITING jobs, -1 when not waiting (the running
 *  job included: its row shows progress, not a position). */
export function queuedAt(ref: JobRef): number {
	return queuePosition(offlineQueue.queue, jobKey(ref));
}

export function isQueued(ref: JobRef): boolean {
	return queuedAt(ref) >= 0;
}

/** Whether this job heads a queue that waits: the one the network
 *  interrupted, its part kept. */
export function isWaiting(ref: JobRef): boolean {
	return offlineQueue.wait !== null && queuedAt(ref) === 0;
}

/** Bytes still owed, unknown sizes counted separately and never as zero. */
export function pendingBytes(): { known: number; unknown: number } {
	return queuedBytes(offlineQueue.queue);
}

/** How many jobs are outstanding, the running one included. */
export function pendingCount(): number {
	return offlineQueue.queue.length + (offlineQueue.running === null ? 0 : 1);
}

/** Ask for a job. Idempotent by key, and SYNCHRONOUS to its last line: there
 *  is no await anywhere on this path, so no window exists in which a second
 *  tap can act on a stale queue. That is the whole of the TOCTOU fix. A job
 *  asked `first` goes to the queue's head, the running one finishing. */
export function enqueueDownload(
	ref: JobRef,
	job: { sizeBytes: number | null; localBytes: number; run: JobRun; auto?: boolean | undefined },
	opts: { first?: boolean } = {},
): void {
	if (isRunning(ref)) {
		return; // already going; the row shows progress, not a Download button
	}
	const key = jobKey(ref);
	// The pilot's own ask makes the job theirs, and lifts a decline. An
	// automatic one never takes over a job the pilot queued.
	const queued = offlineQueue.queue.find((j) => jobKey(j) === key);
	const auto = job.auto === true && (queued === undefined || queued.auto === true);
	if (!auto) {
		declined.delete(key);
		clearMisses(key);
	}
	runs.set(key, job.run);
	const entry = { kind: ref.kind, id: ref.id, sizeBytes: job.sizeBytes, localBytes: job.localBytes, ...(auto ? { auto } : {}) };
	offlineQueue.queue = opts.first ? enqueueFirst(offlineQueue.queue, entry) : enqueue(offlineQueue.queue, entry);
	if (
		(offlineQueue.wait === 'metered' && (ref.kind === 'data' || !meteredHold(entry))) ||
		(offlineQueue.wait === 'timeout' && ref.kind === 'data')
	) {
		// A job that may run now ends a wait that holds the others: the
		// datasets through a wait for Wi-Fi or the screen, a pack the pilot
		// allowed on mobile data through a wait for Wi-Fi. The drain rests
		// again at the jobs still held.
		endWait();
	}
	changed();
	kick();
}

/** Cancel one job, whichever state it is in. Running: ABORT, which each
 *  module maps onto its own paused state, and the drain then moves to the
 *  NEXT job, since cancelling one download is not cancelling the queue.
 *  Waiting: REMOVE, which touches no I/O and leaves the row as it was. Total
 *  by design: a row's state can change between the paint and the tap, and
 *  this has to be right either way. */
export function cancelDownload(ref: JobRef): void {
	const key = jobKey(ref);
	// Whatever the pilot stops, an automatic update leaves to the pilot for
	// the session, the pilot's own ask lifting it.
	declined.add(key);
	clearMisses(key);
	if (isRunning(ref)) {
		// The pilot's pause wins over the queue's own, whichever came first:
		// the job stays paused rather than resuming on Wi-Fi or the screen.
		abortedFor = null;
		running?.abort();
		return;
	}
	runs.delete(key);
	offlineQueue.queue = removeJob(offlineQueue.queue, key);
	changed();
	settleIdle();
}

/** Stand the whole queue down. The running job is aborted, so its own module
 *  records it as paused and its part survives, and a wait ends with it. */
export function stopOfflineQueue(): void {
	stopped = true;
	for (const j of [...offlineQueue.queue, ...(runningJob === null ? [] : [runningJob])]) {
		declined.add(jobKey(j));
		clearMisses(jobKey(j));
	}
	// The run ends here, its yes to mobile data with it, whether or not
	// the stopped job winds down before the next ask.
	consented.clear();
	offlineQueue.queue = [];
	runs.clear();
	running?.abort();
	settleIdle();
}

/** A queue emptied while no drain runs (a wait's last job removed, Stop all
 *  during a wait) is idle at once: no drain's exit is coming to say so. */
function settleIdle(): void {
	if (offlineQueue.queue.length > 0) {
		return;
	}
	endWait();
	if (!draining) {
		goIdle();
	}
}

/** The queue holds nothing more: its run ends, and the yes to mobile data
 *  with it. */
function goIdle(): void {
	offlineQueue.busy = false;
	consented.clear();
	restUntilVisible = false;
	retryDelay = RETRY_FIRST_MS;
	changed();
}

/** Ask again: what `online`, a return to the screen, a change of network
 *  and the timer do while the queue waits. The gate refusing (a flight under
 *  way) drops the automatic updates and leaves the rest waiting, and the
 *  timer asks again: the event that came in flight comes no second time
 *  once the flight is over. */
export function resumeQueue(): void {
	if (offlineQueue.wait === null) {
		return;
	}
	if (offlineQueue.wait === 'timeout' && !pageVisible()) {
		return;
	}
	if (offlineQueue.wait === 'metered' && !offlineQueue.queue.some(runnableNow)) {
		// Still nothing it may run: the wait stands, and no moment without it
		// starts the download service for nothing.
		return;
	}
	if (!gate()) {
		// In flight: an automatic update leaves at once, and the timer asks
		// again for the rest once the flight is over.
		dropQueuedAuto();
		if (offlineQueue.queue.length === 0) {
			settleIdle();
			return;
		}
		scheduleRetry();
		return;
	}
	if (offlineQueue.wait === 'timeout') {
		restUntilVisible = false;
	}
	endWait();
	kick();
}

/** Rest the queue. A wait for the network asks again by itself, a wait for
 *  the screen ends when the page shows, and a wait for Wi-Fi is ended by
 *  the connection's change or the pilot's yes. Each also asks again on
 *  `online` and a return to the screen, and the drain rests again at a
 *  hold that still stands: Wi-Fi back after airplane mode can come with no
 *  change of the metered reading. */
function startWait(kind: QueueWait): void {
	offlineQueue.wait = kind;
	changed();
	if (!listening && typeof window !== 'undefined') {
		window.addEventListener('online', resumeQueue);
		document.addEventListener('visibilitychange', onVisible);
		listening = true;
	}
	if (kind === 'network') {
		scheduleRetry();
	}
}

function endWait(): void {
	if (offlineQueue.wait !== null) {
		offlineQueue.wait = null;
		changed();
	}
	if (retryTimer !== null) {
		clearTimeout(retryTimer);
		retryTimer = null;
	}
	if (listening) {
		window.removeEventListener('online', resumeQueue);
		document.removeEventListener('visibilitychange', onVisible);
		listening = false;
	}
}

function scheduleRetry(): void {
	if (retryTimer !== null) {
		clearTimeout(retryTimer);
	}
	retryTimer = setTimeout(() => {
		retryTimer = null;
		resumeQueue();
	}, retryDelay);
	retryDelay = Math.min(RETRY_MAX_MS, retryDelay * 2);
}

function onVisible(): void {
	if (document.visibilityState === 'visible') {
		resumeQueue();
	}
}

/** Stand down and JOIN the drain. For the tests, and for any future caller
 *  that erases what a job is writing into. */
export async function haltDownloads(): Promise<void> {
	stopOfflineQueue();
	await whenDrained();
}

function kick(): void {
	if (draining || offlineQueue.queue.length === 0 || offlineQueue.wait !== null) {
		return;
	}
	draining = true; // set BEFORE any call: no await stands between the test
	stopped = false; //  and this line, so two drains are unreachable
	if (!offlineQueue.busy) {
		offlineQueue.drain = { settled: 0, done: [], doneBytes: 0, failed: [] };
	}
	offlineQueue.busy = true;
	drain = runDrain().finally(() => {
		draining = false;
		drain = null;
		/* A job enqueued in the WINDOW between the loop leaving and this
		 * callback would otherwise sit in the queue forever: that enqueue saw
		 * the latch still set and declined to start a drain, while the drain
		 * it was counting on had already gone. Not reachable from a click,
		 * which is a whole macrotask late, but it is one promise
		 * continuation away, so close it here rather than rely on every
		 * future caller arriving late enough. */
		if (offlineQueue.queue.length > 0 && offlineQueue.wait === null) {
			kick();
			return;
		}
		// A queue that waits keeps its jobs, and the surface its progress.
		if (offlineQueue.queue.length === 0) {
			goIdle();
		}
	});
}

async function runDrain(): Promise<void> {
	/* ONE lock for the WHOLE drain, not one per job. The pilot puts the
	 * phone down at "3 downloads, 4.1 GB": a lock taken and dropped between
	 * jobs opens a doze window exactly where the next stream is opening,
	 * which is the stall docs/offline-maps.md measured on the Redmi. The
	 * wake lock's own visibilitychange re-acquire then covers the whole
	 * drain rather than one job, holders staying non-empty throughout. */
	if (!keptAwake) {
		acquireWakeLock(WAKE_TAG);
	}
	try {
		for (;;) {
			if (stopped) {
				return;
			}
			if (restUntilVisible && pageVisible()) {
				// The page came back while the datasets ran, or the queue
				// waited for the network: no rest is owed any more.
				restUntilVisible = false;
			}
			// An automatic update runs on Wi-Fi between flights or leaves the
			// queue, its part kept: the next unmetered network asks it again.
			const unwanted = offlineQueue.queue.filter((j) => j.auto === true && (restUntilVisible || meteredHold(j) || !gate()));
			if (unwanted.length > 0) {
				for (const j of unwanted) {
					runs.delete(jobKey(j));
				}
				offlineQueue.queue = offlineQueue.queue.filter((j) => !unwanted.includes(j));
				changed();
			}
			// The first job that may run now, in the queue's order. One the
			// pilot allowed on mobile data runs past a held one.
			const job = offlineQueue.queue.find(runnableNow);
			if (job === undefined) {
				if (offlineQueue.queue.length > 0) {
					startWait(restUntilVisible ? 'timeout' : 'metered');
				}
				return;
			}
			const key = jobKey(job);
			offlineQueue.queue = removeJob(offlineQueue.queue, key);
			const run = runs.get(key);
			runs.delete(key);
			if (run === undefined) {
				continue; // removed under us; nothing to do
			}
			const controller = new AbortController();
			running = controller;
			runningJob = job;
			abortedFor = null;
			let size = job.sizeBytes;
			offlineQueue.running = { kind: job.kind, id: job.id };
			offlineQueue.runningSize = size;
			offlineQueue.progress = size && size > 0 ? Math.min(1, job.localBytes / size) : 0;
			const kept = offlineQueue.progress;
			let reported = false;
			startRate();
			changed();
			let outcome: JobOutcome = 'failed';
			try {
				outcome =
					(await run(controller.signal, (f, total) => {
						reported = true;
						if (total && total > 0 && total !== size) {
							size = total;
							offlineQueue.runningSize = total;
						}
						offlineQueue.progress = f;
						if (size && size > 0) {
							samples = addSample(samples, Date.now(), f * size);
							offlineQueue.rate = rateOf(samples, Date.now());
						}
						// New bytes prove the network: the next loss waits the
						// first delay again. A resumed job's first report only
						// restates its part.
						if (f > kept) {
							retryDelay = RETRY_FIRST_MS;
						}
						changed();
					})) ?? 'done';
			} catch {
				/* A job that fails, or is cancelled, must not stall the ones
				 * behind it: the module has already written its own view, and
				 * the pilot's other two packs are still wanted. The drain must
				 * NEVER reject: haltDownloads awaits it from inside a stop.
				 * A run that throws once its signal aborted (the datasets')
				 * was stopped, not failed. */
				outcome = controller.signal.aborted ? 'stopped' : 'failed';
			} finally {
				running = null;
				runningJob = null;
				offlineQueue.running = null;
				offlineQueue.runningSize = null;
				stopRate();
			}
			const fraction = offlineQueue.progress;
			offlineQueue.progress = 0;
			if (outcome === 'offline' && controller.signal.aborted) {
				// Stopped as the network went: the stop decides, the pilot's a
				// pause, the queue's own one of its holds.
				outcome = 'stopped';
			}
			const interrupted = (outcome === 'offline' || (outcome === 'stopped' && abortedFor !== null)) && !stopped;
			if (!interrupted) {
				const ref = { kind: job.kind, id: job.id };
				const d = offlineQueue.drain;
				offlineQueue.drain = {
					settled: d.settled + 1,
					done: outcome === 'done' ? [...d.done, ref] : d.done,
					doneBytes: d.doneBytes + (outcome === 'done' ? (size ?? 0) : 0),
					failed: outcome === 'failed' ? [...d.failed, ref] : d.failed,
				};
			}
			if (interrupted && job.auto === true && (outcome === 'stopped' || !gate())) {
				// An automatic update off Wi-Fi, past the time limit, stood down
				// or cut off in flight leaves the queue, its part kept, for the
				// next unmetered network between flights to ask.
				clearMisses(key);
				continue;
			}
			if (interrupted) {
				/* The network went, the phone left Wi-Fi, or Android's time
				 * limit stopped the service: the job goes back to the head with
				 * its run and what it holds. A plain failure would drop it, and
				 * the pilot would find it stopped at the aerodrome. The
				 * network's loss rests the queue here, the other two at the
				 * holds above. */
				runs.set(key, run);
				// What the run said it holds, once it said anything: a run that
				// restarted onto a new edition holds less than the part it
				// started from.
				const held = size && size > 0 ? Math.round(size * fraction) : 0;
				offlineQueue.queue = requeueHead(offlineQueue.queue, {
					...job,
					sizeBytes: size,
					localBytes: reported ? held : job.localBytes,
				});
				if (outcome === 'offline') {
					startWait('network');
					return;
				}
			}
		}
	} finally {
		if (!keptAwake) {
			releaseWakeLock(WAKE_TAG);
		}
		offlineQueue.running = null;
		offlineQueue.runningSize = null;
		offlineQueue.progress = 0;
	}
}

function startRate(): void {
	samples = [];
	offlineQueue.rate = null;
	rateTimer ??= setInterval(() => {
		offlineQueue.rate = rateOf(samples, Date.now());
		changed();
	}, 1_000);
}

function stopRate(): void {
	if (rateTimer !== null) {
		clearInterval(rateTimer);
		rateTimer = null;
	}
	samples = [];
	offlineQueue.rate = null;
}

/** What the whole queue says while it has work: the job it is on and how
 *  many this run holds, the bytes still owed (sizes known, the rest counted
 *  apart), the share of the known bytes done, and the rate and the seconds
 *  left at it. Read in a $derived, it follows the queue. */
export interface QueueFigures {
	/** 1-based: the job running or waiting, and how many this run holds. */
	index: number;
	count: number;
	left: number;
	unknown: number;
	/** 0..1 over the known bytes, null with none known. */
	fraction: number | null;
	rate: number | null;
	seconds: number | null;
}

export function queueFigures(): QueueFigures {
	const { queue, running, runningSize, progress, drain, rate, wait } = offlineQueue;
	const waiting = queuedBytes(queue);
	const runningDone = runningSize !== null ? runningSize * progress : 0;
	const left = waiting.known + (runningSize !== null ? Math.max(0, runningSize - runningDone) : 0);
	const unknown = waiting.unknown + (running !== null && runningSize === null ? 1 : 0);
	// A waiting job's part is done already: it counts beside the settled.
	const kept = queue.reduce((n, j) => n + (j.sizeBytes === null ? 0 : Math.min(j.localBytes, j.sizeBytes)), 0);
	const done = drain.doneBytes + runningDone + kept;
	return {
		index: drain.settled + (running !== null || wait !== null ? 1 : 0),
		count: drain.settled + queue.length + (running !== null ? 1 : 0),
		left,
		unknown,
		fraction: done + left > 0 ? done / (done + left) : null,
		rate,
		seconds: secondsLeft(left, rate),
	};
}

/** Resolves once the queue has gone quiet of its own accord. Unlike
 *  haltDownloads it stops nothing. It LOOPS because a drain can hand over to
 *  a successor (see kick's window note), and a caller asked to wait for
 *  quiet means quiet, not "the first drain ended". Idle resolves at once. */
export async function whenDrained(): Promise<void> {
	while (drain !== null) {
		await drain;
	}
}

export type { JobKind, JobRef };
