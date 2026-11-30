<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import L from 'leaflet';
	import 'leaflet/dist/leaflet.css';
	import { baseLayerDef } from '$lib/map/baseLayers';
	import { createBaseLayerSync, type PackBaseFactory } from '$lib/map/baseLayerSync';
	import { basemapPackDef } from '$lib/offline/basemapPacks';
	import { basemapPack, offlineBasemaps } from '$lib/state/offlineBasemaps.svelte';
	import { armAttributionCredit } from '$lib/map/attributionCredit';
	import { retitleZoom } from '$lib/map/zoomControl';
	import { KEYPAN_START, armKeyPan } from '$lib/map/keyPan';
	import { armTouchPress, deferMenuToRelease, fingerLast, pressHeld } from '$lib/map/touchPress';
	import { suppressNextClick } from '$lib/ui/sheet';
	import { padSvgRenderers } from '$lib/map/svgPadding';
	import { CHART_LAYERS, createChartLayer } from '$lib/map/chartOverlays';
	import { offlineCharts, packFile } from '$lib/state/offlineCharts.svelte';
	import {
		renderNotams,
		setPanelQRadiusIndex,
		setQlineRadiusSuppressed,
		clearNotamLayer,
		updateNotamPinsViewport,
	} from '$lib/map/notamLayer';
	import {
		showAirports,
		hideAirports,
		clearAirports,
		refreshAirportZoom,
		updateAirportPane,
		setAirportCues,
		setAirportClosedByNotam,
		setAirportPublisher,
		setAirportType,
		ensureAirportIndex,
	} from '$lib/map/airportLayer';
	import {
		buildObstacleLayer,
		setObstacleGroupVisible,
		setObstaclePublisher,
		updateObstaclePane,
		clearObstacles,
		setObstacleCues,
		setObstacleReferenceAlt,
	} from '$lib/map/obstacleLayer';
	import {
		buildTerrainAwareLayer,
		clearTerrainAwareLayer,
		setTerrainReference,
		setTerrainShadeListener,
		syncTerrainAwareLayer,
	} from '$lib/map/terrainAwareLayer';
	import { setTerrainTileBudget } from '$lib/map/terrain';
	import { clearTerrainThreats, syncTerrainThreats } from '$lib/map/terrainThreatLayer';
	import {
		drainTerrainFires,
		terrainAlerts,
		terrainPrefs,
		terrainThreats,
	} from '$lib/state/terrainAlert.svelte';
	import {
		reportTerrainShade,
		terrainReference,
		terrainTileBudget,
	} from '$lib/state/terrainAwareness.svelte';
	import TerrainLegend from './TerrainLegend.svelte';
	import SigmetOutage from './SigmetOutage.svelte';
	import { activeNotamsByObstacle } from '$lib/state/notamObstacleLinks.svelte';
	import {
		buildNavaidLayer,
		setNavaidGroupVisible,
		setNavaidPublisher,
		updateNavaidPane,
		clearNavaids,
		setNavaidCues,
		setUnserviceableNavaids,
	} from '$lib/map/navaidLayer';
	import {
		buildNatureLayer,
		setNatureVisible,
		updateNaturePane,
		clearNatures,
	} from '$lib/map/natureLayer';
	import { clearZsm, setZsmVisible, setZsmZones } from '$lib/map/zsmLayer';
	import { METRO_FRANCE, refreshZoneNotams, scheduleZoneRefresh, zoneNotamState } from '$lib/state/zoneNotams.svelte';
	import { coverage } from '$lib/state/coverage.svelte';
	import { ensureZsm, ensureZsmMeta, zsmActiveZones, zsmState, zsmWanted, zsmZones } from '$lib/state/zsm.svelte';
	import {
		activeNotamsByNavaid,
		unserviceableNavaids,
	} from '$lib/state/notamNavaidLinks.svelte';
	import {
		buildAirspaceLayer,
		setAirspaceCategory,
		setAirspacePublisher,
		setAirspaceAltitudeFilter,
		setRouteAirspaceFilter,
		updateAirspaceViewport,
		setLinkedAirspaces,
		setFaintAirspaces,
		setShownAirspaces,
		setAirspaceCaptions,
		clearAirspaceLayer,
		CATEGORIES,
	} from '$lib/map/airspaceLayer';
	import { laterCaptions } from '$lib/components/zoneStateText';
	import { renderActivations, clearActivations } from '$lib/map/activationLayer';
	import {
		syncAirspaceClosures,
		clearAirspaceClosures,
	} from '$lib/map/airspaceClosureLayer';
	import HatchDefs from '$lib/components/HatchDefs.svelte';
	import {
		buildAirspaceDecoLayer,
		clearAirspaceDecoLayer,
		setAirspaceLabelsVisible,
	} from '$lib/map/airspaceDecoLayer';
	import { syncSupaipLayer, clearSupaipLayer } from '$lib/map/supaipLayer';
	import {
		renderSupActivations,
		clearSupActivations,
	} from '$lib/map/supaipActivationLayer';
	import { syncSelectionHighlight } from '$lib/map/selectionHighlight';
	import { installWaypointPins } from '$lib/map/flightPins';
	import {
		noPublishersPushed,
		pushChangedPublishers,
		wantedPublishers,
	} from '$lib/map/publisherFanout';
	import { supHatchZones, supLayerZones, supSelectionZones, supShownZones, type DrawnSupZone, type VisibleZone } from '$lib/state/supaip.svelte';
	import { supZoneKey } from '$lib/state/supaipLinks.svelte';
	import { airspaceActivations, airspaceFaint, airspaceLaterStarts, airspaceShown, notamStates } from '$lib/state/zoneStates.svelte';
	import type { SupAipZone } from '$lib/data/supaip';
	import { featureAt, contextFeaturesAt, hoverPoints } from '$lib/map/interactions';
	import {
		syncRoutes,
		clearRouteLayer,
		isPostDragClick,
		legAt,
		legCarryAt,
		legGrabAt,
		armLegDrag,
		setRouteLock,
		highlightLeg,
	} from '$lib/map/routeLayer';
	import { endWaypointMove, routeLock, routeLocked } from '$lib/state/routeLock.svelte';
	import { legHover, hoverLeg, unhoverLeg } from '$lib/state/legHover.svelte';
	import { syncRouteProgress, clearRouteProgress } from '$lib/map/routeProgressLayer';
	import { splitRouteAtNM } from '$lib/nav/steering';
	import { syncCorridor, clearCorridorLayer } from '$lib/map/routeCorridorLayer';
	import { syncMinAltCorridor, clearMinAltCorridorLayer } from '$lib/map/minAltCorridorLayer';
	import { syncMinAltDanger, clearMinAltDangerLayer } from '$lib/map/minAltDangerLayer';
	import { clearRouteAnalysisPane } from '$lib/map/routeAnalysisPane';
	import {
		clearNavLayer,
		setFollowAutoRearm,
		syncNavAircraft,
		syncNavTrace,
		syncNavVector,
	} from '$lib/map/navLayer';
	import { buildPreviewLayer, clearPreviewLayer } from '$lib/map/previewLayer';
	import { syncNavContact, clearNavContact } from '$lib/map/navContactLayer';
	import { syncNavAlerts, clearNavAlerts, drawableAlerts } from '$lib/map/navAlertLayer';
	import { airspaceAlerts, alertPrefs, drainAlertFires } from '$lib/state/airspaceAlert.svelte';
	import { armAlertAudioOnGesture, playFireBatch } from '$lib/nav/alertSounds';
	import { syncProfilePoint, clearProfilePoint } from '$lib/map/profilePointLayer';
	import { navLiveNow } from '$lib/state/navLiveShared.svelte';
	import { followNavRoute, navRouteId, navSegments } from '$lib/state/navRoute.svelte';
	import { smoothedMotionAt } from '$lib/nav/trace';
	import { routeColor, routeColorMap } from '$lib/route/routeColors';
	import {
		routeAirspaceKeys,
		routeOnlyAirspaces,
		routeOnlyZsm,
		routeSupZoneKeys,
		routeZsmKeys,
		setRouteOnlyAirspaces,
		setRouteOnlyZones,
	} from '$lib/state/routeAirspaces.svelte';
	import { computeMinAltDangerCells } from '$lib/route/minAltitude';
	import {
		activeRoute,
		routes,
		routeSettings,
		selectWaypoint,
		removeWaypoint,
		applyAutoAltitudes,
		undoRoute,
		redoRoute,
		routeAirspaceFilterActive,
	} from '$lib/state/route.svelte';
	import { ensureRouteTerrain, legMinGroundElevFt, pruneRouteTerrain } from '$lib/state/routeTerrain.svelte';
	import { ensureRouteWindFor, pruneRouteWind, routeWind } from '$lib/state/routeWind.svelte';
	import {
		effectiveWindModel,
		ensureModelRun,
		ensureWindGrid,
		windAloft,
		windGrid,
		windGridBarbs,
		windGridIsobars,
		windGridIsotherm,
		windIsothermLabel,
	} from '$lib/state/windAloft.svelte';
	import { reconcileWxPin, wxBarbStamp, wxValidTimeMs } from '$lib/state/wxTime.svelte';
	import {
		buildWindLayer,
		clearWindLayer,
		setWindData,
		syncWindLayer,
		windBarbNear,
	} from '$lib/map/windLayer';
	import { barbTipLines, type BarbTipInfo } from '$lib/weather/windBarbs';
	import {
		buildMetarLayer,
		clearMetarLayer,
		setMetarData,
		stationNear,
		syncMetarLayer,
	} from '$lib/map/metarLayer';
	import {
		ensureMetarStations,
		metarStations,
		stationFeed,
		stationTipLines,
		type MapStation,
	} from '$lib/state/metarStations.svelte';
	import {
		buildRadarLayer,
		clearRadarLayer,
		radarSampleAt,
		radarSampleAtPixel,
		setRadarData,
		syncRadarLayer,
	} from '$lib/map/radarLayer';
	import {
		ensureRadar,
		radar,
		radarAge,
		radarFeed,
		radarReadingFrame,
		radarTileAt,
		shownRadarFrame,
	} from '$lib/state/radar.svelte';
	import {
		OPERA_PRODUCT_INFO,
		ageMinutes,
		gridBoxOfBounds,
		poolingAt,
		radarTipLines,
		slotHHMM,
		tilesCovering,
		type RadarSample,
	} from '$lib/weather/opera';
	import { formatAge } from '$lib/weather/metar';
	import RadarTimeline from './RadarTimeline.svelte';
	import { airspacesReferencedByNotam, isActiveTrigger } from '$lib/state/notamLinks.svelte';
	import {
		getAirspaces,
		airspaceByKey,
		ensureObstacles,
		ensureNavaids,
		ensureNature,
		ensureSupaip,
		selectedSupaip,
		getSupaips,
		getObstacles,
		getNavaids,
		getNature,
	} from '$lib/state/data.svelte';
	import {
		layers,
		airportsAnyVisible,
		applyLinkLayers,
		type ChartLayerId,
		type ChartSource,
	} from '$lib/state/layers.svelte';
	import { display } from '$lib/state/display.svelte';
	import { panelNativeZoom, type VacPanel, type VacPanelKind } from '$lib/data/vacgeo';
	import {
		buildVacPanelLayer,
		clearVacPanels,
		setVacPanelData,
		syncVacPanelLayer,
		vacPanelAt,
	} from '$lib/map/vacPanelLayer';
	import { clearVacPin, leadingChart, pinVacChart, vacPin } from '$lib/state/vacPin.svelte';
	import { offlineDocs } from '$lib/state/offlineDocs.svelte';
	import { ensureVacGeo, vacGeoState, vacPanelsIn } from '$lib/state/vacGeo.svelte';
	import { PANEL_BITMAP_BUDGET } from '$lib/state/panelCache';
	import {
		beginPanelPass,
		panelBitmapBytes,
		panelScaleFor,
		renderedPanel,
		syncDocPacks,
		vacRenderState,
	} from '$lib/state/vacPanels.svelte';
	import { activeAltitudeBand, filter } from '$lib/state/filter.svelte';
	import { mapState } from '$lib/state/map.svelte';
	import { pinDrag, setPinLanding } from '$lib/state/pinDrag.svelte';
	import { offerUndoFor } from '$lib/state/undoChip.svelte';
	import { landingLines } from '$lib/route/format';
	import { mapProfileModal } from '$lib/state/mapProfileModal.svelte';
	import { buildViewHash, parseViewHash, writeViewHash } from '$lib/map/viewHash';
	import { setLiveHash } from '$lib/ui/backClose';
	import { rememberedMapView, rememberMapView } from '$lib/state/mapView';
	import { nav, currentPose, positionQuality } from '$lib/state/navRecording.svelte';
	import { t, fmtDecimal } from '$lib/state/i18n.svelte';
	import {
		visibleNotams,
		drawnNotams,
		notamState,
		notamsByIdent,
		pinHeldByAirport,
		drawnStateAt,
		briefedAtNow,
		selectedNotam,
	} from '$lib/state/notam.svelte';
	import { AIRPORT_KINDS, airportZoomFloor } from '$lib/map/airportVisibility';
	import {
		ensureAirports,
		ensureAirspaces,
		dataState,
		airportByIdent,
		watchCoverage,
	} from '$lib/state/data.svelte';
	import {
		aerodromeClosedByNotam,
		aerodromeNotamIdents,
	} from '$lib/state/aerodromeState.svelte';
	import { closedAirspaceLinks } from '$lib/state/freqOverride.svelte';
	import { setCoverageViewport, setForcedPublishers } from '$lib/state/coverage.svelte';
	import { notamPublisher } from '$lib/notam/airspaceIds';
	import type { Publisher } from '$lib/state/layers.svelte';
	import {
		ui,
		selectAirport,
		selectAirspace,
		selectObstacle,
		selectNavaid,
		selectNature,
		selectZsm,
		selectNotam,
		selectSupaip,
		selectSigmet,
		selectStation,
		navigateToAirspace,
	} from '$lib/state/ui.svelte';
	import {
		ensureSigmets,
		selectedSigmet,
		sigmetRings,
		sigmets,
		visibleSigmets,
	} from '$lib/state/sigmets.svelte';
	import { syncSigmetLayer, clearSigmetLayer, type SigmetDrawItem } from '$lib/map/sigmetLayer';
	import {
		contextMenu,
		openContextMenu,
		closeContextMenu,
		regatherContextMenu,
	} from '$lib/state/contextMenu.svelte';
	import CursorCoords from './CursorCoords.svelte';
	import {
		cancelCursorElevation,
		cursorElevation,
		probeCursorElevation,
	} from '$lib/state/cursorElevation.svelte';
	import NavStrip from './NavStrip.svelte';
	import MapButtons from './phone/MapButtons.svelte';
	import ReplayStrip from './ReplayStrip.svelte';
	import { replayScrubbing } from '$lib/state/replayStrip.svelte';
	import UndoChip from './UndoChip.svelte';
	import { detailOpen } from './detail/detailHead.svelte';
	import { panelWidths } from '$lib/state/panelWidths.svelte';
	import { columnBeside, creditBeside, footRoom } from '$lib/map/footStance';
	import { FOLLOW_REARM_MS } from '$lib/nav/followRearm';
	import { pruneRouteMsa } from '$lib/state/routeMsa.svelte';

	const DEFAULT_CENTER: L.LatLngTuple = [48.8566, 2.3522];
	const DEFAULT_ZOOM = 6;

	// Chart layers sit above the base map (z 200) but below the reference
	// overlays (airspaces z 350) so airspaces / airports / NOTAMs stay on
	// top. Each STACKED chart layer gets its own pane at zIndex
	// CHART_PANE_BASE + its position in layers.chartStack: the check order
	// is the draw order (top of the stack wins where charts overlap).
	const CHART_PANE_BASE = 250;

	let container: HTMLDivElement;
	let map: L.Map | undefined;
	let zoomCtl: L.Control.Zoom | undefined;
	let zoomCtlMap: L.Map | undefined;
	// Non-reactive handles to the mounted chart layers, keyed by id, so the
	// stack sync can add / remove / restack each without touching the others.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- L.TileLayer handle cache, not reactive state
	const chartLayerHandles = new Map<
		ChartLayerId,
		{ layer: L.GridLayer; source: ChartSource; pack: File | null }
	>();
	let airspacesBuilt = $state(false);
	// $state, not plain lets: the cue effects below guard on them BEFORE
	// calling their selector, so the flag has to be what re-runs the effect
	// once the layer is built. (airspacesBuilt above was already reactive.)
	let obstaclesBuilt = $state(false);
	let navaidsBuilt = $state(false);

	// The map's foot (the strips, or the chips they fold into): its border
	// box, published on .map-wrap as --map-foot-h for what stands on it (the
	// corner column and the credit, wherever the room beside it does not hold
	// them), 0 while it holds nothing. And the desktop detail panel's width
	// while it is open: the panel overlays the map's right side, and the
	// strips centre in what is left of it.
	let footH = $state(0);
	const footInset = $derived(!ui.isMobile && detailOpen() ? panelWidths.detail : 0);
	// The bottom-left column's height (0 while it shows nothing), published
	// as --corner-bl-h for the corner credit: on a phone, the credit's lines
	// span the map's width and would cover the column's last line, which is
	// where the terrain inhibit is annunciated (app.css).
	let cornerH = $state(0);

	// Where the two bottom corners stand against the foot (map/footStance.ts).
	// On a desktop map each keeps its corner, on the strips' own baseline,
	// while the room beside the foot's box holds it: standing on a strip with
	// 400 px free beside it read as the strip pushed under the badge and the
	// credit. Each stands on the foot only where it would reach it, and on a
	// phone, whose strips span the map, always. The room is published as
	// --foot-room, the width the credit wraps in beside the foot (app.css).
	let mapW = $state(0);
	let footW = $state(0);
	let cornerW = $state(0);
	const footRoomPx = $derived(!ui.isMobile && footH > 0 ? footRoom(mapW, footW, footInset) : 0);
	const creditBesideFoot = $derived(footRoomPx > 0 && creditBeside(footRoomPx));
	// The column's last stance, its hysteresis's memory: a plain let the
	// derived below writes as it reads, rather than a $state an effect would
	// write (svelte/prefer-writable-derived), the template never reading it.
	let cornerWasBeside = true;
	const cornerBesideFoot = $derived.by(() => {
		if (ui.isMobile) {
			cornerWasBeside = false;
		} else if (footH === 0) {
			// Nothing to stand on, so both stances draw the same, and a strip
			// coming up finds the column beside it.
			cornerWasBeside = true;
		} else {
			cornerWasBeside = columnBeside(cornerWasBeside, cornerW, footRoomPx);
		}
		return cornerWasBeside;
	});

	// Live coordinates under the mouse cursor. Populated by the existing
	// mousemove handler below and consumed by CursorCoords. Null when the
	// cursor is off the map (cleared in onMapMouseOut).
	let hoveredCoord = $state<{ lat: number; lng: number } | null>(null);

	// Wind-barb hover readout (direction, speed in kt and km/h, ISA), fed by
	// the same rAF-throttled mousemove; null when no barb sits under the
	// cursor. Positioned at the cursor's container point, pointer-inert;
	// flip is precomputed there (the template must not read `container`).
	// The hovered DATUM, not the rendered lines: the template builds the text,
	// so a locale switch mid-hover re-renders the badge (docs/i18n.md rule 3).
	let windTip = $state<{
		x: number;
		y: number;
		flip: boolean;
		station: MapStation | null;
		barb: BarbTipInfo | null;
		/** The radar cell under the cursor, when the layer draws one. */
		radar: RadarSample | null;
	} | null>(null);

	/** The badge's lines: the station's or the barb's, then the radar's
	 *  reflectivity with the frame's time and age. Called from the template
	 *  so every t.* read re-renders on a locale switch (docs/i18n.md rule 3). */
	function tipLines(tip: NonNullable<typeof windTip>): string[] {
		const lines = tip.station
			? stationTipLines(tip.station)
			: tip.barb
				? [...barbTipLines(tip.barb, t.weather.barb), ...(barbStamp ? [barbStamp] : [])]
				: [];
		// The frame the VALUE was read from, which the sample carries: the
		// loop may have moved under a resting pointer since. Nothing once the
		// map no longer draws the radar (the feed expired, the layer off, the
		// slot gone from the loop): the sample is the last move's, and a
		// resting pointer kept printing an echo the map had withdrawn.
		const frame = tip.radar && tip.radar.kind !== 'none' ? radarReadingFrame(tip.radar.t) : null;
		if (tip.radar && frame) {
			const words = t.weather.radar;
			lines.push(
				...radarTipLines(tip.radar, {
					radar: words.radar,
					noCoverage: words.noCoverage,
					words: words.words,
					number: fmtDecimal,
				}),
			);
			const age = radarAge(frame);
			lines.push(words.frameAge({ time: slotHHMM(frame.t), age: formatAge(ageMinutes(age.ms), t.weather.metar) }));
		}
		return lines;
	}

	/** The badge's lines as they stand: a badge whose only line was a
	 *  radar reading the map has since withdrawn has nothing left to say, and
	 *  is not drawn as an empty box. Nor is one while a pin is dragged: the
	 *  pin carries its own tip, and a readout left from before the drag (a
	 *  touch drag moves no mouse to clear it) would stand beside it, stale. */
	const windTipLines = $derived(windTip && !pinDrag.landing ? tipLines(windTip) : []);

	/* The tip a dragged route pin carries (state/pinDrag.svelte.ts, the
	   magnet in map/routeLayer.ts): its text built here from the datum, so a
	   locale switch mid-drag re-renders it, its place kept on the map. Centred
	   above the pin, higher for a finger, which hides the pin and the ground
	   round it; clamped off the side edges; beside the pin once the room above
	   runs under the in-flight band, whose height the band publishes on this
	   wrap (NavStrip.svelte), or with the band hidden under its restore chip,
	   which stands below the top inset the stage owes. */
	const DRAG_TIP_LIFT_PX = 22;
	const DRAG_TIP_LIFT_FINGER_PX = 60;
	/** Two lines of the tip, padding and border included: the readout's 11 px
	 *  on 1.3 lines, 4 px of padding and 1 px of border each way (38.6). */
	const DRAG_TIP_HEIGHT_PX = 40;
	/** Half a typical tip ("N48,8200/E2,62000"), the clamp off the sides. */
	const DRAG_TIP_HALF_WIDTH_PX = 80;
	let mapWrap = $state<HTMLDivElement>();
	const dragTip = $derived.by(() => {
		const landing = pinDrag.landing;
		const m = mapState.map;
		if (!landing || !m) {
			return null;
		}
		const width = m.getSize().x;
		const chip = mapWrap?.querySelector<HTMLElement>('.strip-restore');
		const band = Math.max(
			parseFloat(mapWrap?.style.getPropertyValue('--nav-strip-h') ?? '') || 0,
			chip ? chip.offsetTop + chip.offsetHeight : 0,
		);
		const lift = landing.finger ? DRAG_TIP_LIFT_FINGER_PX : DRAG_TIP_LIFT_PX;
		const beside = landing.y - lift - DRAG_TIP_HEIGHT_PX < band + 6;
		return {
			x: beside
				? landing.x
				: Math.min(Math.max(landing.x, DRAG_TIP_HALF_WIDTH_PX), width - DRAG_TIP_HALF_WIDTH_PX),
			y: landing.y,
			lift,
			beside,
			flip: beside && landing.x > width - 2 * DRAG_TIP_HALF_WIDTH_PX - lift,
			lines: landingLines(landing, { customPoint: t.route.customPoint }),
		};
	});

	/* The base layer: the selected one, served from its offline pack when one
	 * is held (map/packBaseLayer.ts, the pack under the live layer). The
	 * composite is built asynchronously, and map/baseLayerSync.ts owns the
	 * races: what is mounted is named by (base id, pack File), so a pack
	 * finishing, being deleted or replaced by an update (each an
	 * offlineBasemaps.gen bump) swaps the base in place. */
	// The composite's module pulls pmtiles in: imported on first use, and
	// forgotten when the import fails so the next swap tries again.
	let packBaseModule: Promise<PackBaseFactory> | null = null;
	function loadPackBase(): Promise<PackBaseFactory> {
		packBaseModule ??= import('$lib/map/packBaseLayer').then(
			(m) => m.createPackBaseLayer,
			(e: unknown) => {
				packBaseModule = null;
				throw e;
			},
		);
		return packBaseModule;
	}
	const baseSync = createBaseLayerSync({
		live: (id) => baseLayerDef(id).create(),
		pack: (id) => basemapPack(id),
		ready: (id) => !basemapPackDef(id) || offlineBasemaps.ready,
		loadPackBase,
	});

	/** Swap the base layer when the selection or a base-map pack changes. */
	function syncBaseLayer(): void {
		if (map) {
			baseSync.sync(map, layers.baseLayer);
		}
	}

	/**
	 * Sync the mounted chart layers to layers.chartStack + layers.chartSource.
	 * Each stacked id gets its own pane `chart-<id>` whose zIndex follows the
	 * id's position in the stack (CHART_PANE_BASE + index), so the CHECK
	 * ORDER is the draw order. A source switch (dev-only selector) recreates
	 * the mounted layers from the other URL template; a layer with no
	 * template for the active source is skipped (the LayersTab greys it out).
	 * A chart with a READY offline pack is built from the local archive
	 * instead of the network (createPackChartLayer; same pane, options and
	 * on-screen behaviour); the handle remembers WHICH File it was built
	 * from, so a finished download or a pack delete (offlineCharts.gen bump
	 * re-runs the effect below) swaps the live layer in place.
	 */
	// The offline pack reader, imported on first use. Memoised so a stack of
	// several packed charts resolves one module, not one per layer.
	let packChartLayerModule: Promise<typeof import('$lib/map/packChartLayer').createPackChartLayer> | null = null;
	function loadPackChartLayer(): Promise<typeof import('$lib/map/packChartLayer').createPackChartLayer> {
		packChartLayerModule ??= import('$lib/map/packChartLayer').then((m) => m.createPackChartLayer);
		return packChartLayerModule;
	}

	function syncChartStack(): void {
		if (!map) {
			return;
		}
		const source = import.meta.env.DEV ? layers.chartSource : 'public';
		for (const [id, h] of chartLayerHandles) {
			if (!layers.chartStack.includes(id) || h.source !== source || h.pack !== packFile(id)) {
				h.layer.remove();
				chartLayerHandles.delete(id);
			}
		}
		layers.chartStack.forEach((id, i) => {
			const def = CHART_LAYERS.find((d) => d.id === id);
			if (!def) {
				return;
			}
			const paneName = `chart-${id}`;
			const pane = map!.getPane(paneName) ?? map!.createPane(paneName);
			pane.style.zIndex = String(CHART_PANE_BASE + i);
			if (!chartLayerHandles.has(id)) {
				const pack = packFile(id);
				if (pack) {
					// The pack reader pulls in pmtiles (and fflate through it),
					// which nobody needs until a chart has actually been
					// downloaded, so it is fetched on first use rather than
					// riding the entry chunk. Async: when it lands, mount only
					// what a sync would now, since a check undone, a source
					// switched or a pack swapped may have overtaken it.
					void loadPackChartLayer().then((create) => {
						if (
							!map ||
							chartLayerHandles.has(id) ||
							!layers.chartStack.includes(id) ||
							(import.meta.env.DEV ? layers.chartSource : 'public') !== source ||
							packFile(id) !== pack
						) {
							return;
						}
						const layer = create(def, paneName, pack);
						if (layer) {
							chartLayerHandles.set(id, { layer: layer.addTo(map), source, pack });
						}
					});
				} else {
					const layer = createChartLayer(def, source, paneName);
					if (layer) {
						chartLayerHandles.set(id, { layer: layer.addTo(map!), source, pack });
					}
				}
			}
		});
	}

	onMount(() => {
		// The pin rule's route half (map/flightPins.ts): a hovered feature a
		// waypoint sits on flashes the PIN rather than the symbol it covers.
		installWaypointPins();
		// Restore a shared view from the URL hash
		// (#map=z/lat/lon[&layer=][&charts=]); fall back to the Paris default. The
		// base layer + OACI overlay are applied first so syncBaseLayer() below and
		// the base-layer / oaci effects pick them up.
		const restored = parseViewHash(location.hash);
		if (restored) {
			// A present #map= is the WHOLE view and wins over the stored seed
			// (layers.svelte.ts reads localStorage at module init): an absent
			// &layer= / &charts= encodes the OSM default / empty stack, so a
			// shared bare link shows what its sender saw, exactly like the
			// hashchange handler below. The settle effect then restamps it;
			// storage keeps the pilot's own base map and stack until the pilot
			// changes them (applyLinkLayers).
			applyLinkLayers(restored.layer ?? 'osm', restored.charts);
		}
		// Reduced motion: Leaflet's zoom / fade animations are JS-driven, so the
		// app.css near-zero block cannot reach them; the options are read once at
		// creation, which is why this is a creation-time matchMedia probe rather
		// than a live listener.
		const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		// No view in the URL (an Android cold start, the installed app's
		// launch, a bookmark): the last settled one, else Paris.
		const opening = restored ?? rememberedMapView();
		// The vector overlays draw half a screen beyond each side (svgPadding.ts).
		padSvgRenderers();
		map = L.map(container, {
			center: opening ? opening.center : DEFAULT_CENTER,
			zoom: opening ? opening.zoom : DEFAULT_ZOOM,
			// The zoom control is owned by a locale effect below: Leaflet bakes
			// its title strings at creation, so it is rebuilt per language.
			zoomControl: false,
			zoomAnimation: !reducedMotion,
			fadeAnimation: !reducedMotion,
			// Pinned so no layer's own zoom limits move the map: an offline base
			// map's live half draws only above the pack's last zoom, and Leaflet
			// jumps a map to the highest layer minZoom whenever that layer is
			// briefly the only one bounding it (map/packBaseLayer.ts).
			minZoom: 0,
		});
		mapState.map = map;
		syncBaseLayer();
		// The corner credit is read once and then gets out of the way
		// (map/attributionCredit.ts, which carries the licence argument): the
		// About modal is where the base maps and the chart layers stand.
		const disarmCredit = armAttributionCredit(map);
		// A held arrow key glides instead of stepping (map/keyPan.ts).
		const disarmKeyPan = armKeyPan(map);
		// A finger's long press on a draggable pin lifts it, and its menu waits
		// for the release; on a leg of the route it can pull a new waypoint out
		// (map/touchPress.ts). The mouse pulls a leg at once (armLegDrag).
		const disarmTouchPress = armTouchPress(map.getContainer(), { carryAt: legCarryAt });
		const disarmLegDrag = armLegDrag(map);
		buildPreviewLayer(map);

		/* Publish the viewport the reference datasets must cover. The plan's
		   own areas (every route, the performance page's aerodromes) reach the
		   gate through planScope.extent, reactively, so a plan loads its
		   countries without waiting for the map to move. Called from the move
		   handler (and once at creation) so the gate has an area before
		   anything asks for data. */
		const publishCoverageArea = (m: L.Map): void => {
			const b = m.getBounds();
			setCoverageViewport({
				minLat: b.getSouth(),
				minLon: b.getWest(),
				maxLat: b.getNorth(),
				maxLon: b.getEast(),
			});
		};

		const onMove = (): void => {
			if (!map) {
				return;
			}
			const c = map.getCenter();
			mapState.zoom = map.getZoom();
			mapState.center = { lat: c.lat, lng: c.lng };
			publishCoverageArea(map);
			updateAirportPane(map);
			refreshAirportZoom(map);
			updateAirspaceViewport(map);
			updateNotamPinsViewport(map);
			updateObstaclePane(map);
			updateNavaidPane(map);
		};
		// moveend alone: a zoom fires zoomend and then moveend from the same
		// Map._moveEnd call, so binding both ran the whole reconcile twice per
		// zoom step (docs/performance-2026-09.md).
		map.on('moveend', onMove);
		onMove();

		// Editing only the #hash in the URL bar (or following a #map= link) is a
		// soft navigation: the browser fires hashchange WITHOUT reloading, so the
		// onMount restore above never re-runs. Re-apply the view live here so the
		// address bar drives the map. Our own writeViewHash uses replaceState,
		// which fires no hashchange, so this can't loop back on itself.
		const onHashRestore = (): void => {
			// The view on screen: what a Back that closed a surface lands on
			// (ui/backClose.ts), nothing to apply.
			if (location.hash === pendingHash) {
				return;
			}
			const v = parseViewHash(location.hash);
			if (!v || !map) {
				return;
			}
			// An absent &layer= encodes the OSM default (viewHash.ts), so a
			// hand-edited bare #map= must restore it like the chart flags below;
			// keeping the current layer would make the settle effect re-stamp
			// the key the user just deleted.
			applyLinkLayers(v.layer ?? 'osm', v.charts);
			map.setView(v.center, v.zoom);
		};
		window.addEventListener('hashchange', onHashRestore);
		setLiveHash(() => pendingHash);

		// Airports / obstacles / airspaces all need a manual click fallback
		// now that none of them bind per-feature click handlers to their
		// canvases: airportLayer and obstacleLayer paint single direct-draw
		// canvases (no L.circleMarker objects), and airspaces are
		// interactive: false on purpose so they can't shadow NOTAM clicks.
		// Order matters and matches the visual z-stack: airports (z 400)
		// > obstacles (z 380) > airspaces (z 350). NOTAM markers (z 600,
		// real L.Marker objects) handle their own clicks above this.
		const onMapClick = (e: L.LeafletMouseEvent): void => {
			if (!map) {
				return;
			}
			// A waypoint drag ends with a synthetic map click Leaflet fails to
			// suppress here (repainting the dropped pin defeats its guard); ignore
			// it so a drag never selects the feature under the drop.
			if (isPostDragClick()) {
				return;
			}
			// A click anywhere but a pin lets the selected waypoint go (a pin's
			// own click selects it and never reaches the map): its amber ring
			// and the Route tab row would otherwise outlive every other choice,
			// and Delete would still remove it.
			if (activeRoute().selectedWaypointId !== null) {
				selectWaypoint(null);
			}
			// station > airport > navaid > obstacle > airspace; a click selects
			// whatever is on top, FIR/UIR included (see featureAt).
			const hit = featureAt(map, e.latlng.lat, e.latlng.lng);
			if (!hit) {
				// Nothing above it was hit, so the click belongs to the
				// chart under the pointer if there is one. Last on purpose,
				// and it is the pane order rather than a preference: the
				// VAC panels are at z300, below every layer featureAt
				// probes. A chart is not a selection either, which is why
				// it is not a FeatureHit: it has no detail panel, only a
				// place in the stack.
				const chart = vacPanelAt(e.latlng.lat, e.latlng.lng);
				if (chart) {
					pinVacChart(chart.ident);
				}
				return;
			}
			if (hit?.kind === 'station') {
				selectStation(hit);
			} else if (hit?.kind === 'airport') {
				selectAirport(hit.id);
			} else if (hit?.kind === 'nature') {
				selectNature(hit.id);
			} else if (hit?.kind === 'zsm') {
				selectZsm(hit.id);
			} else if (hit?.kind === 'navaid') {
				selectNavaid(hit.id);
			} else if (hit?.kind === 'obstacle') {
				selectObstacle(hit.id);
			} else if (hit?.kind === 'notam') {
				// The NOTAM's own areas are non-interactive, so this is where a
				// click inside one lands: featureAt ranked it against every
				// other area under the point and it was the smallest.
				selectNotam(hit.index);
			} else if (hit?.kind === 'supaip') {
				selectSupaip(hit.id, hit.zone);
			} else if (hit?.kind === 'sigmet') {
				selectSigmet(hit.id);
			} else if (hit?.kind === 'airspace') {
				// Reached from the selected NOTAM (one of the airspaces it
				// references, the reason it stays clickable with its category
				// off): navigate with a back-link to that NOTAM. Any other
				// airspace click is a fresh selection.
				const key = hit.key;
				const notam = selectedNotam();
				const fromNotam =
					notam != null &&
					airspacesReferencedByNotam(notam).some((a) => a.key === key);
				if (fromNotam) {
					navigateToAirspace(key);
				} else {
					selectAirspace(key);
				}
			}
		};
		const onMapContextMenu = (e: L.LeafletMouseEvent): void => {
			if (!map) {
				return;
			}
			// The browser's native menu never shows, whatever opens and when.
			L.DomEvent.preventDefault(e.originalEvent);
			const { lat, lng } = e.latlng;
			const { clientX, clientY } = e.originalEvent;
			// The menu, gathered when it opens. Always opened: even over
			// empty map it offers "Copy coordinates" for the point.
			const open = (): void => {
				if (!map) {
					return;
				}
				openContextMenu(contextFeaturesAt(map, lat, lng), lat, lng, clientX, clientY);
				// The menu's airspace / SUP AIP sections are dataset-backed
				// location queries, ungated by the layer toggles, so the
				// datasets load on first use (with every layer off nothing
				// else loads them). The effect over their revisions gathers
				// the still-open menu again once they arrive.
				if (!dataState.airspacesLoaded || !dataState.supaipLoaded) {
					void Promise.allSettled([ensureAirspaces(), ensureSupaip()]);
				}
			};
			// A finger's long press on a draggable pin is a pick-up as much as
			// a question (map/touchPress.ts): the pin lifts and the menu waits
			// for the release, opening only if the press never became a drag.
			// The release that opens it owes the page the click it may
			// synthesise, which would land on the fresh sheet's scrim.
			if (
				deferMenuToRelease(e.originalEvent, () => {
					suppressNextClick();
					open();
				})
			) {
				return;
			}
			open();
		};
		map.on('click', onMapClick);
		map.on('contextmenu', onMapContextMenu);
		// The pilot's own moves of the view close the menu. Follow mode's
		// re-centre and a replay's pans fire movestart too, and the menu
		// keeps the point it was opened on, so those leave it up.
		map.on(`dragstart zoomstart ${KEYPAN_START}`, closeContextMenu); // i18n-ignore: Leaflet event names, not display text

		// The leg of the active route under the pointer, or none: the Route tab
		// marks its row and this map draws the segment heavy (both off the one
		// legHover state). A clear only ever drops the MAP's own hover, never a
		// panel row's: the pointer leaves the map to reach the sidebar, so the
		// mouseout arrives with the row already pointing.
		const applyMapLegHover = (hit: { routeId: string; fromId: string } | null): void => {
			if (hit) {
				hoverLeg(hit.routeId, hit.fromId, 'map');
				return;
			}
			const cur = legHover.leg;
			if (cur?.source === 'map') {
				unhoverLeg(cur.fromId);
			}
		};

		// Pointer cursor when hovering a clickable airspace. We skip FIR/UIR -
		// those layers cover the whole region and would otherwise replace the
		// drag affordance everywhere; and bail out during a Leaflet drag so we
		// don't fight the .leaflet-dragging cursor. A leg of the route a press
		// would drag out into a new waypoint (map/routeLayer.ts) shows grab,
		// over whatever the click would select there: a press is a drag first.
		// Throttled to one frame so the hit-test never runs more than once per
		// repaint.
		let cursorPending = 0;
		const onMapMouseMove = (e: L.LeafletMouseEvent): void => {
			// A finger has no hover (map/touchPress.ts): Chromium raises the
			// compatibility mousemove at a long press and before a tap's
			// click, and never the mouseout, so whatever it set stuck. While
			// the finger is down the press is a question, not a point.
			if (!map || cursorPending || pressHeld()) {
				return;
			}
			// After a tap the readouts still answer (the wind tip is the one
			// touch path to a barb's values, the corner badge a touch tablet's
			// tapped point), but the emphasis is a pointer's: no leg pointed
			// at, no cursor to set. Read now, the frame being later.
			const finger = fingerLast();
			const { lat, lng } = e.latlng;
			// Cheap state write: piggy-back on the existing rAF throttle so
			// the cursor badge updates at most once per repaint. Done outside
			// the airspace hit-test so the badge stays fresh even while the
			// hit-test is suppressed during a drag.
			hoveredCoord = { lat, lng };
			// The ground under that same point, from the tiles already
			// decoded; a fetch only once the pointer comes to rest
			// (state/cursorElevation). Beside the coordinate write rather
			// than inside the frame below, so the two lines of the badge
			// always describe the same place.
			probeCursorElevation(lat, lng);
			const cursorPt = e.containerPoint;
			cursorPending = requestAnimationFrame(() => {
				cursorPending = 0;
				if (!map) {
					return;
				}
				const container = map.getContainer();
				// Leaflet's Draggable puts leaflet-dragging on the BODY
				// (Draggable.js), not on the map container: the check on the
				// container never matched, so every hit-test below ran on every
				// frame of a pan or a pin drag.
				if (document.body.classList.contains('leaflet-dragging')) {
					windTip = null;
					applyMapLegHover(null);
					return;
				}
				// Hover readout: METAR stations first (they draw above the aloft
				// barbs' pane order in reading priority; observed beats forecast
				// under the cursor), then the wind barbs.
				const station = stationNear(map, lat, lng);
				const barb = station ? null : windBarbNear(map, lat, lng);
				// The radar reads beside either: an echo under the cursor is worth
				// a line whatever else is there; a dry cell is not. The PIXEL is
				// read first, so the badge names the class whose colour is under
				// the cursor; the position only where the paint has no pixel.
				const radarSample = radarSampleAtPixel(cursorPt.x, cursorPt.y) ?? radarSampleAt(lat, lng);
				const radarLine = radarSample != null && radarSample.kind !== 'none';
				windTip =
					station || barb || radarLine
						? {
								x: cursorPt.x,
								y: cursorPt.y,
								flip: cursorPt.x > map.getSize().x - 240,
								station,
								barb,
								radar: radarSample,
							}
						: null;
				if (finger) {
					applyMapLegHover(null);
					return;
				}
				// The route leg under the pointer (its own map-level test: the
				// coloured line is a 4 px stroke and its casing takes no events,
				// so a polyline mouseover would be a target nobody can hold).
				applyMapLegHover(legAt(lat, lng));
				// Airports, obstacles, and airspaces are all hit-tested
				// manually here for the same reason the click is (see
				// onMapClick): the canvases the airport / obstacle layers
				// draw to don't fire per-feature mouseover, so the cursor
				// never turns to pointer without this check. hoverPoints
				// leaves it plain over what blankets the region.
				const hit = featureAt(map, lat, lng);
				const cursor = legGrabAt(lat, lng) ? 'grab' : hoverPoints(hit) ? 'pointer' : '';
				// Against the element's own value: a leg drag writes it too.
				if (container.style.cursor !== cursor) {
					container.style.cursor = cursor;
				}
			});
		};
		const onMapMouseOut = (): void => {
			if (cursorPending) {
				cancelAnimationFrame(cursorPending);
				cursorPending = 0;
			}
			// Intentionally leave hoveredCoord as-is so the bottom-left
			// CursorCoords badge stays visible with the last cursor
			// position when the user moves off the map; otherwise moving
			// toward the badge to click it would clear the badge before
			// the click lands (the badge is a sibling of the Leaflet
			// container, so entering it counts as leaving the map).
			// Not under a drag: a leg carried off the map keeps its grabbing
			// cursor for its way back (its teardown clears it).
			if (map && !document.body.classList.contains('leaflet-dragging')) {
				map.getContainer().style.cursor = '';
			}
			windTip = null;
			applyMapLegHover(null);
			// The elevation probe is deliberately NOT cancelled here, nor on
			// a view change below: hoveredCoord freezes at the same instant,
			// so a probe already armed is answering for the very point the
			// badge is still showing. Cancelling it stranded the line on its
			// placeholder for as long as the map kept moving, which under
			// follow mode is the whole flight (measured: seven seconds of
			// 1 Hz pans with the pointer at rest, and it never filled).
		};
		// The barb readout must not survive a view change (wheel zoom fires
		// no mousemove, so the tip would linger over the wrong spot).
		const onViewChangeStart = (): void => {
			windTip = null;
		};
		// A zoom leaves a dragged pin's tip where the old scale put it; the
		// next drag frame publishes it where the new one does.
		const onDragTipZoom = (): void => {
			setPinLanding(null);
		};
		map.on('mousemove', onMapMouseMove);
		map.on('mouseout', onMapMouseOut);
		map.on('movestart zoomstart', onViewChangeStart); // i18n-ignore: Leaflet event names, not display text
		map.on('zoomstart', onDragTipZoom);

		// Keep Leaflet's internal size in sync with the flex container: the
		// docks shrink it in flow, so this is also what makes a dock resize
		// reach the map. A zero box (the page placement hides the map row)
		// is skipped, since Leaflet cannot project against it and would only
		// have to be told again on the way back.
		const ro = new ResizeObserver(() => {
			if (container.clientWidth > 0 && container.clientHeight > 0) {
				map?.invalidateSize();
			}
		});
		ro.observe(container);

		return () => {
			ro.disconnect();
			disarmCredit();
			disarmKeyPan();
			disarmTouchPress();
			disarmLegDrag();
			if (cursorPending) {
				cancelAnimationFrame(cursorPending);
			}
			cancelCursorElevation();
			if (hashTimer != null) {
				clearTimeout(hashTimer);
				hashTimer = null;
			}
			window.removeEventListener('hashchange', onHashRestore);
			setLiveHash(null);
			// i18n-ignore-start: Leaflet event names, not display text
			map?.off('moveend', onMove);
			map?.off('movestart zoomstart', onViewChangeStart);
			map?.off('zoomstart', onDragTipZoom);
			map?.off('click', onMapClick);
			map?.off('contextmenu', onMapContextMenu);
			map?.off(`dragstart zoomstart ${KEYPAN_START}`, closeContextMenu);
			map?.off('mousemove', onMapMouseMove);
			map?.off('mouseout', onMapMouseOut);
			// i18n-ignore-end
			// Drop the activation overlay state before the map goes;
			// map.remove() detaches the DOM but the module-level Maps in
			// activationLayer would otherwise retain references to the
			// dead map (HMR & test reloads notice).
			if (map) {
				clearActivations(map);
				clearAirspaceClosures(map);
				clearSupActivations(map);
				clearAirports(map);
				clearObstacles(map);
				clearNavaids(map);
				clearNatures(map);
				clearZsm(map);
				clearRouteLayer(map);
				clearRouteProgress(map);
				clearCorridorLayer(map);
				clearMinAltCorridorLayer(map);
				clearMinAltDangerLayer(map);
				clearRouteAnalysisPane(map);
				clearWindLayer(map);
				clearMetarLayer(map);
				clearRadarLayer(map);
				clearTerrainAwareLayer(map);
				setTerrainShadeListener(null);
				clearNavLayer(map);
				clearNavContact(map);
				clearNavAlerts(map);
				clearTerrainThreats(map);
				clearProfilePoint(map);
				clearVacPanels(map);
				// These take no map: they null their module-level
				// group / index handles, whose `if (!group)` build guards
				// would otherwise pin a remounted component to the dead map.
				clearNotamLayer();
				clearAirspaceLayer();
				clearAirspaceDecoLayer();
				clearSupaipLayer();
				clearSigmetLayer();
				clearPreviewLayer();
			}
			baseSync.clear();
			map?.remove();
			mapState.map = null;
			map = undefined;
		};
	});

	/* The publishers a loaded briefing points at, forced into the coverage
	   gate whatever the map is showing. "Linked lists always show"
	   (docs/notam-relationships.md): a NOTAM panel has to be able to list
	   its affected airspaces, and the highlight has to be able to draw
	   them, even when the map is somewhere else entirely. Read off the RAW
	   briefing, not filteredNotams(), so a data filter can never gate a
	   dataset out from under a panel. */
	$effect(() => {
		const wanted: Publisher[] = [];
		for (const n of notamState.notams) {
			const fir = n.qualifier?.fir;
			const p = fir ? notamPublisher(fir, n.icaoCodes) : null;
			if (p) {
				wanted.push(p);
			}
		}
		setForcedPublishers(wanted);
	});

	/* Widen what is loaded when the areas of interest or the forced
	   publishers change (data.svelte.ts): only datasets something has
	   already asked for, so this never starts a load on its own. */
	watchCoverage();

	$effect(() => {
		// Re-run whenever the selected base layer changes, a base-map pack
		// appears, goes or is replaced (gen), or the pack store reconciles at
		// boot (ready).
		void layers.baseLayer;
		void offlineBasemaps.gen;
		void offlineBasemaps.ready;
		syncBaseLayer();
	});

	// The hash restamp below is throttled (leading + trailing, one window):
	// follow-mode pans fire moveend per pose (1 Hz live, 10 Hz replay), and
	// Safari hard-fails history.replaceState past 100 calls per 30 s. Later
	// runs inside the window only refresh pendingHash, they never re-arm the
	// timer, so continuous motion still stamps once a window instead of
	// starving. The timer is cleared at unmount (the onMount teardown), never
	// in the effect itself, where cleanup would run before every re-run.
	const HASH_THROTTLE_MS = 1000;
	let hashTimer: ReturnType<typeof setTimeout> | null = null;
	let hashLastMs = 0;
	let pendingHash = '';
	let pendingView = { zoom: 0, lat: 0, lng: 0 };

	function flushViewHash(): void {
		hashLastMs = Date.now();
		writeViewHash(pendingHash);
		// And the view alone, for a boot whose URL carries none
		// (state/mapView.ts), on the same throttle.
		rememberMapView(pendingView.zoom, pendingView.lat, pendingView.lng);
	}

	$effect(() => {
		// Keep the shareable URL hash (#map=z/lat/lon[&layer=][&charts=]) in
		// step with the settled view, the base layer and the chart overlays.
		// mapState.center/zoom are written by the moveend/zoomend handler, so this fires
		// on settle, not per frame; it writes to history (not tracked $state), so there
		// is no self-trigger loop. The hash is BUILT synchronously on every run:
		// buildViewHash reads each chart flag, which is what keeps the effect
		// tracking chartStack's in-place mutations.
		if (!mapState.map) {
			return;
		}
		const { lat, lng } = mapState.center;
		pendingHash = buildViewHash(mapState.zoom, lat, lng, layers.baseLayer, layers.chartStack);
		pendingView = { zoom: mapState.zoom, lat, lng };
		const since = Date.now() - hashLastMs;
		if (since >= HASH_THROTTLE_MS) {
			flushViewHash();
		} else if (hashTimer == null) {
			hashTimer = setTimeout(() => {
				hashTimer = null;
				flushViewHash();
			}, HASH_THROTTLE_MS - since);
		}
	});

	$effect(() => {
		// The zoom control carries the only user-visible Leaflet strings,
		// baked at creation: built once per map, and on a locale change its
		// two titles are rewritten in place (map/zoomControl.ts), never removed
		// and re-added, which appended it under the recentre control. Reading
		// mapState.map (reactive) covers the first run racing onMount.
		const m = mapState.map;
		const titles = { zoomInTitle: t.map.zoomIn, zoomOutTitle: t.map.zoomOut };
		if (!m) {
			return;
		}
		if (zoomCtl && zoomCtlMap === m) {
			retitleZoom(zoomCtl, titles);
			return;
		}
		zoomCtl?.remove();
		zoomCtl = L.control.zoom(titles);
		zoomCtl.addTo(m);
		zoomCtlMap = m;
	});

	$effect(() => {
		// Mount / unmount / restack the chart layers when the stack or the
		// dev source selector changes. Reading length + every entry (and the
		// source) makes the effect track them.
		void layers.chartStack.length;
		for (const id of layers.chartStack) {
			void id;
		}
		void layers.chartSource;
		// A pack appearing or disappearing swaps that chart's live layer
		// between network and the local archive.
		void offlineCharts.gen;
		syncChartStack();
	});

	// The airport floors the zoom has passed: the hide rule below reads nothing
	// else about the zoom, so its effect re-runs where a floor is crossed and
	// not at every zoom step.
	const airportZoom = $derived(airportZoomFloor(mapState.zoom));

	$effect(() => {
		// Re-draw NOTAM features whenever the parsed set or filter changes.
		const all = drawnNotams();
		// The blue Q-line (fallback) marker of an aerodrome NOTAM whose pin
		// sits ON the field goes while the field's own symbol is drawn: the
		// symbol and its cue ring stand exactly there and represent it. A pin
		// the NOTAM puts somewhere else (a navaid outage, a zone activation, a
		// closed FIS sector), or beside a symbol the airport layer does not
		// draw at this zoom or under these toggles, is the only thing on the
		// map that says where, so it stays: see pinHeldByAirport. Red position
		// markers, radius circles and area polygons draw whatever the set
		// holds. Reading dataState.airportsLoaded re-runs this once the
		// (non-reactive) airport index is populated, so the set fills in as
		// soon as airports load.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not reactive state
		const hideAirportQline = new Set<number>();
		if (dataState.airportsLoaded) {
			const zoom = airportZoom;
			for (const { notam, index } of all) {
				if (pinHeldByAirport(notam, zoom)) {
					hideAirportQline.add(index);
				}
			}
		}
		if (map) {
			renderNotams(map, all, hideAirportQline, notamStates());
		}
	});

	$effect(() => {
		// Position/area NOTAMs draw their Q-line radius circle only when the
		// open detail panel has its "Show Q radius" toggle on for that NOTAM.
		const idx = ui.detail?.kind === 'notam' ? ui.detail.index : null;
		setPanelQRadiusIndex(idx !== null && idx === ui.qRadiusIndex ? idx : null);
	});

	$effect(() => {
		// When a NOTAM that references airspaces ("Affected airspaces": named
		// in its text or cited by designator) is selected, highlight all of
		// them and suppress its auto Q-line radius circle. The circle stays
		// available via the detail-panel toggle (additive), so the highlight is
		// not gated on ui.qRadiusIndex.
		const notam = selectedNotam();
		const affected = notam ? airspacesReferencedByNotam(notam) : [];
		setLinkedAirspaces(affected.length ? affected : null);
		setQlineRadiusSuppressed(affected.length > 0);
	});

	$effect(() => {
		// Lazy-load the airports overlay and sync per-group visibility. Mirrors
		// the airspace category effect: the layer stays on the map while any
		// airport group is enabled, and the draw loop hides the OurAirports
		// types whose group toggle is off. The grouped "Airports" checkbox
		// flips the three fixed-wing sizes together.
		// The spread reads every group flag unconditionally (the canonical
		// airportsAnyVisible() short-circuits, so it alone would under-track).
		// The revision re-runs it when a country loading late re-merges the
		// dataset: the layer indexes the new merge, or it drew the first one
		// while every lookup answered from the second.
		const g = { ...layers.airportTypes };
		void dataState.revision.airports;
		if (!map) {
			return;
		}
		if (!airportsAnyVisible()) {
			hideAirports();
			return;
		}
		void ensureAirports()
			.then((airports) => {
				if (!map || !airportsAnyVisible()) {
					return;
				}
				showAirports(map, airports);
				for (const [type, kind] of Object.entries(AIRPORT_KINDS)) {
					setAirportType(type, g[kind.group]);
				}
				// Sync NOTAM cue rings on the airports we just built.
				setAirportCues(new Set(notamsByIdent().keys()));
			})
			.catch(() => {
				/* error is surfaced via dataState.airportsError */
			});
	});

	$effect(() => {
		// Keep the airport cue rings in sync with the visible NOTAMs.
		setAirportCues(new Set(notamsByIdent().keys()));
	});

	// The menu's Airspaces, SUP AIP and raptor zone sections read the
	// datasets at its point, and each can publish rows there while it is
	// open: its first load, or a country the last pan reached, landing after
	// the click. Each republication gathers the open menu again, and so does
	// a new zone answer, whose NOTAM rows select by index.
	$effect(() => {
		void dataState.revision.airspaces;
		void dataState.revision.supaip;
		void zsmState.loaded;
		void zoneNotamState.notams;
		untrack(() => {
			if (map) {
				const m = map;
				regatherContextMenu((lat, lng) => contextFeaturesAt(m, lat, lng));
			}
		});
	});

	$effect(() => {
		// Lazy-load and toggle the airspace category overlays. The revision
		// counter is read so a LATE country (coverage loads publishers by
		// area as the map moves) re-runs the build with the re-merged array,
		// which buildAirspaceLayer re-indexes under the live layer.
		void dataState.revision.airspaces;
		const vis = { ...layers.airspace };
		if (!map) {
			return;
		}
		const anyOn = CATEGORIES.some((c) => vis[c]);
		// Build the dataset + index when the user wants airspaces drawn, by a
		// category or by "Always show zones" (the zones it names draw
		// whatever the toggles), once a briefing or the France-wide zone
		// answer is loaded, OR once the dataset has been loaded by any other
		// path (a route's nav-log schedule, an airport / airspace panel). The
		// NOTAM panel's profile and the selected-airspace highlight must work
		// even with every airspace layer off (the default) and with no briefing
		// at all (route planning), so they need the data loaded and the geometry
		// built (byKey, which highlightAirspace looks the selection up in)
		// regardless of category visibility; the category toggles below still
		// decide what is actually drawn on the map.
		const routeOnlyActive = routeAirspaceFilterActive();
		const needed =
			anyOn ||
			routeOnlyActive ||
			filter.zoneShow !== 'none' ||
			notamState.notams.length > 0 ||
			zoneNotamState.notams.length > 0 ||
			dataState.airspacesLoaded;
		if (!needed) {
			if (airspacesBuilt) {
				for (const c of CATEGORIES) {
					setAirspaceCategory(c, false);
				}
			}
			return;
		}
		void ensureAirspaces()
			.then((airspaces) => {
				if (!map) {
					return;
				}
				buildAirspaceLayer(map, airspaces);
				buildAirspaceDecoLayer(map);
				airspacesBuilt = true;
				for (const c of CATEGORIES) {
					setAirspaceCategory(c, layers.airspace[c]);
				}
				updateAirspaceViewport(map);
			})
			.catch(() => {
				/* error is surfaced via dataState.airspacesError */
			});
	});

	// VFR Class A altitude rule. Recompute every auto leg's altitude when the
	// route geometry, the VFR flag or the default altitude changes, and once the
	// airspace dataset finishes loading (it is usually null when a route is first
	// drawn). Keyed on lat/lon only (a stringified signature), never on wp.alt:
	// this effect WRITES wp.alt on auto legs, so reading it would loop. Hosted
	// here because MapView is always mounted and already owns the airspace data.
	// Covers every route's geometry: applyAutoAltitudes re-levels all of them, so
	// adding or moving a waypoint on any route re-runs the rule.
	const routeCoordsKey = $derived(
		routes.list
			.map((r) => r.waypoints.map((w) => `${w.lat.toFixed(5)},${w.lon.toFixed(5)}`).join('|'))
			.join('||'),
	);
	/* The per-route caches follow the route LIST, and nothing else: both
	 * prunes used to ride effects gated on a planning toggle (semicircular,
	 * show-only-route-airspaces), so with those off a deleted route kept its
	 * terrain and MSA entries, and its abort controller, for the session.
	 * Keyed on the ids alone, so an edit to a route the list still holds
	 * costs nothing. */
	const routeIdKey = $derived(routes.list.map((r) => r.id).join('|'));
	$effect(() => {
		void routeIdKey;
		const live = routes.list.map((r) => r.id);
		pruneRouteTerrain(live);
		pruneRouteMsa(live);
	});

	$effect(() => {
		void routeCoordsKey;
		void routeSettings.vfr;
		void routeSettings.defaultAltitudeFt;
		void dataState.airspacesLoaded;
		// Semicircular cruising levels: the applicability floor follows the
		// per-leg minimum ground, so keep the shared terrain warm and read it
		// here (a tracked read: auto legs re-level when the samples land).
		let legMinElevByRoute: Record<string, readonly (number | null)[]> | undefined;
		if (routeSettings.semicircular) {
			legMinElevByRoute = {};
			for (const r of routes.list) {
				if (r.waypoints.length >= 2) {
					ensureRouteTerrain(r.id, r.waypoints);
					legMinElevByRoute[r.id] = legMinGroundElevFt(r.id, r.waypoints);
				}
			}
		}
		applyAutoAltitudes(routeSettings.vfr, getAirspaces(), legMinElevByRoute);
	});

	// What the four map layers were last told, mirroring their own initial
	// state (every publisher visible), so the first run pushes exactly the
	// publishers stored as hidden.
	const pushedPublisher = noPublishersPushed();

	$effect(() => {
		// Per-publisher toggles. One effect fans the flag changes out to
		// every map layer that filters by publisher: airspaces, airports,
		// navaids and obstacles.
		//
		// The iterate-never-name rule and the push-only-what-changed rule are
		// map/publisherFanout.ts's; the sinks are this map's. Reading every
		// flag is what tracks every flag, so it happens before the map guard.
		const want = wantedPublishers();
		if (!map) {
			return;
		}
		const m = map;
		pushChangedPublishers(pushedPublisher, want, [
			(p, on) => setAirspacePublisher(p, on),
			(p, on) => setAirportPublisher(p, on),
			(p, on) => setNavaidPublisher(m, p, on),
			(p, on) => setObstaclePublisher(m, p, on),
		]);
	});

	$effect(() => {
		// ONE selection-highlight fan for every feature kind (the "Selection
		// and hover always highlight" invariant): the switch lives in
		// map/selectionHighlight.ts, incl. the airspace double-call (outline
		// highlight + activation-hatch widening) and the SUP AIP hatch. Each
		// setter draws its feature even with the layer off and no-ops on an
		// unchanged value, so one effect over ui.detail replaces the per-kind
		// ones with identical behaviour.
		syncSelectionHighlight(ui.detail);
	});

	$effect(() => {
		// Lazy-load + toggle the two obstacle categories. A group flipping on
		// triggers the dataset load; the layer is also BUILT (but left detached)
		// as soon as the data is loaded by any path (e.g. a NOTAM panel's
		// "Affected obstacles" list), so selecting / hovering an obstacle row
		// highlights it on the map even with both groups off. The layer's
		// sync() (map/pointLayerFactory.ts) only attaches the canvas when a
		// group is on or a feature is highlighted.
		const vis = { ...layers.obstacles };
		const loaded = dataState.obstaclesLoaded;
		if (!map) {
			return;
		}
		const anyOn = vis.windturbines || vis.other;
		// Kick off the load when a group is switched on; the build happens on the
		// re-run once `loaded` flips.
		if (anyOn && !loaded) {
			void ensureObstacles().catch(() => {
				/* error is surfaced via dataState.obstaclesError */
			});
			return;
		}
		if (!loaded) {
			return;
		}
		const obstacles = getObstacles();
		if (!obstacles) {
			return;
		}
		buildObstacleLayer(map, obstacles);
		obstaclesBuilt = true;
		setObstacleGroupVisible(map, 'windturbines', vis.windturbines);
		setObstacleGroupVisible(map, 'other', vis.other);
		updateObstaclePane(map);
	});

	$effect(() => {
		// Keep the obstacle cue rings in sync with the active NOTAMs.
		// Reactive on visibleNotams + notamState.tick + obstaclesLoaded
		// via activeNotamsByObstacle(). The build flag is read FIRST and is
		// reactive, so an unbuilt layer costs nothing (the link scan walks
		// the whole briefing) and the effect still re-runs the moment the
		// layer appears.
		if (!map || !obstaclesBuilt) {
			return;
		}
		setObstacleCues(new Set(activeNotamsByObstacle().keys()));
	});

	$effect(() => {
		// Lazy-load + toggle the four navaid groups. A group flipping on triggers
		// the dataset load; the layer is also BUILT (but left detached) as soon as
		// the data is loaded by any path (e.g. a NOTAM panel's "Affected navaids"
		// list), so selecting / hovering a navaid row highlights it on the map
		// even with every group off. The layer's sync() (map/pointLayerFactory.ts)
		// only attaches the canvas when a group is on or a feature is
		// highlighted.
		const vis = { ...layers.navaids };
		const loaded = dataState.navaidsLoaded;
		if (!map) {
			return;
		}
		const anyOn = vis.navaids || vis.ils || vis.waypoints || vis.reporting;
		// Kick off the load when a group is switched on; the build happens on the
		// re-run once `loaded` flips.
		if (anyOn && !loaded) {
			void ensureNavaids().catch(() => {
				/* error is surfaced via dataState.navaidsError */
			});
			return;
		}
		if (!loaded) {
			return;
		}
		const navaids = getNavaids();
		if (!navaids) {
			return;
		}
		buildNavaidLayer(map, navaids);
		navaidsBuilt = true;
		setNavaidGroupVisible(map, 'navaids', vis.navaids);
		setNavaidGroupVisible(map, 'ils', vis.ils);
		setNavaidGroupVisible(map, 'waypoints', vis.waypoints);
		setNavaidGroupVisible(map, 'reporting', vis.reporting);
		updateNavaidPane(map);
	});

	$effect(() => {
		// Keep the navaid cue rings in sync with the active NOTAMs.
		// Reactive on visibleNotams + notamState.tick + navaidsLoaded via
		// activeNotamsByNavaid(). Build flag first, see the obstacle twin.
		if (!map || !navaidsBuilt) {
			return;
		}
		setNavaidCues(new Set(activeNotamsByNavaid().keys()));
	});

	$effect(() => {
		// Dim / grey the navaids an active NOTAM marks unserviceable.
		// Reactive on visibleNotams + notamState.tick + navaidsLoaded via
		// unserviceableNavaids(). Build flag first, see the obstacle twin.
		if (!map || !navaidsBuilt) {
			return;
		}
		setUnserviceableNavaids(unserviceableNavaids());
	});

	$effect(() => {
		// Lazy-load + toggle the three nature / sensitive-site / bird categories.
		// Built (detached) once loaded so a selection / hover highlights the
		// symbol even with every toggle off.
		const vis = { ...layers.nature };
		const loaded = dataState.natureLoaded;
		if (!map) {
			return;
		}
		const anyOn = vis.nature || vis.sensitive || vis.bird;
		if (anyOn && !loaded) {
			void ensureNature().catch(() => {
				/* error surfaced via dataState.natureError */
			});
			return;
		}
		if (!loaded) {
			return;
		}
		const natures = getNature();
		if (!natures) {
			return;
		}
		buildNatureLayer(map, natures);
		setNatureVisible(map, 'NATURE', vis.nature);
		setNatureVisible(map, 'SENSITIVE', vis.sensitive);
		setNatureVisible(map, 'BIRD', vis.bird);
		updateNaturePane(map);
	});

	$effect(() => {
		// The France-wide zone NOTAMs (series R and Z of the five French FIRs,
		// state/zoneNotams.svelte.ts): asked while the map's centre lies over
		// metropolitan France where no loaded briefing speaks, behind Fetch
		// NOTAMs for the planned flight, again every ZONE_REFRESH_MS.
		if (!display.autoNotams) {
			return;
		}
		const vp = coverage.viewport;
		if (!vp) {
			return;
		}
		const lat = (vp.minLat + vp.maxLat) / 2;
		const lon = (vp.minLon + vp.maxLon) / 2;
		const ask = (): void => {
			const over = lat >= METRO_FRANCE.minLat && lat <= METRO_FRANCE.maxLat && lon >= METRO_FRANCE.minLon && lon <= METRO_FRANCE.maxLon;
			if (over && !untrack(() => briefedAtNow({ lat, lon, ms: Date.now() })).notam) {
				void refreshZoneNotams();
			}
		};
		ask();
		return scheduleZoneRefresh(ask);
	});

	$effect(() => {
		// The raptor zones: the sidecar first, then the zones while the areas
		// the app is asked about meet its envelope, the ones active over the
		// viewed time drawn while their toggle is on (docs/zsm-study.md), or
		// while "Show only route airspaces" applies, those the routes meet
		// whatever the toggle (routeOnlyZsm).
		ensureZsmMeta();
		const on = layers.zsm;
		const route = routeOnlyZsm();
		if (!map || !zsmWanted()) {
			return;
		}
		if (!zsmState.loaded) {
			void ensureZsm().catch(() => {
				/* surfaced through zsmState.error and the retry banner */
			});
			return;
		}
		const { fromMs, toMs } = drawnStateAt();
		const active = zsmActiveZones(fromMs, toMs);
		setZsmZones(map, route ? active.filter((z) => route.has(z.id)) : active);
		setZsmVisible(route !== null || on);
	});

	$effect(() => {
		// Lazy-load the SUP AIP dataset when the overlay is switched on, or
		// while "Always show zones" names zones to draw whatever it says.
		if ((layers.supaip || filter.zoneShow !== 'none') && !dataState.supaipLoaded) {
			void ensureSupaip().catch(() => {
				/* error is surfaced via dataState.supaipError */
			});
		}
	});

	$effect(() => {
		// Also load the SUP AIP dataset when a pasted activation NOTAM references
		// a supplement, so its zones hatch even if the SUP layer was never toggled
		// on (mirrors the airspace overlay loading once a briefing exists).
		// isActiveTrigger is the same gate the NOTAM panel uses for its badge.
		const anyTrigger = visibleNotams().some((it) => isActiveTrigger(it.notam));
		if (anyTrigger && !dataState.supaipLoaded) {
			void ensureSupaip().catch(() => {
				/* error is surfaced via dataState.supaipError */
			});
		}
	});

	$effect(() => {
		// Render the SUP AIP overlay, one feature per named zone. With the
		// toggle on, draw the evaluation-window (per supplement, or per zone
		// where it has its own schedule) / altitude (per zone) filtered set,
		// with it off the zones of that set "Always show zones" names
		// (supShownZones), and add what the selection names the layer
		// leaves undrawn
		// (supSelectionZones): the zone a click or a panel row selects, else
		// every zone of a supplement selected whole, so selecting one from a
		// NOTAM panel highlights it even with the toggle off, each in its
		// state. That top-up is PER ZONE: the window filters zone by zone, so
		// a supplement can have one season drawn and the other filtered out.
		// Reactive on supaipLoaded, the filters, the toggle, the selection.
		void dataState.supaipLoaded;
		if (!map) {
			return;
		}
		const sel = selectedSupaip();
		const selZone = ui.detail?.kind === 'supaip' ? ui.detail.zone : undefined;
		let items: (VisibleZone | DrawnSupZone)[] = layers.supaip ? supLayerZones() : supShownZones();
		if (sel) {
			const extra = supSelectionZones(sel, selZone, items);
			if (extra.length > 0) {
				items = [...items, ...extra];
			}
		}
		syncSupaipLayer(map, items, sel ? { id: sel.id, zone: selZone } : null);
	});

	$effect(() => {
		// Lazy-load the VAC panel georeference when any of its toggles goes
		// on. 130 KB, France only, and useless until one does.
		if ((layers.vac.app || layers.vac.att || layers.vac.gmc) && !vacGeoState.loaded) {
			void ensureVacGeo().catch(() => {
				/* surfaced via vacGeoState.error */
			});
		}
	});

	let vacHeld: string[] = [];
	/** The panels the last selection chose, so a render that lands can be
	 *  painted without choosing again. Plain lets, not state: inputs to the
	 *  next run of these effects and never something to react to. */
	let vacWanted: VacPanel[] = [];
	let vacZoom = 0;
	/** CHOOSING what to draw, debounced like the METAR and wind fetches and
	 *  for the same reason: each panel not already drawn costs a ranged read
	 *  of a 195 MB pack and a pdf.js rasterization, and a pan across France
	 *  must not start one per frame.
	 *
	 *  It must NOT read vacRenderState.gen. Each landing picture bumps that,
	 *  which cleared the pending timer and started a new 400 ms one, so the
	 *  overlay repainted only once rasterising went quiet: over the Paris
	 *  basin, blank for a second and a half while twenty-one sheets redrew
	 *  two at a time. Painting what has landed is the effect below. */
	$effect(() => {
		const m = mapState.map;
		void mapState.zoom;
		void mapState.center;
		void layers.vac.app;
		void layers.vac.att;
		void layers.vac.gmc;
		void vacGeoState.loaded;
		// A pack landing, going or being promoted changes what a plate's
		// bytes are under a file name that did not move, so the documents
		// and the pictures drawn from them are dropped here rather than
		// merely re-read.
		syncDocPacks(offlineDocs.gen);
		if (!m) {
			return;
		}
		const kinds = vacKinds();
		const timer = setTimeout(() => drawVacPanels(kinds), 400);
		return () => clearTimeout(timer);
	});

	/** Choose and paint, at once. The debounced effect above calls it on a
	 *  move; pinning a chart calls it directly, because a gesture aimed at a
	 *  chart must answer now and not in four hundred milliseconds. */
	function drawVacPanels(kinds: VacPanelKind[]): void {
		{
			const mm = mapState.map;
			if (!mm) {
				return;
			}
			buildVacPanelLayer(mm);
			if (kinds.length === 0) {
				beginPanelPass();
				setVacPanelData([]);
				syncVacPanelLayer(mm, false);
				return;
			}
			const b = mm.getBounds();
			const zoom = mm.getZoom();
			const dpr = window.devicePixelRatio || 1;
			const wanted = vacPanelsIn(
				{
					south: b.getSouth(),
					west: b.getWest(),
					north: b.getNorth(),
					east: b.getEast(),
				},
				kinds,
				zoom,
				panelNativeZoom,
				vacHeld,
				{
					costOf: (p) => panelBitmapBytes(p, zoom, dpr),
					budget: PANEL_BITMAP_BUDGET,
					pinned: leadingChart(),
				},
			);
			// The pin lets go when the selection could not honour it, which
			// covers out of view and below the legibility floor in one
			// test, and keeps it from becoming a mode to be remembered and
			// undone. Notifying here re-runs the effect below once, which
			// settles at once since the pin is then null.
			//
			// Only while nothing is being previewed: a preview that cannot
			// be honoured says nothing about the pin underneath it, and
			// pointing at a row must not throw away what was pinned.
			if (
				vacPin.preview === null &&
				vacPin.ident !== null &&
				wanted[0]?.ident !== vacPin.ident
			) {
				clearVacPin();
			}
			// The aerodromes drawn, remembered for the next move so panning
			// across a chart cannot swap it for a neighbour's, nor drop one
			// at the far edge of the budget. A plain let, not state: it is
			// an input to the next run of this effect and never something
			// to react to.
			vacHeld = [...new Set(wanted.map((p) => p.ident))];
			vacWanted = wanted;
			vacZoom = zoom;
			beginPanelPass();
			setVacPanelData(
				wanted.map((panel) => ({
					panel,
					canvas: renderedPanel(panel, panelScaleFor(panel, zoom, dpr))?.canvas ?? null,
					pinned: panel.ident === leadingChart(),
				})),
			);
			syncVacPanelLayer(mm, true);
		}
	}

	/** The kinds the Layers tab has on, in the order the stack wants them. */
	function vacKinds(): VacPanelKind[] {
		const kinds: VacPanelKind[] = [];
		if (layers.vac.app) {
			kinds.push('APP');
		}
		if (layers.vac.att) {
			kinds.push('ATT');
		}
		if (layers.vac.gmc) {
			kinds.push('GMC');
		}
		return kinds;
	}

	/** A pin is direct manipulation, so it answers now rather than after the
	 *  four hundred milliseconds the move debounce is for. */
	$effect(() => {
		void vacPin.ident;
		void vacPin.preview;
		if (mapState.map) {
			drawVacPanels(vacKinds());
		}
	});

	/** PAINTING what has landed, undebounced: a picture arriving is not a
	 *  reason to choose again, only to draw. syncVacPanelLayer rather than
	 *  redrawVacPanels, since the layer is off the map while nothing it
	 *  holds has a bitmap. beginPanelPass is deliberately not called: this
	 *  is the same pass, and re-marking it would let eviction drop what is
	 *  on screen. */
	$effect(() => {
		void vacRenderState.gen;
		const mm = mapState.map;
		if (!mm || vacWanted.length === 0) {
			return;
		}
		const dpr = window.devicePixelRatio || 1;
		setVacPanelData(
			vacWanted.map((panel) => ({
				panel,
				canvas: renderedPanel(panel, panelScaleFor(panel, vacZoom, dpr))?.canvas ?? null,
				pinned: panel.ident === leadingChart(),
			})),
		);
		syncVacPanelLayer(mm, true);
	});

	$effect(() => {
		// Fetch the worldwide SIGMET set while the layer is on, the Weather
		// tab lists it, or a sigmet panel is open; the minute tick is the
		// auto-refresh pulse and the ensure paces itself by its 5 min TTL
		// (failures stamped). seq re-runs us after a manual Refresh.
		void notamState.tick;
		void sigmets.showOnMap;
		void sigmets.tabOpen;
		void sigmets.seq;
		void display.liveWeather;
		void ui.detail;
		ensureSigmets();
	});

	$effect(() => {
		// Render the SIGMET overlay: the validity / altitude filtered set
		// with the toggle on; the selected advisory always draws so a panel
		// link shows its area with the layer off. Reactive on the fetch seq
		// (via visibleSigmets), the filters, the toggle, the selection and
		// the airspace dataset (FIR-wide fallbacks resolve through it).
		if (!map) {
			return;
		}
		const sel = selectedSigmet();
		const items: SigmetDrawItem[] = (
			sigmets.showOnMap && display.liveWeather ? visibleSigmets() : []
		).map((s) => ({ sigmet: s, rings: sigmetRings(s) }));
		if (sel && !items.some((it) => it.sigmet.id === sel.id)) {
			items.push({ sigmet: sel, rings: sigmetRings(sel) });
		}
		syncSigmetLayer(map, items, sel?.id ?? null);
	});

	$effect(() => {
		// Push the global altitude filter through to the airspace overlay,
		// which repaints the decorations itself when the drawn set changes.
		const band = activeAltitudeBand();
		if (map) {
			setAirspaceAltitudeFilter(band);
		}
	});

	$effect(() => {
		// Designator labels on airspaces (the Layers-tab toggle); the setter
		// repaints the decoration canvas itself.
		setAirspaceLabelsVisible(layers.airspaceLabels);
	});

	$effect(() => {
		// Optional "Show only route airspaces" map filter: when on, show only the
		// airspaces ANY route's planned path enters (all categories, every route
		// and not just the active one, the climb and the descent included) and
		// hide the rest. When off, the Layers-tab category toggles govern.
		// routeAirspaceKeys reads every route's waypoints, levels and terrain,
		// the aircraft's gradients and the aerodromes, so the set follows any
		// edit live, and airspacesBuilt gates it until the layer exists. Terrain
		// per route (the shared routeTerrain cache) makes AGL/ASFC zones test
		// exactly: the filter is conservative until samples land, then
		// tightens.
		const on = routeSettings.airspacesOnRouteOnly;
		const routed = routes.list.filter((r) => r.waypoints.length >= 2);
		void dataState.airspacesLoaded;
		if (!map || !airspacesBuilt) {
			return;
		}
		const all = on && routed.length > 0 ? getAirspaces() : null;
		if (!all) {
			setRouteAirspaceFilter(null);
			setRouteOnlyAirspaces(null);
			return;
		}
		for (const r of routed) {
			ensureRouteTerrain(r.id, r.waypoints);
		}
		const keys = routeAirspaceKeys(routed, all);
		setRouteAirspaceFilter(keys);
		// The profiles' on-map scope counts what the map draws, and the
		// zones' states take a route zone's layer as on (routeAirspaces).
		setRouteOnlyAirspaces(keys);
	});

	$effect(() => {
		// The same filter over the temporary zones: the supplements' zones
		// and the raptor zones the routes' planned paths enter, which their
		// drawings read in place of their layers while it applies
		// (state/supaip.svelte.ts drawnSupZones, the raptor zones' effect).
		// Each list is the dataset whole, the drawings judging the period.
		const on = routeSettings.airspacesOnRouteOnly;
		const routed = routes.list.filter((r) => r.waypoints.length >= 2);
		if (!on || routed.length === 0) {
			setRouteOnlyZones(null, null);
			return;
		}
		void ensureSupaip().catch(() => {});
		for (const r of routed) {
			ensureRouteTerrain(r.id, r.waypoints);
		}
		setRouteOnlyZones(routeSupZoneKeys(routed, getSupaips()), routeZsmKeys(routed, zsmZones()));
	});

	$effect(() => {
		// Hatch the airspaces active over the viewed time, and outline
		// dashed those activated later in the viewing period, each with its
		// category's toggle on or as "Always show zones" names it, through
		// the map's filters (state/zoneStates.svelte.ts airspaceActivations,
		// a verdict over the raw briefing). It reads the briefing, the
		// period, the tick, the toggles, the level, the filters and the
		// loaded airspaces, so this effect re-runs whenever any of them
		// changes.
		// Each zone draws the rows of its id the filters pass (`rows`).
		const acts = airspaceActivations();
		if (!map) {
			return;
		}
		renderActivations(map, acts.active, acts.later, acts.rows);
	});

	$effect(() => {
		// Draw faint the zones inactive over the viewed time on an authority
		// (state/zoneStates.svelte.ts airspaceFaint), and whatever their
		// category's toggle the zones "Always show zones" draws in their
		// chart look (airspaceShown): the airspace painting reads both sets
		// and repaints when they change.
		setFaintAirspaces(airspaceFaint());
		setShownAirspaces(airspaceShown());
	});

	$effect(() => {
		// Caption each dashed outline's zone with the start of its activation,
		// under the label of the first row the outline draws, its parent
		// where the filters pass it (map/airspaceLayer.ts setAirspaceCaptions).
		setAirspaceCaptions(laterCaptions(airspaceLaterStarts(), drawnStateAt().fromMs), airspaceActivations().rows);
	});

	$effect(() => {
		// Hatch the SUP AIP zones a NOTAM or the pilot's note activates over
		// the viewed time (state/supaip.svelte.ts supHatchZones), with the
		// SUP layer on or from the level Active of "Always show zones".
		const active = supHatchZones();
		const all = getSupaips();
		if (!map || !all) {
			return;
		}
		// Local supZoneKey -> zone index; the initializer form isn't flagged by
		// the prefer-svelte-reactivity rule (cf. the airspace byId above).
		const zonesByKey = new Map<string, SupAipZone>(
			all.flatMap((s) =>
				s.zones.map((zone, i) => [supZoneKey(s.id, i), zone] as [string, SupAipZone]),
			),
		);
		renderSupActivations(map, active, zonesByKey);
	});

	$effect(() => {
		// Draw the FIS sectors whose radio a NOTAM has withdrawn, whatever the
		// layer toggles and "Always show zones" say: the FIS categories are
		// off by default, and a sector nobody answers on is exactly what the
		// map should say without being asked. closedAirspaceLinks() resolves
		// through the same ladder the airspace panel prints, one reading of the
		// NOTAM rather than two, and at the same range, drawnStateAt(): the
		// instant the map shows, which is the panel's default too.
		const closed = closedAirspaceLinks();
		if (!map) {
			return;
		}
		// SIV only. Type FIC draws NOTHING by chart convention: its limits ride
		// the FIR boundaries and the 500k prints the APP sectors' limits alone
		// (map/airspaceSymbology.ts, the SIA chart convention every type is
		// drawn to), so dashing a closed PARIS
		// Information would paint a line across the whole region that the
		// chart never prints and the pilot cannot turn off. The sector still
		// says so in its own panel and in the contact ladder. While "Show only
		// route airspaces" applies, the route decides which sectors draw.
		const route = routeOnlyAirspaces();
		syncAirspaceClosures(
			map,
			[...closed.values()]
				.map((c) => c.airspace)
				.filter((a) => a.type !== 'FIC' && (!route || route.has(a.key))),
		);
	});

	$effect(() => {
		// Strike the aerodromes a NOTAM currently shuts. Judged at
		// drawnStateAt(), never the briefing horizon: most of these closures
		// are nightly or exercise slots, and "shut at some point before the
		// horizon" would mark a field all day for a 21:00 works closure.
		// aerodromeNotamIdents() is the cheap gate; only those fields resolve.
		const idents = aerodromeNotamIdents();
		const at = drawnStateAt();
		// The revision, not just the loaded flag: a coverage extension merges a
		// new country's aerodromes into an already-loaded index, and until it
		// lands airportByIdent answers null for every field in it. Reading the
		// flag alone left a field shut abroad unmarked until something else
		// happened to invalidate this effect.
		void dataState.revision.airports;
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not reactive state
		const shut = new Set<string>();
		if (dataState.airportsLoaded) {
			for (const ident of idents) {
				const ap = airportByIdent(ident);
				if (ap && aerodromeClosedByNotam(ap, at)) {
					shut.add(ident.toUpperCase());
				}
			}
		}
		setAirportClosedByNotam(shut);
	});

	$effect(() => {
		// Reverse-sync the route overlay (one coloured polyline per route, plus
		// the active route's draggable waypoint markers) whenever any route's
		// waypoints, selection, or the active route changes. Reading mapState.map
		// makes this re-run once the map is created; touching each waypoint's
		// lat/lon/kind makes a drag-commit or a re-anchor re-run it. syncRoutes is
		// a keyed diff and bails while a drag owns the DOM (see routeLayer).
		const m = mapState.map;
		void routes.activeId;
		for (const r of routes.list) {
			void r.id;
			void r.selectedWaypointId;
			void r.alternate;
			void r.waypoints.length;
			for (const w of r.waypoints) {
				void w.lat;
				void w.lon;
				void w.kind;
			}
		}
		if (m) {
			syncRoutes(m, routes.list, routes.activeId);
		}
	});

	$effect(() => {
		// Draw the leg being pointed at, from either surface (the Route tab's leg
		// row or this map's own hover). highlightLeg reads the active route, so
		// touching each waypoint's position here is what redraws the segment when
		// the geometry under a resting pointer moves (a pin dropped, a row
		// reordered); it validates the id itself and draws nothing for a leg the
		// route no longer has.
		void mapState.map;
		void routes.activeId;
		for (const w of activeRoute().waypoints) {
			void w.lat;
			void w.lon;
		}
		highlightLeg(legHover.leg?.fromId ?? null);
	});

	$effect(() => {
		// Preview the active route's NOTAM-fetch corridor while the corridor-width
		// field is focused. Reads the trigger + width (corridorPreview / radius),
		// mapState.zoom (the band weight is in pixels, so it recomputes on zoom), and
		// the active route's waypoints (so it tracks edits / re-anchors / activation).
		// The band is interactive:false and never blocks clicks (see routeCorridorLayer).
		const m = mapState.map;
		// The airspace margin's box previews its own reach on the same band.
		const margin = routeSettings.airspaceMarginPreview;
		const show = routeSettings.corridorPreview || margin !== null;
		const radiusNM = margin ?? routeSettings.corridorRadiusNM;
		void mapState.zoom;
		void routes.activeId;
		// Colour via the resolver so an active alternate gets its trip's hue;
		// reading each route's alternate flag here also re-runs this on a toggle.
		const colors = routeColorMap(routes.list);
		const wps = activeRoute().waypoints.map((w) => ({ lat: w.lat, lon: w.lon }));
		if (m) {
			syncCorridor(m, wps, radiusNM, colors.get(routes.activeId) ?? routeColor(0), show);
		}
	});

	$effect(() => {
		// Preview the active route's minimum-altitude (MSA) corridor while the MSA
		// corridor-width field is focused. Mirrors the NOTAM-corridor effect above:
		// reads the trigger + half-width, mapState.zoom (band weight is in pixels) and
		// the active route's waypoints, so it tracks edits / steps / zoom. The band is
		// a fixed amber and interactive:false (see minAltCorridorLayer).
		const m = mapState.map;
		const show = routeSettings.minAltCorridorPreview;
		const halfWidthNM = routeSettings.minAltCorridorRadiusNM;
		void mapState.zoom;
		void routes.activeId;
		const wps = activeRoute().waypoints.map((w) => ({ lat: w.lat, lon: w.lon }));
		if (m) {
			syncMinAltCorridor(m, wps, halfWidthNM, show);
		}
	});

	$effect(() => {
		// Highlight the active route's minimum-altitude corridor cells whose
		// terrain / obstacle MSA (+ the flight-rules margin, per leg via
		// msaMarginForTerrainFt: 2000 ft IFR over mountainous legs) tops
		// the planned leg altitude, i.e. exactly where flying the planned level
		// busts the clearance floor. Tracks the toggle, the corridor half-width,
		// the VFR/IFR flag (the margin), every waypoint's lat/lon AND alt (so
		// altitude edits recompute) and the obstacle-loaded flag, but NOT
		// mapState.zoom: the cells are geographic and the canvas layer re-projects
		// itself on pan / zoom.
		const m = mapState.map;
		const on = routeSettings.minAltDangerOn;
		const halfWidthNM = routeSettings.minAltCorridorRadiusNM;
		const vfr = routeSettings.vfr;
		void routes.activeId;
		// Obstacles refine the result but must NOT gate it: terrain alone drives
		// most cells, so draw with whatever is loaded now and recompute once the
		// dataset arrives (this flag re-runs the effect), rather than blocking the
		// whole overlay on the multi-MB obstacle load.
		void dataState.obstaclesLoaded;
		const wps = activeRoute().waypoints.map((w) => ({ lat: w.lat, lon: w.lon, alt: w.alt }));
		if (!m) {
			return;
		}
		if (!on || wps.length < 2) {
			syncMinAltDanger(m, []);
			return;
		}
		// Kick the lazy load; obstaclesLoaded re-runs us when ready.
		void ensureObstacles().catch(() => {
			/* error is surfaced via dataState.obstaclesError */
		});
		const obstacles = getObstacles() ?? [];
		// Abort a superseded run so a late terrain batch can't paint stale cells.
		const ctrl = new AbortController();
		void computeMinAltDangerCells(wps, obstacles, { halfWidthNM, vfr, signal: ctrl.signal })
			.then((cells) => {
				if (!ctrl.signal.aborted && mapState.map) {
					syncMinAltDanger(mapState.map, cells);
				}
			})
			.catch(() => {
				/* terrain fetch failed; leave the overlay as-is */
			});
		return () => ctrl.abort();
	});

	// The instant the weather map is read at, resolved ONCE per pass. A
	// $derived on purpose: calling wxValidTimeMs() inside the effects below
	// would splice the flight window's memo signature (every waypoint lat/lon)
	// into their dependency lists, so a waypoint drag would restart the 500 ms
	// lattice debounce on every frame. The derived absorbs that, re-running to
	// return the same number, which notifies nobody, and both effects then read
	// ONE instant, so the fetch window and the sampled hour cannot disagree.
	const wxAt = $derived(wxValidTimeMs());

	// The barbs are drawn for the hour the viewing period states, which can
	// legitimately be another day's, and the hover badge is the one place a
	// wind value is read away from the panel that stamps it. So the hour rides
	// along whenever it is NOT the current one, and stays out of the way when
	// it is. A UTC stamp is locale-invariant, so it needs no catalog key and
	// breaks no rule about what a map module may import.
	const barbStamp = $derived(wxBarbStamp(wxAt));

	$effect(() => {
		// Drop a valid-time pin the viewing period has moved out from under:
		// the period takes the instant back, and it must not revive when that
		// period comes round again. Lives here because the Weather tab is not
		// always mounted and the map draws the barbs either way.
		reconcileWxPin();
	});

	$effect(() => {
		// Winds-aloft lattice fetch: tracks the view (mapState.zoom / center;
		// live bounds are read in the callback) and the Weather panel's inputs,
		// debounced so a pan settles before one batched Open-Meteo request
		// fires. Reads inside the timeout are untracked by design, so the void
		// list here IS the dependency list. ensureWindGrid gates itself on
		// showOnMap + display.liveWeather (aborting and idling when hidden),
		// which keeps this effect unconditional. The minute tick is the
		// pulse: the ensure asks for nothing while every cell is current (no
		// run of its model's landed since) and holds the shown hours, and
		// stands down while a rate-limit retry is pending; a new run nudges
		// it through retrySeq.
		const m = mapState.map;
		void mapState.zoom;
		void mapState.center;
		void windAloft.model;
		void windAloft.levelFt;
		void windAloft.isotherm0;
		void windAloft.isobars;
		void windAloft.showOnMap;
		void windAloft.animAnchorMs;
		void wxAt;
		void windGrid.retrySeq;
		void display.liveWeather;
		void notamState.tick;
		if (!m) {
			return;
		}
		const t = setTimeout(() => {
			const mm = mapState.map;
			if (!mm) {
				return;
			}
			const b = mm.getBounds();
			ensureWindGrid(
				{
					west: b.getWest(),
					south: b.getSouth(),
					east: b.getEast(),
					north: b.getNorth(),
					degPerPx: (b.getEast() - b.getWest()) / Math.max(1, mm.getSize().x),
					centerLat: mm.getCenter().lat,
					centerLon: mm.getCenter().lng,
				},
				wxAt,
			);
		}, 500);
		return () => clearTimeout(t);
	});

	$effect(() => {
		// Feed the wind canvas. windGridBarbs / windGridIsotherm are tracked
		// reads (they follow the lattice cache, the level and the valid time),
		// so animation frames repaint from the fetched columns with no network.
		const m = mapState.map;
		const on = windAloft.showOnMap && display.liveWeather;
		const barbs = on ? windGridBarbs(wxAt) : [];
		const iso = on ? windGridIsotherm(wxAt) : [];
		if (!m) {
			return;
		}
		buildWindLayer(m);
		setWindData({
			barbs,
			isoLines: iso,
			isoLabel: windIsothermLabel(),
			isobars: on ? windGridIsobars(wxAt) : [],
		});
		syncWindLayer(m, on);
	});

	$effect(() => {
		// The recorded / imported navigation track polyline. Reads the array (so a
		// live recording extends it); the show-trace toggle gates it.
		const m = mapState.map;
		const pts = nav.points;
		const show = nav.showTrace;
		if (!m) {
			return;
		}
		syncNavTrace(m, pts, show);
	});

	$effect(() => {
		// The aircraft marker at the live tip (recording) or the replay playhead,
		// rotated to track and followed when asked. Must NOT read
		// mapState.center/zoom: the follow panTo fires moveend, which writes
		// them, so a read here would self-loop.
		const m = mapState.map;
		const pose = currentPose();
		const kind = nav.iconKind;
		const follow = nav.follow;
		const quality = positionQuality();
		// Read here so a locale switch re-stamps the recentre tooltip.
		const recenterLabel = t.navigation.recenter;
		// A held scrubber follows loosely, and its release re-runs this to
		// centre (state/replayStrip.svelte.ts).
		const scrub = replayScrubbing();
		if (!m) {
			return;
		}
		syncNavAircraft(m, pose, kind, follow, quality, recenterLabel, scrub);
	});

	/* Follow re-arms by itself FOLLOW_REARM_MS after a pan ends while a
	 * recording runs (nav/followRearm.ts); a replay or the desk keeps the
	 * one-shot suspension. */
	$effect(() => {
		setFollowAutoRearm(nav.recording ? FOLLOW_REARM_MS : 0);
	});

	$effect(() => {
		// Trajectory vector at the current point whenever the toggle is on and a
		// pose exists: the live tip while recording, else the replay / pinned
		// playhead. Motion is the time-weighted velocity at nav.playheadMs, which
		// ingestFix pins to the live tip and replay/scrub set directly, so one
		// causal call serves both. Same no-center/zoom-read rule as the aircraft
		// effect.
		// A dead-reckoned vector off a fix that has stopped arriving is the most
		// misleading thing that can be on the screen, so a lost position clears
		// it outright rather than projecting from where the aircraft last was.
		const m = mapState.map;
		const pose = currentPose();
		const on = nav.vector && pose != null && positionQuality() !== 'lost';
		const motion = on ? smoothedMotionAt(nav.points, nav.playheadMs) : null;
		if (!m) {
			return;
		}
		syncNavVector(m, pose, motion, on);
	});

	$effect(() => {
		// The relative-terrain shading (docs/terrain-awareness.md): the ground
		// and the obstacles coloured against the pose's GPS altitude, live
		// while recording, at the playhead in replay. Same no-center/zoom-read
		// rule as the aircraft effect: the layer repaints itself on moveend
		// through the DirectDrawLayer base. The reference is quantised inside
		// both setters, so a fix that moves the altitude a few feet repaints
		// nothing, and the layer is attached only while there is one.
		const m = mapState.map;
		const on = layers.terrainAwareness;
		const ref = on ? terrainReference() : null;
		const budget = terrainTileBudget();
		if (!m) {
			return;
		}
		setTerrainTileBudget(budget);
		buildTerrainAwareLayer(m);
		setTerrainShadeListener(reportTerrainShade);
		setTerrainReference(ref?.altFt ?? null);
		setObstacleReferenceAlt(ref?.altFt ?? null);
		syncTerrainAwareLayer(m, ref != null);
	});

	$effect(() => {
		// Live-navigation data: the airspaces and the route terrain the
		// schedule walk refines AGL limits with, ensured per route change,
		// never per pose (the heavy walk stays keyed on geometry), and the
		// supplements whose zones the profile, the strip, the schedule and
		// the Overview cross. Gated on the route alone, like the live layer
		// itself: they need the datasets whether or not the map's layers are
		// on. The load error surfaces through dataState in the tab, so a
		// rejection here is deliberately swallowed.
		const r = routes.list.find((x) => x.id === navRouteId()) ?? activeRoute();
		if (r.waypoints.length < 2) {
			return;
		}
		void ensureAirspaces().catch(() => {});
		void ensureSupaip().catch(() => {});
		ensureRouteTerrain(r.id, r.waypoints);
	});

	$effect(() => {
		// The alert evaluator answers route or no route (docs/nav-alerts.md),
		// so its volume datasets load on the pose alone; the route-gated
		// ensure above covers only planned flights. Same swallowed-rejection
		// posture: the error surfaces through dataState in the tab.
		if (!alertPrefs.enabled || !currentPose()) {
			return;
		}
		void ensureAirspaces().catch(() => {});
		void ensureSupaip().catch(() => {});
		// The terrain alerts read the obstacle dataset (the layer's own gates
		// are display toggles and never gate a safety evaluation) and the
		// aerodromes the phase of flight and the runway inhibit are judged
		// against.
		if (terrainPrefs.obstacle) {
			void ensureObstacles().catch(() => {});
		}
		void ensureAirports().catch(() => {});
	});

	$effect(() => {
		// The active route follows the leg being flown, until the user pages
		// elsewhere (docs/nav-live.md). It lives here because the module is
		// where every other navigation effect lives; the rule itself is in
		// state/navRoute.
		followNavRoute();
	});

	$effect(() => {
		// The current / next airspace-to-contact emphasis at the along-route
		// position (state/navLive resolves it; null clears both clones, so
		// turning either toggle off empties navContactKeys() too). Same
		// no-center/zoom-read rule as the aircraft effect.
		const m = mapState.map;
		const info = nav.contactMap ? navLiveNow() : null;
		// Only an airspace unit has a polygon to clone; the two aerodromes of
		// the contact chain carry a null key.
		const curKey = info?.contact?.current?.key ?? null;
		const nxtKey = info?.contact?.next?.key ?? null;
		const cur = curKey != null ? airspaceByKey(curKey) : null;
		const nxt = nxtKey != null ? airspaceByKey(nxtKey) : null;
		if (!m) {
			return;
		}
		syncNavContact(m, cur, nxt);
	});

	$effect(() => {
		// The live airspace-alert emphasis at the aircraft position
		// (state/airspaceAlert resolves it; null clears every clone). Same
		// no-center/zoom-read rule as the aircraft effect.
		const m = mapState.map;
		const info = airspaceAlerts();
		if (!m) {
			return;
		}
		syncNavAlerts(m, info ? drawableAlerts(info.alerts, info.dominant) : null);
	});

	$effect(() => {
		// Where the terrain alert is: the alerting stretch of the corridor or
		// the alerting obstacle, in the alert's ink, whatever the terrain
		// layer's toggle (state/terrainAlert resolves it; empty clears). Same
		// no-center/zoom-read rule as the aircraft effect.
		const m = mapState.map;
		const threats = terrainThreats();
		if (!m) {
			return;
		}
		syncTerrainThreats(m, threats);
	});

	$effect(() => {
		// The attention channel: sound edges drained from the two state-owned
		// queues, live only (a replay debrief stays visual). Each queue hands
		// each edge to exactly one drain however many surfaces read its
		// evaluator, and both drain armed or not, BEFORE the audio gate, so an
		// audio-off session cannot stockpile stale chimes. One figure a pass,
		// the most urgent (nav/alertSounds.ts). A persisted-on channel re-arms
		// on the first gesture after a reload.
		void airspaceAlerts();
		void terrainAlerts();
		if (!nav.recording) {
			return;
		}
		const fires = { airspace: drainAlertFires(), terrain: drainTerrainFires() };
		if (!alertPrefs.audio) {
			return;
		}
		armAlertAudioOnGesture();
		playFireBatch(fires, { caution: alertPrefs.audioCaution });
	});

	$effect(() => {
		// Progress over the WHOLE plan: every route already completed draws
		// wholly flown, and the one being flown is cut at the aircraft, its
		// remainder carrying the route's own colour drawn heavy (the ForeFlight
		// / SkyDemon convention). A plan of consecutive routes is one flight, so
		// it reads at a glance rather than one route at a time. Cleared whenever
		// there is no live position to cut at, so a plain planning session sees
		// the ordinary route line. Same no-center/zoom-read rule as the aircraft
		// effect.
		const m = mapState.map;
		const info = navLiveNow();
		const st = info?.log.state;
		const segs = navSegments();
		const flownId = navRouteId();
		const byId = new Map(routes.list.map((r) => [r.id, r]));
		const completed: [number, number][][] = [];
		for (const s of segs) {
			const r = s.toIdx != null && s.routeId !== flownId ? byId.get(s.routeId) : undefined;
			if (r) {
				completed.push(r.waypoints.map((w): [number, number] => [w.lat, w.lon]));
			}
		}
		const flying = byId.get(flownId);
		const split =
			st != null && flying != null && st.distNM != null && st.currentLegIdx != null && !st.arrived
				? splitRouteAtNM(flying.waypoints, st.distNM)
				: null;
		// An arrived route is complete like the ones behind it.
		if (!split && st?.arrived === true && flying) {
			completed.push(flying.waypoints.map((w): [number, number] => [w.lat, w.lon]));
		}
		const hue = routeColorMap(routes.list).get(flownId) ?? null;
		if (!m) {
			return;
		}
		syncRouteProgress(m, {
			completed,
			current: split && hue ? { split, color: hue } : null,
		});
	});

	$effect(() => {
		// The draggable point the map altitude profile is taken over. It is up
		// only while that surface is: the state's point getter is gated on
		// open-ness, so an eviction or a reflow close takes the marker with it.
		// The drag writes straight back to the surface's own state, and reading
		// the tooltip here re-stamps it on a locale switch (Leaflet bakes icon
		// options at creation). Must NOT read mapState.center/zoom: the marker's
		// autoPan fires moveend, which writes them, so a read would self-loop
		// (the aircraft effect's rule).
		const m = mapState.map;
		const point = mapProfileModal.point;
		const title = t.map.profilePoint;
		if (!m) {
			return;
		}
		syncProfilePoint(m, point, title);
	});

	$effect(() => {
		// METAR stations: debounced viewport ensure (the wind lattice's twin).
		// The minute tick re-arms the debounce once a minute on purpose: it is
		// the auto-refresh pulse, and the ensure refetches only tiles past
		// their 5 min TTL (failures are stamped into the cache at the same
		// cadence). Gates itself on showOnMap + display.liveWeather.
		const m = mapState.map;
		void mapState.zoom;
		void mapState.center;
		void metarStations.showOnMap;
		void metarStations.seq;
		void display.liveWeather;
		void notamState.tick;
		if (!m) {
			return;
		}
		const t = setTimeout(() => {
			const mm = mapState.map;
			if (!mm) {
				return;
			}
			const b = mm.getBounds();
			ensureMetarStations({
				west: b.getWest(),
				south: b.getSouth(),
				east: b.getEast(),
				north: b.getNorth(),
			});
		}, 500);
		return () => clearTimeout(t);
	});

	$effect(() => {
		// Feed the METAR canvas; the gated read keeps a hidden layer free
		// (stationFeed tracks tile arrivals and the minute tick for ages).
		const m = mapState.map;
		const on = metarStations.showOnMap && display.liveWeather;
		const stations = on ? stationFeed() : [];
		if (!m) {
			return;
		}
		buildMetarLayer(m);
		setMetarData(stations);
		syncMetarLayer(m, on);
	});

	$effect(() => {
		// Precipitation radar: debounced viewport ensure (the METAR twin).
		// The view is the base tiles the bounds reach and the pooling the
		// map's resolution asks for; the minute tick re-arms it, but the
		// module asks for the frames index only at the instant the next
		// frame is expected (never blindly per minute) and fetches only
		// the frames and tiles it does not hold. It must NOT track the
		// shown frame, the play state or the opacity: those repaint from
		// cache. Gates itself on showOnMap + display.liveWeather.
		const m = mapState.map;
		void mapState.zoom;
		void mapState.center;
		void radar.showOnMap;
		void radar.loopMin;
		void radar.indexSeq;
		void radar.fetchSeq;
		void radar.retrySeq;
		void display.liveWeather;
		void notamState.tick;
		// The product picks the grid the view is computed on; a switch
		// re-runs this and the pending timeout goes with it.
		const product = radar.product;
		const grid = OPERA_PRODUCT_INFO[product].grid;
		if (!m) {
			return;
		}
		const t = setTimeout(() => {
			const mm = mapState.map;
			if (!mm) {
				return;
			}
			const b = mm.getBounds();
			const bounds = { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
			const box = gridBoxOfBounds(bounds, grid);
			// The pooling the canvas draws this view at (the one recipe).
			ensureRadar(
				box
					? {
							product,
							tiles: tilesCovering(box, grid),
							p: poolingAt(mm.getZoom(), bounds.south, bounds.north, grid.cellM),
						}
					: null,
			);
		}, 500);
		return () => clearTimeout(t);
	});

	$effect(() => {
		// Feed the radar canvas; the gated reads keep a hidden layer free.
		// paintSeq is a tile of the shown frame arriving or decoding; the
		// shown frame follows the loop position and the newest arrival; the
		// FEED's expiry (the newest frame past its product's expiry, 30 min
		// for DBZH and 47 for RATE) withdraws the echoes.
		const m = mapState.map;
		const on = radar.showOnMap && display.liveWeather;
		void radar.paintSeq;
		const product = radar.product;
		const shown = on ? shownRadarFrame() : null;
		const feed = on ? radarFeed() : null;
		const frameKey = shown && feed && feed.staleness !== 'expired' ? shown.t : null;
		const opacity = radar.opacityPct / 100;
		const coverage = radar.coverage;
		const noCoverageLabel = t.weather.radar.noCoverage;
		if (!m) {
			return;
		}
		buildRadarLayer(m);
		setRadarData({ product, frameKey, tileAt: radarTileAt, opacity, coverage, noCoverageLabel });
		syncRadarLayer(m, on);
	});

	$effect(() => {
		// Keep the model-run provenance fresh for the model in view / in use
		// (the Weather tab's status line and the nav-log tooltips read it).
		// Only once a wind feature is actually live: barbs on, or forecast
		// legs with a routed route; an idle load stays network-silent. The
		// minute tick re-checks the run directories every 15 min (they are
		// free); a new cycle makes stale the lattice cells and the route
		// columns it covers (windAloft.svelte.ts, forecastCache.ts). Each
		// route ensure polls its own model besides. A route is fetched
		// whatever its wind source (a Manual one compares with it).
		const wanted = windAloft.showOnMap || routes.list.some((r) => r.waypoints.length >= 2);
		if (!wanted) {
			return;
		}
		void display.liveWeather;
		void notamState.tick;
		ensureModelRun(effectiveWindModel(mapState.center.lat, mapState.center.lng));
	});

	$effect(() => {
		// Warm the per-route forecast winds for EVERY route (max 6): the
		// nav-log sheets self-ensure too, but the fuel plan and the dossier
		// need leg winds with no sheet rendered. ensureRouteWindFor tracks the
		// departure chain (dossier ETD, ground stops, the panel time) through
		// its own reads; each waypoint's coords are touched here so drags
		// re-run us. It gates itself off (and aborts) while live weather is
		// disabled, a Manual wind source keeping it fetched. retrySeq re-runs us after a rate limit;
		// the minute tick is the auto-refresh pulse (TTL-paced inside the
		// ensure, which also subscribes us to new-run detection).
		void routeWind.retrySeq;
		void notamState.tick;
		for (const r of routes.list) {
			for (const w of r.waypoints) {
				void w.lat;
				void w.lon;
			}
			if (r.waypoints.length >= 2) {
				void ensureRouteWindFor(r);
			}
		}
		pruneRouteWind(routes.list.map((r) => r.id));
	});

	/* The route locked on the map in flight (state/routeLock.svelte.ts): a
	   rule of the recording and a preference, reflected into the route
	   layer's pins, never a side effect of the recording's start (the boot
	   reconcile flips nav.recording too, and the lock is right then as well).
	   An arm left standing when the lock goes is let go. */
	$effect(() => {
		const locked = routeLocked();
		const moveId = routeLock.moveId;
		if (!locked && moveId !== null) {
			untrack(() => endWaypointMove());
		}
		setRouteLock(locked, locked ? moveId : null, endWaypointMove);
	});

	/* Whether anything may snap a waypoint: a dragged pin and the menu's Add /
	   Insert all do, the first Add from a menu opened over an empty route. A
	   boolean, so the effect below wakes on its flips and not on every edit. */
	const snapWanted = $derived(activeRoute().waypoints.length > 0 || contextMenu.open);

	$effect(() => {
		// Ensure the airport + navaid spatial indexes exist so waypoint snapping
		// works even when those layers are toggled off. Building an index does
		// not force its canvas visible (the layers stay detached until a group
		// is on or a feature is highlighted).
		if (!snapWanted) {
			return;
		}
		if (!mapState.map) {
			return;
		}
		// A late country's re-merge re-indexes them (the airports effect's
		// rule), or snapping answered from the first merge.
		void dataState.revision.airports;
		void dataState.revision.navaids;
		void ensureAirports()
			.then((a) => {
				if (mapState.map) {
					ensureAirportIndex(mapState.map, a);
				}
			})
			.catch(() => {
				/* error surfaced via dataState.airportsError */
			});
		void ensureNavaids()
			.then((n) => {
				if (mapState.map) {
					buildNavaidLayer(mapState.map, n);
				}
			})
			.catch(() => {
				/* error surfaced via dataState.navaidsError */
			});
	});

	/** Route keyboard shortcuts, all skipped while the user is typing in a field so
	 *  the route-builder text inputs / nav-log notes keep their native edit + undo:
	 *  Ctrl/Cmd-Z undoes a route action, Ctrl/Cmd-Shift-Z (or Ctrl/Cmd-Y) redoes,
	 *  Delete / Backspace removes the selected waypoint. */
	function onKeydown(e: KeyboardEvent): void {
		const t = e.target as HTMLElement | null;
		const inField =
			!!t &&
			(t.tagName === 'INPUT' ||
				t.tagName === 'TEXTAREA' ||
				t.tagName === 'SELECT' ||
				t.isContentEditable);

		// Escape lets a waypoint armed for one drag go (the menu's Move
		// waypoint, in flight), wherever the focus is.
		if (e.key === 'Escape' && routeLock.moveId !== null) {
			endWaypointMove();
		}

		if ((e.ctrlKey || e.metaKey) && !e.altKey) {
			const k = e.key.toLowerCase();
			if (k === 'z' || k === 'y') {
				if (inField) {
					return; // let the field's native undo handle it
				}
				const did = k === 'y' || e.shiftKey ? redoRoute() : undoRoute();
				if (did) {
					e.preventDefault();
				}
				return;
			}
		}

		if (e.key !== 'Delete' && e.key !== 'Backspace') {
			return;
		}
		if (inField) {
			return;
		}
		const selectedId = activeRoute().selectedWaypointId;
		if (!selectedId) {
			return;
		}
		e.preventDefault();
		// A key can land by mistake (a Backspace with the focus off the field
		// it was meant for): the map offers the step back.
		offerUndoFor('removed', () => removeWaypoint(selectedId));
	}
</script>

<svelte:window onkeydown={onKeydown} />

<HatchDefs />

<div
	class="map-wrap"
	class:corner-beside={cornerBesideFoot}
	class:credit-beside={creditBesideFoot}
	bind:this={mapWrap}
	bind:clientWidth={mapW}
	style:--map-foot-h={`${footH}px`}
	style:--corner-bl-h={`${cornerH}px`}
	style:--foot-room={`${footRoomPx}px`}
>
	<div class="map" bind:this={container}></div>
	{#if windTip && windTipLines.length > 0}
		<!-- A readout riding the cursor, so the map's readout family (flat,
		     no pointer target). no-print: it can carry the radar's reading,
		     which never reaches paper. -->
		<div
			class="wind-tip map-readout no-print"
			class:flip={windTip.flip}
			style:left={`${windTip.x}px`}
			style:top={`${windTip.y}px`}
		>
			{#each windTipLines as line, i (i)}
				<div>{line}</div>
			{/each}
		</div>
	{/if}
	{#if dragTip}
		<!-- Where the dragged pin will land: what the drop snaps to, or the
		     free point's coordinates, the Route tab row's own two lines: a
		     readout like the wind tip. no-print: it lives only while a finger
		     or the mouse holds a pin. -->
		<div
			class="drag-tip map-readout no-print"
			class:beside={dragTip.beside}
			class:flip={dragTip.flip}
			style:left={`${dragTip.x}px`}
			style:top={`${dragTip.y}px`}
			style:--lift={`${dragTip.lift}px`}
		>
			<div class="drag-tip-title">{dragTip.lines[0]}</div>
			{#if dragTip.lines[1]}
				<div>{dragTip.lines[1]}</div>
			{/if}
		</div>
	{/if}
	<!-- The bottom-left corner holds the map's passive readouts, stacked: a
	     failed SIGMET refresh's word over the terrain legend, over the
	     cursor badge. One column, so none has to know another's height.
	     Pointer-inert, so a pan or a right-click that starts there still
	     reaches the map. The undo chip (state/undoChip.svelte.ts) stands on
	     top of them, the one control there, taking the pointer itself: at
	     the map's foot beside them it covered the terrain legend's
	     annunciation on a phone. The column stands on the foot below
	     wherever the room beside the foot does not hold it (its width
	     measured for that), and on a phone the corner credit stands on the
	     column (its height published beside the foot's). -->
	<div class="corner-bl" bind:offsetHeight={cornerH} bind:offsetWidth={cornerW}>
		<UndoChip />
		<SigmetOutage />
		<TerrainLegend />
		<CursorCoords coord={hoveredCoord} elevFt={cursorElevation.ft} />
	</div>
	<!-- The in-flight strip rides over the map rather than beside it: no
	     layout change, so no Leaflet resize, and it survives every tab
	     selection and dock the workspace can put up (docs/nav-live.md). -->
	<NavStrip />
	<MapButtons />
	<!-- The map's foot: the radar strip over the replay strip, each folding
	     into a chip (two chips share a line), the replay keeping the very
	     foot so the control being worked never moves when a layer is
	     switched. ONE box publishes ONE height for what stands on it, and
	     its width sets the room beside it. -->
	<div class="map-foot no-print" style:--foot-inset={`${footInset}px`} bind:offsetHeight={footH} bind:offsetWidth={footW}>
		<RadarTimeline />
		<ReplayStrip />
	</div>
</div>

<style>
	/* A flex child of .stage-main, which is a row inside the stage column, so
	   the height comes from the stretch rather than a percentage: a bottom
	   dock has to be able to take part of it. */
	.map-wrap {
		/* The foot's distance from the map's bottom edge, shared by what
		   stands on it. The phone layout keeps the map inside the safe areas
		   already (the bar in flow, the landscape rail); a desktop browser
		   may not. */
		--foot-b: max(8px, var(--sab, 0px));

		position: relative;
		flex: 1;
		min-width: 0;
		min-height: 0;
	}

	:global(:root.mobile-ui) .map-wrap {
		--foot-b: 8px;
	}

	/* The strip publishes its own height here (NavStrip's resize observer), so
	   the Leaflet controls step clear of the band instead of sitting under it.
	   With no band they stand under the top inset the stage owes
	   (--stage-sat, theme.css), 0 under any strip. */
	:global(.map-wrap .leaflet-top) {
		padding-top: max(var(--nav-strip-h, 0px), var(--stage-sat, 0px));
	}

	.map {
		width: 100%;
		height: 100%;

		/* Long-press opens our context menu, not the browser text-selection
		   callout. Scoped to the map so copy affordances elsewhere (NavLog
		   cells, SUP AIP text) keep working. */
		-webkit-touch-callout: none;
		user-select: none;
	}

	/* The bottom-left readouts' column (the SIGMET outage over the terrain
	   legend, over the cursor badge). z 450: above the Leaflet panes, under the
	   map's interactive chrome (the map buttons, the foot and the band at 470,
	   the alert stack at 471), so any overlap resolves for what takes a finger.
	   It stands on the foot wherever it would reach it: the strips span a phone's
	   width, and on a desktop map narrower than about 1060 px, or beside the open
	   detail panel, their centred box reaches the 200 px badge. The min() adds a
	   6 px gap above the foot only while it holds something (its published height
	   is 0 otherwise). Every fallback inside the calc is a length: a bare 0 there
	   drops the whole declaration. */
	.corner-bl {
		position: absolute;
		left: 8px;
		bottom: calc(var(--foot-b) + var(--map-foot-h, 0px) + min(var(--map-foot-h, 0px), 6px));
		z-index: 450;
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 6px;
		pointer-events: none;
	}

	/* Where a desktop map leaves the column room beside the foot's box, it
	   keeps its corner on the strips' own baseline rather than standing on
	   a strip with 400 px free beside it (map/footStance.ts decides, and
	   brings it back down only with room to spare, so a width breathing
	   with the cursor's digits never moves it under the pointer). */
	.map-wrap.corner-beside .corner-bl {
		bottom: var(--foot-b);
	}

	/* The map's foot: the strips (one line each) and the chips they fold
	   into (side by side), centred, a strip's width capped so a desktop map
	   does not stretch it across the screen. It keeps clear of the desktop
	   detail panel, which overlays the map's right side (--foot-inset).
	   Same z as the band and the map buttons; the box takes no pointer, only
	   the controls inside it do. */
	.map-foot {
		position: absolute;
		right: calc(max(8px, var(--sar, 0px)) + var(--foot-inset, 0px));
		bottom: var(--foot-b);
		left: 8px;
		z-index: 470;
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		justify-content: center;
		max-width: 640px;
		margin-inline: auto;
		pointer-events: none;
	}

	/* Wind-barb hover readout riding the cursor (offset clear of it; flipped
	   left near the right edge). Its box is app.css's .map-readout, the
	   terrain legend's and the cursor badge's: information, so flat and
	   pointer-inert. Sits above the Leaflet panes but below the sidebar
	   (z 500). */
	.wind-tip {
		position: absolute;
		z-index: 460;
		margin: 14px 0 0 14px;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.wind-tip.flip {
		transform: translateX(calc(-100% - 28px));
	}

	/* The dragged pin's tip: the same readout, anchored on the pin's centre
	   and lifted clear of it by --lift. */
	.drag-tip {
		position: absolute;
		z-index: 460;
		font-variant-numeric: tabular-nums;
		text-align: center;
		white-space: nowrap;
		transform: translate(-50%, calc(-100% - var(--lift)));
	}

	.drag-tip.beside {
		text-align: left;
		transform: translate(var(--lift), -50%);
	}

	.drag-tip.beside.flip {
		text-align: right;
		transform: translate(calc(-100% - var(--lift)), -50%);
	}

	.drag-tip-title {
		font-weight: 600;
	}

	/* Route waypoint markers and the altitude profile's point: strip the default
	   divIcon box; show a grab cursor since they're draggable. */
	:global(.route-pin),
	:global(.profile-pin) {
		background: transparent;
		border: none;
		cursor: grab;
	}

	:global(.route-pin.leaflet-marker-draggable:active),
	:global(.profile-pin:active) {
		cursor: grabbing;
	}

	/* A pin the in-flight lock holds (state/routeLock.svelte.ts) takes no
	   drag: a press on it selects it, so it shows the pointer. */
	:global(.route-pin:not(.leaflet-marker-draggable)) {
		cursor: pointer;
	}

	/* A waypoint list is pointing at this pin (highlightWaypoint, set from the
	   nav log's ident cells and the Route tab's rows): the pin lifts off the
	   chart, the .notam-pin--selected treatment in app.css. The transform
	   targets the inner SVG so Leaflet's translate-positioning on the container
	   survives, and scales about the middle because the disc's anchor is its
	   centre. The z-index bump beats an overlapping sibling inside the
	   route-markers pane, where an out-and-back route stacks two pins on one
	   point; !important because Leaflet writes a latitude-derived z-index
	   inline on every marker. No transition: setIcon rebuilds the inner <svg>
	   on every route sync, so a freshly inserted element cannot animate from a
	   previous value, and an instant pop is what a hover flash wants. */
	:global(.route-pin--hl) {
		z-index: 700 !important;
	}

	:global(.route-pin--hl > svg) {
		transform: scale(1.3);
		filter: drop-shadow(0 2px 4px rgb(0 0 0 / 45%));
	}

	/* A draggable marker under a finger's long press (map/touchPress.ts):
	   lifted the same way, so the hold reads as taken before the finger moves
	   on or lets go. An attribute and not a class, which setIcon would wipe
	   mid-hold; it covers the waypoint pins and the profile's crosshair. */
	:global(.leaflet-marker-draggable[data-held]) {
		z-index: 700 !important;
	}

	:global(.leaflet-marker-draggable[data-held] > svg) {
		transform: scale(1.3);
		filter: drop-shadow(0 2px 4px rgb(0 0 0 / 45%));
	}

</style>
