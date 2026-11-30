<script lang="ts">
	/* The account popup's standing host (state/accountMenu.svelte.ts), the
	 * PlanHost of the account: the popup under the toolbar chip on a
	 * desktop, and the question a sign-out raises from either of the
	 * popup's hosts. Mounted once in App, outside the workspace a phone page
	 * makes inert. The phone's app menu shows the same body as its second
	 * level (Toolbar.svelte), and a question raised there stands here, over
	 * the sheet, so stepping the level up or a layout flip keeps it. */
	import AccountMenuBody from './AccountMenuBody.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import HeadOverlay from './HeadOverlay.svelte';
	import { signOutQuestionText } from './accountText';
	import { accountMenu, answerSignOut, closeAccountMenu } from '$lib/state/accountMenu.svelte';
	import { t } from '$lib/state/i18n.svelte';

	const question = $derived(
		accountMenu.question !== null ? signOutQuestionText(accountMenu.question, t.account) : '',
	);
	// The answer names the press: a deletion asks over Delete my account.
	const answer = $derived(
		accountMenu.question?.action === 'delete'
			? t.account.deleteAccount
			: accountMenu.question?.action === 'everywhere'
				? t.account.signOutEverywhere
				: t.account.signOutAction,
	);
</script>

<HeadOverlay
	open={accountMenu.open}
	x={accountMenu.anchor.x}
	y={accountMenu.anchor.y}
	title={t.account.title}
	minWidthPx={280}
	onClose={closeAccountMenu}
>
	<AccountMenuBody onDone={closeAccountMenu} />
</HeadOverlay>

{#if accountMenu.question !== null}
	<ConfirmDialog
		message={question}
		confirmLabel={answer}
		danger
		onConfirm={() => answerSignOut(true)}
		onCancel={() => answerSignOut(false)}
	/>
{/if}
