<script lang="ts">
	import { untrack } from 'svelte';
	import { decodeQ, t, fmtDecimal } from '$lib/state/i18n.svelte';

	function airspaceTypeName(type: string): string {
		return (t.data.airspaceTypes as Record<string, string>)[type] ?? type;
	}

	// Same widened lookup for the open airport-type field, falling back to
	// the canonical English helper (the AirportDetail pattern).
	function airportTypeName(type: string): string {
		return (t.data.airportTypes as Record<string, string>)[type] ?? prettyAirportType(type);
	}
	import { contextMenu, closeContextMenu } from '$lib/state/contextMenu.svelte';
	import { pinVacChart, previewVacChart, vacPin } from '$lib/state/vacPin.svelte';
	import { hoverFeature, clearHover } from '$lib/map/selectionHighlight';
	import { airportSwatchColor } from '$lib/map/airportSymbols';
	import { hoverSupaipZone } from '$lib/map/supaipLayer';
	import { hoverZsm } from '$lib/map/zsmLayer';
	import { zsmLabel } from '$lib/data/zsm';
	import { ZSM_INK, ZSM_SWATCH } from '$lib/map/palette';
	import { useSigmetHover } from '$lib/components/sigmetHover.svelte';
	import { HAZARD_STYLES, sigmetLabel, type Sigmet } from '$lib/weather/sigmet';
	import { NAVAID_COLOR } from '$lib/map/navaidSymbols';
	import { STATION_CAT_COLORS, STATION_NO_CAT_COLOR } from '$lib/map/metarLayer';
	import { RADAR_SCALES, cellClass, radarTipLines, sampleCell, slotHHMM } from '$lib/weather/opera';
	import { NO_COVERAGE_COLOR } from '$lib/weather/opera';
	import { stationName } from '$lib/weather/metar';
	import type { MapStation } from '$lib/state/metarStations.svelte';
	import {
		selectAirspace,
		selectAirport,
		selectNotam,
		selectObstacle,
		selectNavaid,
		selectSupaip,
		selectZsm,
		selectSigmet,
		selectStation,
	} from '$lib/state/ui.svelte';
	import { isZoneType } from '$lib/data/airspaces';
	import { formatVLimit } from '$lib/vertical/limits';
	import { OBSTACLE_LABELS, obstacleGroup } from '$lib/data/obstacles';
	import { NAVAID_LABELS, navaidFreqLabel } from '$lib/data/navaids';
	import { unserviceableNavaids } from '$lib/state/notamNavaidLinks.svelte';
	import { prettyAirportType } from '$lib/data/airports';
	import { occurrenceKeys } from '$lib/data/dedup';
	import { aerodromeNotams } from '$lib/state/notam.svelte';
	import { notamsForAirspace } from '$lib/state/notamLinks.svelte';
	import { openMapProfile } from '$lib/state/mapProfileModal.svelte';
	import { formatCoord } from '$lib/format/coord';
	import { copyText } from '$lib/ui/clipboard';
	import { snapLatLng } from '$lib/map/routeLayer';
	import {
		activeRoute,
		addWaypoint,
		addWaypointFromSnap,
		canAddRoute,
		directTo,
		insertWaypointAfter,
		removeWaypoint,
		selectWaypoint,
		type Waypoint,
	} from '$lib/state/route.svelte';
	import { currentPose, nav } from '$lib/state/navRecording.svelte';
	import { offerUndoFor } from '$lib/state/undoChip.svelte';
	import { armWaypointMove, routeLocked } from '$lib/state/routeLock.svelte';
	import { navRouteId, setNavLegPin, setNavRoutePin } from '$lib/state/navRoute.svelte';
	import Icon from './Icon.svelte';
	import HeadOverlay from './HeadOverlay.svelte';

	// The airports' keys, by occurrence (the ident, '#2' on a repeat): an ident
	// can repeat in the merged data (16 FAA strips share MM), and a keyed each
	// throws on a duplicate key in production too. The ident shown is never
	// rewritten.
	const airportKeys = $derived(occurrenceKeys(contextMenu.airports, (a) => a.ident));
	// The airspaces' rows keyed by the zone, so a row keeps its zone when a
	// regather reorders the stack, and by occurrence as the airports are.
	const airspaceKeys = $derived(occurrenceKeys(contextMenu.airspaces, (a) => a.key));

	// The click point, captured when the menu opened, so copying it can't
	// drift as the cursor moves up to the action.
	const coord = $derived(formatCoord(contextMenu.lat, contextMenu.lng));

	// Navaids an active NOTAM currently marks unserviceable, for the U/S badge.
	const navaidsUs = $derived(unserviceableNavaids());

	// The row whose hover the map shows, by the key of what it lists, and
	// the undo of that hover (clearHover gives the map back to the panel's
	// selection). Rows go under a still pointer, which fires no leave event:
	// the menu closing takes them all, and a regather (a dataset landing
	// while it is open) can take the one held. The effect below lets go of
	// a held row the menu no longer draws, and only a hover a row of the
	// menu held is undone.
	let held: { key: string; unhover: () => void } | null = null;
	function enterRow(key: string, hover: () => void, unhover: () => void): void {
		leaveRow();
		held = { key, unhover };
		hover();
	}
	function leaveRow(): void {
		const h = held;
		held = null;
		h?.unhover();
	}

	/** The key a row holds its hover by. */
	function rowKey(kind: string, id: string | number): string {
		return `${kind}:${id}`;
	}

	/** The rows the menu draws, by key. */
	function drawnRows(): Set<string> {
		return new Set([
			...contextMenu.notams.map((it) => rowKey('notam', it.index)),
			...contextMenu.charts.map((ch) => rowKey('chart', ch.ident)),
			...airportKeys.map((k) => rowKey('airport', k)),
			...contextMenu.navaids.map((n) => rowKey('navaid', n.id)),
			...airspaceKeys.map((k) => rowKey('airspace', k)),
			...contextMenu.obstacles.map((o) => rowKey('obstacle', o.id)),
			...contextMenu.supaips.map((it) => rowKey('supaip', `${it.sup.id}:${it.zoneIndex}`)),
			...contextMenu.zsm.map((z) => rowKey('zsm', z.id)),
		]);
	}

	$effect(() => {
		const rows = contextMenu.open ? drawnRows() : null;
		untrack(() => {
			if (held && !rows?.has(held.key)) {
				leaveRow();
			}
		});
	});

	function onSelectAirspace(key: string): void {
		selectAirspace(key);
		closeContextMenu();
	}

	function onSelectAirport(ident: string): void {
		selectAirport(ident);
		closeContextMenu();
	}

	function onSelectStation(st: MapStation): void {
		const m = st.metar;
		selectStation({ id: m.icaoId, lat: m.lat, lon: m.lon, name: m.name ?? undefined });
		closeContextMenu();
	}

	/** A chart is not a selection: it has no detail panel, only a place in
	 *  the stack. The row brings it to the top, or lets go if it is already
	 *  the one pinned. */
	function onPinChart(ident: string): void {
		pinVacChart(ident);
		closeContextMenu();
	}

	function onSelectNotam(index: number): void {
		selectNotam(index);
		closeContextMenu();
	}

	function onSelectObstacle(id: string): void {
		selectObstacle(id);
		closeContextMenu();
	}

	function onSelectNavaid(id: string): void {
		selectNavaid(id);
		closeContextMenu();
	}

	function onSelectSupaip(id: string, zone: number): void {
		selectSupaip(id, zone);
		hoverSupaipZone(null);
		closeContextMenu();
	}

	function onSelectZsm(id: string): void {
		selectZsm(id);
		hoverZsm(null);
		closeContextMenu();
	}

	// The advisory under the pointer, held as state: closing the menu empties
	// its rows, which takes the clone away with them.
	const sigmetHover = useSigmetHover(() => contextMenu.sigmets);

	function onSelectSigmet(s: Sigmet): void {
		selectSigmet(s.id);
		sigmetHover.set(null);
		closeContextMenu();
	}

	function onShowProfile(): void {
		openMapProfile(contextMenu.lat, contextMenu.lng);
		closeContextMenu();
	}

	function onCopyCoords(): void {
		void copyText(coord.decimal);
		closeContextMenu();
	}

	// Every route edit made from the menu offers itself back on the map (the
	// undo chip, state/undoChip.svelte.ts): on a phone the sheet closes over
	// the result, and the history's buttons are a page away.
	function onAddWaypoint(): void {
		const snap = snapLatLng(contextMenu.lat, contextMenu.lng);
		offerUndoFor('added', () =>
			snap ? addWaypointFromSnap(snap) : addWaypoint(contextMenu.lat, contextMenu.lng),
		);
		closeContextMenu();
	}

	/* Direct-To here (route/directTo.ts, Garmin's rule for a point not in
	 * the plan): an alternate route from the present position to the point,
	 * pinned as the route being flown; the plan itself is untouched. Only
	 * with a position, and while the plan has room for one more route. */
	const pose = $derived(currentPose());
	const canDirect = $derived(pose !== null && canAddRoute());

	function onDirectTo(): void {
		const here = pose;
		if (!here) {
			return;
		}
		const snap = snapLatLng(contextMenu.lat, contextMenu.lng);
		const r = directTo(snap ?? { lat: contextMenu.lat, lon: contextMenu.lng, kind: 'free' }, here, navRouteId());
		if (r) {
			setNavRoutePin(r.id);
		}
		closeContextMenu();
	}

	/* Activate leg (the leg pin, docs/nav-live.md "Telling it which segment
	 * is being flown"): the log reads this segment from now on. The leg the
	 * pointer is on belongs to the active route, the pin's own index. */
	function onActivateLeg(index: number | null): void {
		if (index === null) {
			return;
		}
		setNavLegPin(activeRoute().id, index);
		closeContextMenu();
	}

	function onInsertWaypoint(index: number | null): void {
		if (index === null) {
			return;
		}
		const snap = snapLatLng(contextMenu.lat, contextMenu.lng);
		const wp = offerUndoFor('inserted', () =>
			insertWaypointAfter(index, snap ?? { lat: contextMenu.lat, lon: contextMenu.lng, kind: 'free' }),
		);
		selectWaypoint(wp.id);
		closeContextMenu();
	}

	function onRemoveWaypoint(id: string): void {
		offerUndoFor('removed', () => removeWaypoint(id));
		closeContextMenu();
	}

	/* Move waypoint: the in-flight lock's worded escape
	 * (state/routeLock.svelte.ts). The pin under the press takes ONE drag,
	 * lifted, then locks again; a press anywhere else or Escape lets it go. */
	const locked = $derived(routeLocked());

	function onMoveWaypoint(id: string): void {
		armWaypointMove(id);
		closeContextMenu();
	}

	function moveLabel(wp: Waypoint): string {
		const name = wp.ident ?? wp.label;
		return name ? t.map.moveWaypointNamed(name) : t.map.moveWaypoint;
	}

	// Label the remove row by the waypoint's ident / name when it has one
	// (anchored or user-named); a bare free point is just "Remove waypoint".
	function removeLabel(wp: Waypoint): string {
		const name = wp.ident ?? wp.label;
		return name ? t.map.removeWaypointNamed(name) : t.map.removeWaypoint;
	}
</script>

<!-- HeadOverlay: the desktop's anchored popup, and on a phone the bottom
     sheet every long-press menu is there (swipe down to close, Back). -->
<HeadOverlay
	open={contextMenu.open}
	x={contextMenu.x}
	y={contextMenu.y}
	title={t.map.whatsHere}
	onClose={closeContextMenu}
>
		<button
			class="item action"
			onclick={onCopyCoords}
			title={t.map.copyCoordsTip}
		>
			<Icon name="crosshair" size={14} />
			<span class="action-label">{t.map.copyCoords}</span>
			<span class="coord-val">{coord.decimal}</span>
		</button>
		<button
			class="item action"
			onclick={onAddWaypoint}
			title={t.map.addWaypointTip}
		>
			<Icon name="route" size={14} />
			<span class="action-label">{t.map.addWaypoint}</span>
		</button>
		{#if contextMenu.leg !== null}
			<button
				class="item action"
				onclick={() => onInsertWaypoint(contextMenu.leg)}
				title={t.map.insertWaypointTip}
			>
				<Icon name="route" size={14} />
				<span class="action-label">{t.map.insertWaypoint}</span>
			</button>
		{/if}
		{#if canDirect}
			<button class="item action" onclick={onDirectTo} title={t.map.directToHereTip}>
				<Icon name="navigation" size={14} />
				<span class="action-label">{t.map.directToHere}</span>
			</button>
		{/if}
		{#if contextMenu.leg !== null && nav.points.length > 0}
			<button
				class="item action"
				onclick={() => onActivateLeg(contextMenu.leg)}
				title={t.map.activateLegTip}
			>
				<Icon name="navlog" size={14} />
				<span class="action-label">{t.map.activateLeg}</span>
			</button>
		{/if}
		{#if locked}
			{#each contextMenu.waypoints as wp (wp.id)}
				<button
					class="item action"
					onclick={() => onMoveWaypoint(wp.id)}
					title={t.map.moveWaypointTip}
				>
					<Icon name="move" size={14} />
					<span class="action-label">{moveLabel(wp)}</span>
				</button>
			{/each}
		{/if}
		{#each contextMenu.waypoints as wp (wp.id)}
			<button
				class="item action danger"
				onclick={() => onRemoveWaypoint(wp.id)}
				title={t.map.removeWaypointTip}
			>
				<Icon name="trash" size={14} />
				<span class="action-label">{removeLabel(wp)}</span>
			</button>
		{/each}
		<!-- The UNGATED stack, which is the same one the Airspaces section below
		     lists: this is a "what is here?" query and a display preference may
		     not take a door off it, the menu listing area features from the
		     datasets whatever the toggles, so the full stack over a point is
		     always one right-click away. Counting the FILTERED set instead hid the action
		     outright whenever the on-map scope was on with no category ticked,
		     which is the state a fresh install is in, and made the two counts on
		     one menu disagree for reasons neither of them stated. What the chart
		     then draws is its own header's business, and it says so. -->
		{#if contextMenu.airspaces.length > 0}
			<button
				class="item action"
				onclick={onShowProfile}
				title={t.map.altitudeProfileTip}
			>
				<Icon name="profile" size={14} />
				<span class="action-label">{t.map.altitudeProfile(contextMenu.airspaces.length)}</span>
			</button>
		{/if}
		{#if contextMenu.notams.length > 0}
			<div class="section-title">
				{t.map.notamsHeading(contextMenu.notams.length)}
			</div>
			{#each contextMenu.notams as it (it.index)}
				{@const decoded = decodeQ(it.notam.qCode)}
				<button
					class="item"
					onpointerenter={() => enterRow(rowKey('notam', it.index), () => hoverFeature('notam', it.index), clearHover)}
					onpointerleave={leaveRow}
					onclick={() => onSelectNotam(it.index)}
					title={it.notam.fullContent.slice(0, 240)}
				>
					<span class="id">{it.notam.id}</span>
					{#if it.notam.qCode}
						<span class="qcode">{it.notam.qCode}</span>
					{/if}
					<span class="decoded">{decoded || '–'}</span>
				</button>
			{/each}
		{/if}
		{#if contextMenu.stations.length > 0}
			<div class="section-title">
				{t.map.stationsHeading(contextMenu.stations.length)}
			</div>
			{#each contextMenu.stations as st (st.metar.icaoId)}
				<button class="item" onclick={() => onSelectStation(st)}>
					<span
						class="swatch swatch--station"
						style:background={st.cat ? STATION_CAT_COLORS[st.cat] : STATION_NO_CAT_COLOR}
					></span>
					<span class="id">{st.metar.icaoId}</span>
					{#if st.cat}
						<span class="type">{st.cat}</span>
					{/if}
					<span class="name">{stationName(st.metar.name)}</span>
				</button>
			{/each}
		{/if}
		{#if contextMenu.radar && contextMenu.radar.kind !== 'none'}
			{@const rs = contextMenu.radar}
			{@const scale = RADAR_SCALES[rs.product]}
			{@const cell = sampleCell(rs)}
			{@const k = cell != null ? cellClass(cell, scale) : -1}
			<!-- A reading, not an action: the radar has no panel to open. Off
			     paper, like the radar itself (app.css). -->
			<div class="section-title no-print">{t.map.radarHeading}</div>
			<div class="item radar-row no-print">
				<span class="swatch" style:background={k >= 0 ? scale.steps[k].color : NO_COVERAGE_COLOR}></span>
				<span class="id">{radarTipLines(rs, { radar: t.weather.radar.radar, noCoverage: t.weather.radar.noCoverage, words: t.weather.radar.words, number: fmtDecimal }).join(' ')}</span>
				<span class="name">{slotHHMM(rs.t)}</span>
			</div>
		{/if}
		{#if contextMenu.charts.length > 0}
			<div class="section-title">
				{t.map.chartsHeading(contextMenu.charts.length)}
			</div>
			{#each contextMenu.charts as ch (ch.ident)}
				<button
					class="item"
					onpointerenter={() => enterRow(rowKey('chart', ch.ident), () => previewVacChart(ch.ident), () => previewVacChart(null))}
					onpointerleave={leaveRow}
					onclick={() => onPinChart(ch.ident)}
				>
					<span class="swatch swatch--chart"></span>
					<span class="id">{ch.ident}</span>
					<span class="type">{ch.kinds.join(' ')}</span>
					<span class="name">
						{vacPin.ident === ch.ident ? t.map.unpinChart : t.map.pinChart}
					</span>
				</button>
			{/each}
		{/if}
		{#if contextMenu.airports.length > 0}
			<div class="section-title">
				{t.map.airportsHeading(contextMenu.airports.length)}
			</div>
			{#each contextMenu.airports as ap, i (airportKeys[i])}
				{@const notamCount = aerodromeNotams(ap.ident).length}
				{@const dot = airportSwatchColor(ap)}
				<button
					class="item"
					onpointerenter={() => enterRow(rowKey('airport', airportKeys[i]), () => hoverFeature('airport', ap.ident), clearHover)}
					onpointerleave={leaveRow}
					onclick={() => onSelectAirport(ap.ident)}
				>
					<span
						class="swatch swatch--airport"
						style:background={dot}
						style:border-color={dot}
					></span>
					<span class="id">{ap.ident}</span>
					<span class="type">{airportTypeName(ap.type)}</span>
					{#if notamCount > 0}
						<span
							class="notam-count"
							title={t.map.notamCount(notamCount)}
						>{notamCount}</span>
					{/if}
					<span class="name">{ap.name}</span>
				</button>
			{/each}
		{/if}
		{#if contextMenu.navaids.length > 0}
			<div class="section-title">
				{t.map.navaidsHeading(contextMenu.navaids.length)}
			</div>
			{#each contextMenu.navaids as n (n.id)}
				<button
					class="item"
					onpointerenter={() => enterRow(rowKey('navaid', n.id), () => hoverFeature('navaid', n.id), clearHover)}
					onpointerleave={leaveRow}
					onclick={() => onSelectNavaid(n.id)}
				>
					<span class="swatch" style:background={NAVAID_COLOR[n.type]}></span>
					<span class="id">{n.ident}</span>
					<span class="type">{NAVAID_LABELS[n.type] ?? n.type}</span>
					{#if navaidsUs.has(n.id)}
						<span class="us-badge" title={t.map.unserviceable}>U/S</span>
					{/if}
					{#if navaidFreqLabel(n)}
						<span class="band">{navaidFreqLabel(n)}</span>
					{/if}
					<span class="name">{n.name}</span>
				</button>
			{/each}
		{/if}
		{#if contextMenu.airspaces.length > 0}
			<div class="section-title">
				{t.map.airspacesHeading(contextMenu.airspaces.length)}
			</div>
			{#each contextMenu.airspaces as a, i (airspaceKeys[i])}
				{@const notamCount = notamsForAirspace(a).length}
				<button
					class="item"
					onpointerenter={() => enterRow(rowKey('airspace', airspaceKeys[i]), () => hoverFeature('airspace', a.key), clearHover)}
					onpointerleave={leaveRow}
					onclick={() => onSelectAirspace(a.key)}
				>
					<span class="swatch swatch--{a.category}"></span>
					<span class="id">{a.id}</span>
					{#if a.airClass}
						<span class="cls">{a.airClass}</span>
					{/if}
					{#if isZoneType(a.type)}
						<span class="zone-badge" title={airspaceTypeName(a.type)}>{a.type}</span>
					{:else}
						<span class="type">{a.type}</span>
					{/if}
					{#if notamCount > 0}
						<span
							class="notam-count"
							title={t.map.notamCount(notamCount)}
						>{notamCount}</span>
					{/if}
					<span class="name">{a.name}</span>
					<span class="band">
						{formatVLimit(a.vLower)} – {formatVLimit(a.vUpper)}
					</span>
				</button>
			{/each}
		{/if}
		{#if contextMenu.obstacles.length > 0}
			<div class="section-title">
				{t.map.obstaclesHeading(contextMenu.obstacles.length)}
			</div>
			{#each contextMenu.obstacles as o (o.id)}
				<button
					class="item"
					onpointerenter={() => enterRow(rowKey('obstacle', o.id), () => hoverFeature('obstacle', o.id), clearHover)}
					onpointerleave={leaveRow}
					onclick={() => onSelectObstacle(o.id)}
				>
					<span class="swatch swatch--obstacle-{obstacleGroup(o.type)}"></span>
					<span class="id">{o.name}</span>
					<span class="type">{OBSTACLE_LABELS[o.type]}</span>
					{#if o.hgt != null}
						<span class="band">{o.hgt} ft AGL</span>
					{/if}
				</button>
			{/each}
		{/if}
		{#if contextMenu.supaips.length > 0}
			<div class="section-title">
				{t.map.supaipHeading(contextMenu.supaips.length)}
			</div>
			{#each contextMenu.supaips as it (it.sup.id + ':' + it.zoneIndex)}
				<button
					class="item"
					onpointerenter={() => enterRow(rowKey('supaip', `${it.sup.id}:${it.zoneIndex}`), () => hoverSupaipZone(it.zone.geometry), () => hoverSupaipZone(null))}
					onpointerleave={leaveRow}
					onclick={() => onSelectSupaip(it.sup.id, it.zoneIndex)}
				>
					<span class="swatch swatch--supaip"></span>
					<span class="id">{it.sup.title}</span>
					<span class="name">{it.zone.name || it.sup.region}</span>
					{#if it.zone.vLower || it.zone.vUpper}
						<span class="band">
							{formatVLimit(it.zone.vLower)} – {formatVLimit(it.zone.vUpper)}
						</span>
					{/if}
				</button>
			{/each}
		{/if}
		{#if contextMenu.zsm.length > 0}
			<div class="section-title">
				{t.map.zsmHeading(contextMenu.zsm.length)}
			</div>
			{#each contextMenu.zsm as z (z.id)}
				<button
					class="item"
					onpointerenter={() => enterRow(rowKey('zsm', z.id), () => hoverZsm(z), () => hoverZsm(null))}
					onpointerleave={leaveRow}
					onclick={() => onSelectZsm(z.id)}
				>
					<span class="swatch" style:background={ZSM_SWATCH} style:box-shadow="inset 0 0 0 1px {ZSM_INK}"></span>
					<span class="id">{z.name}</span>
					<span class="name">{z.species}</span>
					<span class="band">{zsmLabel(z.overflyM)}</span>
				</button>
			{/each}
		{/if}
		{#if contextMenu.sigmets.length > 0}
			<div class="section-title">
				{t.map.sigmetsHeading(contextMenu.sigmets.length)}
			</div>
			{#each contextMenu.sigmets as s (s.id)}
				<button
					class="item"
					onpointerenter={() => sigmetHover.set(s)}
					onpointerleave={() => sigmetHover.set(null)}
					onclick={() => onSelectSigmet(s)}
				>
					<span class="swatch" style:background={HAZARD_STYLES[s.hazard].color}></span>
					<span class="id">{sigmetLabel(s, t.weather.sigmet)}</span>
					<span class="name">{s.firName ?? s.fir ?? ''}</span>
				</button>
			{/each}
		{/if}
</HeadOverlay>

<style>
	/* Every section opens with its own divider line: the action rows always
	   precede the first section, so the rule needs no sibling conditions. */
	.section-title {
		margin: 4px 4px 0;
		padding: 8px 4px 6px;
		font-size: 11px;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--text-muted);
		border-top: 1px solid var(--border);
	}

	/* The radar reading: a row with nothing to click. */
	.item.radar-row {
		cursor: default;
	}

	/* "Altitude profile" action row at the top of the menu when there
	 * are airspaces at the click point. Accent colour distinguishes it
	 * from the regular selection rows below. */
	.item.action {
		color: var(--accent);
		font-weight: 600;
	}

	/* Destructive variant for the "Remove waypoint" action row. More specific
	 * than .item.action, so it overrides the accent colour; the Icon inherits
	 * currentColor and turns red too. */
	.item.action.danger {
		color: var(--danger);
	}

	.action-label {
		font-size: 12px;
	}

	/* The clicked coordinate, right-aligned on the copy row. Muted and
	 * normal-weight to read as a value, not part of the accent action label. */
	.coord-val {
		flex: 1;
		text-align: right;
		font-family: ui-monospace, monospace;
		font-size: 11px;
		font-weight: 400;
		font-variant-numeric: tabular-nums;
		color: var(--text-muted);
	}

	.swatch {
		flex: 0 0 auto;
		width: 10px;
		height: 10px;
		border-radius: 2px;
	}

	.swatch--controlled {
		background: var(--airspace-controlled);
	}

	.swatch--restricted {
		background: var(--airspace-restricted);
	}

	.swatch--transit {
		background: var(--airspace-transit);
	}

	.swatch--siv {
		background: var(--airspace-siv);
	}

	.swatch--fir {
		background: var(--airspace-fir);
	}

	.swatch--activity {
		background: var(--airspace-activity);
	}

	.swatch--trafficmgmt {
		background: var(--airspace-trafficmgmt);
	}

	.swatch--obstacle-windturbines {
		background: var(--obstacle-windturbines);
	}

	.swatch--obstacle-other {
		background: var(--obstacle-other);
	}

	.swatch--supaip {
		background: var(--supaip);
	}

	/* A sheet of paper: the chart rows are the only ones that stand for a
	   drawn document rather than a feature of the airspace. */
	.swatch--chart {
		background: var(--surface);
		border: 1px solid var(--text-muted);
	}

	/* Round swatch for airports; fill + border come from inline style
	   so each row renders in its own airportSwatchColor() status colour. */
	.swatch--airport {
		border-radius: 50%;
		border-style: solid;
		border-width: 1px;
	}

	/* Round dot for METAR stations, filled with the flight-category colour. */
	.swatch--station {
		border-radius: 50%;
	}

	.id {
		flex: 0 0 auto;
		font-family: ui-monospace, monospace;
		font-size: 12px;
		font-weight: 700;
	}

	.type {
		font-weight: 600;
		font-size: 12px;
		color: var(--text-muted);
	}

	.qcode {
		flex: 0 0 auto;
		padding: 1px 5px;
		font-family: ui-monospace, monospace;
		font-size: 11px;
		font-weight: 600;
		background: var(--surface-3);
		border-radius: 3px;
	}

	.decoded {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 12px;
		color: var(--text-muted);
	}

	.cls,
	.zone-badge {
		flex: 0 0 auto;
		min-width: 16px;
		padding: 1px 4px;
		font-size: 11px;
		font-weight: 700;
		text-align: center;
		color: var(--accent-text);
		border-radius: 3px;
	}

	.cls {
		background: var(--accent);
	}

	/* R / D / P special-use zones: the designator as a letter in the
	 * restricted-airspace red, matching the vertical-profile column badge. */
	.zone-badge {
		background: var(--airspace-restricted);
	}

	.notam-count {
		flex: 0 0 auto;
		min-width: 16px;
		padding: 1px 5px;
		font-size: 11px;
		font-weight: 700;
		text-align: center;
		color: #fff;
		background: var(--notam-cue);
		border-radius: 999px;
	}

	/* Labelled with --surface rather than white, the app's rule for a filled
	   control: the night --danger is a light red, which white measured
	   2.78:1 on. */
	.us-badge {
		flex: 0 0 auto;
		padding: 1px 5px;
		font-size: 10px;
		font-weight: 700;
		color: var(--surface);
		background: var(--danger);
		border-radius: 999px;
	}

	.name {
		flex: 1;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 12px;
	}

	.band {
		flex: 0 0 auto;
		font-size: 11px;
		color: var(--text-muted);
	}
</style>
