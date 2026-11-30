<script lang="ts">
	import { BASE_LAYERS } from '$lib/map/baseLayers';
	import { availableChartLayers, CHART_GROUP_ORDER } from '$lib/map/chartOverlays';
	import type { ChartGroup } from '$lib/map/chartOverlays';
	import {
		layers,
		toggleChartLayer,
		type AirspaceCategory,
		type ChartLayerId,
		type Publisher,
		type AirportGroup,
	} from '$lib/state/layers.svelte';
	import { PUBLISHERS, layersLabel } from '$lib/data/publishers';
	import { AIRPORT, NAVAID, OBSTACLE_INK, SIA, ZSM_INK, ZSM_SWATCH } from '$lib/map/palette';
	import { zsmState } from '$lib/state/zsm.svelte';
	import ZoneShowSection from '$lib/components/ZoneShowSection.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import { formatPackBytes } from '$lib/offline/packStore';
	import { downloadsHeld } from '$lib/offline/managerRows';
	import { dataStatus } from '$lib/format/dataUpdate';
	import { dataUpdate } from '$lib/state/dataUpdate.svelte';
	import { ensureTerrainPinStats, offlineTerrain } from '$lib/state/offlineTerrain.svelte';
	import { ensurePackSizes, offlineCharts } from '$lib/state/offlineCharts.svelte';
	import { DOC_PACKS } from '$lib/offline/docPacks';
	import { ensureDocPackSizes, offlineDocs } from '$lib/state/offlineDocs.svelte';
	import { BASEMAP_PACKS, basemapPackDef } from '$lib/offline/basemapPacks';
	import {
		basemapHeld,
		ensureBasemapPackSizes,
		offlineBasemaps,
	} from '$lib/state/offlineBasemaps.svelte';
	import { TERRAIN_PACKS } from '$lib/offline/terrainPacks';
	import { ensureTerrainPackSizes, offlineTerrainPacks } from '$lib/state/offlineTerrainPacks.svelte';
	import type { BaseLayerId } from '$lib/state/layers.svelte';
	import {
		offlineManagerAvailable,
		offlineModal,
		toggleOffline,
		updatesWaiting,
	} from '$lib/state/offlineModal.svelte';
	import { dataState } from '$lib/state/data.svelte';
	import { vacGeoState } from '$lib/state/vacGeo.svelte';
	import { t } from '$lib/state/i18n.svelte';
	import { display } from '$lib/state/display.svelte';
	import {
		routeAirspaceFilterActive,
		routeSettings,
		setAirspacesOnRouteOnly,
	} from '$lib/state/route.svelte';
	import { hasFlyableRoute } from '$lib/state/timeWindow.svelte';
	import { inputChecked } from '$lib/ui/dom';
	import { setShowWindOnMap, windAloft } from '$lib/state/windAloft.svelte';
	import { metarStations, setShowStationsOnMap } from '$lib/state/metarStations.svelte';
	import { setShowSigmetsOnMap, sigmets } from '$lib/state/sigmets.svelte';
	import { radar, setShowRadarOnMap } from '$lib/state/radar.svelte';
	import { STATION_CAT_COLORS } from '$lib/map/metarLayer';
	import { NATURE_MIN_ZOOM } from '$lib/map/natureLayer';
	import { WIND_BARB_INK } from '$lib/map/windLayer';
	import { HAZARD_STYLES } from '$lib/weather/sigmet';
	import { RADAR_SCALE } from '$lib/weather/opera';
	import { terrainSwatches } from '$lib/map/terrainShade';
	import Segmented from '../Segmented.svelte';

	/* The weather group's swatches take the layers' own inks; the radar's is
	   the scale itself, light to extreme. */
	// The same hue ramp for both products (opera.ts RATE_SCALE), so one swatch.
	const RADAR_SWATCH = `linear-gradient(90deg, ${RADAR_SCALE.steps.map((s) => s.color).join(', ')})`;
	/* The terrain row's swatches are the map's own inks at the shading's own
	   opacity (map/terrainShade.ts), so the key cannot drift from the map. */
	const TERRAIN_SWATCH = terrainSwatches();
	const TERRAIN_ROW_SWATCH = `linear-gradient(90deg, ${TERRAIN_SWATCH.red} 50%, ${TERRAIN_SWATCH.yellow} 50%)`;

	// The chart-layer list is build-dependent (production lists only layers
	// with a public source); the dev-only source radio below lets a dev
	// switch every layer between the public Worker and the local tile
	// server. import.meta.env.DEV is statically inlined, so the radio is
	// removed from production builds.
	// Key-only, so the labels stay read in the template (docs/i18n.md rule 2).
	const VAC_OPTS = [
		{ group: 'app', key: 'vacApp' },
		{ group: 'att', key: 'vacAtt' },
		{ group: 'gmc', key: 'vacGmc' },
	] as const;

	const devMode = import.meta.env.DEV;
	const chartLayers = availableChartLayers();
	/* The charts group grew past twenty toggles, so it is sub-sectioned by
	   publisher. Presentational only: the STACK order is the order the
	   boxes were ticked (MapView gives each its own pane), never this. */
	const chartGroupTitle: Record<ChartGroup, 'chartsFrance' | 'chartsEurope' | 'chartsUs'> = {
		france: 'chartsFrance',
		europe: 'chartsEurope',
		us: 'chartsUs',
	};
	const chartSections = CHART_GROUP_ORDER.map((g) => ({
		group: g,
		defs: chartLayers.filter((d) => d.group === g),
	})).filter((sec) => sec.defs.length > 0);

	/* Every download now lives in the offline manager surface
	 * (docs/offline-maps.md). What stays in this tab is the one thing that is
	 * a DISPLAY fact: which chart is drawn from the device rather than the
	 * network. The size HEADs went with the offer, since only the manager
	 * needs them. */

	const heldCharts = $derived(
		availableChartLayers().filter((d) => offlineCharts.packs[d.id]?.status === 'ready'),
	);
	const heldDocs = $derived(DOC_PACKS.filter((d) => offlineDocs.packs[d.id]?.status === 'ready'));
	const heldBasemaps = $derived(
		BASEMAP_PACKS.filter((d) => offlineBasemaps.packs[d.id]?.status === 'ready'),
	);
	const heldTerrainPacks = $derived(
		TERRAIN_PACKS.filter((d) => offlineTerrainPacks.packs[d.id]?.status === 'ready'),
	);
	/* Every family the device downloaded, the surface's band's count less
	 * the tiles merely viewed: the packs, the datasets the shell holds and
	 * the plan's pinned terrain. */
	void ensureTerrainPinStats();
	const held = $derived(
		downloadsHeld({
			packs: [
				...heldCharts.map((d) => offlineCharts.packs[d.id]?.heldBytes ?? 0),
				...heldDocs.map((d) => offlineDocs.packs[d.id]?.heldBytes ?? 0),
				...heldBasemaps.map((d) => offlineBasemaps.packs[d.id]?.heldBytes ?? 0),
				...heldTerrainPacks.map((d) => offlineTerrainPacks.packs[d.id]?.heldBytes ?? 0),
			],
			dataBytes: dataUpdate.session ? dataStatus(dataUpdate.session, Date.now()).bytes : 0,
			terrain: { count: offlineTerrain.count, bytes: offlineTerrain.bytes },
		}),
	);
	const heldBytes = $derived(held.bytes);
	const heldCount = $derived(held.count);
	// The door's gate is the manager's own, shared with the toolbar and the
	// palette so the three cannot drift.
	const offlineEntry = $derived(offlineManagerAvailable());

	/* The size HEADs are also what compute `updateAvailable`, so they have to
	 * run wherever a NEW EDITION is announced and not only where it is acted
	 * on. Moving them into the manager alone left a pilot who never opens it
	 * unable to learn a chart had been re-published, which for an
	 * aeronautical chart is not a cosmetic loss. Idempotent: each archive is
	 * HEADed once per session. */
	$effect(() => {
		if (offlineEntry) {
			void ensurePackSizes();
			void ensureDocPackSizes();
			void ensureBasemapPackSizes();
			void ensureTerrainPackSizes();
		}
	});

	const waiting = $derived(updatesWaiting());

	function packDate(id: ChartLayerId): string {
		return offlineCharts.packs[id]?.downloadedAt?.slice(0, 10) ?? '';
	}

	/** A held base map's chip tooltip: its copy's date, and that the zooms
	 *  past the pack's last still need a connection. */
	function basemapTip(id: BaseLayerId): string {
		const def = basemapPackDef(id);
		const v = def ? offlineBasemaps.packs[def.id] : undefined;
		return t.offline.basemapChipTip({
			date: v?.downloadedAt?.slice(0, 10) ?? '',
			zoom: def?.maxNativeZoom ?? 0,
		});
	}

	// Key-only structures; the labels live in t.layers and are read in the
	// template so a locale switch re-renders them (docs/i18n.md rule 2).
	// Legend swatches take the map symbols' own palette inks; the CSS
	// classes keep only shape hints. `closed` stays on the neutral UI grey:
	// the true closed ink (AIRPORT.closedInk) would vanish on night panels,
	// while ContextMenu's per-row airportSwatchColor keeps showing it.
	const SWATCH_INK: Record<string, string> = {
		airport: AIRPORT.civil,
		heliport: AIRPORT.civil,
		seaplane: AIRPORT.civil,
		balloon: AIRPORT.civil,
		'obstacle-wind': OBSTACLE_INK,
		'obstacle-other': OBSTACLE_INK,
		navaid: NAVAID.radionav,
		'navaid-ils': NAVAID.ils,
		'navaid-waypoint': NAVAID.waypoint,
		'navaid-reporting': NAVAID.radionav,
		nature: SIA.zone,
		sensitive: SIA.zone,
	};

	const AIRPORT_OPTS: { group: AirportGroup; sw: string }[] = [
		{ group: 'airports', sw: 'airport' },
		{ group: 'heliports', sw: 'heliport' },
		{ group: 'seaplane', sw: 'seaplane' },
		{ group: 'balloon', sw: 'balloon' },
		{ group: 'closed', sw: 'closed' },
	];

	const AIRSPACE_OPTS: AirspaceCategory[] = [
		'controlled',
		'restricted',
		'activity',
		'trafficmgmt',
		'transit',
		'siv',
		'fir',
	];

	// The dataset names (sub) are locale-invariant publisher vocabulary, from
	// the publisher registry, in its order.
	const PUBLISHER_OPTS: { src: Publisher; sub: string }[] = PUBLISHERS.map((src) => ({
		src,
		sub: layersLabel(src),
	}));
</script>

<div class="tab-panel">
	<h2>{t.layers.title}</h2>

	<fieldset class="group">
		<legend>{t.layers.baseMap}</legend>
		{#each BASE_LAYERS as base (base.id)}
			<label class="check">
				<input
					type="radio"
					name="base-layer"
					value={base.id}
					checked={layers.baseLayer === base.id}
					onchange={() => (layers.baseLayer = base.id)}
				/>
				<span>{base.label}</span>
				{#if basemapHeld(base.id)}
					<!-- The charts' provenance chip: this base map is drawn from
					     the device. Downloading and deleting live in the offline
					     manager. -->
					<span class="held-chip" title={basemapTip(base.id)}>{t.offline.heldChip}</span>
				{/if}
			</label>
		{/each}
	</fieldset>

	<fieldset class="group">
		<legend>{t.layers.aeroChart}</legend>
		{#if devMode}
			<!-- i18n-ignore-start: dev-only source selector, stripped from production
			     builds. -->
			<div class="source-grid">
				<span title="Where the chart tiles come from">Tile source</span>
				<Segmented
					options={[
						{ value: 'public', label: 'Public', title: 'Public Cloudflare Worker' },
						{ value: 'local', label: 'Local', title: 'Local oaci-wmts (:8080)' },
					]}
					value={layers.chartSource}
					onSelect={(v) => (layers.chartSource = v as 'public' | 'local')}
					ariaLabel="Tile source"
				/>
			</div>
			<!-- i18n-ignore-end -->
		{/if}
		{#each chartSections as sec (sec.group)}
			<p class="chart-section">{t.layers[chartGroupTitle[sec.group]]}</p>
			{#each sec.defs as def (def.id)}
				{@const unavailable = devMode && !def.sources[layers.chartSource]}
				{@const held = offlineCharts.packs[def.id]?.status === 'ready'}
				<label class="check" class:muted={unavailable}>
					<input
						type="checkbox"
						checked={layers.chartStack.includes(def.id)}
						disabled={unavailable}
						onchange={() => toggleChartLayer(def.id)}
					/>
					<span>{def.label}</span>
					{#if held}
						<!-- Provenance, not a control: which chart is drawn from the
						     device rather than the network is a DISPLAY fact, and
						     this is the display tab. It rides the label line, so it
						     costs no height. Downloading and deleting live in the
						     offline manager. -->
						<span class="held-chip" title={t.offline.heldChipTip(packDate(def.id))}>
							{t.offline.heldChip}
						</span>
					{/if}
				</label>
				<p class="muted">{t.layers[def.coverageKey]}</p>
			{/each}
		{/each}
		{#if offlineEntry}
			<!-- The one door to Offline data from the charts, a row with what
			     the device holds and, where a pilot looks at the charts, the
			     passive word that a new edition waits. Acting on it is the
			     surface's job. -->
			<button
				type="button"
				class="offline-door"
				class:on={offlineModal.open}
				aria-pressed={offlineModal.open}
				onclick={() => toggleOffline()}
			>
				<span class="ico"><Icon name="download" size={18} /></span>
				<span class="words">
					<span class="t">{t.offline.title}</span>
					<span class="s">
						{heldCount > 0
							? t.offline.heldSummary({ packs: heldCount, size: formatPackBytes(heldBytes) })
							: t.offline.nothingHeld}
					</span>
				</span>
				{#if waiting > 0}
					<span class="state-chip">{t.offline.updatesAvailable(waiting)}</span>
				{/if}
				<span class="chev"><Icon name="chevron-right" size={16} /></span>
			</button>
		{/if}
	</fieldset>

	<fieldset class="group">
		<legend>{t.layers.vacLegend}</legend>
		{#each VAC_OPTS as opt (opt.group)}
			<label class="check">
				<input type="checkbox" bind:checked={layers.vac[opt.group]} />
				<span>{t.layers[opt.key]}</span>
			</label>
		{/each}
		{#if vacGeoState.loading}
			<p class="status">{t.layers.loading}</p>
		{:else if vacGeoState.error}
			<p class="status failed" role="alert">{t.layers.vacFailed}</p>
		{:else if vacGeoState.aerodromes > 0}
			<p class="muted">{t.layers.vacCoverage(vacGeoState.aerodromes)}</p>
		{/if}
		<p class="muted">{t.layers.vacNote}</p>
	</fieldset>

	<fieldset class="group">
		<legend>{t.layers.airports}</legend>
		{#each AIRPORT_OPTS as opt (opt.group)}
			<label class="check">
				<input type="checkbox" bind:checked={layers.airportTypes[opt.group]} />
				<span class="swatch swatch--{opt.sw}" style:background={SWATCH_INK[opt.sw]}></span>
				<span>{t.layers.airportGroups[opt.group]}</span>
			</label>
		{/each}
		{#if dataState.airportsLoading}
			<p class="status">{t.layers.loadingAirports}</p>
		{:else if dataState.airportsError}
			<p class="status failed" role="alert">{t.layers.airportsFailed}</p>
		{/if}
	</fieldset>

	<ZoneShowSection raptors notes routeOnly={routeAirspaceFilterActive()} />

	<fieldset class="group">
		<legend>{t.layers.airspaces}</legend>
		{#if hasFlyableRoute()}
			<!-- The Route tab's "Show only route airspaces", mirrored where the
			     airspaces are chosen, since it overrides every category box
			     below: while it applies they are disabled (kept as the pilot
			     left them, to apply again once it is off) and the status line
			     says why. A box ticked here used to do nothing, silently. The
			     mirror is the one-tap way out; a "show all" would not be, every
			     category shipping off. -->
			<label class="check" title={t.route.airspacesOnRouteOnlyTip}>
				<input
					type="checkbox"
					checked={routeSettings.airspacesOnRouteOnly}
					onchange={(e) => setAirspacesOnRouteOnly(inputChecked(e))}
				/>
				<span>{t.route.airspacesOnRouteOnly}</span>
			</label>
			{#if routeAirspaceFilterActive()}
				<p class="status">{t.layers.routeOnlyNote}</p>
			{/if}
		{/if}
		{#each AIRSPACE_OPTS as cat (cat)}
			<label class="check">
				<input
					type="checkbox"
					bind:checked={layers.airspace[cat]}
					disabled={routeAirspaceFilterActive()}
				/>
				<span class="swatch swatch--{cat}"></span>
				<span>{t.layers.airspaceCategories[cat]}</span>
			</label>
		{/each}
		<label class="check labels-row">
			<input type="checkbox" bind:checked={layers.airspaceLabels} />
			<span>{t.layers.designatorLabels}</span>
		</label>
		{#if dataState.airspacesLoading}
			<p class="status">{t.layers.loadingAirspaces}</p>
		{:else if dataState.airspacesError}
			<p class="status failed" role="alert">{t.layers.airspacesFailed}</p>
		{/if}
	</fieldset>

	<fieldset class="group">
		<legend>{t.layers.obstacles}</legend>
		<label class="check">
			<input type="checkbox" bind:checked={layers.obstacles.windturbines} />
			<span class="swatch swatch--obstacle-wind" style:background={SWATCH_INK['obstacle-wind']}></span>
			<span>{t.layers.windTurbines}</span>
		</label>
		<label class="check">
			<input type="checkbox" bind:checked={layers.obstacles.other} />
			<span class="swatch swatch--obstacle-other" style:background={SWATCH_INK['obstacle-other']}></span>
			<span>{t.layers.otherObstacles}</span>
		</label>
		{#if dataState.obstaclesLoading}
			<p class="status">{t.layers.loadingObstacles}</p>
		{:else if dataState.obstaclesError}
			<p class="status failed" role="alert">{t.layers.obstaclesFailed}</p>
		{/if}
		<p class="muted">{t.layers.visibleFromZoom(9)}</p>
	</fieldset>

	<fieldset class="group">
		<legend>{t.layers.navaids}</legend>
		<label class="check">
			<input type="checkbox" bind:checked={layers.navaids.navaids} />
			<span class="swatch swatch--navaid" style:background={SWATCH_INK['navaid']}></span>
			<span>{t.layers.navaidsAll}</span>
		</label>
		<label class="check">
			<input type="checkbox" bind:checked={layers.navaids.ils} />
			<span class="swatch swatch--navaid-ils" style:background={SWATCH_INK['navaid-ils']}></span>
			<span>ILS / LOC</span>
		</label>
		<label class="check">
			<input type="checkbox" bind:checked={layers.navaids.waypoints} />
			<span class="swatch swatch--navaid-waypoint" style:background={SWATCH_INK['navaid-waypoint']}></span>
			<span>{t.layers.waypoints}</span>
		</label>
		<label class="check">
			<input type="checkbox" bind:checked={layers.navaids.reporting} />
			<span class="swatch swatch--navaid-reporting" style:background={SWATCH_INK['navaid-reporting']}></span>
			<span>{t.layers.reportingPoints}</span>
		</label>
		{#if dataState.navaidsLoading}
			<p class="status">{t.layers.loadingNavaids}</p>
		{:else if dataState.navaidsError}
			<p class="status failed" role="alert">{t.layers.navaidsFailed}</p>
		{/if}
		<p class="muted">{t.layers.navaidZoomNote}</p>
	</fieldset>

	<fieldset class="group">
		<legend>{t.layers.natureLegend}</legend>
		<label class="check">
			<input type="checkbox" bind:checked={layers.nature.nature} />
			<span class="swatch swatch--nature" style:background={SWATCH_INK.nature}></span>
			<span>{t.data.natureTypes.NATURE}</span>
		</label>
		<label class="check">
			<input type="checkbox" bind:checked={layers.nature.bird} />
			<span class="swatch swatch--nature" style:background={SWATCH_INK.nature}></span>
			<span>{t.data.natureTypes.BIRD}</span>
		</label>
		{#if dataState.natureLoading}
			<p class="status">{t.layers.loading}</p>
		{:else if dataState.natureError}
			<p class="status failed" role="alert">{t.layers.loadFailed}</p>
		{/if}
		<p class="muted">{t.layers.visibleFromZoom(NATURE_MIN_ZOOM)}</p>
		<label class="check">
			<input type="checkbox" bind:checked={layers.zsm} disabled={routeAirspaceFilterActive()} />
			<span class="swatch" style:background={ZSM_SWATCH} style:box-shadow="inset 0 0 0 1px {ZSM_INK}"></span>
			<span>{t.layers.zsm}</span>
		</label>
		{#if routeAirspaceFilterActive()}
			<p class="status">{t.layers.routeOnlyZsm}</p>
		{/if}
		{#if zsmState.error}
			<p class="status failed" role="alert">{t.layers.loadFailed}</p>
		{/if}
	</fieldset>

	<fieldset class="group">
		<legend>{t.layers.sensitiveSites}</legend>
		<label class="check">
			<input type="checkbox" bind:checked={layers.nature.sensitive} />
			<span class="swatch swatch--sensitive" style:background={SWATCH_INK['sensitive']}></span>
			<span>{t.data.natureTypes.SENSITIVE}</span>
		</label>
	</fieldset>

	<fieldset class="group">
		<legend>SUP AIP</legend>
		<label class="check">
			<input type="checkbox" bind:checked={layers.supaip} disabled={routeAirspaceFilterActive()} />
			<span class="swatch swatch--supaip"></span>
			<span>{t.layers.supaipAreas}</span>
		</label>
		{#if routeAirspaceFilterActive()}
			<p class="status">{t.layers.routeOnlySupaip}</p>
		{/if}
		{#if dataState.supaipLoading}
			<p class="status">{t.layers.loadingSupaip}</p>
		{:else if dataState.supaipError}
			<p class="status failed" role="alert">{t.layers.supaipFailed}</p>
		{/if}
		<p class="muted">{t.layers.supaipNote}</p>
	</fieldset>

	<!-- The relative-terrain shading (docs/terrain-awareness.md): the ground
	     and the obstacles coloured against the aircraft's GPS altitude while a
	     recording or a replay supplies one. A persisted layers field, so bound
	     like the SUP AIP row; the key under it is the map legend's. -->
	<fieldset class="group">
		<legend>{t.layers.terrain.legend}</legend>
		<label class="check">
			<input type="checkbox" bind:checked={layers.terrainAwareness} />
			<span class="swatch" style:background={TERRAIN_ROW_SWATCH}></span>
			<span>{t.layers.terrain.toggle}</span>
		</label>
		<div class="terrain-key">
			<span class="swatch" style:background={TERRAIN_SWATCH.red}></span>
			<span>{t.layers.terrain.red}</span>
			<span class="swatch" style:background={TERRAIN_SWATCH.yellow}></span>
			<span>{t.layers.terrain.yellow}</span>
		</div>
		<p class="muted">{t.layers.terrain.note}</p>
		<p class="muted">{t.layers.terrain.advisory}</p>
	</fieldset>

	<!-- The weather overlays' switches, mirrored from the Weather tab, which
	     keeps every setting, legend and status: every EFB puts the radar
	     switch in the map's layer picker, and on the phone this page is one
	     tap from the map. Through the setters (not bind:), each persists. -->
	<fieldset class="group">
		<legend>{t.layers.weatherLayers.legend}</legend>
		<label class="check">
			<input
				type="checkbox"
				checked={radar.showOnMap}
				disabled={!display.liveWeather}
				onchange={(e) => setShowRadarOnMap(e.currentTarget.checked)}
			/>
			<span class="swatch swatch--radar" style:background={RADAR_SWATCH}></span>
			<span>{t.layers.weatherLayers.radar}</span>
		</label>
		<label class="check">
			<input
				type="checkbox"
				checked={windAloft.showOnMap}
				disabled={!display.liveWeather}
				onchange={(e) => setShowWindOnMap(e.currentTarget.checked)}
			/>
			<span class="swatch swatch--wind" style:background={WIND_BARB_INK}></span>
			<span>{t.layers.weatherLayers.windBarbs}</span>
		</label>
		<label class="check">
			<input
				type="checkbox"
				checked={metarStations.showOnMap}
				disabled={!display.liveWeather}
				onchange={(e) => setShowStationsOnMap(e.currentTarget.checked)}
			/>
			<span class="swatch swatch--station" style:background={STATION_CAT_COLORS.VFR}></span>
			<span>{t.layers.weatherLayers.metarStations}</span>
		</label>
		<label class="check">
			<input
				type="checkbox"
				checked={sigmets.showOnMap}
				disabled={!display.liveWeather}
				onchange={(e) => setShowSigmetsOnMap(e.currentTarget.checked)}
			/>
			<span class="swatch swatch--sigmet" style:background={HAZARD_STYLES.TS.color}></span>
			<span>{t.layers.weatherLayers.sigmets}</span>
		</label>
		{#if !display.liveWeather}
			<p class="status">{t.layers.weatherLayers.off}</p>
		{/if}
		<p class="muted">{t.layers.weatherLayers.note}</p>
	</fieldset>

	<fieldset class="group">
		<legend>{t.layers.publishers}</legend>
		{#each PUBLISHER_OPTS as opt (opt.src)}
			<label class="check">
				<input
					type="checkbox"
					bind:checked={layers.publisher[opt.src]}
				/>
				<span class="src-label">
					{t.layers.publisherNames[opt.src]}
					<span class="src-sub">{opt.sub}</span>
				</span>
			</label>
		{/each}
	</fieldset>
</div>

<style>
	/* Sub-heading inside the charts group. A <p> rather than a nested
	   <legend>, because the fieldset already carries the group's real
	   legend and a second one would re-announce the whole group. */
	.chart-section {
		margin: 10px 0 2px;
		font-size: var(--fs-2xs);
		font-weight: 600;
		letter-spacing: 0.06em;
		text-transform: uppercase;
		color: var(--text-muted);
	}

	.chart-section:first-of-type {
		margin-top: 2px;
	}

	/* The offline chip: provenance on the label line, never a control. */
	.held-chip {
		flex: 0 0 auto;
		padding: 0 5px;
		font-size: var(--fs-2xs);
		line-height: 1.5;
		color: var(--text-muted);
		border: 1px solid var(--border);
		border-radius: 999px;
	}

	/* The door to Offline data: a row with a fill, the panel's width,
	   pressed while the surface is open. */
	.offline-door {
		display: flex;
		gap: 10px;
		align-items: center;
		width: 100%;
		min-height: 44px;
		margin-top: 8px;
		padding: 6px 8px 6px 10px;
		font: inherit;
		color: var(--text);
		text-align: left;
		cursor: pointer;
		background: var(--surface-2);
		border: none;
		border-radius: var(--radius);
	}

	@media (hover: hover) {
		.offline-door:hover {
			background: var(--surface-3);
		}
	}

	.offline-door:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
	}

	.offline-door.on {
		box-shadow: inset 0 0 0 1px var(--accent);
	}

	/* The shared controls' press (app.css), over its fill and its ring. */
	.offline-door:active {
		box-shadow: inset 0 0 0 100vmax var(--press);
	}

	.offline-door.on:active {
		box-shadow:
			inset 0 0 0 1px var(--accent),
			inset 0 0 0 100vmax var(--press);
	}

	.offline-door .ico {
		display: grid;
		flex: none;
		color: var(--accent);
	}

	.offline-door .words {
		display: flex;
		flex: 1;
		flex-direction: column;
		min-width: 0;
	}

	.offline-door .t {
		font-weight: 600;
	}

	.offline-door .s {
		font-size: var(--fs-sm);
		color: var(--text-muted);
	}

	.offline-door .chev {
		display: grid;
		flex: none;
		color: var(--text-muted);
	}

	.swatch {
		flex: 0 0 auto;
		width: 11px;
		height: 11px;
		border-radius: 2px;
	}

	/* The terrain tiers' key, under its checkbox: swatch and words in pairs. */
	.terrain-key {
		display: grid;
		grid-template-columns: auto 1fr;
		align-items: center;
		gap: 3px 6px;
		margin: 2px 0 4px 24px;
		font-size: var(--fs-xs);
	}

	/* A document set's name, sitting where a chart layer's checkbox label
	   does: these rows have nothing to toggle, only to download. */

	/* The designator-labels toggle sits apart from the category list. */
	.labels-row {
		margin-top: 4px;
		padding-top: 8px;
		border-top: 1px solid var(--border);
	}

	.swatch--controlled {
		background: var(--airspace-controlled);
	}

	.swatch--restricted {
		background: var(--airspace-restricted);
	}

	.swatch--activity {
		background: var(--airspace-activity);
	}

	.swatch--trafficmgmt {
		background: var(--airspace-trafficmgmt);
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

	/* Obstacle / navaid / nature / airport swatch INKS come inline from the
	   palette (SWATCH_INK above), so the legend can no longer drift from
	   the canvas; only shape hints stay here: round hints the park/reserve
	   circle glyph, square the sensitive-site one. */
	.swatch--nature {
		border-radius: 50%;
	}

	.swatch--sensitive {
		border-radius: 1px;
	}

	.swatch--supaip {
		background: var(--supaip);
	}

	/* Deliberate deviation: the closed-aerodrome chip keeps the neutral UI
	   grey (the true closed ink #1D1D1B would vanish on night panels). */
	.swatch--closed {
		background: var(--status-neutral);
	}

	.status {
		margin: 4px 0 0;
		font-size: 12px;
		color: var(--text-muted);
	}

	/* Not .error, which app.css fills as its error notice: the danger ink
	   would sit on that fill. */
	.status.failed {
		color: var(--danger);
	}

	.src-label {
		display: flex;
		flex-direction: column;
		line-height: 1.2;
	}

	.src-sub {
		font-size: 10px;
		color: var(--text-muted);
	}

	/* Dev-only tile-source selector row. */
	.source-grid {
		display: grid;
		grid-template-columns: auto auto;
		align-items: center;
		justify-content: start;
		gap: 8px;
		padding: 4px 0;
	}

	.source-grid :global(.seg) {
		justify-self: end;
	}
</style>
