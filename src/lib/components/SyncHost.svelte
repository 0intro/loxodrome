<script lang="ts">
	/* The sync engine's mount-once host (the PersistHost idiom): the
	 * triggers need rune tracking inside a component effect and the state
	 * modules stay effect-free, so this mount is the engine's one
	 * lifecycle. Renders nothing. When a pass runs is
	 * state/syncTriggers.svelte.ts's, which this host's listeners and
	 * effects hand over to.
	 *
	 * The single-slot setOutingSettledHook is flightLibrary's and sync
	 * NEVER touches it: the store watch sees the archived row land in
	 * flightLibrary.rows and its filing in flightLibrary.archivedMs, and the
	 * engine's own !nav.recording gate is what holds the just-flown trace's
	 * blobs until the archive settle. */

	import { onMount } from 'svelte';
	import { sharedSessionEndedBy } from '$lib/sync/keys';
	import { holdRecordingLock } from '$lib/sync/recordingLock';
	import { followStoredAircraft } from '$lib/state/aircraft.svelte';
	import { followStoredPilot } from '$lib/state/flightPrep.svelte';
	import { followLibrary, relistLibrary } from '$lib/state/libraryFollow';
	import { nav } from '$lib/state/navRecording.svelte';
	import { notamState } from '$lib/state/notam.svelte';
	import { followEndedSession } from '$lib/state/sync.svelte';
	import { createSyncTriggers } from '$lib/state/syncTriggers.svelte';

	const triggers = createSyncTriggers();

	// While a recording runs in this tab it holds the RECORDING lock, which
	// every other tab asks before ending a shared session and a booting tab
	// before sweeping one (sync/recordingLock.ts). An effect on purpose, the
	// one kind the in-flight rules allow: the lock MIRRORS the state, every
	// flip included (the Android boot reconcile's), and does nothing here.
	$effect(() => {
		if (nav.recording) {
			return holdRecordingLock();
		}
	});

	// A shared session another tab ended while a recording held this one:
	// retried on the minute tick, which also beats on a return to the tab
	// (a plain let, so the retry effect wakes on the tick alone).
	let followPending = false;
	$effect(() => {
		void notamState.tick;
		if (followPending && followEndedSession()) {
			followPending = false;
		}
	});

	onMount(() => {
		triggers.mount();
		// The flights and plans another tab writes, listed again here.
		const stopLibrary = followLibrary();
		// The planes, the grades and the pilot block follow another tab's
		// writes (`key` null: any of them may have changed). A frozen or
		// cached page may have missed the events, so a return re-reads.
		const followStores = (key: string | null) => {
			followStoredAircraft(key);
			followStoredPilot(key);
		};
		const onVisible = () => {
			if (document.visibilityState === 'visible') {
				followStores(null);
				void relistLibrary();
				triggers.visible();
			} else {
				triggers.hidden();
			}
		};
		document.addEventListener('visibilitychange', onVisible);
		const onFocus = () => {
			triggers.focused();
		};
		window.addEventListener('focus', onFocus);
		const onPageShow = (e: PageTransitionEvent) => {
			if (e.persisted) {
				followStores(null);
			}
		};
		window.addEventListener('pageshow', onPageShow);
		const onPageHide = () => {
			triggers.pageHide();
		};
		window.addEventListener('pagehide', onPageHide);
		const onStorage = (e: StorageEvent) => {
			if (e.storageArea !== localStorage) {
				return;
			}
			// Another tab ended the shared session (a sign-out, the 12 h cap, a
			// sign-in over it, a boot sweep): every open tab follows it out.
			if (sharedSessionEndedBy(e)) {
				followPending = !followEndedSession();
				return;
			}
			followStores(e.key);
		};
		window.addEventListener('storage', onStorage);
		return () => {
			document.removeEventListener('visibilitychange', onVisible);
			window.removeEventListener('focus', onFocus);
			window.removeEventListener('pageshow', onPageShow);
			window.removeEventListener('pagehide', onPageHide);
			window.removeEventListener('storage', onStorage);
			stopLibrary();
			triggers.stop();
		};
	});

	// The debounced mutation trigger: rune reads over the synced stores (the
	// persist-writer idiom).
	$effect(() => triggers.stores());

	// The clock: a page in view syncs on its own a while after its last pass.
	$effect(() => triggers.clock());
</script>
