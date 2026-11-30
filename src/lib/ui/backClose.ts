/* Dismiss-on-Back for transient surfaces (modals, the detail panel, the
 * positioned menus): each open surface pushes one history entry, and popstate
 * (the Android back gesture, the browser Back button) closes the topmost
 * surface instead of leaving the app. Counter-based rather than
 * entry-identity-based, so out-of-order closes and programmatic swaps
 * (one surface evicting another from its workspace slot) stay balanced. An
 * entry's payload is its mark alone, which the map view's landing reads
 * (below), never which surface the entry serves.
 *
 * The traces that keep the history depth and the open-surface count in step:
 * - UI close (X / Escape / backdrop / map movestart): release() removes the
 *   closer and consumes its entry with a counted history.back().
 * - User Back: the browser has already taken the top surface's entry.
 *   onPop() counts it as given back (prepaid) and calls the top closer, and
 *   the release() from the surface's effect cleanup then consumes the count
 *   instead of calling back(). Nothing is pushed: a push in the popstate
 *   handler comes without a user activation, and Chrome for Android then
 *   marks the app's entries as ones its Back skips until the next tap, so
 *   two Backs closing two stacked surfaces left the app on the second
 *   (measured on the Redmi with KEYCODE_BACK).
 * - User Back that leaves its surface up (the aircraft editor holding its
 *   close behind the leave question): the closer answers true, and onPop()
 *   returns to the surface's own entry with a counted history.forward(),
 *   which pushes nothing either. A question that Back raises stands in the
 *   surface's entry, taking none of its own, for the same reason
 *   (ConfirmDialog's backEntry). A popup's second level is a surface of
 *   its own, its entry above the popup's (HeadOverlay), so its Back is a
 *   plain close: the forward a kept surface waits on loses a second Back
 *   pressed before it lands (measured on the Redmi).
 * - A closer that neither keeps its surface nor closes it by the next task
 *   (a refusal answering nothing, a close still on its way, a throw): its
 *   entry is given back then, the one push left, so the counts hold.
 * - Reload with entries still in history: the stack is empty, those pops are
 *   swallowed, and each Back consumes one stale entry until the app exits
 *   normally.
 * pushState is always called without a URL, so the location (including
 * ?file=) never changes. Each entry therefore keeps the address of its
 * push, which leaveTo rewrites on the way out of a shared session.
 *
 * What does change is the location a traversal lands ON. pushState snapshots
 * the URL of the moment into the new entry and MapView keeps only the CURRENT
 * entry's #map= in step (writeViewHash replaceStates, never pushes), so the
 * entry underneath holds the map view as it was when the surface opened:
 * landing there put that view back, and a pan made under the airport panel
 * was undone by the Back that closed it. So a traversal between two of the
 * app's entries, one of them a surface's, lands on the live view, the map
 * view's newest hash (setLiveHash), written before the hashchange the
 * traversal queued is read. Each entry carries its mark in its state: a
 * surface's, or the base's, the entry a first surface opened over. An address
 * typed in the bar is a fragment navigation, which fires popstate too and
 * makes an entry with no mark: its typed hash, and the view a Back from it
 * returns to, are the whole point. */

const stack: (() => boolean | void)[] = [];
let selfPops = 0; // popstates that our own back() and forward() calls will emit
let listening = false;

/** An entry's mark, kept in its history state: a surface's entry, or the
 *  base a first surface opened over. The address bar's entries have none. */
type Mark = 'surface' | 'base' | null;

function markOf(state: unknown): Mark {
	const nv = typeof state === 'object' && state !== null ? (state as { nv?: unknown }).nv : undefined;
	return nv === true ? 'surface' : nv === 'base' ? 'base' : null;
}

/** This document's mark on the entries it pushes: a document restored over
 *  a surface's entry (a reload, a tab Chrome discarded) stands on an entry
 *  marked by the one before, whose entries below are another document's. */
const DOC = Math.random().toString(36).slice(2, 10);

/** Whether an entry is a surface's that THIS document pushed. */
function ownEntry(state: unknown): boolean {
	return markOf(state) === 'surface' && (state as { d?: unknown }).d === DOC;
}

/** The mark of the entry the session stands on, as of the last push or
 *  popstate. */
let here: Mark = null;

/** The map view's newest hash (MapView, NotamMapView). */
let liveHash: (() => string) | null = null;

/** Register where the live view comes from, null when it goes. */
export function setLiveHash(hash: (() => string) | null): void {
	liveHash = hash;
}

/** Put the live view in the entry a traversal landed on. replaceState fires
 *  no event of its own, and the hashchange the traversal queued reads the
 *  location when it runs: the map finds its own view there. */
function land(): void {
	const hash = liveHash?.() ?? '';
	if (hash !== '' && hash !== location.hash) {
		history.replaceState(history.state, '', location.pathname + location.search + hash);
	}
}

function push(): void {
	if (leaving !== null) {
		return; // the page is on its way out (leaveTo)
	}
	if (navigator.userActivation?.hasBeenActive === false || flushing) {
		unpushed++;
		awaitPress();
		return;
	}
	pushNow();
}

function pushNow(): void {
	if (markOf(history.state) === null) {
		markBase();
	}
	history.pushState({ nv: true, d: DOC }, '');
	here = 'surface';
	spent++;
}

/* Before the document's first press a push carries no activation at all,
 * and Chrome for Android's next Back skips the app's entries: the page a
 * ?account= link opened at boot closed with the app on the first Back. So a
 * surface opened before that press (a deep link, a file opened at boot, the
 * app restored by Android) holds no entry yet: a press pushes it, a release
 * before then gives back the push it never made, and a Back before then
 * leaves the app, as a page holding no entry does.
 *
 * The press allows ONE entry, and that one is spent here, at its click or
 * keydown, ahead of the handlers that answer it: a surface the same press
 * opens holds no entry of its own (`flushing`, until the press's task
 * ends) and waits for a later press, and a late open for it pushes none
 * (activationKept). A second surface opened before any press holds none
 * either. Only a trusted click or a keydown other than Escape counts, and
 * only while it holds the transient activation: a script's click (a
 * download's anchor) holds none, and a press inside a frame activates this
 * document with no event here. With no navigator.userActivation, pushes go
 * at once. */
let unpushed = 0;
let awaiting = false;
/** A press has just pushed a waiting entry: until its task ends, a surface
 *  it opens takes none. */
let flushing = false;
const PRESSES = ['click', 'keydown'] as const;

function awaitPress(): void {
	if (awaiting) {
		return;
	}
	awaiting = true;
	const press = (e: Event): void => {
		if (!e.isTrusted || (e.type === 'keydown' && (e as KeyboardEvent).key === 'Escape') || !navigator.userActivation.isActive) {
			return;
		}
		for (const type of PRESSES) {
			window.removeEventListener(type, press, true);
		}
		awaiting = false;
		if (unpushed === 0) {
			return;
		}
		unpushed--;
		pushNow();
		flushing = true;
		setTimeout(() => {
			flushing = false;
		}, 0);
	};
	for (const type of PRESSES) {
		window.addEventListener(type, press, true);
	}
}

/* A Back to the entry a first surface opened over closes that surface, so
 * the entry takes the base's mark and the Back lands on the live view. */
function markBase(): void {
	try {
		history.replaceState({ nv: 'base' }, '');
	} catch {
		// Refused (Safari past 100 calls in 30 s): the entry stays unmarked,
		// and a Back to it keeps the view it holds.
	}
}

/* The same-tick swap. A release's history.back() is asynchronous, and a
 * registration in the same tick (a menu row closing the menu AND opening a
 * page; one surface evicting another from its slot) used to push its entry
 * BEFORE that back() landed, so the back() consumed the new entry and the
 * position drifted one entry below the stack's idea of it. Three such
 * swaps and the next release stepped off the app's own entries and the
 * page navigated away (measured on the phone pages: the Settings page,
 * opened from the app menu, left the app on its third tap). So a release
 * DEFERS its back() to a microtask, and a registration inside that tick
 * REUSES the entry instead of pushing. The mirror order (a push, then a
 * release in the same tick) needs nothing: the back() pops the fresh entry
 * and the older one serves the new surface, entries being indistinguishable
 * counters. Either way the entries above the base stay equal to the stack
 * (tests/backClose.spec.ts). */
let pendingReleases = 0;

/** Entries the browser took for surfaces still on the stack: a user Back's,
 *  which the next release consumes without a back() of its own. */
let prepaid = 0;

/* Chrome for Android lets a press (a tap, a key) add one history entry: a
 * push spends its activation, and so does the user's Back, while the page's
 * own back() and forward() leave it (measured on the Redmi). A push made
 * with none marks the app's entries as ones its next Back skips. */
let spent = 0;

/** Taken in a press: whether a surface opened later for it (a failure
 *  answering the press) still pushes its entry with the press's activation,
 *  no push and no user Back having come since. */
export function activationKept(): () => boolean {
	if (flushing) {
		return () => false;
	}
	const at = spent;
	return () => spent === at;
}

/** Give back, by the next task, the entries no release consumed: the stack
 *  and the history keep one entry per surface whatever a closer did. */
function settleSoon(): void {
	setTimeout(() => {
		for (; prepaid > 0; prepaid--) {
			push();
		}
	}, 0);
}

function onPop(): void {
	if (leaving !== null) {
		// The walk's own steps, or a Back while the page leaves: no surface
		// closes and nothing lands, the walk rewriting what it passes.
		return;
	}
	// Between two of the app's entries, one a surface's: a Back closing a
	// surface, a release's own back(), a forward. Never to or from an entry
	// the address bar made.
	const from = here;
	here = markOf(history.state);
	if (from !== null && here !== null && (from === 'surface' || here === 'surface')) {
		land();
	}
	if (selfPops > 0) {
		selfPops--;
		return;
	}
	spent++;
	const top = stack[stack.length - 1];
	if (!top) {
		return;
	}
	// Counted before the closer runs, so a closer that throws is still given
	// its entry back (settleSoon).
	prepaid += 1;
	settleSoon();
	if (top() === true) {
		prepaid -= 1;
		selfPops++;
		history.forward();
	}
}

/**
 * Register an open transient surface. Returns the idempotent release to call
 * once the surface closes by any means; from a Svelte $effect, return it as
 * the cleanup. `close` answers true when it keeps its surface up (the
 * aircraft editor's leave question), so a user Back returns to its entry:
 *
 *   $effect(() => {
 *     if (!open) {
 *       return;
 *     }
 *     return registerBackClose(() => close());
 *   });
 */
export function registerBackClose(close: () => boolean | void): () => void {
	if (!listening) {
		window.addEventListener('popstate', onPop);
		listening = true;
	}
	if (pendingReleases > 0) {
		// A release in this same tick: its entry is still on top, take it.
		pendingReleases -= 1;
	} else {
		push();
	}
	stack.push(close);
	return () => {
		const i = stack.lastIndexOf(close);
		if (i === -1) {
			return;
		}
		stack.splice(i, 1);
		if (prepaid > 0) {
			// A user Back already took an entry: this release's.
			prepaid -= 1;
			return;
		}
		if (unpushed > 0) {
			// A surface holding no entry: there is none to give back.
			unpushed -= 1;
			return;
		}
		pendingReleases += 1;
		queueMicrotask(() => {
			if (pendingReleases === 0) {
				return; // a registration took the entry over
			}
			pendingReleases -= 1;
			if (leaving !== null) {
				return; // the walk takes the entries as they stand
			}
			selfPops++;
			history.back();
		});
	};
}

/** How long a step of leaveTo waits for its popstate: the Android
 *  WebView's back() at its first entry does nothing at all. */
const STEP_MS = 300;

/** Leave this document for `url`, rewriting on the way down each entry it
 *  pushed to its pathname alone, so that neither Back nor Forward returns
 *  through them to an address the session held (a shared session's end:
 *  the previous pilot's ?file= and #map=). It first pushes an entry, which
 *  drops the entries ahead (a surface closed earlier leaves its entry
 *  there, holding the address of its push). Then from the top it steps
 *  down one back() at a time, rewriting the entry it leaves, and replaces
 *  the base with `url`. It steps only over entries this document pushed
 *  (`ownEntry`): below them, a back() may reach another document's entry
 *  and navigate away. An earlier document's entries (one before a reload)
 *  keep their addresses. From the first call on, the page is leaving:
 *  nothing pushes, no surface closes on a popstate, and a second call
 *  joins this one. */
export function leaveTo(url: string): Promise<void> {
	leaving ??= walkTo(url);
	return leaving;
}

/** The walk under way, set once: the document is leaving. */
let leaving: Promise<void> | null = null;

async function walkTo(url: string): Promise<void> {
	const clean = location.pathname;
	try {
		try {
			history.pushState({ nv: true, d: DOC }, '', clean);
		} catch {
			// Refused (Safari past 100 calls in 30 s): the entries ahead stay.
		}
		while (ownEntry(history.state)) {
			history.replaceState(null, '', clean);
			if (!(await stepBack())) {
				break;
			}
		}
	} catch {
		// A rewrite refused: the page still leaves, its entries as they stand.
	} finally {
		location.replace(url);
	}
}

/** One back() of leaveTo's: true once its popstate has landed. */
function stepBack(): Promise<boolean> {
	return new Promise((resolve) => {
		const landed = (): void => {
			clearTimeout(timer);
			window.removeEventListener('popstate', landed);
			resolve(true);
		};
		const timer = setTimeout(() => {
			window.removeEventListener('popstate', landed);
			resolve(false);
		}, STEP_MS);
		window.addEventListener('popstate', landed);
		history.back();
	});
}

/** Close the topmost surface as a user Back would, WITHOUT navigating
 *  history; false when no surface is open. The Android shell's hardware-Back
 *  handler calls this instead of history.back() because the session's
 *  POSITION cannot be trusted there: the documented same-tick drift (a
 *  release's async back() landing after the next surface's push, e.g. the
 *  phone More menu opening About) can strand the session at the base entry,
 *  where a WebView back() is a silent no-op and the modal would never close
 *  (measured on the API 36 emulator). Mirrors onPop: run the closer, then
 *  push the replacement entry, so the release() from the surface's effect
 *  cleanup consumes it and the counts stay balanced wherever the session
 *  sits. A vetoed close leaves the entry, exactly as a vetoed user Back
 *  does, and pushes nothing, the session never having left its entry. A
 *  surface still waiting for its entry (`unpushed`) needs no replacement:
 *  its release gives back the push it never made, and a deferred one here
 *  would outlive every surface. */
export function closeTopBackClose(): boolean {
	const top = stack[stack.length - 1];
	if (!top) {
		return false;
	}
	// Read before the closer runs: its release may give the push back at once.
	const waiting = unpushed > 0;
	if (top() !== true && !waiting) {
		push();
	}
	return true;
}
