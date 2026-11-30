<script lang="ts">
	/* A zone's look in one state, as the map draws it (docs/zone-activity.md,
	   "The map"): hatched whole when active, the chart's band inside its edge
	   when it may be active, a dashed outline when it comes later in the
	   period. An airspace in its category's activation ink
	   (map/activationLayer.ts), its chart symbol as the chart draws it: the
	   R / D band in the chart's red (map/decoPaint.ts), the TRA / TSA line
	   alone in its orange (map/airspaceSymbology.ts). A supplement's zone in
	   its magenta, a zone a NOTAM creates in the NOTAM areas' orange. The
	   patterns are HatchDefs' (both map views mount it), read by id like the
	   map's own paths, and the inks are the map's fixed ones
	   (map/supaipLayer.ts, map/notamLayer.ts). */
	import { ACTIVATION_STROKE, SIA } from '$lib/map/palette';

	interface Props {
		state: 'active' | 'may' | 'later';
		family?: 'aip' | 'sup' | 'notam';
		/** An airspace's category, of the two the zones always shown are. */
		category?: 'restricted' | 'transit';
	}

	let { state, family = 'sup', category = 'restricted' }: Props = $props();

	const CHART = { restricted: SIA.zone, transit: SIA.tra } as const;

	const uid = $props.id();
	const aip = $derived(family === 'aip');
	const ink = $derived(
		aip ? (state === 'may' ? CHART[category] : ACTIVATION_STROKE[category]) : family === 'notam' ? '#ff7800' : '#c2185b',
	);
	const hatch = $derived(aip ? `hatch-${category}` : family === 'notam' ? 'hatch-notam' : 'hatch-supaip');
	const band = $derived(!(aip && category === 'transit'));
</script>

<svg class="zone-swatch" width="28" height="14" viewBox="0 0 28 14" aria-hidden="true" focusable="false">
	<defs>
		<clipPath id="{uid}-inside"><rect x="1" y="1" width="26" height="12" /></clipPath>
	</defs>
	{#if state === 'active'}
		<rect x="1" y="1" width="26" height="12" fill="url(#{hatch})" stroke={ink} stroke-width="1.5" />
	{:else if state === 'may'}
		{#if band}
			<rect
				x="1"
				y="1"
				width="26"
				height="12"
				fill="none"
				stroke="url(#{hatch}-band)"
				stroke-width="8"
				clip-path="url(#{uid}-inside)"
			/>
		{/if}
		<rect x="1" y="1" width="26" height="12" fill="none" stroke={ink} stroke-width="1.2" />
	{:else}
		<rect x="1" y="1" width="26" height="12" fill="none" stroke={ink} stroke-width="1.2" stroke-dasharray="4 3" />
	{/if}
</svg>

<style>
	.zone-swatch {
		flex: none;
		vertical-align: middle;
	}
</style>
