<script lang="ts" module>
	/* Per-route session cache of the profile window (zoom / pan + touched
	 * flags), so a band-click round trip or a route switch keeps the view.
	 * Route ids are never reused; entries of deleted routes are pruned on
	 * restore, a materially changed route (length moved > 0.5 NM) drops its
	 * entry, and Fit forgets it. */
	interface SavedProfileView {
		fromNM: number;
		toNM: number;
		floorFt: number;
		ceilingFt: number;
		distTouched: boolean;
		altTouched: boolean;
		totalNM: number;
		/** The phone strip's own view: its pinch zoom and the NM at the
		 *  box's left edge (absent = the strip opens at 0 / on the
		 *  aircraft). */
		stripZoom?: number;
		scrollNM?: number | undefined;
	}
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- deliberately non-reactive session cache, read imperatively on open / route switch, never rendered
	const savedViews = new Map<string, SavedProfileView>();
</script>

<script lang="ts">
	import { navigateToBand } from './profileBand';
	import { tick, untrack } from 'svelte';
	import Icon from './Icon.svelte';
	import SurfaceShell from './SurfaceShell.svelte';
	import { isPrintingSurface } from '$lib/ui/surfacePrint.svelte';
	import { requestPackPrint } from '$lib/state/packPrint.svelte';
	import { printBusy } from '$lib/state/printProgress.svelte';
	import { routePrintStem } from '$lib/state/printName';
	import { PRINT_PLOT_W, PRINT_ROUTE_PLOT_H } from '$lib/ui/print';
	import RouteSwitcher from './RouteSwitcher.svelte';
	import RouteProfile from './RouteProfile.svelte';
	import ProfileAxisOverlay from './ProfileAxisOverlay.svelte';
	import RangeSlider from './RangeSlider.svelte';
	import {
		profileAirspaceGroups,
		profileAirspaceGroupsRestrict,
	} from '$lib/state/profileAirspaceFilter.svelte';
	import { PROFILE_BAND_FILTER_GROUPS } from '$lib/data/airspaces';
	import { buildContactSpans, contactStretches as foldContactStretches } from '$lib/route/airspaces';
	import { cachedAirspaceSchedule } from '$lib/state/navlogSchedule';
	import { resolveScheduleRadios } from '$lib/state/scheduleRadios.svelte';
	import { contactLines, zoneLabel } from '$lib/format/radio';
	import ProfileAirspacesPopover from './ProfileAirspacesPopover.svelte';
	import ProfileLayersPopover from './ProfileLayersPopover.svelte';
	import ProfileReadout from './ProfileReadout.svelte';
	import ProfileStackMenu from './ProfileStackMenu.svelte';
	import { profileStackAt, type StackNotamRow } from './profileStack';
	import PlotTitleLine from './PlotTitleLine.svelte';
	import CrossingsStrip from './CrossingsStrip.svelte';
	import { stepOnArrow } from '$lib/ui/focus';
	import { t } from '$lib/state/i18n.svelte';
	import {
		routeProfileModal,
		closeRouteProfile,
		openRouteProfile,
	} from '$lib/state/routeProfileModal.svelte';
	import {
		profileLayers,
		profileLayersRestrict,
		ROUTE_PROFILE_LAYERS,
	} from '$lib/state/profileLayers.svelte';
	import {
		activeRoute,
		routes,
		routeSettings,
		setWaypointAltitude,
		stepActiveRoute,
	} from '$lib/state/route.svelte';
	import { effectiveTransitionAltFt } from '$lib/state/transitionAlt.svelte';
	import { oeiCheckable, oeiRouteCeilingsFt } from './flightprep/oeiRoute';
	import {
		effectiveClimbGradFtPerNM,
		effectiveCruiseSpeedKt,
		effectiveDescentGradFtPerNM,
	} from '$lib/state/aircraft.svelte';
	import { computeNavLog } from '$lib/route/navlog';
	import type { AirspaceCorridorBand } from '$lib/route/airspaces';
	import { applicabilityFloorFt, snapToLevel } from '$lib/route/cruisingLevels';
	import { cruisingRegime } from '$lib/state/cruisingRegime.svelte';
	import { legMagneticTrackDeg, decimalYearFromDate } from '$lib/route/magnetic';
	import { activeEvalWindow, notamState } from '$lib/state/notam.svelte';
	import { planScope } from '$lib/state/planScope.svelte';
	import { briefingActivityUnknown, briefingVerdictNow } from '$lib/state/briefing.svelte';
	import { crossingClock, crossingJudgement } from '$lib/state/activity.svelte';
	import { briefingShortTag } from './briefingText';
	import { routeEndpointsLabel } from '$lib/state/routeNotamFetch';
	import {
		ensureAirspaces,
		ensureObstacles,
		getObstacles,
		getAirspaces,
		obstacleById,
		dataState,
		airportByIdent,
	} from '$lib/state/data.svelte';
	import { mapState } from '$lib/state/map.svelte';
	import { navLiveActive } from '$lib/state/navLiveShared.svelte';
	import { currentPose, nav, poseAltMslFt } from '$lib/state/navRecording.svelte';
	import { openNavProfile } from '$lib/state/navProfileModal.svelte';
	import Segmented from './Segmented.svelte';
	import { placementOf, surfaceSurvivesDetail, workspace } from '$lib/state/workspace.svelte';
	import { focusNotam } from '$lib/map/notamLayer';
	import { minAltitudesFrom } from '$lib/route/minAltitude';
	import { useCorridorGround } from './profileCorridor.svelte';
	import {
		ensureRouteTerrain,
		legMinGroundElevFt,
		routeTerrain,
		routeTerrainSamples,
	} from '$lib/state/routeTerrain.svelte';
	import {
		markDetailReturn,
		navigateToAirport,
		navigateToNavaid,
		navigateToNotam,
		navigateToObstacle,
		ui,
	} from '$lib/state/ui.svelte';
	import { flyToBoundsVisible, flyToVisible } from '$lib/map/focus';
	import { sampleCeilingFt, sampleFloorFt, type TerrainSample } from '$lib/map/terrain';
	import { fmtAlt, fmtLevelUnit, fmtNM } from '$lib/route/format';
	import {
		buildRouteProfileDoc,
		clampAltWindow,
		clampDistWindow,
		cloudReadingAt,
		computeCeilingFt,
		followScrollLeft,
		legLevelRange,
		reopenAltWindow,
		sampleAltitudePathAt,
		stripPlotWidth,
		terrainFtAt,
		terrainFtNear,
		zoomScrollLeft,
		zoomWindow,
		type ContactStretchView,
	} from '$lib/route/routeProfile';
	import { createProfileWindow } from './profileWindow.svelte';
	import { useSettledRefit } from './profileRefit.svelte';
	import { createProfileOverlays } from './profileOverlays.svelte';
	import { routeOnlyAirspaces } from '$lib/state/routeAirspaces.svelte';
	import {
		effectiveRouteWinds,
		ensureRouteCloudsFor,
		routeCloudCover,
		routeCloudProvenance,
		routeFreezingLevelsFt,
		routeLegWindTips,
		routeWind,
		routeWindEteMin,
	} from '$lib/state/routeWind.svelte';

	// Load airspaces when the modal opens so the bands work without a manual
	// fetch (mirrors NavLogModal).
	$effect(() => {
		if (routeProfileModal.open && !dataState.airspacesLoaded) {
			void ensureAirspaces().catch(() => {
				/* surfaced via dataState.airspacesError */
			});
		}
	});

	// Isolate the surface for printing: tag <html> so the print rules hide
	// the rest of the app. The landscape @page is NOT injected here: it is
	// the print job's, installed only while this surface is the one
	// printing (the pageCss prop below), because @page cannot be scoped and
	// an open surface would otherwise re-size every other surface's job.
	$effect(() => {
		if (!routeProfileModal.open) {
			return;
		}
		const el = document.documentElement;
		el.classList.add('route-profile-print');
		return () => el.classList.remove('route-profile-print');
	});

	/* The popovers sit above every surface (they must clear their own box,
	 * which is 1100 at full screen), so they cannot be left floating when the
	 * layout underneath them moves: close them when this surface changes
	 * placement, and when a modal surface takes the screen. They are also
	 * anchored to a button rect read once, so a stage resize would detach
	 * them from it. */
	$effect(() => {
		void placementOf('routeProfile');
		void workspace.overlay;
		layersOpen = false;
		airspacesOpen = false;
		// Untracked: the close writes ctxMenu.open, which READS the ctxMenu
		// signal, and opening the menu reassigns ctxMenu, so tracked, this
		// effect re-ran at every opening and shut the menu on the spot.
		untrack(closeCtxMenu);
	});

	// i18n-ignore: injected print CSS, not user-visible text
	const PAGE_CSS = '@media print { @page { size: A4 landscape; margin: 0; } }';

	/* The browser's own print of this window (auto-claimed, the printer
	 * printing every route's sheet through PackPrintHost) builds the chart at
	 * the PAGE, not at the dock it happens to be sitting in: the SVG places
	 * its band labels against the pixel size it is given, so a chart built
	 * small prints truncated ones however large the paper is (print.ts). The
	 * window (distance, altitude) is untouched, so the sheet still shows what
	 * the screen shows. */
	const printing = $derived(isPrintingSurface('routeProfile'));

	const enough = $derived(activeRoute().waypoints.length >= 2);

	// Overlay visibility comes from the persisted Layers popover state
	// (profileLayers, all default on). Wind barbs along the profile are the
	// per-leg effective winds; the freezing level is its own layer, no
	// longer riding the barbs toggle.
	const profileLegWinds = $derived(
		profileLayers.windBarbs
			? effectiveRouteWinds(activeRoute()).map((w) => (w ? { dirDeg: w.dirDeg, speedKt: w.speedKt } : null))
			: null,
	);
	const profileLegWindTips = $derived(profileLayers.windBarbs ? routeLegWindTips(activeRoute()) : null);
	const profileFreezingFt = $derived(profileLayers.freezing ? routeFreezingLevelsFt(activeRoute()) : null);

	// A twin's one-engine net ceiling per leg (flightprep/oeiRoute.ts), the
	// line read against the MSA; its layer row exists only for such a sheet,
	// so a single neither lists nor lights it.
	const oeiOn = $derived(oeiCheckable() !== null);
	const layerRows = $derived(oeiOn ? ROUTE_PROFILE_LAYERS : ROUTE_PROFILE_LAYERS.filter((k) => k !== 'oeiCeiling'));
	const profileOeiCeilingFt = $derived(oeiOn && profileLayers.oeiCeiling ? oeiRouteCeilingsFt(activeRoute()) : null);

	// Cloud curtain along the profile, off the route's CLOUD columns, which
	// nothing but the curtain reads and so are asked for only while it is
	// drawn: the layer on with the profile open (state/routeWind.svelte.ts).
	// The ensure is paced by the model's runs like the winds; the minute tick
	// and retrySeq re-enter it, as the MapView warm effect does the winds.
	$effect(() => {
		void routeWind.retrySeq;
		void notamState.tick;
		if (routeProfileModal.open && enough && profileLayers.clouds) {
			void ensureRouteCloudsFor(activeRoute());
		}
	});
	const profileCloudCover = $derived(profileLayers.clouds ? routeCloudCover(activeRoute()) : null);

	// The clouds at a point of the curtain, which the cursor readout and the
	// stack menu both state (docs/route-profile.md, "Cursor readout"): the
	// layers of the segment there in amount steps (cloudReadingAt, against
	// the ground under the track), the one at `altFt` strong, and where and
	// when its column was read (routeCloudProvenance, render-time). Null
	// while the curtain is (the layer off, no forecast held); empty `lines`
	// where it holds no forecast at that distance, each surface then showing
	// its own placeholder. (The line shape is the readout's and the menu's,
	// spelt out: a type exported by a component's module script does not
	// resolve for the type-aware lint, while svelte-check still holds the
	// two props to it.)
	interface CloudsHere {
		lines: { text: string; strong: boolean }[];
		forecast: string | null;
		valid: string | null;
	}
	function cloudsAt(distNM: number, altFt: number | null, groundFt: number | null): CloudsHere | null {
		if (!profileCloudCover) {
			return null;
		}
		const reading = cloudReadingAt(profileCloudCover, distNM, altFt, groundFt);
		if (!reading) {
			return { lines: [], forecast: null, valid: null };
		}
		const validMs = profileCloudCover[reading.segIndex]?.validMs ?? null;
		const from = validMs != null ? routeCloudProvenance(activeRoute(), reading.segIndex, validMs) : null;
		return {
			lines:
				reading.lines.length > 0
					? reading.lines.map((l) => ({ text: l.text, strong: l.here }))
					: [{ text: t.route.cloudsNone, strong: false }],
			forecast: from?.forecast ?? null,
			valid: from?.valid ?? null,
		};
	}

	// Corridor obstacles. The dataset lazy-loads when first needed (the
	// NotamDetail idiom); the width is the min-alt corridor, so the chart
	// shows the obstacles that drive the nav log's MSA column.
	// Layer/publisher toggles are display-only map state and deliberately
	// don't apply here.
	$effect(() => {
		if (routeProfileModal.open && profileLayers.obstacles && !dataState.obstaclesLoaded) {
			void ensureObstacles().catch(() => {
				/* surfaced via dataState.obstaclesError */
			});
		}
	});

	// Per-leg MSA for the step-line, the NavLogSheet recipe verbatim (the same
	// min-alt corridor and the same flight-rules margin, so the line, the
	// nav-log column and the obstacle marks agree by construction). The
	// terrain pass is keyed on the waypoints' COORDINATES + the corridor
	// half-width only, so altitude edits, window moves and the VFR/IFR flag
	// never refetch it; abort on supersede; no spinner, the line pops in like
	// the lazily loaded obstacles.
	let profileMsa = $state<(number | null)[]>([]);
	// ONE pass over the minimum-altitude corridor's terrain, whatever the MSA
	// layer is doing: the drawn ground is that corridor's envelope, and the
	// MSA line is a pure fold of the same result, so toggling the layer costs
	// nothing and the line, the ground and the obstacle marks cannot disagree.
	// Held with its geometry (profileCorridor.svelte.ts): a pass still running
	// for a new route or a moved waypoint leaves both out rather than fold the
	// old ground onto the new legs.
	const corridorPass = useCorridorGround(() =>
		routeProfileModal.open && activeRoute().waypoints.length >= 2
			? {
					pts: activeRoute().waypoints.map((w) => ({ lat: w.lat, lon: w.lon })),
					halfWidthNM: routeSettings.minAltCorridorRadiusNM,
				}
			: null,
	);
	const corridor = $derived(corridorPass.ground);
	// True once the MSA fetch has settled (or nothing is pending): the
	// view-restore effect defers its alt-window clamp on it, and the settled
	// refit after an edit waits for it too, because dataCeilingFt is missing
	// the MSA contribution until then.
	const msaSettled = $derived(corridorPass.settled);

	// The corridor's ground for the MSA column needs the obstacles too; the
	// dataset lazy-loads and the fold re-runs when it lands.
	$effect(() => {
		if (routeProfileModal.open && profileLayers.msa && !dataState.obstaclesLoaded) {
			void ensureObstacles().catch(() => {
				/* surfaced via dataState.obstaclesError */
			});
		}
	});
	$effect(() => {
		const ground = corridor;
		const pts = activeRoute().waypoints.map((w) => ({ lat: w.lat, lon: w.lon }));
		profileMsa =
			ground && profileLayers.msa && pts.length >= 2
				? minAltitudesFrom(pts, getObstacles() ?? [], ground, {
						halfWidthNM: routeSettings.minAltCorridorRadiusNM,
						vfr: routeSettings.vfr,
					})
				: [];
	});

	/** The corridor envelope as a drawable series: the highest ground within
	 *  the minimum-altitude corridor at each station. */
	const groundFill = $derived<TerrainSample[] | undefined>(
		corridor && corridor.stations.length > 0
			? corridor.stations.map((st) => ({
					distNM: st.distNM,
					elevFt: st.maxFt,
					minFt: st.minFt,
					maxFt: st.maxFt,
				}))
			: undefined,
	);

	// The overlay deriveds (obstacle marks, NOTAM bands + activation hatch,
	// temporary NOTAM obstacles): the shared createProfileOverlays over this
	// modal's route axis (profileOverlays.svelte.ts; the trace modal passes
	// its trace adapter). Kept OUT of buildRouteProfileDoc on purpose:
	// visibleNotams() moves on every filter keystroke and the minute tick,
	// which must not re-run the heavy airspace walks (the tick-free doc
	// invariant). The crossings strip and the chart's hatch read each
	// zone's state UNGATED, over the raw briefing at the time the flight
	// crosses it (crossings, bandActivations). The chart's NOTAM bands
	// follow the list's view and the NOTAMs toggle (profileNotamBands).
	const overlays = createProfileOverlays({
		enough: () => enough,
		pts: () => activeRoute().waypoints,
		cumNM: () => doc.wpPoints.map((w) => w.distNM),
		bandWaypoints: () => activeRoute().waypoints,
		terrain: () => terrain,
		// RAW, always. Feeding the gated arrays here would make the
		// activation join lose a hidden band, which would drop it from
		// activeBandKeys, which would make isForbiddenCrossing grade it
		// not-forbidden, which would stop the gate rescuing it: a circular,
		// self-confirming failure that silently disables the rescue for
		// exactly the active R / RTBA zones it exists for.
		corridorBands: () => corridorBands,
		placedBands: () => doc.placedBands,
		pathVertices: () => doc.altitudePath.vertices,
		vfr: () => routeSettings.vfr,
		classAt: () => doc.classAt,
		bandless: () => routeOnlyAirspaces(),
		// The strip judges the planned flight, whatever period the map is
		// read at.
		verdictWindow: () => planScope.flight?.briefingWindow() ?? activeEvalWindow(),
		activityUnknown: () => briefingActivityUnknown(routeEndpointsLabel(activeRoute())),
		crossingClock: () => crossingClock(activeRoute()),
	});

	/* Following a link out of the chart into a detail panel. With the map
	 * beside it (a docked profile) both stay up, so nothing moves and no
	 * breadcrumb is needed: seeing the chart and the panel at once is the
	 * whole point of docking. A profile that covers the map still has to get
	 * out of the way, and the panel's "Back to ..." arrow returns from that.
	 * On a PHONE nothing survives: the detail is the pane's third occupant
	 * and takes the dock this chart is sitting in, so the breadcrumb is what
	 * gets the pilot back to it (surfaceSurvivesDetail). */
	function leaveForDetail(): void {
		if (surfaceSurvivesDetail('routeProfile')) {
			return;
		}
		markDetailReturn({
			label: () => t.detail.backToVerticalProfile,
			reopen: openRouteProfile,
		});
		closeRouteProfile();
	}

	// NOTAM band / temporary-obstacle click: linked navigation to the NOTAM
	// panel, and the map centers on the geometry (the panel crosshair's own
	// focusNotam recipe). Centering is a PROFILE-origin behavior: list and
	// panel selections stay highlight-only, the app's convention.
	function onNotamClick(index: number): void {
		navigateToNotam(index);
		const n = notamState.notams[index];
		if (mapState.map && n) {
			focusNotam(mapState.map, n);
		}
		leaveForDetail();
	}

	// DB obstacle mark click: obstacle panel + map centered on it (the
	// selection highlight draws it enlarged even with the layer off).
	function onObstacleClick(id: string): void {
		navigateToObstacle(id);
		const o = obstacleById(id);
		if (o) {
			flyToVisible([o.lat, o.lon]);
		}
		leaveForDetail();
	}

	// Cursor readout (route mode): the planned level, ground elevation and
	// AGL clearance at the inspected distance (the ground of the sample
	// nearest it, an em-dash where that is unread), docked over the plot (the
	// trace profile's readout idiom), and while the cloud curtain is drawn
	// the clouds there, the layer at the pointer's altitude in bold, with
	// when the column was read. Values are locale-invariant tokens (fmtNM /
	// fmtLevelUnit / fmtAlt + ICAO units); labels and notes come from the
	// catalogs. Null while the pointer is off the plot or a leg is dragged
	// (the chart reports null then).
	let inspectNM = $state<number | null>(null);
	let inspectAltFt = $state<number | null>(null);
	const readout = $derived.by(() => {
		if (inspectNM == null || !enough) {
			return null;
		}
		const plannedFt = sampleAltitudePathAt(doc.altitudePath.vertices, inspectNM);
		const ta = routeSettings.semicircular ? effectiveTransitionAltFt() : Infinity;
		const groundFt = terrainFtNear(terrain, inspectNM);
		const clouds = cloudsAt(inspectNM, inspectAltFt, groundFt);
		// i18n-ignore-start: ICAO unit tokens (NM, ft) and the em-dash placeholder
		return {
			distText: `${fmtNM(inspectNM)} NM`,
			levelText: fmtLevelUnit(plannedFt, ta),
			groundText: groundFt != null ? `${fmtAlt(groundFt)} ft` : '—',
			aglText: groundFt != null ? `${fmtAlt(plannedFt - groundFt)} ft` : '—',
			clouds: clouds && {
				lines: clouds.lines.length > 0 ? clouds.lines : [{ text: '—', strong: false }],
				notes: clouds.lines.length > 0 && clouds.valid != null ? [clouds.valid] : [],
			},
		};
		// i18n-ignore-end
	});
	const airspaces = $derived(dataState.airspacesLoaded ? getAirspaces() : null);

	// --- terrain: via the shared per-route cache (state/routeTerrain), so this
	// chart, the nav-log schedule, the flight-dossier print and the map's route
	// filter all use the SAME samples and agree on AGL evaluation by
	// construction. Keyed on coords only, so an altitude edit updates the
	// route line without refetching the ground. ---
	$effect(() => {
		if (!routeProfileModal.open || !enough) {
			return;
		}
		const r = activeRoute();
		ensureRouteTerrain(r.id, r.waypoints);
	});
	// The RAW store value, null included: it is what every other
	// cachedAirspaceSchedule caller passes, and that memo compares terrain by
	// REFERENCE, so a `?? []` here would miss the nav log's entry for as long
	// as the samples are not ready and take its own 1000-sample walk (and a
	// second of the sixteen slots). The walk itself cannot tell the two apart
	// (groundAtSamples returns null for either), so this is purely about
	// sharing the answer.
	const terrainSamples = $derived.by<TerrainSample[] | null>(() => {
		const r = activeRoute();
		return routeTerrainSamples(r.id, r.waypoints);
	});
	const terrain = $derived<TerrainSample[]>(terrainSamples ?? []);
	const terrainLoading = $derived(
		routeTerrain.byRoute[activeRoute().id]?.status === 'loading',
	);
	const terrainError = $derived(
		routeTerrain.byRoute[activeRoute().id]?.status === 'error',
	);

	// The briefing short of the flight, beside the title.
	const briefWarn = $derived(briefingShortTag(briefingVerdictNow(), Date.now()));

	// The one loading / degradation cap beside the title (PlotTitleLine).
	const titleCap = $derived(
		!dataState.airspacesLoaded
			? t.navlog.loadingAirspaces
			: terrainLoading
				? t.route.terrainLoading
				: terrainError
					? t.route.terrainUnavailable
					: profileLayers.obstacles && dataState.obstaclesLoading
						? t.layers.loadingObstacles
						: null,
	);

	// Everything the chart draws (waypoints, bands, altitude path, the default
	// fit ceiling), shared with the flight-dossier print doc so the printed
	// chart is this one.
	const doc = $derived(
		buildRouteProfileDoc({
			waypoints: activeRoute().waypoints,
			cruiseSpeedKt: effectiveCruiseSpeedKt(),
			airspaces,
			// A plain copy: the builder scans the samples once per band, and
			// a read through the store's proxy is tracked (83 ms against 17
			// from Toussus to Nice).
			terrain: $state.snapshot(terrain),
			groundFill,
			airportElevFt: (ident) => airportByIdent(ident)?.elevFt ?? null,
			typeLabels: t.data.airspaceTypes,
			climbGradFtPerNM: effectiveClimbGradFtPerNM(),
			descentGradFtPerNM: effectiveDescentGradFtPerNM(),
			alternate: activeRoute().alternate,
		}),
	);
	const totalNM = $derived(doc.totalNM);
	// Something to draw: two waypoints that are not all at one place. A
	// route of one place (LFPN LFPN) has no distance axis, and the window
	// would wait for a span it never gets.
	const plottable = $derived(enough && totalNM > 0);
	const corridorBands = $derived(doc.corridorBands);
	const fitCeilingFt = $derived(doc.fitCeilingFt);

	// The live along-route position (docs/nav-live-comparison.md item 8):
	// marker + flown dimming through the trace profile's playhead idiom.
	// planOnly suppresses the nearest-point projection of a route not being
	// flown; a non-null currentLegIdx implies airborne, not arrived, and a
	// resolved distNM. Display-only per fix: none of the heavy walks key on
	// the pose (the navLive contract), and this modal's doc / terrain / MSA
	// deriveds never read it.
	const live = $derived(enough ? navLiveActive() : null);
	const livePlayheadNM = $derived(
		live !== null && !live.planOnly && live.log.state.currentLegIdx !== null
			? live.log.state.distNM
			: null,
	);

	// Ownship: the pose's ACTUAL altitude through THE datum chokepoint
	// (poseAltMslFt, the strip's GPS ALT figure), so the chart shows the
	// vertical deviation from the planned line and not just the progress.
	// Same display-only contract as the marker above.
	const liveAltFt = $derived.by(() => {
		if (livePlayheadNM == null) {
			return null;
		}
		const pose = currentPose();
		return pose ? poseAltMslFt(pose) : null;
	});

	// The altitude slider's track top: the 3/4 fit, raised to clear any higher
	// airspace bands (and the MSA and one-engine ceiling step-lines, which can
	// sit above the fit window) so the user can zoom out to them. (Distance
	// track is [0, totalNM].)
	const dataCeilingFt = $derived(
		Math.max(
			fitCeilingFt,
			computeCeilingFt(
				[
					...doc.altitudePath.vertices.map((v) => v.altFt),
					...profileMsa.filter((v): v is number => v != null),
					...(profileOeiCeilingFt ?? []).filter((v): v is number => v != null),
				],
				terrain.flatMap((t) => (t.elevFt == null ? [] : [t.elevFt])),
				// The bands actually drawn: zooming out reaches what is on the
			// chart, and hiding the upper stack is half the point of the
			// filter. (It already followed the NOTAMs toggle this way.)
			[...overlays.shownBands, ...(overlays.profileNotamBands ?? [])],
			),
		),
	);

	// The chart fills its container; two range sliders define the visible window
	// over each axis (zoom + pan, no scrollbars). Each window tracks the full
	// data range until the user drags its slider. The window state machine is
	// the shared createProfileWindow (profileWindow.svelte.ts); this modal's
	// persistence rule rides its hooks: every touch saves into the per-route
	// savedViews Map, and Fit forgets the entry and, with it, a saved window
	// still waiting for the MSA: that restore applies only to an untouched
	// axis, which is exactly what Fit leaves, so it would re-apply the view
	// Fit had just left.
	const win = createProfileWindow({
		totalNM: () => totalNM,
		dataCeilingFt: () => dataCeilingFt,
		fitCeilingFt: () => fitCeilingFt,
		enough: () => enough,
		fmtAltBubble,
		onTouched: saveView,
		onFitForget: () => {
			savedViews.delete(routes.activeId);
			pendingAltView = null;
		},
	});

	// A leg held on the chart (RouteProfile reports the hold, its end
	// included when the chart unmounts under the pointer): no altitude
	// window moves until it is released. Write-only on purpose, so the
	// chart's report cannot subscribe to it.
	let legHeld = $state(false);
	function onLegHold(held: boolean): void {
		legHeld = held;
	}

	/* ---- the phone strip (docs/route-profile.md "Phones: the strip") ----
	 * The distance axis leaves the window model: the chart is drawn at the
	 * px-per-NM floor times the pinch zoom inside a native horizontal
	 * scroller, always the whole plan [0, totalNM]; the altitude axis keeps
	 * the window (its pinch factor, pan and Fit). Off while printing, so
	 * paper keeps the gutters and the fitted width by construction. */
	const compact = $derived(ui.isMobile && !printing);
	const STRIP_ZOOM_MAX = 8;
	let stripZoom = $state(1);
	const stripW = $derived(compact ? stripPlotWidth(totalNM, win.plotW, stripZoom) : 0);
	const stripPxPerNM = $derived(totalNM > 0 ? stripW / totalNM : 0);
	let scrollEl = $state<HTMLDivElement>();

	/* Follow: while armed the strip holds the aircraft mid-box (the map's
	 * follow idiom), the effect re-aiming on every pose, zoom and box
	 * resize. Only a scroll of the pilot's OWN releases it: a scroll event
	 * counts as theirs while a finger is down or during the momentum after
	 * it, or right after a wheel, and never one the follow, the pinch
	 * anchor or a resize clamp produced (those land at the aimed position).
	 * The chip re-arms it; Fit too. */
	let followArmed = $state(true);
	let touching = false;
	let userScrollUntil = 0;
	let aimedLeft = -1;
	function markUserScroll(ms: number): void {
		userScrollUntil = Math.max(userScrollUntil, performance.now() + ms);
	}
	function scrollStripTo(left: number): void {
		if (!scrollEl) {
			return;
		}
		aimedLeft = Math.round(left);
		scrollEl.scrollLeft = aimedLeft;
	}
	$effect(() => {
		if (!compact || !followArmed || livePlayheadNM == null || !scrollEl || stripW <= 0) {
			return;
		}
		scrollStripTo(followScrollLeft(livePlayheadNM * stripPxPerNM, win.plotW, stripW));
	});
	function onStripScroll(): void {
		if (!scrollEl) {
			return;
		}
		const own = touching || performance.now() < userScrollUntil;
		if (own && Math.abs(scrollEl.scrollLeft - aimedLeft) > 1) {
			if (followArmed) {
				followArmed = false;
			}
			saveView();
		}
	}
	/** Pinch on the strip's distance axis: the scale changes about the
	 *  fingers' midpoint (zoomScrollLeft) unless the follow is holding the
	 *  aircraft, which then simply stays mid-box at the new scale. */
	function onStripZoom(anchorNM: number, factor: number): void {
		const next = Math.min(STRIP_ZOOM_MAX, Math.max(1, stripZoom / factor));
		if (next === stripZoom || !scrollEl) {
			return;
		}
		const boxX = anchorNM * stripPxPerNM - scrollEl.scrollLeft;
		const following = followArmed && livePlayheadNM != null;
		stripZoom = next;
		saveView();
		if (following) {
			return; // the follow effect re-aims at the new scale
		}
		const w = stripPlotWidth(totalNM, win.plotW, next);
		void tick().then(() => {
			scrollStripTo(zoomScrollLeft(anchorNM, boxX, w / Math.max(1e-6, totalNM), w, win.plotW));
		});
	}
	function stripZoomHandler(axis: 'dist' | 'alt', anchor: number, factor: number): void {
		if (axis === 'alt') {
			win.applyZoom('alt', anchor, factor);
		} else {
			onStripZoom(anchor, factor);
		}
	}
	/** The chart's pan on the strip: the altitude half goes to the window,
	 *  the distance half (the keyboard's, a two-finger drag's) scrolls. */
	function stripPanHandler(dxNM: number, dyFt: number): void {
		if (dyFt !== 0) {
			win.applyPan(0, dyFt);
		}
		if (dxNM !== 0 && scrollEl) {
			markUserScroll(300);
			// Clamped to the box. A DRAG sends a per-move delta that maps
			// back to its own pixels and never reaches this, but the arrow
			// keys send a tenth of the WINDOW, which in the strip is a tenth
			// of the whole plan: at zoom 8 one press threw the chart two
			// screenfuls, where the same key on desktop moves a tenth of what
			// is on screen.
			const dPx = dxNM * stripPxPerNM;
			// Unclamped until the box has been measured: a cap of 0 would
			// swallow the pan rather than bound it.
			const cap = win.plotW > 0 ? win.plotW * 0.9 : Infinity;
			scrollEl.scrollLeft += Math.abs(dPx) > cap ? Math.sign(dPx) * cap : dPx;
		}
	}
	function fitStrip(): void {
		stripZoom = 1;
		followArmed = true;
		win.fitReset();
		if (livePlayheadNM == null) {
			void tick().then(() => scrollStripTo(0));
		}
	}
	// The saved scroll position, applied once the strip has a width (the
	// box measures after the open); the follow wins while a playhead exists.
	let pendingScrollNM = $state<number | null>(null);
	$effect(() => {
		if (!compact || !scrollEl || !win.ready || stripW <= 0 || pendingScrollNM == null) {
			return;
		}
		const nm = pendingScrollNM;
		pendingScrollNM = null;
		if (livePlayheadNM == null) {
			scrollStripTo(nm * stripPxPerNM);
		}
	});

	// Reframe / restore: on open or on a route switch, restore that route's
	// saved window (re-clamped through zoomWindow's factor-1 path, the
	// altitude through clampAltWindow; dropped when the route length moved
	// > 0.5 NM or the route is gone); untouched axes take the fit, and take
	// it again whenever the route's length or the corridor pass moves, and a
	// touched distance window is re-clamped into the route's new length. All
	// writes are untracked. fitCeilingFt stays untracked HERE: following it
	// after an edit to the levels is the settled refit below, which a leg
	// drag holds. The same hold gates this effect's own altitude writes
	// outside a restore: the corridor pass can settle mid-drag (a leg grabbed
	// right after opening, or after moving a waypoint with the profile
	// docked), and the live fit then carries the half-dragged level, so
	// writing it would rescale under the pointer and pin the leg at 3/4. The
	// release re-runs this and catches up.
	// The alt-window restore waits for msaSettled: its clamp bound
	// dataCeilingFt lacks the async MSA contribution until then, and
	// clamping against the transient ceiling would shrink a saved high
	// window for good. The auto fit stands in meanwhile; a user touch of
	// the alt axis during the wait wins and drops the pending restore.
	let lastViewKey = '';
	let pendingAltView: { floorFt: number; ceilingFt: number } | null = null;
	$effect(() => {
		const open = routeProfileModal.open;
		const rid = routes.activeId;
		const tot = totalNM;
		const msaReady = msaSettled;
		const held = legHeld;
		if (!open) {
			lastViewKey = '';
			pendingAltView = null;
			return;
		}
		const restoring = lastViewKey !== rid;
		lastViewKey = rid;
		untrack(() => {
			if (restoring) {
				pendingAltView = null;
				let saved = savedViews.get(rid);
				if (saved && Math.abs(saved.totalNM - tot) > 0.5) {
					savedViews.delete(rid);
					saved = undefined;
				}
				for (const id of savedViews.keys()) {
					if (!routes.list.some((r) => r.id === id)) {
						savedViews.delete(id);
					}
				}
				win.distTouched = saved?.distTouched ?? false;
				win.altTouched = saved?.altTouched ?? false;
				stripZoom = saved?.stripZoom ?? 1;
				followArmed = true;
				pendingScrollNM = saved?.scrollNM ?? 0;
				if (saved?.distTouched) {
					[win.viewFromNM, win.viewToNM] = zoomWindow(
						saved.fromNM,
						saved.toNM,
						(saved.fromNM + saved.toNM) / 2,
						1,
						0,
						tot,
						win.distMinSpan,
					);
				}
				if (saved?.altTouched) {
					if (msaReady) {
						[win.viewFloorFt, win.viewCeilingFt] = clampAltWindow(
							saved.floorFt,
							saved.ceilingFt,
							dataCeilingFt,
						);
					} else {
						win.altTouched = false;
						pendingAltView = { floorFt: saved.floorFt, ceilingFt: saved.ceilingFt };
					}
				}
			} else if (pendingAltView && msaReady && !held) {
				const p = pendingAltView;
				pendingAltView = null;
				if (!win.altTouched) {
					win.altTouched = true;
					[win.viewFloorFt, win.viewCeilingFt] = clampAltWindow(p.floorFt, p.ceilingFt, dataCeilingFt);
					// Re-save: a dist-slider save during the wait stored the
					// interim altTouched=false, which would drop this window
					// on the next restore.
					saveView();
				}
			}
			if (!win.distTouched) {
				win.viewFromNM = 0;
				win.viewToNM = tot;
			} else if (tot > 0) {
				// The pilot's window, kept inside a route cut shorter under it.
				[win.viewFromNM, win.viewToNM] = clampDistWindow(win.viewFromNM, win.viewToNM, tot, win.distMinSpan);
			}
			if (!win.altTouched && (restoring || !held)) {
				win.viewFloorFt = 0;
				win.viewCeilingFt = fitCeilingFt;
			}
		});
	});

	// After an edit to the planned levels the ALTITUDE window goes where
	// closing and reopening the profile would put it (docs/route-profile.md
	// "Window: zoom, pan, persistence"): an untouched axis takes the fit
	// again, up or down; a touched one keeps the pilot's window, re-clamped
	// into the slider's track. Nothing else moves. What counts as an edit:
	// the levels themselves (any leg, the highest or not) and the fit, which
	// also brings the ground landing late. Never dataCeilingFt, whose
	// filter, MSA and NOTAM rows must not move a pilot's zoom. Settled, held
	// while a leg is held and run at its release, gated like the restore
	// (useSettledRefit; msaSettled is also what guarantees no pendingAltView
	// is left waiting whenever the refit can run).
	const levelsSig = $derived(doc.legAltsFt.join(','));
	useSettledRefit({
		changes: () => [fitCeilingFt, levelsSig],
		held: () => legHeld,
		ready: () => routeProfileModal.open && enough && msaSettled && !printing,
		refit: refitAltWindow,
	});
	/** The reopen rule applied to the live window. A touched axis starts from
	 *  its SAVED window, which is what a reopen clamps, and this never saves
	 *  its own clamp nor flips altTouched, so a track that shrank under the
	 *  pilot's zoom and grew back gives the whole window back. A view saved
	 *  while the track is short keeps the clamp (a reopen's own re-save after
	 *  its MSA wait included, as it always has); the live window and a reopen
	 *  still agree at every step. */
	function refitAltWindow(): void {
		const saved = savedViews.get(routes.activeId);
		const from =
			win.altTouched && saved?.altTouched
				? saved
				: { floorFt: win.viewFloorFt, ceilingFt: win.viewCeilingFt };
		[win.viewFloorFt, win.viewCeilingFt] = reopenAltWindow(
			win.altTouched,
			from.floorFt,
			from.ceilingFt,
			fitCeilingFt,
			dataCeilingFt,
		);
	}

	function saveView(): void {
		savedViews.set(routes.activeId, {
			fromNM: win.viewFromNM,
			toNM: win.viewToNM,
			floorFt: win.viewFloorFt,
			ceilingFt: win.viewCeilingFt,
			distTouched: win.distTouched,
			altTouched: win.altTouched,
			totalNM,
			stripZoom,
			scrollNM: scrollEl && stripPxPerNM > 0 ? scrollEl.scrollLeft / stripPxPerNM : undefined,
		});
	}

	// Altitude bubbles read FL above the TA (the axis gate); the trace modal
	// passes its all-feet sibling instead.
	function fmtAltBubble(v: number): string {
		return fmtLevelUnit(v, routeSettings.semicircular ? effectiveTransitionAltFt() : Infinity);
	}

	// Click a waypoint: open its detail panel (airport / navaid) or centre the map
	// on a free coordinate, then hand over to leaveForDetail.
	function onWaypoint(i: number): void {
		const wp = activeRoute().waypoints[i];
		if (!wp) {
			return;
		}
		if (wp.kind === 'airport' && wp.refId) {
			navigateToAirport(wp.refId.toUpperCase());
			} else if (wp.kind === 'navaid' && wp.refId) {
			navigateToNavaid(wp.refId);
			}
		// Every branch centers: the waypoint sits AT the airport / navaid
		// position (anchored by ident), so no dataset lookup is needed.
		flyToVisible([wp.lat, wp.lon]);
		leaveForDetail();
	}

	// Set one leg's cruise altitude from a chart leg drag. Leg i flies at its
	// from-waypoint's alt (`activeRoute().waypoints[i].alt`), so this moves only that leg;
	// valid for every leg `0..n-2` (the destination, n-1, has no outbound leg).
	// With the semicircular option on, a drag above the leg's applicability
	// floor lands on the cruising levels of the table (below it, or when no
	// level fits, the plain 100 ft rounding stays). The drag is a manual edit
	// (no auto-target arg), exactly like typing a value.
	function onWaypointAlt(i: number, ft: number, exact = false): void {
		const r = activeRoute();
		const n = r.waypoints.length;
		const wp = r.waypoints[i];
		if (!wp || i < 0 || i > n - 2) {
			return;
		}
		// The committed value is contained in the visible altitude window
		// (grid-aligned bounds so a clamped value never rounds past the
		// edge), widened to the leg's own level when that lies outside it
		// (legLevelRange): a drag can never push the cruise line out of view,
		// and a leg already out of it moves only toward it. The top also
		// rides the snap's capFt below, so the semicircular snap lands on the
		// highest compliant level under it. The window is the only cap on
		// purpose: the Class A cap stays a RouteTab badge concern (manual
		// legs are never rewritten). `exact` (the keyboard nudge) keeps the
		// window clamp but skips the snap: a +-100 ft step through the snap
		// would land back on the current level, and precise entry stays raw
		// behind the RouteTab non-compliant cue, like typing.
		const [loFt, hiFt] = legLevelRange(win.viewFloorFt, win.viewCeilingFt, wp.alt);
		const rounded = Math.min(hiFt, Math.max(loFt, Math.round(ft / 100) * 100));
		let target = rounded;
		if (!exact && routeSettings.semicircular) {
			const leg = computeNavLog(r.waypoints, null).legs[i];
			const floorFt = applicabilityFloorFt(
				legMinGroundElevFt(r.id, r.waypoints)[i] ?? null,
				routeSettings.vfr,
			);
			if (leg && leg.legNM > 1e-6 && rounded > floorFt) {
				const track = legMagneticTrackDeg(
					leg.trackTrueDeg,
					r.waypoints[i],
					r.waypoints[i + 1],
					decimalYearFromDate(new Date()),
				);
				target =
					snapToLevel(rounded, track, routeSettings.vfr, { floorFt, capFt: hiFt }, cruisingRegime()) ??
					rounded;
			}
		}
		setWaypointAltitude(wp.id, target);
	}

	// Crossings strip rows: every volume (airspace band or NOTAM band) the
	// drawn planned line penetrates, ordered by first entry. NOTAM bands
	// flow through bandCrossings unchanged (PlacedNotamBand extends
	// PlacedBand); their click resolves back to the NOTAM by key.
	// Over the FULL band set and the UNGATED activation map: a crossing's
	// active / forbidden verdict must not change when a display toggle
	// flips, so the strip keeps listing a volume the airspace filter has
	// decluttered off the chart. The chart declutters; the strip never lies.
	/* Which FIS sector is the contact in force over each stretch, so the
	 * chart can emphasise the one a pilot actually calls. The sectors nest
	 * (a flight is inside its SIV and the FIC underneath at once), so the
	 * band alone would show two frequencies and answer neither.
	 *
	 * Computed only while the FIS row is on, and off the SAME memoised walk
	 * the nav log uses: identical argument tuple, so this is a cache hit
	 * rather than a second 1000-sample pass. resolveScheduleRadios is what
	 * empties a sector that is off watch, so an unmanned sector simply has
	 * no stretch.
	 */
	const contactStretchMap = $derived.by<Map<string, ContactStretchView> | null>(() => {
		if (!profileAirspaceGroups.siv || !airspaces || !enough) {
			return null;
		}
		const schedule = cachedAirspaceSchedule(
			activeRoute().waypoints,
			airspaces,
			effectiveCruiseSpeedKt(),
			routeSettings.defaultAltitudeFt,
			terrainSamples,
		);
		const spans = buildContactSpans(
			resolveScheduleRadios(schedule, airspaces),
			!routeSettings.vfr,
		);
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- derived output, rebuilt whole
		const out = new Map<string, ContactStretchView>();
		for (const st of foldContactStretches(spans, doc.totalNM)) {
			const span = spans.find((sp) => sp.ev.key === st.key);
			if (!span || span.ev.category !== 'siv') {
				continue;
			}
			const line = contactLines(span.ev.radio, 'airspace', zoneLabel(span.ev.type, span.ev.name))[0];
			const entry = out.get(st.key) ?? {
				spans: [],
				line: line ? `${line.label} ${line.freq}` : '',
			};
			entry.spans.push({ fromNM: st.fromNM, toNM: st.toNM });
			out.set(st.key, entry);
		}
		return out.size > 0 ? out : null;
	});

	const crossings = $derived(overlays.crossings);
	function onCrossingClick(key: string): void {
		const nb = (overlays.crossingNotamBands ?? []).find((b) => b.key === key);
		if (nb) {
			onNotamClick(nb.notamIndex); // navigates, centers, then leaveForDetail
		} else {
			onBandClick(key);
		}
	}

	// Airspace band click opens its panel and centers the map on the zone
	// (the panel crosshair's own bbox recipe: zoom-to-fit, z12 cap).
	function onBandClick(key: string): void {
		const box = navigateToBand(key);
		if (mapState.map && box) {
			flyToBoundsVisible(
				mapState.map,
				[
					[box.minLat, box.minLon],
					[box.maxLat, box.maxLon],
				],
				40,
				12,
			);
		}
		leaveForDetail();
	}

	// Right-click menu listing the airspaces AND NOTAM bands under the cursor
	// (spans covering the distance whose altitude band contains the cursor),
	// like the map's context menu. The rows are assembled here; ProfileStackMenu
	// (the extra snippet) renders them above the modal, a row click opens the
	// feature's panel and a row hover highlights that band in the chart.
	let ctxMenu = $state<{
		open: boolean;
		x: number;
		y: number;
		/** Where along the route and at what altitude the menu was asked
		 *  for: its clouds are derived from them, never stored as text. */
		distNM: number;
		altFt: number;
		bands: AirspaceCorridorBand[];
		notams: StackNotamRow[];
		/** Empty result BELOW every charted floor at this distance: the
		 *  pilot's conclusion is Classe G, so the empty row says so. */
		belowCharted: boolean;
		/** Empty result where a band the filter hid contains the point. */
		hiddenHere: boolean;
	}>({
		open: false,
		x: 0,
		y: 0,
		distNM: 0,
		altFt: 0,
		bands: [],
		notams: [],
		belowCharted: false,
		hiddenHere: false,
	});
	let ctxHoverKey = $state<string | null>(null);
	// The menu's clouds, the touch door to what the readout shows on hover:
	// the same reading at the click, with the source of its column and when
	// it was read, re-worded on a locale switch.
	const ctxClouds = $derived.by(() => {
		if (!ctxMenu.open) {
			return null;
		}
		const groundFt = terrainFtNear(terrain, ctxMenu.distNM);
		const clouds = cloudsAt(ctxMenu.distNM, ctxMenu.altFt, groundFt);
		if (!clouds) {
			return null;
		}
		if (clouds.lines.length === 0) {
			// The menu's own unknown glyph, its limits column's.
			return { lines: [{ text: '–', strong: false }], notes: [] };
		}
		return {
			lines: clouds.lines,
			notes: [clouds.forecast, clouds.valid].filter((n): n is string => n != null),
		};
	});

	function onProfileContextMenu(distNM: number, altFt: number, clientX: number, clientY: number): void {
		// Containment at the cursor: each edge of a band resolves against its
		// own end of the ground under the cursor's distance, exactly as the
		// drawn band does, so the menu lists what the chart shows. The empty
		// row reads the UNGATED corridor bands (profileStack.ts).
		const stack = profileStackAt(
			{
				distNM,
				altFt,
				floorGroundFt: terrainFtAt(terrain, distNM, sampleFloorFt),
				ceilGroundFt: terrainFtAt(terrain, distNM, sampleCeilingFt),
			},
			overlays.shownCorridorBands,
			corridorBands,
			overlays.notamBandsRaw,
		);
		ctxMenu = { open: true, x: clientX, y: clientY, distNM, altFt, ...stack };
	}
	function closeCtxMenu(): void {
		ctxMenu.open = false;
		ctxHoverKey = null;
	}
	function onCtxSelect(key: string): void {
		onBandClick(key); // navigates, centers, then leaveForDetail
	}

	// Layers popover: one header icon button; ProfileLayersPopover (the extra
	// snippet) renders the anchored panel + backdrop above the modal box.
	let layersOpen = $state(false);
	let layersBtn = $state<HTMLButtonElement>();

	// Airspaces popover: its twin, its own button. Layers is what the chart
	// draws OVER the airspace bands; this is which bands there are at all,
	// so one list would have mixed two questions (and run to fifteen rows).
	let airspacesOpen = $state(false);
	let airspacesBtn = $state<HTMLButtonElement>();
	// The button wears its emphasis while the ROWS hide something. The
	// toolbar's own level-band chip already says, app-wide and the whole
	// time it is enabled, that a band is in force, so repeating it here
	// would leave this control emphasised for everyone out of the box and
	// say nothing.
	const filtering = $derived(profileAirspaceGroupsRestrict(PROFILE_BAND_FILTER_GROUPS));
	// And a layer switched off, the same emphasis on the Layers button.
	const layersHide = $derived(profileLayersRestrict(layerRows));

	// Closing the modal (any path) dismisses the menu and the popover.
	$effect(() => {
		if (!routeProfileModal.open) {
			ctxMenu.open = false;
			ctxHoverKey = null;
			layersOpen = false;
			airspacesOpen = false;
		}
	});

	// Switching routes (header arrows or keyboard) invalidates the menu, which is
	// anchored to a point on the previous route's profile. Track only
	// routes.activeId: the menu writes also READ the ctxMenu signal, so without
	// untrack this effect would subscribe to ctxMenu and re-run the instant
	// onProfileContextMenu reassigns it to open the menu, closing it on the spot.
	$effect(() => {
		void routes.activeId;
		untrack(() => {
			ctxMenu.open = false;
			ctxHoverKey = null;
		});
	});
</script>

<svelte:window
	onkeydown={(e: KeyboardEvent) => {
		if (routeProfileModal.open && !ctxMenu.open) {
			stepOnArrow(e, stepActiveRoute);
		}
	}}
/>

<!-- The phone pane's actions sheet: what the 36 px head cannot seat. -->
{#snippet stripActions({ close }: { close: () => void })}
	<button
		class="item"
		onclick={() => {
			close();
			fitStrip();
		}}
	>
		<Icon name="maximize" size={16} />
		{t.route.fitTip}
	</button>
	<button
		class="item"
		disabled={printBusy()}
		onclick={() => {
			close();
			requestPackPrint('profiles');
		}}
	>
		<Icon name="printer" size={16} />
		{t.route.printProfiles}
	</button>
{/snippet}

<SurfaceShell
	id="routeProfile"
	onClose={closeRouteProfile}
	onEscape={() => {
		if (layersOpen || airspacesOpen) {
			layersOpen = false;
			airspacesOpen = false;
		} else if (ctxMenu.open) {
			closeCtxMenu();
		} else {
			closeRouteProfile();
		}
	}}
	label={t.route.routeProfileAria}
	boxClass="route-profile-box print-palette"
	pageCss={() => PAGE_CSS}
	printName={() => routePrintStem('profile', activeRoute())}
	onPrint={plottable ? () => requestPackPrint('profiles') : undefined}
	actions={compact && plottable ? stripActions : undefined}
>
	{#snippet header()}
		<!-- The hop to the sibling profile: the workspace swaps them in place
		     (same dock slot), so the window reads as one surface with two
		     views. It LEADS the header, before the title, in BOTH profile
		     windows: the two titles differ in width, and a control that moves
		     under the pointer across the swap breaks the double-toggle (the
		     stable-rows rule). Absent while there is no trace to show, never
		     disabled; Segmented fires on the selected side too, hence the
		     guard. -->
		{#if nav.points.length >= 2}
			<div class="no-print">
				<Segmented
					options={[
						{ value: 'route', label: t.tabs.route },
						{ value: 'trace', label: t.navigation.trace },
					]}
					value="route"
					onSelect={(v) => {
						if (v === 'trace') {
							openNavProfile();
						}
					}}
					ariaLabel={t.navigation.profileSwitchAria}
				/>
			</div>
		{/if}
		<!-- The phone pane's head is 36 px on a 392 px screen: the title
		     yields whenever the switcher or the profile hop shows, and Fit
		     and Print fold into the actions sheet; the layers button alone
		     stays, its popover anchoring on it. Desktop and paper keep all
		     of it. -->
		{#if !compact || (routes.list.length < 2 && nav.points.length < 2)}
			<h2>{t.route.verticalProfile}</h2>
		{/if}
		<RouteSwitcher />
		{#if plottable}
			<div class="controls no-print">
				<button
					class="modal-close"
					class:set={layersHide}
					bind:this={layersBtn}
					title={t.tabs.layers}
					aria-label={t.tabs.layers}
					aria-expanded={layersOpen}
					onclick={() => (layersOpen = !layersOpen)}
				>
					<Icon name="layers" />
				</button>
				<!-- Which airspace bands the chart plots at all: the Garmin
					 navigators' Airspace page (docs/route-profile.md "Airspace
					 filter"). Beside Layers on EVERY form factor, never folded
					 into the actions sheet: SurfaceShell reserves the header for
					 a popover anchored to its own button, which would lose its
					 anchor the moment a bottom sheet closed. The `set` emphasis
					 is the rule the toolbar's level-band chip follows: a
					 decluttered chart says so without being opened. -->
				<button
					class="modal-close"
					class:set={filtering}
					bind:this={airspacesBtn}
					title={t.layers.airspaces}
					aria-label={t.layers.airspaces}
					aria-expanded={airspacesOpen}
					onclick={() => (airspacesOpen = !airspacesOpen)}
				>
					<Icon name="filter" />
				</button>
				{#if !compact}
					<button class="modal-close" title={t.route.fitTip} aria-label={t.route.fitAria} onclick={win.fitReset}>
						<Icon name="maximize" />
					</button>
					<button
						class="modal-close"
						title={t.route.printProfiles}
						aria-label={t.route.printProfiles}
						disabled={printBusy()}
						onclick={() => requestPackPrint('profiles')}
					>
						<Icon name="printer" />
					</button>
				{/if}
			</div>
		{/if}
	{/snippet}

	<div class="body" class:strip={compact} class:flat={!compact && !printing}>
				{#if !enough}
					<p class="muted">{t.route.profileAddWaypoints}</p>
				{:else if !plottable}
					<p class="muted">{t.route.profileOnePlace}</p>
				{:else}
					<PlotTitleLine
						route={activeRoute()}
						{totalNM}
						eteMin={doc.totalEteMin !== null
							? (routeWindEteMin(activeRoute()) ?? doc.totalEteMin)
							: null}
						interactive
						cap={titleCap}
						warn={briefWarn}
					/>

					<!-- Crossings strip: every volume the drawn line penetrates,
					 forbidden first (led by the folded NO-GO pill), then by
					 first entry. Hover highlights the band (modal stays);
					 click navigates like clicking the band itself. On phones
					 the strip is CrossingsStrip's own one-line summary + sheet.
					 On desktop it is the one part that grows without limit
					 (a wrapping row per dock width), so it is the part that
					 yields: it keeps its natural height while there is room
					 and scrolls once the chart is down to its floor, which is
					 what stops a bottom dock full of chips from leaving no
					 profile in the profile. -->
					<div class="cx-scroll" class:chip={compact}>
						<CrossingsStrip
							{crossings}
							judged={crossingJudgement()}
							notes={overlays.crossingNotes}
							interactive
							variant={compact ? 'chip' : 'line'}
							surfaceId="routeProfile"
							onhover={(key: string | null) => (ctxHoverKey = key)}
							onselect={onCrossingClick}
						/>
					</div>

					<div class="plot-stack">
						<div class="plot-row">
							<RangeSlider
								orientation="vertical"
								min={0}
								max={dataCeilingFt}
								low={win.viewFloorFt}
								high={win.viewCeilingFt}
								minSpan={1000}
								step={500}
								snap={50}
								format={win.fmtAltBubble}
								ariaLow={t.route.sliderAltBottomAria}
								ariaHigh={t.route.sliderAltTopAria}
								slim={!printing}
								onChange={win.onAltWindow}
							/>
							<div class="plot-area print-plot-ink" bind:clientWidth={win.plotW} bind:clientHeight={win.plotH}>
								{#if win.ready}
									<!-- The strip's scroller (inert on desktop): its own
									     scroll is the distance pan, so the follow reads it
									     for a release and the touch / wheel marks say
									     whose scroll it was. -->
									<!-- The touch and wheel marks only say whose scroll a scroll event is;
									     the scroller is not a control and the chart inside keeps its own
									     roles. -->
									<!-- svelte-ignore a11y_no_static_element_interactions -->
									<div
										class="plot-scroll"
										class:strip={compact}
										bind:this={scrollEl}
										onscroll={onStripScroll}
										ontouchstart={() => {
											touching = true;
										}}
										ontouchend={() => {
											touching = false;
											markUserScroll(1500);
										}}
										ontouchcancel={() => {
											touching = false;
											markUserScroll(1500);
										}}
										onwheel={() => markUserScroll(400)}
									>
									<RouteProfile
										bands={overlays.shownBands}
										{terrain}
										{groundFill}
										waypoints={doc.wpPoints}
										altitudePath={doc.altitudePath}
										legAltsFt={doc.legAltsFt}
										fromNM={compact ? 0 : win.viewFromNM}
										toNM={compact ? totalNM : win.viewToNM}
										floorFt={win.viewFloorFt}
										ceilingFt={win.viewCeilingFt}
										widthPx={printing ? PRINT_PLOT_W : compact ? stripW : win.plotW}
										heightPx={printing ? PRINT_ROUTE_PLOT_H : win.plotH}
										{printing}
										{compact}
										onWaypointClick={onWaypoint}
										{onBandClick}
										{onWaypointAlt}
										{onLegHold}
										onContextMenu={onProfileContextMenu}
										highlightKey={ctxHoverKey}
										vfr={routeSettings.vfr}
										classAt={doc.classAt}
										transitionAltFt={routeSettings.semicircular
											? effectiveTransitionAltFt()
											: null}
										legWinds={profileLegWinds}
										legWindTips={profileLegWindTips}
										freezingFt={profileFreezingFt}
									msaFt={profileMsa}
										oeiCeilingFt={profileOeiCeilingFt}
										cloudCover={profileCloudCover}
										obstacles={overlays.profileObstacles}
										notamBands={overlays.profileNotamBands}
										notamObstacles={overlays.profileNotamObstacles}
										terrainTint={profileLayers.terrainTint}
										bandActivations={overlays.bandActivations}
								activeBandKeys={overlays.activeBandKeys}
								contactStretches={contactStretchMap}
										playheadNM={livePlayheadNM}
										playheadAltFt={liveAltFt}
										dimFlown={livePlayheadNM != null}
										{onNotamClick}
									{onObstacleClick}
										onInspect={(nm: number | null, altFt: number | null) => {
											inspectNM = nm;
											inspectAltFt = altFt;
										}}
										onZoom={compact ? stripZoomHandler : win.applyZoom}
										onPan={compact ? stripPanHandler : win.applyPan}
										onFit={compact ? fitStrip : win.fitReset}
									/>
									</div>
									{#if compact}
										<ProfileAxisOverlay floorFt={win.viewFloorFt} ceilingFt={win.viewCeilingFt} heightPx={win.plotH}
										transitionAltFt={routeSettings.semicircular ? effectiveTransitionAltFt() : null} />
									{/if}
									{#if compact && !followArmed && livePlayheadNM != null}
										<button
											class="follow-chip no-print"
											onclick={() => {
												followArmed = true;
											}}
										>
											<Icon name="navigation" size={12} />
											{t.navigation.follow}
										</button>
									{/if}
									{#if readout}
										<ProfileReadout
											class="no-print"
											rows={[
												{ label: t.navigation.distance, value: readout.distText },
												{ label: t.route.readoutLevel, value: readout.levelText },
												{ label: t.route.readoutGround, value: readout.groundText },
												{ label: 'AGL', value: readout.aglText },
												...(readout.clouds ? [{ label: t.route.clouds, value: readout.clouds.lines }] : []),
											]}
											notes={readout.clouds?.notes ?? []}
											hint={readout.clouds ? t.route.readoutHintClouds : t.route.readoutHint}
											room={win.plotH - 16}
										/>
									{/if}
								{:else}
									<p class="muted sizing">{t.route.sizing}</p>
								{/if}
							</div>
						</div>
						<div class="plot-hrow">
							<RangeSlider
								orientation="horizontal"
								min={0}
								max={totalNM}
								low={win.viewFromNM}
								high={win.viewToNM}
								minSpan={win.distMinSpan}
								step={win.distStep}
								snap={1}
								format={win.fmtDistBubble}
								ariaLow={t.route.sliderDistStartAria}
								ariaHigh={t.route.sliderDistEndAria}
								slim={!printing}
								onChange={win.onDistWindow}
							/>
						</div>
					</div>
				{/if}
	</div>

	{#snippet extra()}
		{#if layersOpen}
			<ProfileLayersPopover
				rows={layerRows}
				anchorEl={layersBtn}
				onClose={() => (layersOpen = false)}
			/>
		{/if}
		{#if airspacesOpen}
			<ProfileAirspacesPopover
				rows={PROFILE_BAND_FILTER_GROUPS}
				anchorEl={airspacesBtn}
				onClose={() => (airspacesOpen = false)}
			/>
		{/if}
		{#if ctxMenu.open}
			<ProfileStackMenu
				bands={ctxMenu.bands}
				notams={ctxMenu.notams}
				belowCharted={ctxMenu.belowCharted}
				hiddenHere={ctxMenu.hiddenHere}
				clouds={ctxClouds}
				x={ctxMenu.x}
				y={ctxMenu.y}
				onSelectBand={onCtxSelect}
				onSelectNotam={onNotamClick}
				onHoverBand={(key: string | null) => (ctxHoverKey = key)}
				onClose={closeCtxMenu}
			/>
		{/if}
	{/snippet}
</SurfaceShell>

<style>
	:global(.route-profile-box) {
		--modal-width: min(1180px, 96vw);

		height: min(86vh, 760px);
	}

	h2 {
		margin: 0;
		flex: 1;
		font-size: 14px;
		font-weight: 600;
		color: var(--text);
	}

	.controls {
		display: flex;
		align-items: center;
		gap: 6px;
	}

	.body {
		display: flex;
		flex: 1;
		min-height: 0;
		flex-direction: column;
		padding: 12px 16px 16px;

		/* Nothing leaves the surface box. Measured on a phone before this
		   existed: a bottom dock's crossings strip painted 47px past the
		   box, under the tab bar. The print flow resets this to visible. */
		overflow: hidden;
	}

	/* The title line and the crossings strip live in PlotTitleLine /
	   CrossingsStrip (shared with the printed dossier's profile sheet). */

	/* Natural height while there is room, and never more than its share:
	   past that it scrolls, so the chart always keeps the majority of a
	   short surface. On a desktop dock the strip is a row or two and this
	   never binds. */
	.cx-scroll {
		flex: 0 1 auto;

		/* One row always visible: a strip squeezed to nothing is worse than
		   a short one, because a 0px scroller says there is nothing to see. */
		min-height: 44px;
		max-height: 40%;
		overflow-y: auto;
	}

	.plot-stack {
		display: flex;
		flex: 1;

		/* The chart's own floor, which is what makes the strip yield rather
		   than the profile: on a phone's 269px bottom dock, seven crossing
		   chips left the plot 32px tall, which is a colour bar, not a
		   profile. The floor is a share of the surface as well as a figure,
		   so a short dock splits the room instead of starving the strip to
		   an invisible 0px scroller; a pilot who wants both in full drags
		   the dock up or switches the surface to full. */
		min-height: 120px;
		flex-direction: column;
	}

	/* the vertical altitude slider is a direct flex child (30px) left of the plot */
	.plot-row {
		display: flex;
		flex: 1;
		min-height: 0;
	}

	.plot-area {
		position: relative;
		flex: 1;
		min-width: 0;
		min-height: 0;
		overflow: hidden;
		background: var(--surface);
		border: 1px solid var(--border);
		border-radius: var(--radius);
	}

	/* the horizontal distance slider, offset under the plot-area (past the 30px
	 * vertical slider) */
	.plot-hrow {
		padding-left: 30px;
	}

	/* The vertical slider widens to 44px under touch-ui (RangeSlider), so
	   the offset follows: at 30px the distance track sat 14px left of the
	   plot's x-axis origin on every coarse pointer (the mobile audit's
	   finding). */
	:global(:root.touch-ui) .plot-hrow {
		padding-left: 44px;
	}

	/* ---- desktop: flat --------------------------------------------------
	   The dock is the frame (docs/route-profile.md "Desktop: flat"): the
	   chart runs to its edges, with no padding round it and no card round
	   the plot, while the title line and the crossings keep a prose inset.
	   The axes stay in the chart's own gutters, where nothing overlays them
	   and their drag and wheel zones live, and the two sliders take their
	   quiet form (RangeSlider `slim`), the distance track following the
	   thinner altitude rail. Screen only, off the phone's strip, and off
	   while the surface prints (`flat` and `slim` both follow `printing`):
	   a print lays the box out before the paper does, so the paper keeps the
	   layout it has always measured. */
	@media screen {
		.body.flat {
			padding: 0;
		}

		.body.flat > :global(.title-line) {
			margin: 0;
			padding: 10px 12px 8px;
		}

		.body.flat .cx-scroll {
			padding-inline: 12px;
		}

		.body.flat > :global(.muted) {
			padding: 12px;
		}

		.body.flat .plot-area {
			border: 0;
			border-radius: 0;
		}

		:global(:root:not(.touch-ui)) .body.flat .plot-hrow {
			padding-left: 12px;
		}
	}

	/* ---- phones: the strip ----------------------------------------------
	   Keyed off :root.mobile-ui, never a media query (the ui.svelte.ts
	   doctrine), and off the `strip` class the template stamps while the
	   surface is NOT printing, so paper needs no counter-rules: the print
	   re-render drops the class and the desktop rules apply. The sliders
	   go: the strip scrolls sideways at the px-per-NM floor (pinch above
	   it) and the chart's own gestures window the altitude axis. No
	   border, margin or legend row: the chart owns the whole pane, the
	   crossings become an overlay chip at the plot's top right, and the
	   title line yields except while it carries the loading / degradation
	   cap. */
	:global(:root.mobile-ui) .plot-row :global(.rslider),
	:global(:root.mobile-ui) .plot-hrow {
		display: none;
	}

	:global(:root.mobile-ui) .body > :global(.title-line:not(.has-note)) {
		display: none;
	}

	.body.strip {
		position: relative;
		padding: 0;
	}

	.body.strip .plot-stack {
		min-height: 0;
	}

	.body.strip .plot-area {
		border: 0;
		border-radius: 0;
	}

	.cx-scroll.chip {
		position: absolute;
		top: 6px;
		right: 8px;
		z-index: 2;
		min-height: 0;
		max-height: none;
		overflow: visible;
	}

	/* The native horizontal scroller the strip lives in: the SVG is wider
	   than the box, one finger pans it with the browser's own momentum,
	   the scrollbar stays hidden (the profile itself is the position) and
	   the over-scroll never reaches the page or Android's back gesture.
	   Inert on desktop, where the SVG is the box's own size. */
	.plot-scroll.strip {
		height: 100%;
		overflow-x: auto;
		overflow-y: hidden;
		overscroll-behavior-x: contain;
		scrollbar-width: none;
	}

	.plot-scroll.strip::-webkit-scrollbar {
		display: none;
	}

	/* The follow chip: shown while the strip was scrolled off the aircraft
	   (a scroll of the pilot's own releases the follow), one tap re-arms
	   it. Bottom left, the gesture hint's mirror; the 44 px reach rides
	   the outset pseudo-element, the band's action-button idiom. */
	.follow-chip {
		position: absolute;
		bottom: 8px;
		left: 8px;
		z-index: 2;
		display: inline-flex;
		gap: 5px;
		align-items: center;
		min-height: 28px;
		padding: 2px 10px;
		font: inherit;
		font-size: 11px;
		font-weight: 600;
		color: var(--accent);
		cursor: pointer;
		background: color-mix(in srgb, var(--surface) 92%, transparent);
		border: 1px solid var(--accent);
		border-radius: 14px;
		box-shadow: 0 1px 3px rgb(0 0 0 / 20%);
	}

	.follow-chip::after {
		position: absolute;
		inset: -8px;
		content: '';
	}

	.sizing {
		position: absolute;
		inset: 0;
		display: grid;
		place-items: center;
		margin: 0;
		font-size: 13px;
		color: var(--text-muted);
	}

	.muted {
		font-size: 13px;
		color: var(--text-muted);
	}

	/* ---- landscape print: only the chart, fit to the page ---- */
	@media print {
		/* Hide the app's mount point, not just .app inside it: #app keeps its
		   height:100dvh even with .app display:none, which prints as a blank
		   leading page before the (portaled) modal. */
		:global(html.route-profile-print #app) {
			display: none !important;
		}

		:global(html.route-profile-print .modal-backdrop) {
			display: none !important;
		}

		:global(html.route-profile-print .route-profile-box) {
			position: static !important;
			inset: auto !important;
			transform: none !important;
			width: auto;
			height: auto;
			max-width: none;
			max-height: none;
			overflow: visible;
			border: none;
			border-radius: 0;
			box-shadow: none;

			/* The sheet's margin, on the job's zero @page margin
			   (printing.md): a print dialog's Margins control overrides an
			   @page margin and leaves this padding alone. 12mm at a
			   landscape sheet's short edges, which a laser loses more of,
			   and the body adds none (print.ts PRINT_PLOT_W). */
			padding: 10mm 12mm;
			box-decoration-break: clone;

			/* Inks ride the shared .print-palette class on this box
			   (app.css), so the strip and title print the paper inks
			   whatever the session theme; the chart takes its own
			   .print-plot-ink additions below. */
			background: var(--surface);
		}

		:global(html.route-profile-print) .body {
			overflow: visible;
			padding-inline: 0;
		}

		.no-print {
			display: none !important;
		}

		/* the sliders are on-screen controls; drop them from the print */
		.plot-row :global(.rslider),
		.plot-hrow {
			display: none !important;
		}

		/* Phone counter-rules: mobile-ui stays stamped while printing from a
		   phone, and paper neither scrolls nor hides its title. */
		:global(:root.mobile-ui) .body > :global(.title-line:not(.has-note)) {
			display: flex;
		}

		:global(:root.mobile-ui) .cx-scroll {
			overflow: visible;
			max-height: none;
		}

		/* One viewBox, the current view, and the chart is BUILT at the page
		   (PRINT_PLOT_W / PRINT_ROUTE_PLOT_H) rather than stretched from the
		   screen: scaling a screen-sized viewBox up kept its label-fitting,
		   so the printed bands lost their vertical-limit lines and had their
		   names truncated. Nothing here may re-size the SVG. */
		.plot-stack,
		.plot-row {
			display: block;
		}

		/* The SVG's ink palette rides the shared .print-plot-ink class on
		   this element (app.css). */
		.plot-area {
			overflow: visible !important;
			border: none !important;
		}

		.plot-area :global(svg.plot) {
			/* Centred on the sheet; the size is the SVG's own. A pointer
			   parked on the chart prints nothing of its hover: the chart
			   itself drops the dim / highlight and the crosshair while this
			   surface holds the job (RouteProfile's `printing`). */
			display: block;
			margin: 0 auto;
		}
	}
</style>
