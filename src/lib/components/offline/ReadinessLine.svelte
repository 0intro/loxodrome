<script lang="ts">
	/* What the planned flight keeps offline (docs/offline-maps.md, "The
	 * readiness line"): a verdict (ready, or what still needs a connection,
	 * each item a download can cure a link to its row), the live data's
	 * standing caveat, then every item behind a disclosure. The items are
	 * offline/readiness.ts's, worded here. */
	import Icon from '../Icon.svelte';
	import { t } from '$lib/state/i18n.svelte';
	import { CHART_LAYERS } from '$lib/map/chartOverlays';
	import { baseLayerDef } from '$lib/map/baseLayers';
	import { basemapPackDef } from '$lib/offline/basemapPacks';
	import { mapOffline, readinessNeeds, readinessVerdict, type ReadyItem } from '$lib/offline/readiness';
	import type { BaseLayerId } from '$lib/state/layers.svelte';
	import { briefingAge } from '../briefingText';

	let {
		items,
		checking = false,
		onGo,
		canGo = () => true,
	}: {
		items: ReadyItem[];
		/** Whether a reading of the plan's terrain or plates is still to
		 *  land: the line claims nothing ready until it does. */
		checking?: boolean;
		onGo: (item: ReadyItem) => void;
		/** Whether the surface shows the row that cures this item now. */
		canGo?: (item: ReadyItem) => boolean;
	} = $props();

	let open = $state(false);

	const needs = $derived(readinessNeeds(items));
	const verdict = $derived(readinessVerdict(items, checking));

	const chartName = (id: string): string => CHART_LAYERS.find((d) => d.id === id)?.label ?? id;
	const baseName = (id: string): string => baseLayerDef(id as BaseLayerId).label;

	/** Whether Offline data holds the row that cures it, shown now. */
	const linkable = (i: ReadyItem): boolean => i.kind !== 'briefing' && i.kind !== 'weather' && canGo(i);
	/** All held: what the map keeps offline qualifies the verdict. */
	const allReady = $derived.by((): string => {
		switch (mapOffline(items)) {
			case 'held':
				return t.offline.readyAll;
			case 'viewed':
				return t.offline.readyAllViewed;
			default:
				return t.offline.readyAllMapOnline;
		}
	});

	/** What the live region says: the verdict's kind alone, so a count
	 *  moving inside it (a terrain sweep's) says nothing again. */
	const spoken = $derived(verdict === 'ready' ? allReady : verdict === 'needs' ? t.offline.readyNeedsSpoken : '');

	/** The item as the verdict names it. */
	function short(i: ReadyItem): string {
		switch (i.kind) {
			case 'chart':
				return chartName(i.id);
			case 'basemap':
				return baseName(i.id);
			case 'terrain':
				return t.offline.readyTerrainShort(i);
			case 'vac':
				return t.offline.readyVacShort(i);
			case 'data':
				return t.offline.readyDataShort;
			case 'briefing':
				return t.offline.readyBriefingShort;
			case 'weather':
				return t.offline.readyWeather;
		}
	}

	/** The item as the details list says it. */
	function long(i: ReadyItem): string {
		switch (i.kind) {
			case 'chart':
				return i.status === 'ready'
					? t.offline.readyHeld(chartName(i.id))
					: i.status === 'missing'
						? t.offline.readyMissing(chartName(i.id))
						: t.offline.readyOnline(chartName(i.id));
			case 'basemap':
				return i.status === 'ready'
					? t.offline.readyBasemapHeld({ name: baseName(i.id), zoom: basemapPackDef(i.id as BaseLayerId)?.maxNativeZoom ?? 0 })
					: i.status === 'missing'
						? t.offline.readyMissing(baseName(i.id))
						: i.viewed
							? t.offline.readyViewed(baseName(i.id))
							: t.offline.readyOnline(baseName(i.id));
			case 'terrain':
				return t.offline.readyTerrain(i);
			case 'vac':
				return t.offline.readyVac(i);
			case 'data':
				return i.status === 'missing' || !i.cycle
					? t.offline.readyDataMissing
					: i.status === 'partial'
						? t.offline.readyDataExpired(i.cycle)
						: t.offline.readyData(i.cycle);
			case 'briefing':
				return i.status === 'missing' || i.at === null
					? t.offline.readyBriefingNone
					: i.status === 'ready'
						? t.offline.readyBriefing(briefingAge(i.at, Date.now()))
						: t.offline.readyBriefingShortOf(briefingAge(i.at, Date.now()));
			case 'weather':
				return t.offline.readyWeather;
		}
	}

	const GLYPH = { ready: 'check', partial: 'alert-triangle', missing: 'alert-triangle', live: 'info' } as const;
</script>

<p class="verdict" class:ok={verdict === 'ready'} class:miss={verdict === 'needs'} class:checking={verdict === 'checking'}>
	<span class="ico"
		>{#if verdict === 'ready'}<Icon name="check" size={16} />{:else if verdict === 'needs'}<Icon
				name="alert-triangle"
				size={16}
			/>{/if}</span
	>
	{#if verdict === 'needs'}
		<span
			>{t.offline.readyNeeds}
			{#each needs as item, n (n)}{n > 0 ? ', ' : ''}{#if linkable(item)}<button
						type="button"
						class="link"
						onclick={() => onGo(item)}>{short(item)}</button
					>{:else}{short(item)}{/if}{/each}.</span
		>
	{:else}
		<span>{verdict === 'ready' ? allReady : t.offline.readyChecking}</span>
	{/if}
</p>
<p class="sr-only" role="status">{spoken}</p>
<p class="caveat">{t.offline.readyLive}</p>
<button
	type="button"
	class="text-btn more"
	aria-expanded={open}
	aria-controls="offline-ready-list"
	onclick={() => (open = !open)}
>
	{t.offline.readyDetails}
	<span class="chev"><Icon name="chevron-down" size={14} /></span>
</button>
<ul class="list" id="offline-ready-list" hidden={!open}>
	{#each items as item, n (n)}
		<li class={item.status}>
			<span class="g"><Icon name={GLYPH[item.status]} size={14} /></span>
			{long(item)}
		</li>
	{/each}
</ul>

<style>
	.verdict {
		display: flex;
		gap: 8px;
		align-items: flex-start;
		margin: 2px 0 0;
		font-size: var(--fs-md);
	}

	.verdict .ico {
		display: grid;
		flex: none;
		inline-size: 16px;
		margin-top: 1px;
	}

	.verdict.checking {
		color: var(--text-muted);
	}

	.verdict.ok .ico {
		color: var(--status-active);
	}

	.verdict.miss .ico {
		color: var(--workbook-orange);
	}

	/* A link in running text: the accent's ink, its touch floor reaching into
	   the air around it rather than growing the line. */
	.link {
		display: inline;
		padding: 0;
		font: inherit;
		color: var(--accent);
		text-align: left;
		cursor: pointer;
		background: none;
		border: none;
		border-radius: var(--radius-sm);
	}

	/* The touch floor reaches into the air around the words: an inline
	   box's vertical padding takes the finger and leaves the line as it is. */
	:global(:root.touch-ui) .link {
		padding-block: 12px;
		margin-block: -12px;
	}

	/* The shared controls' press (app.css), the tap flash being off. */
	.link:active {
		box-shadow: inset 0 0 0 100vmax var(--press);
	}

	@media (hover: hover) {
		.link:hover {
			text-decoration: underline;
		}
	}

	.link:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
	}

	.caveat {
		margin: 2px 0 0 24px;
		font-size: var(--fs-sm);
		color: var(--text-muted);
	}

	.more {
		margin: 2px 0 0 16px;
	}

	.more .chev {
		display: grid;
		transition: transform 0.15s ease;
	}

	.more[aria-expanded='false'] .chev {
		transform: rotate(-90deg);
	}

	.list {
		display: grid;
		gap: 3px;
		margin: 4px 0 0 24px;
		padding: 0;
		font-size: var(--fs-sm);
		list-style: none;
	}

	.list[hidden] {
		display: none;
	}

	.list li {
		display: flex;
		gap: 7px;
		align-items: center;
	}

	.list .g {
		display: grid;
		flex: none;
	}

	.list .ready .g {
		color: var(--status-active);
	}

	.list .partial .g,
	.list .missing .g {
		color: var(--workbook-orange);
	}

	.list .live {
		color: var(--text-muted);
	}
</style>
