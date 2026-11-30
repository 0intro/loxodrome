/* The account + sync domain (docs/accounts-sync.md): the account
 * screens, the sign-in flow, the sync status line, the lifecycle
 * confirms, and the conflict-copy captions the replicator writes INTO
 * content (a caption is worded once, in the device's locale at conflict
 * time, and then lives in the file). */

import type { Holdings } from '$lib/state/syncRegistry';
import { intFormat } from '../intl';
import { andList, plural } from './plural';

export const account = {
	title: 'Account',

	/* The sign-in flow. */
	emailLabel: 'E-mail address',
	sendCode: 'Send me a code',
	sending: 'Sending',
	codeLabel: 'Sign-in code',
	codeSent: (email: string) => `A 6-digit code was sent to ${email}. It expires in 10 minutes.`,
	codeHint: 'First sign-in creates your account.',
	devCodeHint: 'Local dev service: no mail is sent, the code is 000000.',
	staySignedIn: 'Stay signed in on this device',
	staySignedInTip: 'Leave unchecked on a shared computer: the session then ends by itself, and your data and your settings leave the machine with it.',
	signInAction: 'Sign in',
	turnstileFailed: 'The Turnstile challenge could not load. Check your connection, then close and reopen this dialog.',
	back: 'Back',
	verifying: 'Verifying',

	/* Signed in. */
	signedInAs: (email: string) => `Signed in as ${email}`,
	sharedSession: 'Shared-computer session',
	statusNever: 'Not synced yet',
	statusSyncing: 'Syncing',
	statusSyncingProgress: (done: number, total: number) => `Syncing (${done}/${total} uploaded)`,
	statusFetchingTraces: (done: number, total: number) =>
		`Downloading traces (${done}/${total})`,
	statusSynced: (ago: string) => `Synced ${ago}`,
	justNow: 'just now',
	minutesAgo: (n: number) => `${n} ${plural(n, 'minute', 'minutes')} ago`,
	hoursAgo: (n: number) => `${n} ${plural(n, 'hour', 'hours')} ago`,
	syncNow: 'Sync now',
	storageLine: (used: string, quota: string) => `${used} of ${quota} used`,
	pendingLine: (n: number) => `${n} ${plural(n, 'change', 'changes')} to upload`,
	unadoptedLine: (n: number) =>
		`${n} ${plural(n, 'item', 'items')} on this device ${plural(n, 'is', 'are')} not in your account.`,
	unadoptedAdd: 'Add them to my account',

	/* The merge confirm. */
	mergeAsk: (n: number) =>
		`This device holds ${n} ${plural(n, 'item', 'items')} (plans, flights, aircraft) not in your account. Add them to your account?`,
	mergeDifferentAccount:
		'This device was last used by a different account, so this data may belong to another pilot.',
	mergeAdd: 'Add to my account',
	mergeNotNow: 'Not now',

	/* Devices. */
	devices: 'Your devices',
	deviceCurrent: 'this device',
	/* Another device's row: its button, and the label naming the device. */
	deviceRevoke: 'Sign out',
	deviceRevokeLabel: (name: string) => `Sign out ${name}`,
	renameDevice: 'Rename this device',
	modePersonal: 'personal',
	modeShared: 'shared computer',
	deviceSeen: (date: string) => `seen ${date}`,
	deviceSignedIn: (date: string) => `signed in ${date}`,

	/* The account page's sections, beside the devices'. */
	dataLegend: 'Your data',
	deleteLegend: 'Delete the account',
	holdings: (h: Holdings) => {
		const n = (x: number): string => intFormat('en').format(x);
		const parts = [
			h.plans > 0 ? `${n(h.plans)} saved ${plural(h.plans, 'plan', 'plans')}` : '',
			h.outings > 0 ? `${n(h.outings)} ${plural(h.outings, 'flight', 'flights')}` : '',
			h.aircraft > 0 ? `${n(h.aircraft)} aircraft` : '',
			h.pilot ? 'your pilot details' : '',
		].filter((p) => p !== '');
		if (parts.length > 0) {
			return `Your account holds ${andList(parts)}.`;
		}
		return h.grades ? 'Your account holds your fuel grades.' : 'Your account holds nothing yet.';
	},
	openLibrary: 'Open the flights library',
	termsLink: 'Terms of use',

	/* Sign out. */
	signOut: 'Sign out',
	signOutKeep: 'Your plans, flights, aircraft and pilot details stay on this device.',
	/* The personal wipe's consequence ("remove my data"): the account's
	   documents and what the session made and never synced. */
	signOutRemoves:
		'Your plans, flights, aircraft and pilot details leave this device. Your account keeps what was uploaded.',
	/* The same, for a deletion that removes them: the account keeps nothing. */
	deleteRemoves: 'Your plans, flights, aircraft and pilot details leave this device.',
	signOutWipeOption: 'Remove my data from this device',
	signOutShared: 'Signing out removes your data and your settings from this shared computer.',
	signOutPending: (n: number) =>
		`${n} ${plural(n, 'change is', 'changes are')} not uploaded yet and will be lost on this device.`,
	pendingUnknown:
		'Whether everything is uploaded could not be checked. Unsent changes would be lost on this device.',
	signOutUnfiled: 'A flight recorded on this device is not in the flights library and will be lost.',
	signOutAction: 'Sign out',
	signingOut: 'Signing out',
	recordingBlocked: 'Not available while a recording is running.',
	recordingElsewhere: 'Not available while a recording is running in another tab.',
	expiredSharedPending: 'This shared session has ended with changes not uploaded yet.',
	expiredSharedSignIn: 'Sign in again with the same address to keep them.',
	authExpired: 'Session expired. Sign in again to keep syncing. Everything keeps working on this device meanwhile.',

	/* The account popup (the chip's, the app menu's level on a phone). */
	manageAccount: 'Manage your account',
	/** When a shared session's token dies, UTC then local. */
	sessionEnds: (utc: string, local: string, _dated: boolean) => `This session ends by itself at ${utc} (${local}).`,

	/* Sudo actions. */
	signOutEverywhere: 'Sign out everywhere',
	deleteAccount: 'Delete my account',
	sudoIntro: (email: string) => `To confirm, enter the fresh code just sent to ${email}.`,
	sudoConfirm: 'Confirm',
	/* The running forms of the page's buttons, in the idle label's cell. */
	confirming: 'Confirming',
	sendingCode: 'Sending a code',
	restoring: 'Cancelling the deletion',
	deleteExplain:
		'Your account and its data are erased after 7 days. Until then you can keep it: sign in and choose "Cancel the deletion". The copies on your devices are NOT removed: each device keeps its data and simply stops syncing.',
	/* The same on a shared computer, whose session ends with the deletion
	   and erases its data, as at its sign-out. */
	deleteExplainShared:
		'Your account and its data are erased after 7 days. Until then you can keep it: sign in and choose "Cancel the deletion". This shared computer forgets the session’s data at once, as at its sign-out. Your other devices keep their copies and stop syncing.',
	/* Signed out after the deletion: signing in alone cancels nothing, the
	   restore is the button (POST /v1/account/restore). */
	deleteStaged: (date: string) =>
		`Deletion scheduled for ${date}. To keep the account, sign in before then and choose "Cancel the deletion".`,
	/* Signed in to an account scheduled for deletion, above that button.
	   `date` is null until the account view has given one. */
	deleteStagedSignedIn: (date: string | null) =>
		date !== null
			? `Deletion scheduled for ${date}. Choose "Cancel the deletion" to keep the account.`
			: 'Deletion scheduled. Choose "Cancel the deletion" to keep the account.',
	restoreAccount: 'Cancel the deletion',
	downloadAll: 'Download a copy of my data',
	downloadPreparing: 'Preparing the copy',

	/* Sync errors, worded from the server's typed codes. */
	syncError: (code: string): string => {
		switch (code) {
			case 'quota-exceeded':
				return 'Storage quota exceeded. Deleting flights or plans makes room, a flight’s trace about 30 days after the deletion.';
			case 'service-full':
				return 'The service is full and accepts no new accounts for now.';
			case 'code-invalid':
				return 'Wrong or expired code.';
			case 'suspended':
				return 'This account is suspended.';
			case 'account-pending-delete':
				return 'This account is scheduled for deletion.';
			case 'rate-limited':
				return 'Too many attempts. Retry in a moment.';
			case 'sudo-required':
				return 'A fresh confirmation code is required.';
			case 'blob-invalid':
				return 'A trace failed to download intact.';
			case 'network':
				return 'The account service could not be reached. Check your connection.';
			case 'internal':
				return 'The account service hit an error. Try again shortly.';
			case 'doc-too-large':
			case 'too-many-docs':
			case 'blob-too-large':
				return 'An item is too large to sync.';
			default:
				return 'Sync error.';
		}
	},

	/* The Flights surface's shared-mode affordance. */
	fetchTrace: 'Download the trace',
	tracesToFetch: (n: number) =>
		`${n} ${plural(n, 'flight', 'flights')} in your account ${plural(n, 'has', 'have')} a trace not yet on this device.`,

	/* Cross-surface hints. */
	resetSignsOut: 'Resetting also signs this device out of its account.',
	resetEndsShared:
		'Resetting also ends this shared session: your plans, flights, aircraft and pilot details leave this computer, uploaded or not, whichever groups are kept.',

	/** The caption suffix a plan conflict copy carries (the Dropbox
	 *  convention); `date` is the day it was made. */
	conflictCopy: (date: string) => `conflicted copy ${date}`,
};
