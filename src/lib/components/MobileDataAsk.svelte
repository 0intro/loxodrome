<script lang="ts">
	/* The question before a download on mobile data, one host for every door
	 * (state/mobileDataAsk.svelte.ts). */
	import ConfirmDialog from './ConfirmDialog.svelte';
	import { t } from '$lib/state/i18n.svelte';
	import { formatPackBytes } from '$lib/offline/packStore';
	import { answerMobileData, mobileDataAsk } from '$lib/state/mobileDataAsk.svelte';
</script>

{#if mobileDataAsk.start}
	<ConfirmDialog
		message={mobileDataAsk.bytes === null
			? t.offline.mobileDataAskUnsized
			: t.offline.mobileDataAsk(formatPackBytes(mobileDataAsk.bytes))}
		confirmLabel={t.offline.download}
		onConfirm={() => answerMobileData(true)}
		onCancel={() => answerMobileData(false)}
	/>
{/if}
