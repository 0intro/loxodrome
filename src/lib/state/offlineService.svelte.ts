/* The shell's download service (docs/android.md, "The download service"),
 * driven as the queue's observer. A run's first job starts the dataSync
 * foreground service while the page shows, since the system refuses a start
 * from the background. Its notification follows the queue at most once a
 * second, a wait for the network or for Wi-Fi keeps it WAIT_KEEP_MS before
 * it stops with a notice, and the run's end stops it, saying what the run
 * did when the page is hidden (on screen the band says it). While it runs
 * the queue lets the screen sleep. Its Stop all stands the queue down,
 * Android's time limit rests the queue until the page shows, and a tap
 * opens Offline data. The first pack of a session asks for notifications.
 * Installed once by the native boot (native/init.ts). */

import {
	askDownloadNotifications,
	downloadServiceRunning,
	onDownloadEvent,
	startDownloadService,
	stopDownloadService,
	updateDownloadService,
	type DownloadNotice,
	type DownloadWords,
} from '$lib/native/downloads';
import { formatPackBytes } from '$lib/offline/packStore';
import { t } from './i18n.svelte';
import { jobName } from './offlineJobName';
import { openOffline } from './offlineModal.svelte';
import {
	offlineQueue,
	pauseForTimeout,
	queueFigures,
	setKeptAwake,
	setQueueObserver,
	stopOfflineQueue,
} from './offlineQueue.svelte';
import { queueLead, queueLine, queueResumes } from './offlineQueueText';

/** The notification's pace: Android rate-limits a busier one. */
export const UPDATE_MS = 1_000;

/** How long the service stays through a wait for the network or for Wi-Fi,
 *  timed from when bytes last came, so a retry that fails again keeps the
 *  clock running. Android counts a dataSync service's hours against a daily
 *  cap. */
export const WAIT_KEEP_MS = 10 * 60_000;

/** Whether the service runs, for Offline data's band. */
export const offlineService = $state<{ running: boolean }>({ running: false });

let starting = false;
/** A start the system refused, or Android's limit: the next start waits for
 *  the page to show again or the run to end. */
let held = false;
let lastUpdate = 0;
let updateTimer: ReturnType<typeof setTimeout> | null = null;
/** When the queue began to wait, null while bytes come. */
let waitSince: number | null = null;
let waitTimer: ReturnType<typeof setTimeout> | null = null;
let askedNotifications = false;
/** Whether the observer has seen the current run, so its end is said once,
 *  at that end. */
let inRun = false;
let installed = false;

function pageVisible(): boolean {
	return document.visibilityState === 'visible';
}

/** The band's lead and line, the bar its share of the known bytes. */
function words(): DownloadWords {
	const f = queueFigures();
	return {
		title: queueLead(f),
		text: queueResumes() ?? queueLine(f),
		progress: f.fraction === null ? -1 : Math.round(f.fraction * 100),
	};
}

function clearTimers(): void {
	if (updateTimer !== null) {
		clearTimeout(updateTimer);
		updateTimer = null;
	}
	if (waitTimer !== null) {
		clearTimeout(waitTimer);
		waitTimer = null;
	}
}

/** The service went, by the queue's end, a wait, the notification's Stop
 *  all or Android's limit: the screen's wake lock covers the rest. */
function down(): void {
	offlineService.running = false;
	waitSince = null;
	clearTimers();
	setKeptAwake(false);
}

async function stop(notice?: DownloadNotice): Promise<void> {
	if (!offlineService.running) {
		return;
	}
	down();
	await stopDownloadService(notice);
}

async function start(): Promise<void> {
	starting = true;
	const outcome = await startDownloadService({
		...words(),
		stopLabel: t.offline.stopAll,
		channel: t.offline.serviceChannel,
		paused: { title: t.offline.servicePaused, text: t.offline.serviceResume },
	});
	starting = false;
	if (outcome === 'refused') {
		held = true;
		return;
	}
	if (outcome === 'stopped') {
		// The run that started it ended, and its stop took the service down
		// once the card was up: a run begun since starts its own.
		changed();
		return;
	}
	if (!offlineQueue.busy) {
		// The run ended while the start was out.
		await stopDownloadService();
		return;
	}
	offlineService.running = true;
	lastUpdate = Date.now();
	setKeptAwake(true);
	changed();
}

/** At most one update a second, carrying the words at its send. */
function scheduleUpdate(): void {
	if (updateTimer !== null) {
		return;
	}
	updateTimer = setTimeout(
		() => {
			updateTimer = null;
			if (offlineService.running) {
				lastUpdate = Date.now();
				void updateDownloadService(words());
			}
		},
		Math.max(0, lastUpdate + UPDATE_MS - Date.now()),
	);
}

/** A wait for the network or for Wi-Fi keeps the service WAIT_KEEP_MS,
 *  then hands over to a notice that says how to resume. Bytes coming again
 *  (a measured rate) end the wait's clock. */
function armWait(): void {
	const wait = offlineQueue.wait;
	if (wait !== 'network' && wait !== 'metered') {
		if (offlineQueue.rate !== null) {
			waitSince = null;
		}
		return;
	}
	const now = Date.now();
	waitSince ??= now;
	if (now - waitSince >= WAIT_KEEP_MS) {
		// On screen the band says the wait: the notice is for a hidden page.
		void stop(pageVisible() ? undefined : { title: queueLead(queueFigures()), text: t.offline.serviceResume });
		return;
	}
	waitTimer ??= setTimeout(() => {
		waitTimer = null;
		changed();
	}, waitSince + WAIT_KEEP_MS - now);
}

/** What the run did, said once it ends with the page hidden: the jobs it
 *  completed and their size, then any that failed, null when it did
 *  neither (a run stood down). */
export function doneNotice(): DownloadNotice | null {
	const { done, doneBytes, failed } = offlineQueue.drain;
	const names = (refs: typeof done): string => refs.map(jobName).join(', ');
	if (done.length > 0) {
		const text = failed.length > 0 ? `${names(done)}. ${t.offline.doneFailedNames(names(failed))}` : names(done);
		return {
			title: t.offline.outcome({ n: done.length, size: formatPackBytes(doneBytes) }),
			text,
			doneChannel: t.offline.doneChannel,
		};
	}
	if (failed.length > 0) {
		return { title: t.offline.doneFailedTitle(failed.length), text: names(failed), doneChannel: t.offline.doneChannel };
	}
	return null;
}

/** The run ended: the service goes, and with the page hidden a notice
 *  says what the run did. */
function ended(): void {
	held = false;
	const notice = pageVisible() ? null : doneNotice();
	if (!offlineService.running && notice === null) {
		return;
	}
	down();
	void stopDownloadService(notice ?? undefined);
}

/** The queue's observer. */
function changed(): void {
	if (!offlineQueue.busy) {
		if (inRun) {
			inRun = false;
			ended();
		}
		return;
	}
	inRun = true;
	if (!askedNotifications && pageVisible() && offlineQueue.running !== null && offlineQueue.running.kind !== 'data') {
		askedNotifications = true;
		void askDownloadNotifications();
	}
	if (offlineService.running) {
		armWait();
		scheduleUpdate();
		return;
	}
	if (!starting && !held && offlineQueue.wait === null && pageVisible()) {
		void start();
	}
}

function onVisibility(): void {
	if (pageVisible()) {
		held = false;
	}
	changed();
}

export function installOfflineService(): void {
	if (installed) {
		return;
	}
	installed = true;
	setQueueObserver(changed);
	document.addEventListener('visibilitychange', onVisibility);
	// A reload leaves the old page's service up with no queue behind it: a
	// page holds its queue in memory, so a service this one did not start
	// has nothing to keep going.
	void downloadServiceRunning().then((up) => {
		if (up && !starting && !offlineService.running) {
			void stopDownloadService();
		}
	});
	void onDownloadEvent('stopAll', () => {
		// The service has already gone with its notification.
		down();
		stopOfflineQueue();
	});
	void onDownloadEvent('timeout', () => {
		down();
		if (pageVisible()) {
			// In front, Android's count starts over: the run starts the
			// service again.
			changed();
			return;
		}
		held = true;
		pauseForTimeout();
	});
	void onDownloadEvent('open', () => openOffline());
}
