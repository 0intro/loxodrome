<script lang="ts">
	/* The SIGMET layer's word on a failed refresh of the feeds the view
	 * needs (state/sigmets.svelte.ts sigmetMapOutage), in the map's
	 * bottom-left column of readouts. The advisories it still draws are the
	 * last answer's, which lacks those issued since, so the map says since
	 * when, or that the feed never answered, naming the feed when the view
	 * needs both and the other answered, rather than read as a quiet sky:
	 * the radar's rule, in its danger ink (docs/sigmets.md). The words ride
	 * a live region that is always there, out of the column's flow, as the
	 * radar strip's do, quiet while the Weather tab's own line says them,
	 * and it says once that the feeds answer again. Pointer-inert, like the
	 * readouts under it. */
	import { formatZuluNear, zuluNearDated } from '$lib/format/datetime';
	import { coverage } from '$lib/state/coverage.svelte';
	import { t } from '$lib/state/i18n.svelte';
	import { notamState } from '$lib/state/notam.svelte';
	import { sigmetMapOutage, sigmetMapRecovered, sigmets } from '$lib/state/sigmets.svelte';

	const outage = $derived(sigmetMapOutage(coverage.viewport));
	const recovered = $derived(sigmetMapRecovered(coverage.viewport));
	const text = $derived.by(() => {
		if (!outage) {
			return '';
		}
		// The minute tick dates a stamp the day has moved past.
		void notamState.tick;
		const words = t.weather.sigmetsOutage[outage.feed ?? 'all'];
		if (outage.sinceMs === 0) {
			return words.unavailable;
		}
		const now = Date.now();
		return words.since({ time: formatZuluNear(outage.sinceMs, now), dated: zuluNearDated(outage.sinceMs, now) });
	});
	const live = $derived(sigmets.tabOpen ? '' : outage ? text : recovered ? t.weather.sigmetsRefreshed : '');
</script>

<span class="sr-only" aria-live="polite">{live}</span>
{#if outage}
	<div class="sigmet-outage map-readout no-print" aria-hidden="true">{text}</div>
{/if}

<style>
	/* A flat readout of the map's family (app.css .map-readout), the terrain
	   legend's and the cursor badge's, in the danger ink. */
	.sigmet-outage {
		font-weight: 600;
		color: var(--danger);
	}

	/* A finger's reading distance, the terrain legend's. */
	:global(:root.touch-ui) .sigmet-outage {
		font-size: 12px;
	}
</style>
