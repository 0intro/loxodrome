<script lang="ts">
	/* One row of Offline data, every family alike (docs/offline-maps.md,
	 * "The manager UI"): the name with at most one state chip, the constant
	 * note, one status line swapped in place, then two control columns
	 * always reserved, the action in its ring and the ⋮ menu, so actions
	 * align down the list and a row keeps its place through every state. */
	import Icon from '../Icon.svelte';
	import ProgressRing from '../ProgressRing.svelte';
	import { keepWhole } from './keepWhole';
	import type { RowAction, RowView } from './rowView';

	interface Props {
		row: RowView;
		menuOpen?: boolean;
		onMenu?: ((row: RowView, anchor: DOMRect) => void) | undefined;
	}

	let { row, menuOpen = false, onMenu }: Props = $props();

	const GLYPH: Record<RowAction['kind'], string> = {
		download: 'download',
		remove: 'x',
		pause: 'pause',
		cancel: 'stop',
		resume: 'play',
		update: 'refresh-cw',
		retry: 'refresh-cw',
	};

	const action = $derived(typeof row.action === 'object' ? row.action : null);
</script>

{#snippet words(text: string)}
	{#each keepWhole(text) as part, i (i)}
		{#if part.whole}<span class="whole">{part.text}</span>{:else}{part.text}{/if}
	{/each}
{/snippet}

<div class="pack" data-key={row.key} data-state={row.state}>
	<div class="pack-text">
		<p class="pack-name">
			<span>{@render words(row.name)}</span>
			{#if row.chip}
				<span class="state-chip {row.chip.tone}">{row.chip.text}</span>
			{/if}
		</p>
		{#if row.note}
			<p class="pack-note">{@render words(row.note)}</p>
		{/if}
		<!-- A row with a press keeps its status line even empty, so the
		     press never changes its line count. -->
		{#if row.status || row.action !== null}
			<p
				class="pack-status"
				class:live={row.tone === 'live'}
				class:fail={row.tone === 'fail'}
				title={row.status || undefined}
			>
				{#if row.status}{@render words(row.status)}{/if}
			</p>
		{/if}
		{#if row.extra}
			<p class="pack-status extra">{row.extra}</p>
		{/if}
	</div>
	<span class="pack-act">
		{#if row.action === 'held'}
			<span class="held" title={row.status}><Icon name="check" size={15} /></span>
		{:else if action}
			<span class="ring-slot">
				<ProgressRing
					kind={action.ring}
					fraction={action.fraction}
					tone={action.tone}
					label={row.name}
					valuetext={row.status}
				/>
			</span>
			<button
				type="button"
				class="icon-btn"
				class:muted={action.tone === 'muted'}
				class:danger={action.tone === 'danger'}
				title={action.label}
				aria-label={action.label}
				onclick={action.run}
			>
				<Icon name={GLYPH[action.kind]} size={action.kind === 'pause' || action.kind === 'remove' || action.kind === 'cancel' ? 15 : 16} />
			</button>
		{/if}
	</span>
	<span class="pack-menu">
		{#if row.menu.length > 0}
			<button
				type="button"
				class="icon-btn"
				class:open={menuOpen}
				aria-expanded={menuOpen}
				title={row.moreLabel}
				aria-label={row.moreLabel}
				onclick={(e) => onMenu?.(row, e.currentTarget.getBoundingClientRect())}
			>
				<Icon name="more-vertical" size={18} />
			</button>
		{/if}
	</span>
</div>

<style>
	.pack {
		--ctl: 36px;

		display: grid;
		grid-template-columns: minmax(0, 1fr) var(--ctl) var(--ctl);
		column-gap: 2px;
		align-items: center;
		padding: 8px 0;
		border-top: 1px solid var(--border);
	}

	/* A section's rows run to the box's edges like the section's own
	   hairline, their text at its inset, the controls a few pixels further
	   out so the ring's edge, not its box, lines up with the text. Screen
	   only, after the row's own padding, which would win at the same
	   weight. */
	@media screen {
		.pack {
			margin-inline: calc(-1 * var(--flat-inset, 0px));
			padding-inline: var(--flat-inset, 0);
			padding-right: max(0px, calc(var(--flat-inset, 0px) - 4px));
		}

		:global(:root.touch-ui) .pack {
			padding-right: max(0px, calc(var(--flat-inset, 0px) - 6px));
		}
	}

	:global(:root.touch-ui) .pack {
		--ctl: 44px;

		padding-block: 5px;
	}

	.pack-text {
		display: flex;
		flex-direction: column;
		gap: 1px;
		min-width: 0;
	}

	.pack-name {
		display: flex;
		flex-wrap: wrap;
		gap: 2px 8px;
		align-items: center;
		margin: 0;
		font-size: var(--fs-lg);
		font-weight: 600;
		line-height: 1.35;
	}

	.pack-note,
	/* A line even empty, so a row's first words take no new one. */
	.pack-status {
		min-height: 1lh;
		margin: 0;
		font-size: var(--fs-sm);
		line-height: 1.4;
		color: var(--text-muted);
	}

	.whole {
		white-space: nowrap;
	}

	/* One line in every state, its words in the title past the edge: a
	   line that wrapped at rest would lose one at the press, and every row
	   below would move. */
	.pack-status:not(.extra) {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.pack-status.live {
		color: var(--text);
		font-variant-numeric: tabular-nums;
	}

	.pack-status.fail {
		color: var(--danger);
	}

	.pack-status.extra {
		color: var(--accent);
	}

	.pack-act,
	.pack-menu {
		position: relative;
		display: grid;
		place-items: center;
		width: var(--ctl);
		height: var(--ctl);
	}

	/* Above the button in the paint order, so a tap must pass through it to
	   the press beneath. */
	.ring-slot {
		position: absolute;
		top: 50%;
		left: 50%;
		margin: -16px 0 0 -16px;
		pointer-events: none;
	}

	.pack-act .icon-btn,
	.pack-menu .icon-btn {
		width: 32px;
		height: 32px;
		border-radius: 50%;
	}

	:global(:root.touch-ui) .pack-act .icon-btn,
	:global(:root.touch-ui) .pack-menu .icon-btn {
		width: 44px;
		height: 44px;
	}

	.pack-act .icon-btn {
		color: var(--accent);
	}

	.pack-act .icon-btn.muted {
		color: var(--text);
	}

	.pack-act .icon-btn.danger {
		color: var(--danger);
	}

	.pack-menu .icon-btn {
		color: var(--text-muted);
	}

	.pack-menu .icon-btn.open {
		color: var(--text);
		background: var(--surface-3);
	}

	.held {
		display: grid;
		place-items: center;
		width: 26px;
		height: 26px;
		color: var(--status-active);
		background: color-mix(in srgb, var(--status-active) 13%, var(--surface));
		border-radius: 50%;
	}
</style>
