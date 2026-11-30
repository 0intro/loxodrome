<script lang="ts">
	/* The top of Offline data (docs/offline-maps.md, "The manager UI"): two
	 * faces in ONE grid cell, both always laid out and the other hidden, so
	 * the band keeps the taller face's height and everything below it stays
	 * put through a download's start, wait and end. At rest the storage: what
	 * the downloads hold, a segmented meter over the free space, and its
	 * legend, then the hint while the downloads hold zero bytes, or for a few
	 * seconds the run's outcome. While the queue has work its progress: the job out of
	 * how many, the share done, the bytes left at the rate, and what the
	 * queue waits for. The figures keep to one line and the condition to
	 * two lines it always takes, so a press, a rate measured or a wait
	 * changes no line count. The run's outcome is said to a screen reader
	 * once (`announce`). */
	import type { StoreFamily } from './storeFamily';

	interface Segment {
		key: StoreFamily;
		bytes: number;
		label: string;
		size: string;
	}

	interface Props {
		busy: boolean;
		lead: string;
		aside: string;
		segments: Segment[];
		/** The meter's full width in bytes: what is held plus what is free. */
		scale: number;
		meterLabel: string;
		/** A line in the legend's place: the run's outcome or the hint. */
		restLine: string | null;
		restDone: boolean;
		busyLead: string;
		busyAside: string;
		/** 0..1 over the known bytes, null with none known. */
		fraction: number | null;
		waiting: boolean;
		figures: string;
		condition: string;
		conditionDanger: boolean;
		/** The press's name, and its shorter words beside the figures. */
		stopAllLabel: string;
		stopAllShort: string;
		onStopAll: () => void;
		continueLabel: string | null;
		onContinue: (() => void) | null;
		/** What a screen reader hears once: the run's outcome. */
		announce: string;
	}

	let p: Props = $props();

	const pct = $derived(p.fraction === null ? null : Math.round(Math.min(1, Math.max(0, p.fraction)) * 100));
</script>

<div class="band">
	<div class="face" class:off={p.busy} aria-hidden={p.busy}>
		<p class="line">
			<span class="lead">{p.lead}</span>
			{#if p.aside}
				<span class="aside">{p.aside}</span>
			{/if}
		</p>
		<div class="meter" role="img" aria-label={p.meterLabel}>
			{#each p.segments as s (s.key)}
				<span style:background="var(--store-{s.key})" style:width="{p.scale > 0 ? (s.bytes / p.scale) * 100 : 0}%"></span>
			{/each}
			<span class="free"></span>
		</div>
		{#if p.restLine !== null}
			<p class="rest" class:done={p.restDone}>{p.restLine}</p>
		{:else}
			<ul class="legend">
				{#each p.segments as s (s.key)}
					<li>
						<span class="swatch" style:background="var(--store-{s.key})"></span>
						{s.label}
						<span class="num">{s.size}</span>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
	<div class="face" class:off={!p.busy} aria-hidden={!p.busy}>
		<p class="line">
			<span class="lead">{p.busyLead}</span>
			{#if p.busyAside}
				<span class="aside strong">{p.busyAside}</span>
			{/if}
		</p>
		<div
			class="bar"
			class:waiting={p.waiting}
			role="progressbar"
			aria-label={p.busyLead}
			aria-valuemin={0}
			aria-valuemax={100}
			aria-valuenow={pct ?? undefined}
			aria-valuetext={p.figures}
		>
			<span style:width="{pct ?? 0}%"></span>
		</div>
		<p class="figures">
			<span class="text" title={p.figures}>{p.figures}</span>
			<button
				type="button"
				class="text-btn"
				aria-label={p.stopAllLabel}
				tabindex={p.busy ? undefined : -1}
				onclick={p.onStopAll}>{p.stopAllShort}</button
			>
		</p>
		<p class="condition" class:danger={p.conditionDanger}>
			<span class="text" title={p.condition}>{p.condition}</span>
			{#if p.continueLabel !== null && p.onContinue !== null}
				<button type="button" class="text-btn" tabindex={p.busy ? undefined : -1} onclick={p.onContinue}>{p.continueLabel}</button>
			{/if}
		</p>
	</div>
	<p class="sr-only" role="status">{p.announce}</p>
</div>

<style>
	.band {
		display: grid;
		margin-inline: calc(-1 * var(--flat-bleed, 0px));
		padding: 0 var(--flat-bleed, 0) 12px;
		border-bottom: 1px solid var(--border);
	}

	.face {
		display: flex;
		flex-direction: column;
		gap: 7px;
		min-width: 0;
		grid-area: 1 / 1;
	}

	.face.off {
		visibility: hidden;
	}

	.line {
		display: flex;
		gap: 10px;
		align-items: baseline;
		margin: 0;
	}

	.lead {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		font-size: var(--fs-xl);
		font-weight: 600;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.aside {
		font-size: var(--fs-md);
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.aside.strong {
		font-weight: 600;
		color: var(--text);
	}

	/* A thin segmented bar: one block per family, a 2 px surface gap between
	   them, fully rounded ends, the free space the track. */
	.meter {
		display: flex;
		gap: 2px;
		height: 8px;
		overflow: hidden;
		border-radius: 999px;
	}

	.meter > span {
		flex: 0 0 auto;
		min-width: 3px;
	}

	.meter > .free {
		flex: 1 1 0;
		min-width: 0;
		background: var(--surface-3);
	}

	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: 2px 14px;
		margin: 0;
		padding: 0;
		font-size: var(--fs-sm);
		color: var(--text-muted);
		list-style: none;
	}

	.legend li {
		display: inline-flex;
		gap: 5px;
		align-items: center;
		white-space: nowrap;
	}

	.swatch {
		width: 8px;
		height: 8px;
		border-radius: 2px;
	}

	.num {
		color: var(--text);
		font-variant-numeric: tabular-nums;
	}

	.rest {
		margin: 0;
		font-size: var(--fs-sm);
		color: var(--text-muted);
	}

	.rest.done {
		color: var(--status-active);
	}

	.bar {
		height: 8px;
		overflow: hidden;
		background: var(--surface-3);
		border-radius: 999px;
	}

	.bar > span {
		display: block;
		height: 100%;
		background: var(--accent);
		border-radius: inherit;
	}

	.bar.waiting > span {
		background: var(--text-muted);
	}

	.figures,
	.condition {
		display: flex;
		gap: 10px;
		align-items: center;
		margin: 0;
		font-size: var(--fs-sm);
	}

	.text {
		flex: 1;
		min-width: 0;
		font-variant-numeric: tabular-nums;
	}

	.figures .text {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* Two lines, always taken: a long condition (the wake note in French)
	   wraps into the second, and a short one leaves it empty. */
	.condition .text {
		display: -webkit-box;
		min-height: 2lh;
		overflow: hidden;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
	}

	/* Its press on the first line, beside the words it answers. */
	.condition {
		align-items: flex-start;
		color: var(--text-muted);
	}

	/* The condition's press sits a full touch target below the figures'
	   (Stop all asks first, Continue on mobile data does not). */
	:global(:root.touch-ui) .condition {
		margin-top: 18px;
	}

	.condition.danger {
		color: var(--danger);
	}

	/* The worded actions keep the line's height: their touch floor reaches
	   into the band's air rather than growing the line. */
	.text-btn {
		margin: -4px -8px;
	}

	:global(:root.touch-ui) .text-btn {
		margin-block: -12px;
	}
</style>
