/* The download queue's network rules (docs/offline-maps.md, "Mobile
 * data"): a download the network interrupted never resumes in flight, and
 * on mobile data, unless the pilot allows it, the packs and the terrain
 * wait for Wi-Fi or the pilot's yes. Installed once at boot in the Android
 * shell (main.ts), the one platform that downloads. */

import { connection, onMeteredChange, setNativeMetered, watchBrowserConnection } from '$lib/net/connection.svelte';
import { watchNativeMetered } from '$lib/native/downloads';
import { display, setDisplayFlag } from './display.svelte';
import { flightUnderWay } from './navRecording.svelte';
import {
	consentMetered,
	meteredConsented,
	offlineQueue,
	pauseForMetered,
	resumeByPilot,
	resumeQueue,
	setMeteredHold,
	setQueueGate,
	type HeldJob,
} from './offlineQueue.svelte';

/** Whether this pack or the terrain must wait for Wi-Fi: the phone on a
 *  metered network, and the preference off with no yes given for this job
 *  in this run. An automatic update waits for Wi-Fi whatever the pilot
 *  allowed. */
export function meteredHold(job: HeldJob): boolean {
	if (!connection.metered) {
		return false;
	}
	return job.auto === true || (!display.offlineMobileData && !meteredConsented(job));
}

let installed = false;

export function installOfflineNetwork(): void {
	if (installed) {
		return;
	}
	installed = true;
	setQueueGate(() => !flightUnderWay());
	setMeteredHold(meteredHold);
	watchBrowserConnection();
	void watchNativeMetered(setNativeMetered);
	onMeteredChange((metered) => {
		if (metered) {
			pauseForMetered();
		} else if (offlineQueue.wait === 'metered') {
			resumeQueue();
		}
	});
}

/** The preference, set from Offline data (and by Restore defaults):
 *  allowing mobile data lets a queue waiting for Wi-Fi go on at once, and
 *  taking it back stops a pack running on mobile data, its part kept. */
export function setOfflineMobileData(on: boolean): void {
	setDisplayFlag('offlineMobileData', on);
	if (on) {
		resumeByPilot();
	} else {
		pauseForMetered();
	}
}

/** The band's "Continue on mobile data": a yes for every job the queue
 *  holds now. */
export function continueOnMobileData(): void {
	consentMetered();
}
