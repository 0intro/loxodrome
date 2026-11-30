/* State for the login dialog (docs/accounts-sync.md, "UI surface"): the
 * ONE sign-in surface, opened by the toolbar's account chip (the phone's
 * identity row), the popup's and the account page's Sign in buttons, and
 * the ?account= boot signed out. Deliberately NOT a workspace
 * surface, the ResetDialog / search-palette class: a small centred
 * dialog needs no slot, placement or history entry, and signing in must
 * not evict a docked profile. */

import { takeAfterLogin } from './accountModal.svelte';

export const loginModal = $state<{ open: boolean }>({ open: false });

export function openLogin(): void {
	loginModal.open = true;
}

/** Close the dialog. A login closed this way drops the ?account= one-shot
 *  it was armed with, so a later sign-in in this page opens no account
 *  page unasked. The success path takes the one-shot first (LoginModal
 *  finish). */
export function closeLogin(): void {
	loginModal.open = false;
	takeAfterLogin();
}

/** Close the dialog over a sign-in still running, which carries on: its
 *  end takes the one-shot, or drops it if the sign-in fails (LoginModal
 *  dismiss). */
export function hideLogin(): void {
	loginModal.open = false;
}
