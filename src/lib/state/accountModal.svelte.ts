/* State for the account MANAGEMENT surface (docs/accounts-sync.md, "UI
 * surface"): the screen the account popup's "Manage your account" row
 * opens, holding the status, the devices, the data and the sudo actions.
 * Open-ness is the workspace slot (the aboutModal shape). Sign-IN stays its own
 * lightweight dialog (state/loginModal.svelte.ts); `afterLogin` is the
 * one-shot bridge the ?account= deep link uses so a signed-out arrival
 * lands here right after the login completes (the Play deletion URL
 * must reach the deletion controls). */

import { closeSurface, isOpen, openSurface } from './workspace.svelte';

let afterLogin = false;

export const accountModal = {
	get open(): boolean {
		return isOpen('account');
	},
};

export function openAccountModal(): void {
	openSurface('account');
}

export function closeAccountModal(): void {
	closeSurface('account');
}

/** Arm the one-shot: the next successful login opens the surface. */
export function openAccountAfterLogin(): void {
	afterLogin = true;
}

/** Whether the one-shot is armed, without consuming it: a sign-in that
 *  leaves for a fresh document carries it in that document's URL instead
 *  (state/sync.svelte.ts signIn). */
export function afterLoginArmed(): boolean {
	return afterLogin;
}

/** Consume the one-shot: the login dialog's success takes it, and a login
 *  closed without signing in drops it (state/loginModal.svelte.ts). */
export function takeAfterLogin(): boolean {
	const out = afterLogin;
	afterLogin = false;
	return out;
}
