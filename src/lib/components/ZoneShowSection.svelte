<script lang="ts">
	/* "Always show zones" (docs/zone-activity.md, "The map"): the states in
	   which a zone shows whatever its layer, the reach of an activation to
	   come, the box adding to the temporary zones those the chart prints,
	   and the key to how each state and each family is drawn. One section for both apps: the
	   Layers tab mounts it with the raptor zones' line and the pilot's notes
	   in its note, the NOTAM Viewer's layers popover with neither, having
	   no raptor layer and taking no notes. While "Show only route airspaces"
	   applies (`routeOnly`, the flight app's alone), the route decides: its
	   zones show in every state and the others stay hidden, so the levels,
	   the reach and the box stand aside, disabled under a line saying so. */
	import {
		filter,
		REACH_CHOICES_H,
		setZoneReach,
		setZoneScope,
		setZoneShow,
		ZONE_SHOW_LEVELS,
		zoneShowAtLeast,
	} from '$lib/state/filter.svelte';
	import { t } from '$lib/state/i18n.svelte';
	import { ZSM_INK, ZSM_SWATCH } from '$lib/map/palette';
	import ZoneSwatch from './ZoneSwatch.svelte';

	let {
		raptors,
		notes,
		routeOnly = false,
	}: { raptors: boolean; notes: boolean; routeOnly?: boolean | undefined } = $props();

	const name = $props.id();
</script>

<fieldset class="group zone-show">
	<legend>{t.layers.zoneShow.legend}</legend>
	{#each ZONE_SHOW_LEVELS as level (level)}
		<div class="level">
			<label class="check">
				<input
					type="radio"
					{name}
					value={level}
					checked={filter.zoneShow === level}
					disabled={routeOnly}
					onchange={() => setZoneShow(level)}
				/>
				<span>{t.layers.zoneShow.levels[level]}</span>
			</label>
			{#if level === 'coming'}
				<select
					aria-label={t.layers.zoneShow.reachAria}
					value={String(filter.window.reachH)}
					disabled={routeOnly || !zoneShowAtLeast('coming')}
					onchange={(e) => {
						const v = e.currentTarget.value;
						setZoneReach(v === 'null' ? null : Number(v));
					}}
				>
					{#each REACH_CHOICES_H as h (String(h))}
						<option value={String(h)}>{h === null ? t.layers.zoneShow.reachAll : t.layers.zoneShow.reachHours(h)}</option>
					{/each}
				</select>
			{/if}
		</div>
	{/each}
	<label class="check all-zones">
		<input
			type="checkbox"
			checked={filter.zoneScope === 'all'}
			disabled={routeOnly || filter.zoneShow === 'none'}
			onchange={(e) => setZoneScope(e.currentTarget.checked ? 'all' : 'temporary')}
		/>
		<span>{t.layers.zoneShow.allZones}</span>
	</label>
	{#if routeOnly}
		<p class="muted small">{t.layers.zoneShow.routeOnly}</p>
	{/if}
	<p class="muted small">{t.layers.zoneShow.note(notes)}</p>
	<ul class="zone-key" aria-label={t.layers.zoneShow.statesAria}>
		<li><span class="sw"><ZoneSwatch state="active" family="aip" /></span><span>{t.layers.zoneShow.active}</span></li>
		<li><span class="sw"><ZoneSwatch state="may" family="aip" /></span><span>{t.layers.zoneShow.may}</span></li>
		<li><span class="sw"><ZoneSwatch state="later" family="aip" /></span><span>{t.layers.zoneShow.later}</span></li>
	</ul>
	<ul class="zone-key families" aria-label={t.layers.zoneShow.familiesAria}>
		<li>
			<span class="sw">
				<ZoneSwatch state="active" family="aip" />
				<ZoneSwatch state="active" family="aip" category="transit" />
			</span>
			<span>{t.layers.zoneShow.aip}</span>
		</li>
		<li><span class="sw"><ZoneSwatch state="active" family="sup" /></span><span>{t.layers.zoneShow.sup}</span></li>
		<li><span class="sw"><ZoneSwatch state="active" family="notam" /></span><span>{t.layers.zoneShow.notam}</span></li>
		{#if raptors}
			<li>
				<span class="sw"><span class="zsm" style:background={ZSM_SWATCH} style:box-shadow="inset 0 0 0 1px {ZSM_INK}"></span></span>
				<span>{t.layers.zoneShow.zsm}</span>
			</li>
		{/if}
	</ul>
</fieldset>

<style>
	.level {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.level select {
		margin-left: auto;
	}

	/* The box adds to the states above it: set apart from their list. */
	.all-zones {
		margin-top: 4px;
	}

	/* The reach is a target in flight too: the touch floor of the rows. */
	:global(:root.touch-ui) .level select {
		min-height: 44px;
	}

	/* The key's rows, set at the radio's text. */
	.zone-key {
		display: flex;
		flex-direction: column;
		gap: 2px;
		margin: 4px 0 0;
		padding: 0 0 0 24px;
		list-style: none;
		font-size: var(--fs-xs);
		color: var(--text-muted);
	}

	.zone-key li {
		display: flex;
		gap: 6px;
		align-items: center;
	}

	/* One column for the swatches, two wide for the AIP's two inks, so every
	   row's words start together. */
	.sw {
		display: inline-flex;
		flex: none;
		gap: 4px;
		width: 60px;
	}

	.families {
		margin-top: 8px;
	}

	/* The raptor zones' fill at the layer's own swatch, ZoneSwatch's size. */
	.zsm {
		flex: none;
		width: 26px;
		height: 12px;
		margin: 1px;
	}
</style>
