/* Whether a sign-out asks before it runs, and over what (docs/accounts-sync.md,
 * Device modes: "One safety valve on the unconditional wipe"). Only a
 * sign-out that ERASES can lose work: a shared session's end, or the
 * personal wipe ("remove my data from this device"). One that keeps
 * the data leaves every document on the device and signs out at once.
 * Pure and locale-free: components/accountText.ts words the answer. */

/** A shared session's absolute life from its sign-in, the Worker's
 *  SESSION_SHARED_MS (account-api/worker.ts): its token dies then, and the
 *  12 h cap ends the session at the next return to the page. */
export const SHARED_SESSION_MS = 12 * 3_600_000;

/** When a shared session signed in at `signedInAtMs` ends by itself, or
 *  null for an account an older build stored with no sign-in time. */
export function sharedSessionEndMs(signedInAtMs: number): number | null {
	return signedInAtMs > 0 ? signedInAtMs + SHARED_SESSION_MS : null;
}

/** The press that ends the device: the account popup's Sign out, or the
 *  account page's Sign out everywhere or Delete my account, which end it
 *  after their server call. It names the question's answer. */
export type SignOutAction = 'sign-out' | 'everywhere' | 'delete';

/** What an erasing sign-out would lose: the documents the next pass would
 *  push (state/sync.svelte.ts countPendingDocs, null when the stores could
 *  not be read, which counts as pending), and a flight recorded here that
 *  the library never took. `end` names the erasure the question ends on,
 *  and `action` the press it answers. */
export interface SignOutQuestion {
	pending: number | null;
	unfiled: boolean;
	end: 'shared' | 'wipe';
	action: SignOutAction;
}

/** The question a sign-out asks first, or null to sign out at once. */
export function signOutQuestion(o: {
	shared: boolean;
	wipe: boolean;
	pending: number | null;
	unfiled: boolean;
	action?: SignOutAction;
}): SignOutQuestion | null {
	if (!o.shared && !o.wipe) {
		return null;
	}
	if (o.pending === 0 && !o.unfiled) {
		return null;
	}
	return {
		pending: o.pending,
		unfiled: o.unfiled,
		end: o.shared ? 'shared' : 'wipe',
		action: o.action ?? 'sign-out',
	};
}
