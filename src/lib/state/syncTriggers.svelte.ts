/* When a pass runs (docs/accounts-sync.md, "When sync runs"): the triggers
 * SyncHost's listeners and effects hand over, kept here so they run under a
 * spec (tests/syncTriggers.client.spec.ts). The engine, which decides what a
 * pass does and whether one may run at all, is state/sync.svelte.ts.
 *
 * Beside the events, a CLOCK: a page in view, signed in, syncs on its own
 * SYNC_POLL_MS after its last pass ended, whatever started that pass, so a
 * tab left open shows what another device sent. It counts from the end of
 * the last pass (`sync.settled`), stops while the page is hidden, and backs
 * off after failures. */

import { untrack } from 'svelte';
import { recordingInAnyTab } from '$lib/sync/recordingLock';
import { account, signedIn } from './account.svelte';
import { aircraftState } from './aircraft.svelte';
import { flightLibrary } from './flightLibrary.svelte';
import { flightPrep } from './flightPrep.svelte';
import { planCatalog } from './planCatalog.svelte';
import { whenRoutesRestored } from './routePersist';
import { checkSharedExpiry, sync, syncNow, syncRefusal } from './sync.svelte';

/** How long a change of the synced stores waits for the next one before
 *  its pass: a burst of edits makes one pass. */
export const STORE_DEBOUNCE_MS = 3000;
/** A page in view syncs this long after its last pass ended. */
export const SYNC_POLL_MS = 2 * 60_000;
/** Each failed pass in a row doubles the clock's wait, up to this. */
export const SYNC_POLL_MAX_MS = 30 * 60_000;
/** The window brought to the front syncs when no pass ended within this. */
export const FOCUS_SPACING_MS = 30_000;

export interface SyncTriggers {
	/** The first pass, sequenced BEHIND the workspace restore, so the
	 *  rescue deposit is in the catalog before adoption enumerates it. */
	mount(): void;
	/** The page came back into view. */
	visible(): void;
	/** The page left the screen: a change still waiting for its pass goes
	 *  now, since a phone put in a pocket may not wake to send it. */
	hidden(): void;
	/** The window came to the front: a window that another one only
	 *  covered stayed visible all along, so `visible` never fired. */
	focused(): void;
	/** The page is going away: a best-effort flush, the next trigger
	 *  catching whatever a closing page cut off. */
	pageHide(): void;
	/** The store watch, SyncHost's effect's body. */
	stores(): void;
	/** The clock, SyncHost's other effect's body. */
	clock(): void;
	/** Clear the pending timers. */
	stop(): void;
}

function inView(): boolean {
	return document.visibilityState === 'visible';
}

export function createSyncTriggers(): SyncTriggers {
	let debounce: ReturnType<typeof setTimeout> | null = null;
	let timer: ReturnType<typeof setTimeout> | null = null;
	/** The last settle the clock counted, and the failed passes before it. */
	let seen: { atMs: number; ok: boolean } | null = null;
	let failures = 0;
	/** A return or a focus waiting on the shared cap's check: the other of
	 *  the two, firing meanwhile, adds no second pass. */
	let starting = false;
	/** The last filing of a flight recorded here the store watch has seen. */
	let filed = untrack(() => flightLibrary.archivedMs);

	function disarm(): void {
		if (timer !== null) {
			clearTimeout(timer);
			timer = null;
		}
	}

	function arm(atMs: number): void {
		disarm();
		timer = setTimeout(() => {
			timer = null;
			void tick();
		}, Math.max(0, atMs - Date.now()));
	}

	/** Ask the engine for a pass. One it refuses before beginning, for a
	 *  recording or an import, is asked again a period on. The other
	 *  refusals end with a sign-in, a restore or the page, whose own pass
	 *  re-arms the clock. */
	function start(): void {
		void syncNow();
		if (!sync.syncing) {
			const refusal = syncRefusal();
			if (refusal === 'recording' || refusal === 'import') {
				arm(Date.now() + SYNC_POLL_MS);
			}
		}
	}

	/** The clock's due time: never the shared cap's check, which can wipe
	 *  the session and leave the page under the pilot's hands. */
	async function tick(): Promise<void> {
		if (!inView()) {
			return; // an overdue timer of a frozen page: the return passes
		}
		if (await recordingInAnyTab()) {
			arm(Date.now() + SYNC_POLL_MS);
			return;
		}
		start();
	}

	/** Behind the shared cap's check, as a return to the page has it: a
	 *  return and a focus arriving together make one pass. */
	function startChecked(): void {
		if (starting) {
			return;
		}
		starting = true;
		void checkSharedExpiry().then(() => {
			starting = false;
			start();
		});
	}

	return {
		mount() {
			void whenRoutesRestored().then(async () => {
				await checkSharedExpiry();
				await syncNow();
			});
		},
		visible() {
			startChecked();
		},
		hidden() {
			disarm();
			if (debounce !== null) {
				clearTimeout(debounce);
				debounce = null;
				void syncNow();
			}
		},
		focused() {
			if (!inView() || sync.syncing || (seen !== null && Date.now() - seen.atMs < FOCUS_SPACING_MS)) {
				return;
			}
			startChecked();
		},
		pageHide() {
			void syncNow();
		},
		// The reads are DEEP enough that an in-place edit fires too: a remark
		// or stamp edit replaces a row at an unchanged count, a plane edit
		// swaps one value under an unchanged key set (copy-on-write), and
		// length-only reads would sleep through all of them.
		stores() {
			if (!signedIn()) {
				return;
			}
			void account.email;
			for (const r of flightLibrary.rows) {
				void r.savedAtMs;
				void r.remarks;
				void r.aircraftKey;
				void r.declared;
			}
			for (const r of planCatalog.rows) {
				void r.savedAtMs;
			}
			for (const key of Object.keys(aircraftState.user)) {
				void aircraftState.user[key];
			}
			for (const key of Object.keys(aircraftState.tankedFuel)) {
				void aircraftState.tankedFuel[key];
			}
			void flightPrep.dossier.pilot.name;
			void flightPrep.dossier.pilot.sepValidUntil;
			void flightPrep.dossier.pilot.medicalValidUntil;
			void flightPrep.dossier.pilot.mepValidUntil;
			// A flight recorded here, just filed, goes at once: a phone put away
			// after Stop may not live through the wait.
			const archived = flightLibrary.archivedMs;
			const now = archived !== filed;
			filed = archived;
			if (debounce !== null) {
				clearTimeout(debounce);
			}
			debounce = setTimeout(
				() => {
					debounce = null;
					void syncNow();
				},
				now ? 0 : STORE_DEBOUNCE_MS,
			);
		},
		// Reads the pass's end, whether one runs and whether the device may
		// sync, and nothing that follows the flight: the refusals are asked
		// in the timer's callback, outside the effect.
		clock() {
			const settled = sync.settled;
			const busy = sync.syncing;
			const on = signedIn() && !account.authExpired && account.status !== 'pending_delete';
			untrack(() => {
				if (settled !== seen) {
					seen = settled;
					failures = settled === null || settled.ok ? 0 : failures + 1;
				}
				disarm();
				if (seen === null || busy || !on || !inView()) {
					return;
				}
				arm(seen.atMs + Math.min(SYNC_POLL_MS * 2 ** failures, SYNC_POLL_MAX_MS));
			});
		},
		stop() {
			if (debounce !== null) {
				clearTimeout(debounce);
				debounce = null;
			}
			disarm();
		},
	};
}
