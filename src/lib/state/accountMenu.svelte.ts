/* The account popup (docs/accounts-sync.md, "UI surface"): the club-house
 * door, whose one action is Sign out. Its body (AccountMenuBody) has two
 * hosts, AccountHost's popup under the toolbar chip on a desktop and the
 * app menu's second level on a phone. The sign-out flow lives here with
 * the question it may raise, which AccountHost shows, so a host that goes
 * (a level stepped up, a layout flip) neither drops the question nor
 * starts a second flow. The account page's Sign out everywhere and Delete
 * my account end the device through it too. Codes only, never text
 * (scripts/i18n-lint.js). */

import { signOutQuestion, type SignOutAction, type SignOutQuestion } from '$lib/sync/signOut';
import { activationKept } from '$lib/ui/backClose';
import { account } from './account.svelte';
import { unfiledFlight } from './navRecording.svelte';
import { ui } from './ui.svelte';
import {
	countPendingDocs,
	recordingRefusal,
	sessionStillStored,
	signOutDevice,
	syncNow,
	type RecordingRefusal,
} from './sync.svelte';

export const accountMenu = $state<{
	/** The desktop popup, AccountHost's. The phone's level is the app
	 *  menu's own (Toolbar's menuView). */
	open: boolean;
	anchor: { x: number; y: number };
	/** "Remove my data from this device", a personal device's box. */
	wipe: boolean;
	/** A sign-out is running: its button reads "Signing out". */
	signingOut: boolean;
	/** The question standing over the sign-out, null when none. */
	question: SignOutQuestion | null;
	/** Why the last sign-out was refused, worded under the button. */
	error: RecordingRefusal | null;
}>({ open: false, anchor: { x: 0, y: 0 }, wipe: false, signingOut: false, question: null, error: null });

/** How a sign-out ended: done in place, the page leaving (a shared end or
 *  the wipe navigates), its question cancelled, its question unasked (the
 *  press's activation spent before the count landed), or refused under a
 *  recording. */
export type SignOutOutcome = 'signed-out' | 'leaving' | 'cancelled' | 'unasked' | 'refused';

// Plain lets, never reactive: a reactive guard read inside a caller's
// effect would subscribe that effect, and the answer is a function.
let running: Promise<SignOutOutcome> | null = null;
let answer: ((yes: boolean) => void) | null = null;

/** Open the desktop popup at `anchor`, starting fresh. */
export function openAccountMenu(anchor: { x: number; y: number }): void {
	freshAccountMenu();
	accountMenu.anchor = anchor;
	accountMenu.open = true;
}

export function closeAccountMenu(): void {
	accountMenu.open = false;
}

/** What each opening of either host starts from: the box unticked and the
 *  refusal said no more. A running sign-out keeps both. */
export function freshAccountMenu(): void {
	if (running !== null) {
		return;
	}
	accountMenu.wipe = false;
	accountMenu.error = null;
}

/** What a sign-out does beyond the popup's: the account page's Sign out
 *  everywhere and Delete my account pass their own wipe and the server
 *  call that ends the sessions, which runs once nothing stands in the way
 *  and before the device signs out. */
export interface SignOutOptions {
	/** Erase the account's data from a personal device (the popup's box by
	 *  default). */
	wipe?: boolean;
	/** The server call; a failure ends the flow, nothing signed out, and
	 *  rejects with its error. */
	before?: () => Promise<void>;
	/** The press, which names the question's answer. */
	action?: SignOutAction;
}

/** Sign this device out, from a press (call it in the handler itself: the
 *  press's activation is taken here). A sign-out that erases (a shared end,
 *  the box ticked) is refused first under a recording in any tab, then
 *  flushes, counts what it would lose and asks over it, the question
 *  opening only while the press's activation holds: after a user Back or
 *  another push since the press, a dialog pushing its entry would make
 *  Chrome for Android's next Back skip the app's entries
 *  (ui/backClose.ts activationKept). One that keeps the data flushes and
 *  signs out at once. A second press of the popup joins the first. A
 *  server call (`before`) never joins a running flow, which would sign
 *  out without making it: it answers 'unasked', nothing done. */
export function signOut(opts: SignOutOptions = {}): Promise<SignOutOutcome> {
	if (running !== null) {
		return opts.before === undefined ? running : Promise.resolve('unasked');
	}
	const kept = activationKept();
	accountMenu.signingOut = true;
	accountMenu.error = null;
	running = run(kept, opts.wipe ?? accountMenu.wipe, opts.before, opts.action ?? 'sign-out').finally(() => {
		running = null;
	});
	return running;
}

/** Answer the standing question: Sign out, or Cancel. */
export function answerSignOut(yes: boolean): void {
	answer?.(yes);
}

async function run(
	kept: () => boolean,
	wipe: boolean,
	before: (() => Promise<void>) | undefined,
	action: SignOutAction,
): Promise<SignOutOutcome> {
	const shared = account.mode === 'shared';
	const erases = shared || wipe;
	if (erases) {
		const refusal = await recordingRefusal();
		if (refusal !== null) {
			return refused(refusal);
		}
	}
	try {
		await syncNow();
	} catch {
		/* best-effort flush: the count says what it left */
	}
	// Signed out under this tab by another one: nothing here is this
	// session's to count, and the end takes the device as it stands.
	const question = sessionStillStored()
		? signOutQuestion({
				shared,
				wipe,
				pending: erases ? await countPendingDocs({ personal: !shared }) : 0,
				unfiled: erases && unfiledFlight(),
				action,
			})
		: null;
	if (question !== null) {
		// The question takes a history entry on a phone alone
		// (ConfirmDialog), where one pushed after the press's activation went
		// would make Chrome for Android's next Back skip the app's entries.
		if (ui.isMobile && !kept()) {
			accountMenu.signingOut = false;
			return 'unasked';
		}
		const yes = await new Promise<boolean>((resolve) => {
			answer = resolve;
			accountMenu.question = question;
		});
		answer = null;
		accountMenu.question = null;
		if (!yes) {
			accountMenu.signingOut = false;
			return 'cancelled';
		}
	}
	if (before !== undefined) {
		// The question can stand a long while: a recording begun meanwhile
		// refuses the end before the server call, never after it.
		if (erases) {
			const late = await recordingRefusal();
			if (late !== null) {
				return refused(late);
			}
		}
		try {
			await before();
		} catch (e) {
			accountMenu.signingOut = false;
			throw e;
		}
	}
	const out = await signOutDevice({ wipe });
	if (out !== 'signed-out') {
		return refused(out);
	}
	if (erases) {
		// The page is navigating away: the button keeps its running form.
		return 'leaving';
	}
	accountMenu.signingOut = false;
	return 'signed-out';
}

function refused(why: RecordingRefusal): SignOutOutcome {
	accountMenu.error = why;
	accountMenu.signingOut = false;
	return 'refused';
}
