<script lang="ts">
	/* The plan's terrain pins in the Route tab's Planning options, beside
	 * the two corridor widths that decide what they pin: Offline data's own
	 * row (terrainRow.ts), its ring and its menu, the menu ending on the way
	 * to Offline data. The Android shell pins: a browser draws the row only
	 * while it holds pins, their Delete in the menu. */
	import ConfirmDialog from '../ConfirmDialog.svelte';
	import HeadOverlay from '../HeadOverlay.svelte';
	import Icon from '../Icon.svelte';
	import OfflineRow from './OfflineRow.svelte';
	import { manageExtra, terrainRowServed, terrainRowView } from './terrainRow';
	import type { RowView } from './rowView';
	import { isNativeApp } from '$lib/native/platform';
	import {
		ensureTerrainPinStats,
		offlineTerrain,
		plannedTileCount,
		refreshPlanCoverage,
	} from '$lib/state/offlineTerrain.svelte';

	const canDownload = isNativeApp();

	// The row's line is the store's: read it once a mount.
	void ensureTerrainPinStats();

	let confirm = $state<{ message: string; label: string; run: () => void } | null>(null);
	let menu = $state<{ x: number; y: number } | null>(null);
	const MENU_W = 260;

	const row = $derived(
		terrainRowView((message, label, run) => (confirm = { message, label, run }), canDownload, manageExtra()),
	);
	const served = $derived(terrainRowServed(row, canDownload));

	// And what of THIS plan the pins hold, read again whenever the plan's
	// corridors (every input, through the tile count) or the pins move.
	$effect(() => {
		if (!served) {
			return;
		}
		void plannedTileCount();
		void offlineTerrain.count;
		void offlineTerrain.newestTs;
		void refreshPlanCoverage();
	});
</script>

{#if served}
	<OfflineRow
		{row}
		menuOpen={menu !== null}
		onMenu={(_r: RowView, anchor: DOMRect) => (menu = { x: Math.max(8, anchor.right - MENU_W), y: anchor.bottom + 4 })}
	/>
{/if}

<HeadOverlay
	open={menu !== null}
	x={menu?.x ?? 0}
	y={menu?.y ?? 0}
	title={row.name}
	minWidthPx={MENU_W}
	onClose={() => (menu = null)}
>
	{#each row.menu as item (item.label)}
		<button
			type="button"
			class="item"
			class:danger={item.danger}
			onclick={() => {
				const run = item.run;
				menu = null;
				run();
			}}
		>
			<Icon name={item.icon} size={14} />
			{item.label}
		</button>
	{/each}
</HeadOverlay>

{#if confirm}
	<ConfirmDialog
		message={confirm.message}
		confirmLabel={confirm.label}
		danger
		onConfirm={() => {
			const c = confirm;
			confirm = null;
			c?.run();
		}}
		onCancel={() => (confirm = null)}
	/>
{/if}
