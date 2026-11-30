<script lang="ts">
	/* The account popup's body (state/accountMenu.svelte.ts), in two hosts:
	 * AccountHost's popup under the toolbar chip on a desktop, and the app
	 * menu's second level on a phone. Who is signed in and how the session
	 * stands, then Sign out, the one action, with what it does written under
	 * it. The rest of the account is its page's, behind the last row. The
	 * rows close their host through onDone once their work is done, and only
	 * while this body is still the one shown (PlanMenuBody's rule). */
	import { onDestroy } from 'svelte';
	import Icon from './Icon.svelte';
	import { accountStatusText, sessionEndText } from './accountText';
	import { account, signedIn } from '$lib/state/account.svelte';
	import { openAccountModal } from '$lib/state/accountModal.svelte';
	import { accountMenu, signOut } from '$lib/state/accountMenu.svelte';
	import { t } from '$lib/state/i18n.svelte';
	import { openLogin } from '$lib/state/loginModal.svelte';
	import { nav } from '$lib/state/navRecording.svelte';
	import { notamState } from '$lib/state/notam.svelte';
	import { sync } from '$lib/state/sync.svelte';
	import { sharedSessionEndMs } from '$lib/sync/signOut';

	let { onDone }: { onDone: () => void } = $props();

	let shown = true;
	onDestroy(() => {
		shown = false;
	});

	// A sign-out clears the account before its last waits (the revoke, the
	// walk out of the page), and the body keeps its face, busy, until the
	// flow answers: the address it last showed, never a Sign in over a page
	// about to go.
	let address = $state(account.email ?? '');
	$effect(() => {
		if (account.email !== null) {
			address = account.email;
		}
	});
	const signedInFace = $derived(accountMenu.signingOut || (signedIn() && !account.authExpired));
	const shared = $derived(account.mode === 'shared');
	const endLine = $derived.by(() => {
		// The minute tick: the line goes once the end has passed.
		void notamState.tick;
		const end = shared ? sharedSessionEndMs(account.signedInAtMs) : null;
		return end !== null && end > Date.now() ? sessionEndText(end) : '';
	});
	// An account staged for deletion says so once, whether the stored status
	// or a refused pass told it.
	const pendingDelete = $derived(account.status === 'pending_delete' || sync.errorCode === 'account-pending-delete');
	const syncLine = $derived(
		sync.errorCode !== null && sync.errorCode !== 'account-pending-delete' ? t.account.syncError(sync.errorCode) : '',
	);
	const refusal = $derived(
		accountMenu.error === 'recording-elsewhere'
			? t.account.recordingElsewhere
			: accountMenu.error === 'recording'
				? t.account.recordingBlocked
				: '',
	);

	function pressSignOut(): void {
		if (accountMenu.signingOut) {
			return;
		}
		void signOut().then((outcome) => {
			if (outcome === 'signed-out' && shown) {
				onDone();
			}
		});
	}

	/** Close the host and open the page in one tick, as PlanMenuBody's "Open
	 *  a saved plan" does: the page's history entry takes the host's. */
	function manage(): void {
		onDone();
		openAccountModal();
	}

	function signIn(): void {
		onDone();
		openLogin();
	}
</script>

<div class="account-pop popover-panel">
	{#if !signedInFace}
		<!-- A state that changed under the open popup: another tab signed
		     out, or a request met an expired session. -->
		{#if account.authExpired}
			<p class="ap-address">{account.email ?? ''}</p>
			<p class="ap-error" role="alert">{t.account.authExpired}</p>
		{/if}
		<button type="button" class="btn primary wide ap-action" onclick={signIn}>
			{t.account.signInAction}
		</button>
	{:else}
		<!-- The head pads its lines to the items' text, PlanMenuBody's head. -->
		<div class="ap-head">
			<p class="ap-address">{address}</p>
			{#if shared}
				<p class="muted small">{t.account.sharedSession}</p>
			{/if}
			{#if endLine !== ''}
				<p class="muted small">{endLine}</p>
			{/if}
			<!-- Read with the popup, never as a live region: it changes every
			     minute and with each document a pass uploads. -->
			<p class="muted small">{accountStatusText()}</p>
			{#if pendingDelete}
				<p class="ap-error" role="alert">{t.account.syncError('account-pending-delete')}</p>
			{/if}
			{#if syncLine !== ''}
				<p class="ap-error" role="alert">{syncLine}</p>
			{/if}
			{#if sync.expiredPendingAsk}
				<p class="ap-error" role="alert">{t.account.expiredSharedPending}</p>
			{/if}
			<!-- Both labels share one cell, so the button keeps its width while
			     it runs (Banner's form). aria-disabled while it runs keeps the
			     focus, where disabled, for a recording, drops it. -->
			<button
				type="button"
				class="btn primary wide ap-action ap-signout"
				disabled={nav.recording}
				aria-disabled={accountMenu.signingOut || undefined}
				onclick={pressSignOut}
			>
				<span class="ap-cell">
					<span class="ap-label" class:off={accountMenu.signingOut}>{t.account.signOut}</span>
					<span class="ap-label" class:off={!accountMenu.signingOut}>{t.account.signingOut}</span>
				</span>
			</button>
			{#if !shared}
				<label class="check">
					<input type="checkbox" bind:checked={accountMenu.wipe} disabled={accountMenu.signingOut} />
					{t.account.signOutWipeOption}
				</label>
			{/if}
			{#if shared}
				<p class="muted small">{t.account.signOutShared}</p>
			{:else}
				<!-- Both consequences share one cell, the one the box does not
				     name hidden, so ticking the box changes the words and never
				     the popup's size. -->
				<p class="muted small ap-stack">
					<span class="ap-label" class:off={accountMenu.wipe}>{t.account.signOutKeep}</span>
					<span class="ap-label" class:off={!accountMenu.wipe}>{t.account.signOutRemoves}</span>
				</p>
			{/if}
			{#if nav.recording}
				<p class="muted small">{t.account.recordingBlocked}</p>
			{/if}
			{#if refusal !== ''}
				<p class="ap-error" role="alert">{refusal}</p>
			{/if}
		</div>
		<div class="ap-sep" aria-hidden="true"></div>
		<button type="button" class="item ap-manage" onclick={manage}>
			<span>{t.account.manageAccount}</span>
			<Icon name="chevron-right" size={16} />
		</button>
	{/if}
</div>

<style>
	.account-pop {
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 0;
	}

	.account-pop p {
		margin: 0;
		overflow-wrap: anywhere;
	}

	.ap-head {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 0 8px;
	}

	.ap-address {
		font-weight: 600;
	}

	.ap-error {
		color: var(--danger);
	}

	.ap-action {
		margin-top: 8px;
	}

	.ap-signout[aria-disabled='true'] {
		cursor: progress;
	}

	.ap-cell {
		display: inline-grid;
	}

	.ap-stack {
		display: grid;
	}

	.ap-label {
		grid-area: 1 / 1;
	}

	.off {
		visibility: hidden;
	}

	.ap-sep {
		margin: 6px 0 2px;
		border-top: 1px solid var(--border);
	}

	.ap-manage {
		justify-content: space-between;
	}
</style>
