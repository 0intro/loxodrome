/* Held packs that update themselves (docs/offline-maps.md, "Automatic
 * updates"): with the preference on, the packs this device holds whose
 * chart server serves a new edition join the queue on an unmetered
 * network, after the start's editions check, when the page comes back
 * (asking the held editions anew once that check is CHECK_EVERY_MS old), on
 * `online`, and when the phone moves to an unmetered network. Never in
 * flight, never metered (the queue drops an automatic job the moment
 * either holds), and only while the page shows or the download service
 * runs. One the pilot paused, stopped or discarded, or whose update failed,
 * waits for the pilot. The datasets stay the strip's offer. Installed once
 * by the native boot (native/init.ts). */

import { onMeteredChange, connection } from '$lib/net/connection.svelte';
import type { JobRef } from '$lib/offline/downloadQueue';
import { DOC_PACKS } from '$lib/offline/docPacks';
import { BASEMAP_PACKS } from '$lib/offline/basemapPacks';
import { TERRAIN_PACKS } from '$lib/offline/terrainPacks';
import { CHECK_EVERY_MS } from './dataUpdate.svelte';
import { display, setDisplayFlag } from './display.svelte';
import { flightUnderWay } from './navRecording.svelte';
import { downloadBasemapPack, offlineBasemaps } from './offlineBasemaps.svelte';
import { downloadPack, offlineCharts, packableCharts } from './offlineCharts.svelte';
import { downloadDocPack, offlineDocs } from './offlineDocs.svelte';
import { checkPackEditions } from './offlineModal.svelte';
import { downloadTerrainPack, offlineTerrainPacks } from './offlineTerrainPacks.svelte';
import { autoDeclined, isQueued, isRunning, standDownAutoJobs } from './offlineQueue.svelte';
import { offlineService } from './offlineService.svelte';

/** When a check of the held packs' editions was last answered, null until
 *  one is. */
let checkedAt: number | null = null;
/** Whether the start's check was asked: the triggers wait for it. */
let started = false;
/** The check under way, one at a time, and whether a trigger came while
 *  it ran: unanswered, it is asked once more. */
let checking: Promise<void> | null = null;
let askedMeanwhile = false;
let installed = false;

/** Whether an update may start by itself now. */
export function autoUpdateAllowed(): boolean {
	return (
		display.offlineAutoUpdate &&
		!flightUnderWay() &&
		!connection.metered &&
		navigator.onLine &&
		(document.visibilityState === 'visible' || offlineService.running)
	);
}

/** Whether a held pack's new edition is due: held, newer on the server,
 *  its update neither queued nor running, nor left to the pilot (paused,
 *  stopped or discarded by hand, or failed). */
function due(ref: JobRef, p: { status: string; updateAvailable: boolean; error?: string | null } | undefined): boolean {
	return (
		p?.status === 'ready' &&
		p.updateAvailable &&
		!p.error &&
		!isQueued(ref) &&
		!isRunning(ref) &&
		!autoDeclined(ref)
	);
}

/** Queue every held pack's new edition, when allowed. */
export function updateHeldPacks(): void {
	if (!autoUpdateAllowed()) {
		return;
	}
	for (const { id } of packableCharts()) {
		if (due({ kind: 'chart', id }, offlineCharts.packs[id])) {
			downloadPack(id, { auto: true });
		}
	}
	for (const { id } of BASEMAP_PACKS) {
		if (due({ kind: 'basemap', id }, offlineBasemaps.packs[id])) {
			downloadBasemapPack(id, { auto: true });
		}
	}
	for (const { id } of DOC_PACKS) {
		if (due({ kind: 'doc', id }, offlineDocs.packs[id])) {
			downloadDocPack(id, { auto: true });
		}
	}
	for (const { id } of TERRAIN_PACKS) {
		if (due({ kind: 'terrainpack', id }, offlineTerrainPacks.packs[id])) {
			downloadTerrainPack(id, { auto: true });
		}
	}
}

/** Ask the held packs' editions (anew with `again`), then queue what is
 *  due. Only a check a server answered counts as made: one asked offline
 *  or in flight is asked again at the next return to the screen, `online`
 *  or move to an unmetered network. */
function check(again: boolean): Promise<void> {
	if (checking !== null) {
		askedMeanwhile = true;
		return checking;
	}
	checking = (async () => {
		try {
			do {
				askedMeanwhile = false;
				// The packs on the device unread is a check unanswered.
				if (await checkPackEditions(again).catch(() => false)) {
					checkedAt = Date.now();
				}
			} while (askedMeanwhile && checkedAt === null);
			updateHeldPacks();
		} finally {
			checking = null;
		}
	})();
	return checking;
}

/** The start's editions check (native/init.ts), then the updates. */
export function checkThenUpdate(): Promise<void> {
	started = true;
	return check(false);
}

function onVisibility(): void {
	if (document.visibilityState !== 'visible' || !started) {
		return;
	}
	const now = Date.now();
	// Never answered, or six hours old. A clock set back since asks again
	// too, the datasets' rule.
	if (checkedAt === null || now - checkedAt >= CHECK_EVERY_MS || now < checkedAt) {
		void check(checkedAt !== null);
		return;
	}
	// Wi-Fi that came while the page was hidden, with no service to run on.
	updateHeldPacks();
}

/** The network back (`online`, or Wi-Fi after a loss, which can leave the
 *  metered reading as it was): a check never answered is asked again. */
function onNetwork(): void {
	if (started && checkedAt === null) {
		void check(false);
		return;
	}
	updateHeldPacks();
}

/** The preference, set from Offline data: turned on, what is due starts. */
export function setOfflineAutoUpdate(on: boolean): void {
	setDisplayFlag('offlineAutoUpdate', on);
	if (on) {
		updateHeldPacks();
	} else {
		standDownAutoJobs();
	}
}

export function installOfflineAutoUpdate(): void {
	if (installed) {
		return;
	}
	installed = true;
	document.addEventListener('visibilitychange', onVisibility);
	window.addEventListener('online', onNetwork);
	onMeteredChange((metered) => {
		if (!metered) {
			onNetwork();
		}
	});
}
