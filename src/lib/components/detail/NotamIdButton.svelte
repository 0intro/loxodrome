<script lang="ts">
	/* The NOTAM id button of the detail panels: navigates to the NOTAM as a
	 * linked navigation (the panel keeps a "Back to ..." arrow) and flashes
	 * the NOTAM on the map while pointed at, held in useHover: a list's
	 * filter or a new briefing takes the button away under a still pointer,
	 * which fires no leave event. Letting go restores the panel's own
	 * selection. */
	import { t } from '$lib/state/i18n.svelte';
	import type { IndexedNotam } from '$lib/state/notam.svelte';
	import { navigateToNotam } from '$lib/state/ui.svelte';
	import { useHover } from '$lib/components/featureHover.svelte';

	interface Props {
		item: IndexedNotam;
		/** Tooltip; the open-NOTAM tip unless the context says more. */
		title?: string | undefined;
	}
	let { item, title }: Props = $props();

	const hover = useHover(() => ({ kind: 'notam', index: item.index }));
</script>

<button
	type="button"
	class="notam-id-btn"
	onclick={() => navigateToNotam(item.index)}
	onpointerenter={() => hover.set('notam')}
	onpointerleave={() => hover.set(null)}
	title={title ?? t.detail.openNotamTip}
>{item.notam.id}</button>

<style>
	.notam-id-btn {
		align-self: flex-start;
		padding: 0;
		font: inherit;
		font-weight: 700;
		color: var(--accent);
		background: transparent;
		border: none;
		cursor: pointer;
	}

	.notam-id-btn:hover {
		text-decoration: underline;
	}

	.notam-id-btn:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
	}
</style>
