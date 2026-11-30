<script lang="ts">
	/* The account MANAGEMENT surface (docs/accounts-sync.md, "UI
	 * surface"), behind the account popup's "Manage your account" row: the
	 * status, the storage, the devices and the sudo actions. Signing out is
	 * the popup's (state/accountMenu.svelte.ts). Sign-IN lives in the
	 * LoginModal dialog, which this surface's signed-out face opens too.
	 * The destructive account actions ride the sudo re-verify, whose code
	 * request needs no Turnstile (the bearer vouches). */

	import { tick, untrack } from 'svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import SurfaceShell from './SurfaceShell.svelte';
	import { accountModal, closeAccountModal } from '$lib/state/accountModal.svelte';
	import { errorTextOf, type ErrorText } from '$lib/i18n/errorText';
	import {
		ApiError,
		deleteAccount,
		fetchAccount,
		renameSession,
		restoreAccount,
		revokeSession,
		signOutEverywhere,
		type AccountInfo,
		type AccountSession,
	} from '$lib/sync/protocol';
	import {
		account,
		accountToken,
		markAuthExpired,
		requestSudoCode,
		setAccountStatus,
		signedIn,
	} from '$lib/state/account.svelte';
	import { downloadAccountCopy } from '$lib/state/flightExport';
	import { openAboutPrivacy } from '$lib/state/aboutModal.svelte';
	import { openFlights } from '$lib/state/flightsModal.svelte';
	import { holdingsOf, readSyncRegistry, type Holdings } from '$lib/state/syncRegistry';
	import { formatBytes } from '$lib/i18n/intl';
	import { i18n, t } from '$lib/state/i18n.svelte';
	import { openLogin } from '$lib/state/loginModal.svelte';
	import { nav } from '$lib/state/navRecording.svelte';
	import { accountStatusText } from './accountText';
	import { accountMenu, signOut } from '$lib/state/accountMenu.svelte';
	import {
		adoptPreexisting,
		countPendingDocs,
		sync,
		liftHoldsWithin,
		syncNow,
		syncNowAsked,
	} from '$lib/state/sync.svelte';

	let busy = $state(false);
	/** A failure said in the section its action belongs to, cleared by the
	 *  next attempt. */
	let flowErr = $state<{ at: 'head' | 'devices' | 'data' | 'delete'; text: ErrorText } | null>(null);
	let deleteNotice = $state<number | null>(null);

	function wordApi(e: unknown): ErrorText {
		if (e instanceof ApiError) {
			const code2 = e.code;
			return () => t.account.syncError(code2);
		}
		return errorTextOf(e);
	}

	// --- the signed-in view --------------------------------------------------
	let info = $state<AccountInfo | null>(null);
	/** Why /account could not answer, said where its devices would be. */
	let infoErr = $state<ErrorText | null>(null);
	let pending = $state<number | null>(0);
	/** What the account holds, read from the registry with the figures. */
	let holdings = $state<Holdings | null>(null);
	let renaming = $state(false);
	let renameValue = $state('');

	async function refreshInfo(): Promise<void> {
		const token = accountToken();
		if (!token) {
			return;
		}
		holdings = holdingsOf(readSyncRegistry());
		try {
			const got = await fetchAccount(token);
			// An answer for an account signed out meanwhile is that one's.
			if (accountToken() !== token) {
				return;
			}
			info = got;
			infoErr = null;
			// The server's status is the one in force: another device may have
			// cancelled the deletion, and the passes this device refused for
			// it run again.
			if (got.status !== account.status) {
				const resumed = account.status === 'pending_delete';
				setAccountStatus(got.status);
				if (resumed) {
					void syncNow();
				}
			}
			// The uploads held for room that now fits are tried again.
			liftHoldsWithin(got.quotaBytes - got.bytesUsed);
		} catch (e) {
			if (e instanceof ApiError && e.status === 401) {
				markAuthExpired();
			} else if (accountToken() === token) {
				infoErr = wordApi(e);
			}
		}
		const count = await countPendingDocs();
		if (accountToken() === token) {
			pending = count;
		}
	}

	// What the page shows of an account is that account's: LazySurface keeps
	// the page mounted across a sign-out and the next sign-in, so a change of
	// account starts its devices, its figures and its count from nothing. The
	// deletion notice the signed-out face says after a deletion that kept the
	// data goes with the next sign-in.
	let shownFor = account.userId;
	$effect(() => {
		const who = account.userId;
		if (who === shownFor) {
			return;
		}
		shownFor = who;
		info = null;
		infoErr = null;
		pending = 0;
		holdings = null;
		if (who !== null) {
			deleteNotice = null;
		}
	});

	// The figures refresh as the screen opens and after each settled sync
	// while it is open. LazySurface keeps the screen mounted once opened, so
	// the open flag is what keeps the syncs of a closed screen from fetching
	// them again (refreshInfo reads nothing this effect tracks back).
	$effect(() => {
		void sync.lastSyncMs;
		if (accountModal.open && signedIn() && !account.authExpired) {
			void refreshInfo();
		}
	});

	// Each opening starts from the page at rest: a sudo step, its typed code,
	// the rename box and an error line belong to the opening they were made
	// in, since LazySurface keeps this component mounted. The deletion notice
	// stays, the one line worth reading again, and so does a step still
	// running, whose answer the page then says.
	let wasOpen = false;
	$effect(() => {
		const open = accountModal.open;
		if (open && !wasOpen) {
			if (!untrack(() => sudo?.busy)) {
				sudo = null;
			}
			renaming = false;
			flowErr = null;
		}
		wasOpen = open;
	});

	/** This device first, the others as the server sends them (last seen
	 *  first). */
	const sessions = $derived(
		info ? [...info.sessions].sort((a, b) => Number(b.current) - Number(a.current)) : [],
	);

	function mb(n: number): string {
		return formatBytes(i18n.locale, n);
	}

	function modeWord(m: string): string {
		return m === 'shared' ? t.account.modeShared : t.account.modePersonal;
	}

	/** A device row's facts: this device's mark and its mode. */
	function deviceFacts(s: AccountSession): string {
		return s.current ? `${t.account.deviceCurrent}, ${modeWord(s.mode)}` : modeWord(s.mode);
	}

	/** When a device signed in, and another one was last seen. */
	function deviceDates(s: AccountSession): string {
		const signedInOn = t.account.deviceSignedIn(fmtDate(s.createdAt));
		return s.current ? signedInOn : `${signedInOn}, ${t.account.deviceSeen(fmtDate(s.lastSeen))}`;
	}

	function fmtDate(ms: number): string {
		return new Date(ms).toLocaleDateString(i18n.locale === 'fr' ? 'fr-FR' : 'en-GB', {
			day: 'numeric',
			month: 'long',
			year: 'numeric',
		});
	}

	// --- the sudo actions ----------------------------------------------------
	let sudo = $state<{
		action: 'everywhere' | 'delete';
		code: string;
		busy: boolean;
		err: ErrorText | null;
		wipe: boolean;
	} | null>(null);

	/** The action whose code request is out: a second press waits for it,
	 *  rather than mail a second code. */
	let asking = $state<'everywhere' | 'delete' | null>(null);

	async function startSudo(action: 'everywhere' | 'delete'): Promise<void> {
		if (asking !== null || sudo?.busy) {
			return;
		}
		asking = action;
		try {
			await requestSudoCode();
		} catch {
			/* the caps answer quietly; the code field says wrong-code if so */
		} finally {
			asking = null;
		}
		sudo = { action, code: '', busy: false, err: null, wipe: false };
	}

	/** The deletion's date, said before an end that reloads takes the page
	 *  and its notice with it, and what answering it resumes. */
	let ackDate = $state<number | null>(null);
	let ackDone: (() => void) | null = null;

	function acknowledge(date: number): Promise<void> {
		return new Promise((resolve) => {
			ackDone = resolve;
			ackDate = date;
		});
	}

	function answerAck(): void {
		ackDate = null;
		ackDone?.();
		ackDone = null;
	}

	/** The step's Confirm ends the device as a sign-out does
	 *  (state/accountMenu.svelte.ts signOut): refused under a recording when
	 *  the end erases, the question over work not uploaded, and only then
	 *  the server call, so a refusal or a Cancel leaves the sessions and
	 *  the code as they were. Sign out everywhere keeps a personal device's
	 *  data, and the deletion asks its own box. A deletion whose end
	 *  reloads (a shared session, the box ticked) says its date first: the
	 *  page's signed-out face, which says it after a keep, goes with the
	 *  document. */
	async function submitSudo(): Promise<void> {
		const s = sudo;
		const token = accountToken();
		if (!s || !token || s.busy || accountMenu.signingOut) {
			return;
		}
		s.busy = true;
		s.err = null;
		const { action, code } = s;
		const wipe = action === 'delete' && s.wipe;
		let called = false;
		try {
			const out = await signOut({
				wipe,
				action,
				before: async () => {
					if (action === 'everywhere') {
						await signOutEverywhere(token, code);
						called = true;
						return;
					}
					deleteNotice = await deleteAccount(token, code);
					called = true;
					if (deleteNotice !== null && (account.mode === 'shared' || wipe)) {
						await acknowledge(deleteNotice);
					}
				},
			});
			if (called) {
				sudo = null;
			} else {
				s.busy = false;
			}
			if (out === 'refused') {
				// Before the call the step says it. After it (a recording
				// begun under the end's flush) the sessions are gone, and the
				// section says it.
				const why = accountMenu.error;
				const text: ErrorText = () =>
					why === 'recording' ? t.account.recordingBlocked : t.account.recordingElsewhere;
				if (called) {
					flowErr = { at: action === 'delete' ? 'delete' : 'devices', text };
				} else {
					s.err = text;
				}
			}
		} catch (e) {
			s.err = wordApi(e);
			s.busy = false;
		}
	}

	async function restore(): Promise<void> {
		const token = accountToken();
		if (!token || busy) {
			return;
		}
		busy = true;
		flowErr = null;
		try {
			await restoreAccount(token);
			setAccountStatus('active');
			void syncNow();
			void refreshInfo();
		} catch (e) {
			flowErr = { at: 'head', text: wordApi(e) };
		} finally {
			busy = false;
		}
	}

	async function revoke(id: string): Promise<void> {
		const token = accountToken();
		if (!token) {
			return;
		}
		flowErr = null;
		try {
			await revokeSession(token, id);
		} catch (e) {
			flowErr = { at: 'devices', text: wordApi(e) };
		}
		void refreshInfo();
	}

	async function commitRename(): Promise<void> {
		const token = accountToken();
		if (!token || renameValue.trim() === '') {
			endRename();
			return;
		}
		flowErr = null;
		try {
			await renameSession(token, renameValue.trim());
		} catch (e) {
			flowErr = { at: 'devices', text: wordApi(e) };
		}
		endRename();
		void refreshInfo();
	}

	// The rename box replaces its button: the focus goes into the box, and
	// back to the button once it closes, rather than to the page's body.
	let renameBtn = $state<HTMLButtonElement | null>(null);

	function endRename(): void {
		renaming = false;
		void tick().then(() => renameBtn?.focus());
	}

	function autofocus(node: HTMLInputElement): void {
		node.focus();
	}

	let downloading = $state(false);
	async function downloadData(): Promise<void> {
		if (downloading) {
			return;
		}
		downloading = true;
		flowErr = null;
		// Everything the service holds: the library, plus the pilot details
		// and the tanked grades (state/flightExport.ts).
		const failed = await downloadAccountCopy();
		flowErr = failed !== null ? { at: 'data', text: failed } : null;
		downloading = false;
	}
</script>


<SurfaceShell
	id="account"
	onClose={closeAccountModal}
	labelledby="account-title"
	closeLabel={t.common.close}
	boxClass="account-box"
>
	{#snippet header()}
		<h2 id="account-title">{t.account.title}</h2>
	{/snippet}
	<div class="body surface-panel">
		<div class="column">
			{#if !signedIn()}
				{#if deleteNotice !== null}
					<p class="muted" role="status">{t.account.deleteStaged(fmtDate(deleteNotice))}</p>
				{/if}
				<div class="acc-row">
					<button class="btn primary" onclick={openLogin}>{t.account.signInAction}</button>
				</div>
			{:else}
				<div class="acc-head">
					<p class="acc-address">{account.email ?? ''}</p>
					{#if account.mode === 'shared'}
						<p class="muted">{t.account.sharedSession}</p>
					{/if}
					{#if account.authExpired}
						<p class="acc-error" role="alert">{t.account.authExpired}</p>
						<div class="acc-row">
							<button class="btn primary" onclick={openLogin}>{t.account.signInAction}</button>
						</div>
					{:else if account.status === 'pending_delete'}
						<p class="acc-error" role="alert">
							{t.account.deleteStagedSignedIn(info?.deleteAfter != null ? fmtDate(info.deleteAfter) : null)}
						</p>
						<div class="acc-row">
							<button class="btn primary acc-busy" aria-disabled={busy} onclick={() => void restore()}>
								<span class="acc-cell">
									<span class="acc-label" class:off={busy}>{t.account.restoreAccount}</span>
									<span class="acc-label" class:off={!busy}>{t.account.restoring}</span>
								</span>
							</button>
						</div>
						{#if flowErr?.at === 'head'}<p class="acc-error" role="alert">{flowErr.text()}</p>{/if}
					{:else}
						<!-- One truth at a time: the live progress counter while a
						     pass runs (its total counts uploaded DOCUMENTS, deletions
						     pushing no payload) or while its traces come down, the
						     pending count only at rest. Side by side they read as a
						     contradiction (53/102 beside 104). -->
						<div class="acc-status">
							<p class="muted" role="status">
								{accountStatusText()}{#if !sync.syncing && sync.traces === null && pending !== null && pending > 0}
									({t.account.pendingLine(pending)}){/if}
							</p>
							<button
								class="btn acc-busy"
								aria-disabled={sync.syncing}
								onclick={() => {
									if (!sync.syncing) {
										void syncNowAsked();
									}
								}}
							>
								<span class="acc-cell">
									<span class="acc-label" class:off={sync.syncing}>{t.account.syncNow}</span>
									<span class="acc-label" class:off={!sync.syncing}>{t.account.statusSyncing}</span>
								</span>
							</button>
						</div>
						{#if sync.errorCode !== null}
							<p class="acc-error" role="alert">{t.account.syncError(sync.errorCode)}</p>
						{/if}
						{#if sync.expiredPendingAsk}
							<p class="acc-error" role="alert">{t.account.expiredSharedPending}</p>
						{/if}
					{/if}
				</div>
				{#if !account.authExpired && account.status !== 'pending_delete'}
					<!-- The head is no section: a rule at the page's level sets it
					     apart from the first one (app.css hr.head-rule). -->
					<hr class="head-rule" />
					<fieldset class="group">
						<legend>{t.account.devices}</legend>
						{#if info === null && infoErr !== null}
							<p class="acc-error" role="alert">{infoErr()}</p>
						{/if}
						{#if sessions.length > 0}
							<ul class="acc-devices">
								{#each sessions as s (s.id)}
									<li class="acc-device">
										<div class="acc-device-text">
											<span class="acc-device-name">{s.deviceName}</span>
											<span class="muted">({deviceFacts(s)})</span>
											<span class="muted small acc-device-dates">{deviceDates(s)}</span>
										</div>
										{#if s.current}
											{#if renaming}
												<span class="acc-rename-row acc-device-action">
													<input
														type="text"
														class="search acc-rename"
														aria-label={t.account.renameDevice}
														use:autofocus
														bind:value={renameValue}
														onkeydown={(e) => {
															if (e.key === 'Enter') {
																void commitRename();
															}
															// The box's own Escape: the page's is a
															// close, which this one is not.
															if (e.key === 'Escape') {
																e.stopPropagation();
																endRename();
															}
														}}
													/>
													<button class="btn" onclick={() => void commitRename()}>{t.common.ok}</button>
												</span>
											{:else}
												<button
													class="btn acc-device-action"
													bind:this={renameBtn}
													onclick={() => {
														renameValue = s.deviceName;
														renaming = true;
													}}
												>
													{t.account.renameDevice}
												</button>
											{/if}
										{:else}
											<button
												class="btn acc-device-action"
												aria-label={t.account.deviceRevokeLabel(s.deviceName)}
												onclick={() => void revoke(s.id)}
											>
												{t.account.deviceRevoke}
											</button>
										{/if}
									</li>
								{/each}
							</ul>
						{/if}
						<div class="acc-row">
							<button
								class="btn acc-busy"
								disabled={nav.recording}
								aria-disabled={asking === 'everywhere'}
								onclick={() => void startSudo('everywhere')}
							>
								<span class="acc-cell">
									<span class="acc-label" class:off={asking === 'everywhere'}>{t.account.signOutEverywhere}</span>
									<span class="acc-label" class:off={asking !== 'everywhere'}>{t.account.sendingCode}</span>
								</span>
							</button>
						</div>
						{#if sudo?.action === 'everywhere'}
							{@render sudoStep(sudo)}
						{/if}
						{#if nav.recording}
							<p class="muted">{t.account.recordingBlocked}</p>
						{/if}
						{#if flowErr?.at === 'devices'}<p class="acc-error" role="alert">{flowErr.text()}</p>{/if}
					</fieldset>
					<fieldset class="group">
						<legend>{t.account.dataLegend}</legend>
						<!-- A fresh sign-in's registry holds nothing of the
						     account until its first pass lands. -->
						{#if holdings && sync.lastSyncMs !== null}
							<p>{t.account.holdings(holdings)}</p>
						{/if}
						{#if info}
							<p class="muted">{t.account.storageLine(mb(info.bytesUsed), mb(info.quotaBytes))}</p>
						{/if}
						<div class="ext-links">
							<button class="ext-link" onclick={() => openFlights()}>{t.account.openLibrary}</button>
						</div>
						{#if account.mode === 'personal' && sync.unadopted > 0}
							<p class="muted">
								{t.account.unadoptedLine(sync.unadopted)}
								<button class="btn" onclick={() => void adoptPreexisting()}>
									{t.account.unadoptedAdd}
								</button>
							</p>
						{/if}
						<div class="acc-row">
							<!-- Building the copy takes seconds: the button reads its
							     running form from the press to the file. -->
							<button class="btn acc-busy" aria-disabled={downloading} onclick={() => void downloadData()}>
								<span class="acc-cell">
									<span class="acc-label" class:off={downloading}>{t.account.downloadAll}</span>
									<span class="acc-label" class:off={!downloading}>{t.account.downloadPreparing}</span>
								</span>
							</button>
						</div>
						<div class="ext-links">
							<button class="ext-link" onclick={() => openAboutPrivacy()}>{t.about.privacyHeading}</button>
							<a class="ext-link" href="https://loxodrome.fr/terms.html" target="_blank" rel="noopener noreferrer"
								>{t.account.termsLink}</a
							>
						</div>
						{#if flowErr?.at === 'data'}<p class="acc-error" role="alert">{flowErr.text()}</p>{/if}
					</fieldset>
					<fieldset class="group">
						<legend>{t.account.deleteLegend}</legend>
						<p class="muted">{account.mode === 'shared' ? t.account.deleteExplainShared : t.account.deleteExplain}</p>
						<div class="acc-row">
							<button
								class="btn acc-danger acc-busy"
								disabled={nav.recording}
								aria-disabled={asking === 'delete'}
								onclick={() => void startSudo('delete')}
							>
								<span class="acc-cell">
									<span class="acc-label" class:off={asking === 'delete'}>{t.account.deleteAccount}</span>
									<span class="acc-label" class:off={asking !== 'delete'}>{t.account.sendingCode}</span>
								</span>
							</button>
						</div>
						{#if sudo?.action === 'delete'}
							{@render sudoStep(sudo)}
						{/if}
						{#if nav.recording}
							<p class="muted">{t.account.recordingBlocked}</p>
						{/if}
						{#if flowErr?.at === 'delete'}<p class="acc-error" role="alert">{flowErr.text()}</p>{/if}
					</fieldset>
				{/if}
			{/if}
		</div>
	</div>
</SurfaceShell>

<!-- Outside the shell: a Back that closes the page meanwhile leaves the
     date said and the end waiting on it. No history entry, since it opens
     after the server call, when the press's activation may be spent. -->
{#if ackDate !== null}
	<ConfirmDialog
		mode="acknowledge"
		message={t.account.deleteStaged(fmtDate(ackDate))}
		confirmLabel={t.common.ok}
		backEntry={false}
		onConfirm={answerAck}
		onCancel={answerAck}
	/>
{/if}

{#snippet sudoStep(step: NonNullable<typeof sudo>)}
	<!-- The sudo re-verify, opened in place under the action it confirms. -->
	<div class="acc-sudo">
		<p class="muted">{t.account.sudoIntro(account.email ?? '')}</p>
		<label class="acc-field">
			{t.account.codeLabel}
			<input
				type="text"
				class="search acc-code"
				inputmode="numeric"
				autocomplete="off"
				maxlength="6"
				bind:value={step.code}
				onkeydown={(e) => {
					// The step's own Escape cancels it, the page staying.
					if (e.key === 'Escape' && !step.busy) {
						e.stopPropagation();
						sudo = null;
					}
				}}
			/>
		</label>
		{#if step.action === 'delete' && account.mode === 'personal'}
			<label class="check">
				<input type="checkbox" bind:checked={step.wipe} />
				{t.account.signOutWipeOption}
			</label>
		{/if}
		<div class="acc-row">
			<!-- Disabled until the code is whole. aria-disabled while it runs,
			     or while a sign-out does, keeps the focus on it. -->
			<button
				class="btn acc-busy"
				class:danger={step.action === 'delete'}
				disabled={step.code.length !== 6}
				aria-disabled={step.busy || accountMenu.signingOut}
				onclick={() => void submitSudo()}
			>
				<span class="acc-cell">
					<span class="acc-label" class:off={step.busy}>{t.account.sudoConfirm}</span>
					<span class="acc-label" class:off={!step.busy}>{t.account.confirming}</span>
				</span>
			</button>
			<button class="btn" disabled={step.busy} onclick={() => (sudo = null)}>
				{t.common.cancel}
			</button>
		</div>
		{#if step.err}<p class="acc-error" role="alert">{step.err()}</p>{/if}
	</div>
{/snippet}

<style>
	/* The caller-owned scroll body, the Offline page's. */
	.body {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 14px 16px 18px;
		font-size: 13px;
		line-height: 1.5;
	}

	/* The sections are flat (app.css, "A section is FLAT"): the body states
	   the inline padding they bleed back over, the 12 px every phone carrier
	   pads on a phone. Screen only. */
	@media screen {
		.body {
			--flat-bleed: 16px;
		}

		:global(:root.mobile-ui) .body {
			--flat-bleed: 12px;

			padding-inline: 12px;
		}

		/* One centred column on a wide page, its sections on the tabs'
		   12 px rhythm: a name and its action stay close however wide the
		   page. */
		.column {
			display: flex;
			flex-direction: column;
			gap: 12px;
			width: 100%;
			max-width: 640px;
			margin-inline: auto;
		}
	}

	.body p {
		margin: 0 0 4px;
	}

	/* The column's gap sits the head rule under the head's last line. */
	.acc-head > :last-child {
		margin-bottom: 0;
	}

	.acc-address {
		font-size: var(--fs-lg);
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.acc-status {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 8px;
		align-items: center;
		justify-content: space-between;
	}

	.acc-status p {
		margin: 0;
	}

	/* The page's two boxes take the shared .search look (app.css, the
	   .surface-panel carrier) at widths of their own. */
	.acc-rename {
		max-width: 14em;
	}

	.acc-code {
		max-width: 10em;
		letter-spacing: 0.3em;
		font-variant-numeric: tabular-nums;
	}

	:global(:root.touch-ui) .acc-rename,
	:global(:root.touch-ui) .acc-code {
		min-height: 44px;
	}

	.acc-field {
		display: flex;
		flex-direction: column;
		gap: 4px;
		margin: 6px 0;
	}

	.acc-row {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin: 8px 0 4px;
		align-items: center;
	}

	/* Two labels in one cell, Banner's busy form: the button keeps the
	   longer one's width while it works. */
	.acc-cell {
		display: inline-grid;
	}

	.acc-label {
		grid-area: 1 / 1;
	}

	.off {
		visibility: hidden;
	}

	.acc-busy[aria-disabled='true'] {
		cursor: progress;
	}

	.acc-error {
		color: var(--danger);
		margin: 6px 0;
	}

	.acc-danger {
		color: var(--danger);
	}

	.acc-devices {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	/* The name, its facts and dates wrap in the first column, and the row's
	   action stands on the name's line at the right edge, whatever its
	   label's length. */
	.acc-device {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 6px 10px;
		align-items: start;
	}

	.acc-device-text {
		display: flex;
		flex-wrap: wrap;
		gap: 0 6px;
		align-items: baseline;
		min-width: 0;
	}

	.acc-device-name {
		font-weight: 600;
		overflow-wrap: anywhere;
	}

	.acc-device-dates {
		flex-basis: 100%;
	}

	.acc-device-action {
		justify-self: end;
	}

	.acc-rename-row {
		display: inline-flex;
		gap: 6px;
		align-items: center;
	}

	.acc-sudo {
		border: 1px solid var(--border);
		border-radius: var(--radius-sm);
		padding: 8px 10px;
		margin-top: 8px;
	}

	/* On screen the step is a tonal block, not a box inside the page's box
	   (docs/workspace-surfaces.md "A section is flat"): its fields stay
	   white on it. Paper keeps the stroke. */
	@media screen {
		.acc-sudo {
			background: var(--surface-2);
			border-color: transparent;
		}

		/* The shared .search fill is the block's own. */
		.acc-sudo .acc-code {
			background: var(--surface);
			border-color: var(--border-strong);
		}
	}
</style>
