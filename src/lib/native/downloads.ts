/* The downloads' native half (docs/android.md, "The download service"): the
 * dataSync foreground service that keeps the queue's streams going with the
 * screen off (DownloadService.java), its notification, and the network's
 * metered reading (DownloadPlugin.java).
 *
 * On the web every call returns at once. The dynamic import keeps
 * @capacitor/* out of the web bundle (platform.ts), and the handle is PARKED
 * in the module: a plugin handle is a Proxy that answers every property, so
 * resolving a promise with one turns the await machinery's `.then` probe
 * into a plugin call that rejects (the native/openFile.ts trap). */

import { isNativeApp } from './platform';

/** The notification's words, JS-localized: the app's words live in the web
 *  catalogs. */
export interface DownloadWords {
	title: string;
	text: string;
	/** 0 to 100, or -1 to hide the bar. */
	progress: number;
}

export interface DownloadStart extends DownloadWords {
	stopLabel: string;
	/** The channel's name, which Android's settings list. */
	channel: string;
	/** What the shell posts by itself when the page dies under the queue. */
	paused: { title: string; text: string };
}

/** What the shell posts in the service's place. */
export interface DownloadNotice {
	title: string;
	text: string;
	/** The run's end, posted on a channel of its own of this name, which
	 *  alerts. */
	doneChannel?: string | undefined;
}

export type DownloadEvent = 'stopAll' | 'timeout' | 'open';

interface ListenerHandle {
	remove(): Promise<void>;
}

interface NativeDownloads {
	start(opts: DownloadStart): Promise<{ up?: boolean } | undefined>;
	update(words: DownloadWords): Promise<void>;
	stop(opts: { notice?: DownloadNotice | undefined }): Promise<void>;
	running(): Promise<{ running?: boolean }>;
	metered(): Promise<{ metered?: boolean }>;
	askNotifications(): Promise<void>;
	addListener(event: DownloadEvent, fn: () => void): Promise<ListenerHandle>;
	addListener(event: 'network', fn: (e: { metered?: boolean }) => void): Promise<ListenerHandle>;
}

let downloads: NativeDownloads | null = null;

async function ensurePlugin(): Promise<void> {
	if (!downloads) {
		const { registerPlugin } = await import('@capacitor/core');
		downloads = registerPlugin<NativeDownloads>('Downloads');
	}
}

/** How a start ended: its notification up, taken down again by a stop
 *  asked while it started, or refused. The system refuses a start while the
 *  app is in the background (Android 12+), and the foreground itself
 *  without the dataSync permission or past Android 15's time limit. */
export type DownloadStartOutcome = 'up' | 'stopped' | 'refused';

/** Start the service. */
export async function startDownloadService(opts: DownloadStart): Promise<DownloadStartOutcome> {
	if (!isNativeApp()) {
		return 'refused';
	}
	try {
		await ensurePlugin();
		if (downloads === null) {
			return 'refused';
		}
		const r = await downloads.start(opts);
		return r?.up === false ? 'stopped' : 'up';
	} catch {
		return 'refused';
	}
}

/** Say the queue's progress in the running service's notification. */
export async function updateDownloadService(words: DownloadWords): Promise<void> {
	if (!isNativeApp()) {
		return;
	}
	try {
		await ensurePlugin();
		await downloads?.update(words);
	} catch {
		/* a shell from before the plugin */
	}
}

/** Whether a service runs, which a page that just loaded did not start: a
 *  reload leaves the old page's behind. False off the shell. */
export async function downloadServiceRunning(): Promise<boolean> {
	if (!isNativeApp()) {
		return false;
	}
	try {
		await ensurePlugin();
		return (await downloads?.running())?.running === true;
	} catch {
		return false;
	}
}

/** Stop the service, posting `notice` in its place when one is given. */
export async function stopDownloadService(notice?: DownloadNotice): Promise<void> {
	if (!isNativeApp()) {
		return;
	}
	try {
		await ensurePlugin();
		await downloads?.stop({ notice });
	} catch {
		/* a shell from before the plugin */
	}
}

/** Ask for notifications (the system's question from Android 13). The
 *  downloads run on whatever the answer, a refusal hiding the cards alone. */
export async function askDownloadNotifications(): Promise<void> {
	if (!isNativeApp()) {
		return;
	}
	try {
		await ensurePlugin();
		await downloads?.askNotifications();
	} catch {
		/* a shell from before the plugin */
	}
}

/** Call `fn` on each of the shell's `event`. */
export async function onDownloadEvent(event: DownloadEvent, fn: () => void): Promise<void> {
	if (!isNativeApp()) {
		return;
	}
	try {
		await ensurePlugin();
		await downloads?.addListener(event, fn);
	} catch {
		/* a shell from before the plugin */
	}
}

/** Read whether the default network is metered, then call `fn` with it and
 *  with each change. A phone hotspot reads as metered, as Android's
 *  NOT_METERED capability says. */
export async function watchNativeMetered(fn: (metered: boolean) => void): Promise<void> {
	if (!isNativeApp()) {
		return;
	}
	try {
		await ensurePlugin();
		await downloads?.addListener('network', (e) => {
			if (typeof e.metered === 'boolean') {
				fn(e.metered);
			}
		});
		const now = await downloads?.metered();
		if (typeof now?.metered === 'boolean') {
			fn(now.metered);
		}
	} catch {
		/* a shell from before the plugin */
	}
}
