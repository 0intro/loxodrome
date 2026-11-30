<script lang="ts">
	import { onDestroy } from 'svelte';
	import { t, fmtDecimal } from '$lib/state/i18n.svelte';
	import {
		DEFAULT_LEVEL_FT,
		animationWindow,
		floorHourMs,
		gridProvenance,
		modelRunMs,
		setShowWindOnMap,
		setWindIsobars,
		setWindIsotherm,
		setWindIsothermC,
		setWindLevel,
		ISOTHERM_CHOICES_C,
		MAX_LEVEL_FT,
		setWindModel,
		windAloft,
		windGrid,
		windRuns,
	} from '$lib/state/windAloft.svelte';
	import {
		releaseWxValidTime,
		setWxValidTime,
		wxModelInUse,
		startWxAnimation,
		stopWxAnimation,
		wxValidTime,
	} from '$lib/state/wxTime.svelte';
	import { ladderTopM, polledRunsAt, WIND_MODELS, windModel, type WindModelId } from '$lib/weather/openMeteo';
	import { drawWindBarb } from '$lib/weather/windBarbs';
	import { display } from '$lib/state/display.svelte';
	import { mapState } from '$lib/state/map.svelte';
	import { notamState } from '$lib/state/notam.svelte';
	import { effectiveTransitionAltFt } from '$lib/state/transitionAlt.svelte';
	import { theme } from '$lib/state/theme.svelte';
	import {
		metarStations,
		refreshStations,
		setShowStationsOnMap,
		stationFeed,
	} from '$lib/state/metarStations.svelte';
	import { STATION_CAT_COLORS, STATION_NO_CAT_COLOR } from '$lib/map/metarLayer';
	import { formatAge } from '$lib/weather/metar';
	import {
		ensureSofiaCharts,
		refreshSofiaCharts,
		setSofiaZone,
		sofiaCharts,
		sofiaChartsEntry,
	} from '$lib/state/sofiaCharts.svelte';
	import {
		refreshSigmets,
		setShowSigmetsOnMap,
		sigmetRings,
		sigmets,
		visibleSigmets,
	} from '$lib/state/sigmets.svelte';
	import { focusSigmet } from '$lib/map/sigmetLayer';
	import { useSigmetHover } from '$lib/components/sigmetHover.svelte';
	import {
		HAZARD_STYLES,
		sigmetLabel,
		type Sigmet,
		type SigmetHazard,
	} from '$lib/weather/sigmet';
	import { revealMap, selectSigmet } from '$lib/state/ui.svelte';
	import {
		INDEX_HOURS,
		OPACITY_MAX_PCT,
		OPACITY_MIN_PCT,
		RADAR_LOOPS,
		radar,
		radarFeed,
		radarOutage,
		refreshRadar,
		setRadarCoverage,
		setRadarLoop,
		setRadarOpacity,
		setRadarProduct,
		setShowRadarOnMap,
		type RadarLoopMin,
	} from '$lib/state/radar.svelte';
	import {
		OPERA_PRODUCTS,
		OPERA_PRODUCT_INFO,
		RADAR_SCALES,
		ageMinutes,
		hhmmZ,
		marshallPalmerDbz,
		marshallPalmerMmH,
		slotHHMM,
		type OperaProduct,
		type RadarWord,
	} from '$lib/weather/opera';
	import {
		SOFIA_CHART_PRODUCTS,
		SOFIA_TEMSI_PAGE,
		SOFIA_WINTEM_PAGE,
		SOFIA_ZONES,
		type SofiaChart,
		type SofiaZone,
	} from '$lib/sofia/charts';
	import { ensureFrontCharts, frontCharts, refreshFrontCharts } from '$lib/state/frontCharts.svelte';
	import {
		DWD_CHARTS_PAGE,
		METEO_FRANCE_FRONTS_PAGE,
		chartUrl,
		frontChartsListed,
	} from '$lib/weather/frontCharts';
	import { frontCauseText, frontChartLabel } from '../flightprep/frontsText';
	import { fmtLevel } from '$lib/route/format';
	import { requestWxPrint, wxPrint } from '$lib/state/wxPrint.svelte';
	import { printBusy } from '$lib/state/printProgress.svelte';
	import { routes } from '$lib/state/route.svelte';
	import FeedStatus from '../FeedStatus.svelte';
	import Icon from '../Icon.svelte';
	import Segmented from '../Segmented.svelte';
	import TimeField from '../TimeField.svelte';

	// Our Météo-France ladder reaches 300 hPa (FL300): the flight levels a
	// turboprop or a wave flight plans at come with it.
	const LEVEL_PRESETS: number[] = [1000, 1500, 2000, 2500, 3000, 4000, 5000, 6500, 8000, 10000, 12000, 15000, 18000, 24000];

	// The briefing print needs a planned flight (the NavLog / FlightPrep
	// "printable" rule: a route with a flyable leg).
	const printableRouteCount = $derived(
		routes.list.filter((r) => r.waypoints.length >= 2).length,
	);

	const modelInUse = $derived(wxModelInUse());
	const modelSpec = $derived(windModel(modelInUse));
	// The presets the model's ladder reaches: FL240 above the 500 hPa that
	// UKMO, ICON, GFS and best match stop at drew every barb faded, clamped
	// to the top level.
	const levelPresets = $derived(LEVEL_PRESETS.filter((ft) => ft * 0.3048 <= ladderTopM(modelSpec)));
	const runMs = $derived(modelRunMs(modelInUse));
	// One of our models names the runs its shown columns used, and while the
	// map shows none of ours, the runs last polled for its members whose grid
	// holds the view's centre, unless Open-Meteo answered them all: a run the
	// figures did not come from is never named. Open-Meteo's own models name
	// their run.
	const ourRuns = $derived.by((): string | null => {
		if (modelSpec.transport !== 'nwp') {
			return null;
		}
		const prov = gridProvenance();
		const runs =
			prov.runs.length > 0
				? prov.runs.map((r) => ({ name: r.name, ms: r.runMs }))
				: prov.viaOpenMeteo
					? []
					: polledRunsAt(modelSpec.runDirs.flat(), windRuns.byDir, mapState.center.lat, mapState.center.lng);
		const text = runs.map((r) => `${r.name} ${fmtUtc(r.ms)}`).join(', ');
		const parts = [text ? t.weather.modelRuns(text) : '', prov.viaOpenMeteo ? t.weather.modelViaOpenMeteo : ''];
		return parts.filter(Boolean).join(', ');
	});

	const levelValue = $derived(
		windAloft.levelFt === 'sfc'
			? 'sfc'
			: levelPresets.includes(windAloft.levelFt)
				? String(windAloft.levelFt)
				: 'custom',
	);
	let customLevel = $state(false);

	function levelLabel(ft: number): string {
		const s = fmtLevel(ft, effectiveTransitionAltFt());
		return s.startsWith('FL') ? s : `${s} ft`;
	}

	function onLevelSelect(e: Event): void {
		const v = (e.currentTarget as HTMLSelectElement).value;
		if (v === 'custom') {
			customLevel = true;
			if (windAloft.levelFt === 'sfc') {
				setWindLevel(DEFAULT_LEVEL_FT);
			}
			return;
		}
		customLevel = false;
		setWindLevel(v === 'sfc' ? 'sfc' : Number(v));
	}

	function onCustomLevel(e: Event): void {
		const n = Number((e.currentTarget as HTMLInputElement).value);
		if (Number.isFinite(n) && n >= 0 && n <= MAX_LEVEL_FT) {
			setWindLevel(Math.round(n));
		}
	}

	// The instant the map is drawn for, and why: the viewing period's own
	// unless the pilot pinned one (state/wxTime.svelte.ts).
	const wx = $derived(wxValidTime());
	const dateStr = $derived(new Date(wx.ms).toISOString().slice(0, 10));
	const timeStr = $derived(new Date(wx.ms).toISOString().slice(11, 16));

	// The two hours worth one tap, as a selector rather than a pair of
	// buttons: which one is in force is a STATE, and the control that sets it
	// should show it. The period's own hour is offered whenever it is not the
	// current hour (under a Now period the two are the same instant, so there
	// is nothing to choose), worded by what the period states, so a flight
	// with no departure time offers its FLIGHT and never a departure nobody
	// gave. An hour typed by hand matches neither and leaves both unpressed,
	// which is what the line underneath then explains.
	// One reading of the clock for the two deriveds below, on the shared minute
	// tick: asking twice lets them straddle an hour boundary and disagree about
	// what "now" is inside one pass.
	const nowHour = $derived.by(() => {
		void notamState.tick;
		return floorHourMs(Date.now());
	});

	const anchorOptions = $derived.by(() => {
		const opts = [{ value: 'now', label: t.weather.now }];
		if (wx.periodSource !== 'now' && wx.briefedMs !== nowHour) {
			opts.push({
				value: 'period',
				label:
					wx.periodSource === 'flight'
						? t.weather.departure
						: wx.periodSource === 'flight-day'
							? t.conditions.flight
							: t.weather.rangeStart,
			});
		}
		return opts;
	});

	// Derived from the VALUE shown, never from a stored bit, so the selector
	// cannot claim one thing while the field shows another: pressing Now under
	// a flight period pins the current hour, and Now is what stays pressed.
	// A clamped period still reads as the period, the shortfall being the
	// forecast's, not the pilot's.
	const anchorValue = $derived.by(() => {
		if (wx.source !== 'pin') {
			return wx.periodSource === 'now' ? 'now' : 'period';
		}
		return wx.ms === nowHour ? 'now' : '';
	});

	const validSource = $derived(
		wx.source === 'pin'
			? t.weather.validPinned
			: wx.source === 'flight'
				? t.weather.validFromFlight
				: wx.source === 'flight-day'
					? t.weather.validFromFlightDay
					: wx.source === 'custom'
						? t.weather.validFromCustom
						: t.weather.validFromNow,
	);

	// Why the map may be answering for another hour, or drawing nothing at all.
	// Advisory ink, not the fetch error's red: the data is not missing, the
	// forecast simply does not go that far.
	const reachNote = $derived(
		wx.clamped
			? t.weather.validClamped(fmtUtc(wx.briefedMs))
			: wx.ms > wx.reachEndMs
				? t.weather.validBeyondReach(fmtUtc(wx.reachEndMs))
				: null,
	);

	function setDateTime(date: string, time: string): void {
		// The inputs are UTC (the filter.svelte.ts convention): the trailing Z
		// is what keeps a browser in any timezone honest.
		const ms = Date.parse(`${date}T${time || '00:00'}:00Z`);
		if (Number.isFinite(ms)) {
			setWxValidTime(ms);
			stopWxAnimation();
		}
	}

	function onAnchor(v: string): void {
		if (v === 'period') {
			releaseWxValidTime();
		} else {
			// The hour in force, not the next one: this is an instant something
			// is READ at. Under a Now period it equals the default, so it hands
			// the field back to the period rather than pinning it.
			setWxValidTime(floorHourMs(Date.now()));
		}
		stopWxAnimation();
	}

	const slider = $derived.by(() => {
		// Anchored on the animation's own frozen instant while it is engaged,
		// else on the hour shown: the span must contain the thumb, and it must
		// NOT follow the scrub (the fetch window is built from it, and its
		// floored hours are the lattice cache namespace). The end stays
		// now-relative, so track the shared minute tick.
		void notamState.tick;
		return animationWindow(modelInUse, windAloft.animAnchorMs ?? wx.ms, Date.now());
	});

	// The hour, not the instant: a stated ETD lands mid-hour and the slider,
	// stepping in hours from its own start, would round the thumb to the NEXT
	// one and show an hour later than the field. The floored hour is also the
	// one actually fetched, the lattice window opening there.
	const sliderValue = $derived(
		Math.min(Math.max(floorHourMs(wx.ms), slider.startMs), slider.endMs),
	);

	function onSlider(e: Event): void {
		startWxAnimation();
		setWxValidTime(Number((e.currentTarget as HTMLInputElement).value));
	}

	function togglePlay(): void {
		if (windAloft.playing) {
			windAloft.playing = false;
			return;
		}
		startWxAnimation();
		windAloft.playing = true;
		if (wx.ms < slider.startMs || wx.ms >= slider.endMs) {
			setWxValidTime(slider.startMs);
		}
	}

	$effect(() => {
		if (!windAloft.playing) {
			return;
		}
		const win = slider;
		const id = setInterval(() => {
			const next = floorHourMs(wxValidTime().ms) + 3600_000;
			setWxValidTime(next > win.endMs ? win.startMs : next);
		}, 700);
		return () => clearInterval(id);
	});

	// The play mode is global state but its tick loop lives in this component:
	// pause on unmount (like the pause button; the frozen anchor keeps the slider
	// position) so leaving the tab can't strand a "playing" animation that no
	// loop advances, silently resuming whenever the tab reopens.
	onDestroy(() => {
		windAloft.playing = false;
	});

	/** "07-04 14:00Z" (compact UTC month-day + hour). */
	function fmtUtc(ms: number): string {
		return `${new Date(ms).toISOString().slice(5, 16).replace('T', ' ')}Z`;
	}

	// Key-only rows (docs/i18n.md rule 2): the four category codes are
	// locale-invariant and render as-is; null is the no-category row, whose
	// label comes from the catalog at render time.
	const STATION_CATS: { code: 'VFR' | 'MVFR' | 'IFR' | 'LIFR' | null; color: string }[] = [
		{ code: 'VFR', color: STATION_CAT_COLORS.VFR },
		{ code: 'MVFR', color: STATION_CAT_COLORS.MVFR },
		{ code: 'IFR', color: STATION_CAT_COLORS.IFR },
		{ code: 'LIFR', color: STATION_CAT_COLORS.LIFR },
		{ code: null, color: STATION_NO_CAT_COLOR },
	];
	const stationCount = $derived(metarStations.showOnMap ? stationFeed().length : 0);
	const stationAge = $derived.by(() => {
		void notamState.tick;
		if (!metarStations.fetchedAtMs) {
			return null;
		}
		return formatAge(Math.round((Date.now() - metarStations.fetchedAtMs) / 60_000), t.weather.metar);
	});

	// The FeedStatus line: one resolved {status, ageText?, error?} record per
	// feed, keeping the branch order the inline markup had (hidden / zoom-in
	// win over a stale error state).
	const stationLine = $derived.by(() => {
		if (!metarStations.showOnMap) {
			return { status: t.weather.stationsHidden };
		}
		if (metarStations.status === 'zoom-in') {
			return { status: t.weather.zoomInStations };
		}
		if (metarStations.status === 'error') {
			return { status: '', error: `${t.weather.fetchFailed} ${metarStations.error}` };
		}
		if (metarStations.status === 'loading') {
			return { status: t.weather.loadingStations };
		}
		return {
			status: t.weather.stationCount(stationCount),
			ageText: stationAge ? t.weather.refreshedAgo(stationAge) : null,
		};
	});

	// DWD front charts (weather/frontCharts.ts): listed while the tab is open
	// and live weather is on; the minute tick re-asks at the cache's quarter
	// of an hour (state/frontCharts.svelte.ts), the ensure subscribing to
	// none of what it writes.
	$effect(() => {
		void notamState.tick;
		if (display.liveWeather) {
			ensureFrontCharts();
		}
	});
	const frontsIndex = $derived(frontCharts.entry?.index ?? null);
	const frontsListed = $derived(frontsIndex ? frontChartsListed(frontsIndex) : []);
	const frontsAge = $derived.by(() => {
		void notamState.tick;
		const at = frontCharts.entry?.fetchedAtMs ?? 0;
		return at > 0 ? formatAge(Math.round((Date.now() - at) / 60_000), t.weather.metar) : null;
	});
	// One line for the feed: what failed of the two halves (each with its
	// cause), else the listing's age.
	const frontsLine = $derived.by(() => {
		if (!display.liveWeather) {
			return { status: t.weather.liveWeatherOff };
		}
		if (frontCharts.entry?.status === 'loading' && !frontsIndex) {
			return { status: t.weather.fronts.loading };
		}
		const errors: string[] = [];
		if (frontsIndex?.analysisFailure) {
			errors.push(t.weather.fronts.analysesUnavailable(frontCauseText(frontsIndex.analysisFailure)));
		}
		if (frontsIndex?.forecastFailure) {
			errors.push(t.weather.fronts.forecastsUnavailable(frontCauseText(frontsIndex.forecastFailure)));
		}
		if (errors.length > 0) {
			return { status: '', error: errors.join(' ') };
		}
		if (frontsIndex && frontsListed.length === 0) {
			return { status: t.weather.fronts.none };
		}
		return { status: frontsAge ? t.weather.fronts.listed(frontsAge) : '' };
	});

	// TEMSI / WINTEM catalog: fetched while the tab shows the section (the
	// component only exists on the active tab) and the zone changes. The
	// minute tick auto-refreshes the catalog at its 5 min TTL, so the
	// tokenized links stay live while the tab sits open.
	$effect(() => {
		void notamState.tick;
		if (display.liveWeather) {
			ensureSofiaCharts(sofiaCharts.zone);
		}
	});
	const sofiaEntry = $derived(sofiaChartsEntry());
	const sofiaAge = $derived.by(() => {
		void notamState.tick;
		const at = sofiaEntry?.fetchedAtMs ?? 0;
		return at > 0 ? formatAge(Math.round((Date.now() - at) / 60_000), t.weather.metar) : null;
	});

	const sofiaLine = $derived.by(() => {
		if (!display.liveWeather) {
			return { status: t.weather.liveWeatherOff };
		}
		if (sofiaEntry?.status === 'loading') {
			return { status: t.weather.loadingCatalog };
		}
		// Each product lands or fails on its own: name the one that failed,
		// with the translated cause and the wire line as the tooltip (a list
		// still showing beside it is the previous refresh's).
		const failed = sofiaEntry ? SOFIA_CHART_PRODUCTS.filter((p) => sofiaEntry.failures[p]) : [];
		if (sofiaEntry && failed.length > 0) {
			const failure = sofiaEntry.failures[failed[0]]!;
			const cause = t.errors.sofiaCause[failure.code];
			return {
				status: '',
				error:
					failed.length === SOFIA_CHART_PRODUCTS.length
						? cause
						: t.weather.catalogProductFailed({ product: failed[0], cause }),
				errorTitle: failure.detail,
			};
		}
		if (sofiaEntry && sofiaEntry.temsi.length === 0 && sofiaEntry.wintem.length === 0) {
			return { status: t.weather.noCharts };
		}
		// The age IS the sentence here (it carries the link-expiry warning);
		// before the first fetch settles the line is just the button.
		return { status: sofiaAge ? t.weather.catalogFetched(sofiaAge) : '' };
	});

	// Called from the template, so the t.* read is tracked (product / zone /
	// level are data passthrough; only the "valid" word translates).
	function chartLabel(c: SofiaChart): string {
		return t.weather.chartLabel({
			chart: `${c.product} ${c.zone}${c.level ? ` ${c.level}` : ''}`,
			deadline: c.deadline,
		});
	}

	// SIGMET advisories: the list shows whenever the tab is open (the map
	// toggle only gates the polygons), so mark the tab open for the fetch
	// gate while this component exists.
	$effect(() => {
		sigmets.tabOpen = true;
		return () => {
			sigmets.tabOpen = false;
		};
	});
	const SIGMET_LEGEND: SigmetHazard[] = ['TS', 'TURB', 'ICE', 'MTW', 'VA', 'TC'];
	const sigmetList = $derived(
		display.liveWeather ? [...visibleSigmets()].sort((a, b) => a.validFromMs - b.validFromMs) : [],
	);
	const sigmetHover = useSigmetHover(() => sigmetList);
	const sigmetAge = $derived.by(() => {
		void notamState.tick;
		const at = sigmets.fetchedAtMs;
		return at > 0 ? formatAge(Math.round((Date.now() - at) / 60_000), t.weather.metar) : null;
	});

	const sigmetLine = $derived.by(() => {
		if (!display.liveWeather) {
			return { status: t.weather.liveWeatherOff };
		}
		if (sigmets.status === 'error') {
			return {
				status: '',
				error: `${t.weather.sigmetsNotRefreshed[sigmets.failed ?? 'both']} ${sigmets.error}`,
			};
		}
		if (sigmets.status === 'loading') {
			return { status: t.weather.loadingAdvisories };
		}
		if (sigmetList.length === 0) {
			return { status: t.weather.noAdvisories };
		}
		return {
			status: t.weather.advisoriesWorldwide(sigmetList.length),
			ageText: sigmetAge ? t.weather.refreshedAgo(sigmetAge) : null,
		};
	});

	function sigmetUntil(s: Sigmet): string {
		const d = new Date(s.validToMs);
		const hh = String(d.getUTCHours()).padStart(2, '0');
		const mm = String(d.getUTCMinutes()).padStart(2, '0');
		return t.weather.sigmetUntil(`${hh}:${mm}`);
	}

	function onSigmetRow(s: Sigmet): void {
		selectSigmet(s.id);
		sigmetHover.set(null);
		if (mapState.map) {
			focusSigmet(mapState.map, { sigmet: s, rings: sigmetRings(s) });
		}
		// The phone page steps aside for the advisory's own sheet and the
		// map under it (NotamsTab's rule).
		revealMap();
	}

	// Precipitation radar: the loop and product pickers' labels are
	// invariant tokens read off the catalog per locale; the legend rows come
	// off the product's scale (the one table the canvas paints from) with
	// the Marshall-Palmer equivalent in the other unit under each bound, and
	// the four words summarise the ICAO levels.
	const loopOptions = $derived(
		RADAR_LOOPS.map((m) => ({ value: String(m), label: t.weather.radar.loopLabels[m] })),
	);
	const productOptions = $derived(
		OPERA_PRODUCTS.map((p) => ({ value: p, label: t.weather.radar.productLabels[p] })),
	);
	const radarScale = $derived(RADAR_SCALES[radar.product]);
	/** A rain rate in the locale: whole above 10, one decimal above 1, else two. */
	function fmtMmH(v: number): string {
		return fmtDecimal(v, v >= 10 ? 0 : v >= 1 ? 1 : 2);
	}
	/** A scale bound: whole numbers as they are, 0.4 in the locale. */
	function fmtBound(v: number): string {
		return Number.isInteger(v) ? String(v) : fmtDecimal(v, 1);
	}
	/** The chip tooltip: the bound and its Marshall-Palmer twin. */
	function chipTitle(min: number): string {
		return radarScale.unit === 'dBZ'
			? `${min} dBZ, ${fmtMmH(marshallPalmerMmH(min))} mm/h`
			: `${fmtBound(min)} mm/h, ${Math.round(marshallPalmerDbz(min))} dBZ`;
	}
	// Called from the template (tracked t.* reads): "Light 15 - 30, moderate
	// 30 - 40, heavy 40 - 50, extreme 50+ dBZ." (or the mm/h bounds).
	function radarWordLine(): string {
		const scale = radarScale;
		const order: RadarWord[] = ['light', 'moderate', 'heavy', 'extreme'];
		const parts = order.map((w) => {
			const steps = scale.steps.filter((s) => s.word === w);
			const lo = steps[0].min;
			const next = scale.steps.find((s) => s.min > steps[steps.length - 1].min);
			const word = t.weather.radar.words[w];
			return next ? `${word} ${fmtBound(lo)} - ${fmtBound(next.min)}` : `${word} ${fmtBound(lo)}+`;
		});
		const line = `${parts.join(', ')} ${scale.unit}.`;
		return line.charAt(0).toLocaleUpperCase() + line.slice(1);
	}
	const radarFeedLine = $derived.by(() => {
		if (!display.liveWeather) {
			return { status: t.weather.liveWeatherOff };
		}
		if (!radar.showOnMap) {
			return { status: t.weather.radar.hidden };
		}
		if (radar.status === 'error' && radar.error) {
			return { status: '', error: radar.error() };
		}
		if (radar.status === 'outside') {
			return { status: t.weather.radar.outside };
		}
		const feed = radarFeed();
		if (!feed) {
			return radarOutage() === 'empty'
				? { status: '', error: t.weather.radar.noFrames(INDEX_HOURS) }
				: { status: t.weather.radar.loading };
		}
		if (feed.staleness === 'expired') {
			return {
				status: '',
				error: t.weather.radar.expired({
					time: slotHHMM(feed.newest.t),
					min: OPERA_PRODUCT_INFO[radar.product].staleness.expired,
				}),
			};
		}
		const time = slotHHMM(feed.newest.t);
		const age = formatAge(ageMinutes(feed.ms), t.weather.metar);
		const pub = feed.newest.publishedMs;
		return {
			status:
				pub != null
					? t.weather.radar.newestFrame({ time, published: hhmmZ(pub), age })
					: t.weather.radar.newestFrameNoPub({ time, age }),
			ageText: t.weather.radar.framesHeld({ loaded: radar.loaded, wanted: radar.wanted }),
		};
	});

	function onSigmetRefresh(): void {
		refreshSigmets();
	}

	function onSofiaRefresh(): void {
		refreshSofiaCharts();
		ensureSofiaCharts(sofiaCharts.zone);
	}

	let legendCanvas: HTMLCanvasElement | undefined = $state();
	let legendBox = $state({ w: 0, h: 0 });

	// The canvas fills its group, so the width it has to draw in is whatever
	// the sidebar leaves. Track the box the way MapView keeps Leaflet in sync
	// with its container; the draw effect below lays the samples out to fit.
	$effect(() => {
		const c = legendCanvas;
		if (!c) {
			return;
		}
		const ro = new ResizeObserver(() => {
			legendBox = { w: c.clientWidth, h: c.clientHeight };
		});
		ro.observe(c);
		return () => ro.disconnect();
	});

	$effect(() => {
		// Redraw the legend in the panel's own text colour on theme flips; the
		// t.weather.barb read below re-runs it on locale switches too, so the
		// baked canvas text never goes stale (docs/i18n.md rule 3).
		void theme.value;
		const c = legendCanvas;
		const ctx = c?.getContext('2d');
		const { w, h } = legendBox;
		if (!c || !ctx || w < 8 || h < 8) {
			return;
		}
		const dpr = window.devicePixelRatio || 1;
		c.width = Math.round(w * dpr);
		c.height = Math.round(h * dpr);
		ctx.scale(dpr, dpr);
		ctx.clearRect(0, 0, w, h);
		const ink = getComputedStyle(c).color || '#31414f';
		const samples: [number, string][] = [
			[0, t.weather.barb.calm],
			[5, '5 kt'],
			[10, '10 kt'],
			[25, '25 kt'],
			[50, '50 kt'],
		];
		// The design geometry is a 52px pitch at a 40px staff. Where the panel
		// cannot seat the five samples at that, they share the width out and
		// the staff shrinks with the pitch, so neighbours never collide.
		const pitch = Math.min(52, (w - 4) / samples.length);
		const staff = Math.min(40, pitch - 8);
		samples.forEach(([spd, label], i) => {
			const cx = 2 + pitch * (i + 0.5);
			// The NWS reference-tile pose: staff horizontal (wind from the
			// west), feathers up, station at the right end; drawn at the
			// tiles' own staff-to-stroke scale. Calm centers on its label.
			drawWindBarb(ctx, spd === 0 ? cx : cx + staff / 2, h / 2, 270, spd, staff, {
				stroke: ink,
			});
			// i18n-ignore: CSS font shorthand, not user-visible text
			ctx.font = '10px system-ui, sans-serif';
			ctx.fillStyle = ink;
			ctx.textAlign = 'center';
			ctx.fillText(label, cx, h - 4);
		});
	});
</script>

<div class="tab-panel">
	<div class="tab-head">
		<h2>{t.weather.title}</h2>
		<button
			class="btn"
			onclick={requestWxPrint}
			disabled={!display.liveWeather ||
				printableRouteCount === 0 ||
				printBusy()}
			title={t.weather.printBriefTip}
		>
			<Icon name="printer" size={13} />
			{t.weather.printBrief}
		</button>
	</div>
	{#if wxPrint.note === 'empty'}
		<p class="muted small">{t.weather.printBriefEmpty}</p>
	{/if}

	{#if !display.liveWeather}
		<p class="warn">
			{t.weather.liveWeatherDisabled}
		</p>
	{/if}

	<fieldset class="group">
		<legend>{t.weather.windsAloftLegend}</legend>
		<label class="check">
			<input
				type="checkbox"
				checked={windAloft.showOnMap}
				onchange={(e) => setShowWindOnMap(e.currentTarget.checked)}
			/>
			<span>{t.weather.showWindBarbs}</span>
		</label>
		<div class="check iso-row">
			<input
				id="wind-isotherm-on"
				type="checkbox"
				checked={windAloft.isotherm0}
				onchange={(e) => setWindIsotherm(e.currentTarget.checked)}
			/>
			<label for="wind-isotherm-on">{t.weather.isothermAtLevel}</label>
			<select
				value={String(windAloft.isothermC)}
				disabled={!windAloft.isotherm0}
				onchange={(e) => setWindIsothermC(Number(e.currentTarget.value))}
				aria-label={t.weather.isothermTempAria}
			>
				{#each ISOTHERM_CHOICES_C as c (c)}
					<option value={String(c)}>{c > 0 ? `+${c}` : String(c)} °C</option>
				{/each}
			</select>
		</div>
		<label class="check" title={t.weather.isobarsTip}>
			<input
				type="checkbox"
				checked={windAloft.isobars}
				onchange={(e) => setWindIsobars(e.currentTarget.checked)}
			/>
			<span>{t.weather.isobars}</span>
		</label>
		<!-- A canvas maps to a generic element, which exposes no name, so the
	     legend is its FALLBACK CONTENT: that subtree is what a screen reader
	     reads, and an aria-label here was silently dropped. -->
		<canvas class="legend" bind:this={legendCanvas}>{t.weather.barbLegendAria}</canvas>

		<!-- One select each, so Model and Altitude are rows of this group
		     rather than fieldsets of their own; their notes ride along. -->
		<label class="range-label row">
			<span>{t.weather.model}</span>
			<select value={windAloft.model} onchange={(e) => setWindModel(e.currentTarget.value as 'auto' | WindModelId)}>
				<option value="auto">{t.weather.autoModel}</option>
				{#each WIND_MODELS.filter((m) => m.listed) as m (m.id)}
					<option value={m.id}>{t.weather.windModels[m.id]}</option>
				{/each}
			</select>
		</label>
		<p class="muted small">
			{t.weather.modelLine({ model: t.weather.windModels[modelSpec.id], days: Math.round(modelSpec.horizonH / 24) })}{ourRuns
				? `, ${ourRuns}`
				: ourRuns === null && runMs != null
					? `, ${t.weather.modelRun(fmtUtc(runMs))}`
					: ''}.
			{#if windGrid.status === 'loading'}{t.weather.updating}{/if}
			{#if windGrid.status === 'error'}<span class="warn-inline" role="alert">{t.weather.fetchFailed} {windGrid.error?.()}</span>{/if}
		</p>
		<label class="range-label row">
			<span>{t.weather.level}</span>
			<select value={customLevel ? 'custom' : levelValue} onchange={onLevelSelect}>
				<option value="sfc">{t.weather.surface10m}</option>
				{#each levelPresets as ft (ft)}
					<option value={String(ft)}>{levelLabel(ft)}</option>
				{/each}
				<option value="custom">{t.weather.custom}</option>
			</select>
		</label>
		{#if customLevel || levelValue === 'custom'}
			<label class="range-label row">
				<span>{t.weather.feet}</span>
				<input
					type="number"
					lang="en"
					min="0"
					max="60000"
					step="500"
					value={windAloft.levelFt === 'sfc' ? DEFAULT_LEVEL_FT : windAloft.levelFt}
					onchange={onCustomLevel}
				/>
				<span class="hint">ft AMSL</span>
			</label>
		{/if}
		<p class="muted small">
			{t.weather.altitudesNote}
		</p>
	</fieldset>

	<fieldset class="group">
		<legend>{t.weather.dateTimeLegend}</legend>
		<div class="range">
			<div class="range-label">
				<span>{t.weather.valid}</span>
				<input
					type="date"
					value={dateStr}
					onchange={(e) => setDateTime(e.currentTarget.value, timeStr)}
					aria-label={t.weather.validDateAria}
				/>
				<TimeField
					value={timeStr}
					oncommit={(v: string) => setDateTime(dateStr, v)}
					ariaLabel={t.weather.validTimeAria}
				/>
			</div>
			{#if anchorOptions.length > 1 || wx.source === 'pin'}
				<!-- Its own row, under the fields it sets: the date needs its
				     whole width, and at the 44 px touch floor a selector cannot
				     share a line with two inputs on a phone sheet. Absent while
				     the period IS the current hour and nothing is pinned, there
				     being no other hour to choose. -->
				<div class="range-label anchor-row">
					<Segmented
						options={anchorOptions}
						value={anchorValue}
						onSelect={onAnchor}
						ariaLabel={t.weather.anchorAria}
					/>
				</div>
			{/if}
			<div class="range-label">
				<button
					class="btn play"
					onclick={togglePlay}
					aria-label={windAloft.playing ? t.weather.pauseAnimation : t.weather.playAnimation}
				>
					<Icon name={windAloft.playing ? 'pause' : 'play'} size={14} />
				</button>
				<input
					type="range"
					min={slider.startMs}
					max={slider.endMs}
					step={3600_000}
					value={sliderValue}
					oninput={onSlider}
					aria-label={t.weather.animateAria}
				/>
			</div>
			<p class="muted small slider-time">
				{t.weather.showing(fmtUtc(wx.ms))}
				{validSource}
			</p>
			{#if reachNote}
				<p class="small reach-note">{reachNote}</p>
			{/if}
		</div>
	</fieldset>

	<fieldset class="group">
		<legend>{t.weather.metarStationsLegend}</legend>
		<label class="check">
			<input
				type="checkbox"
				checked={metarStations.showOnMap}
				onchange={(e) => setShowStationsOnMap(e.currentTarget.checked)}
			/>
			<span>{t.weather.showStations}</span>
		</label>
		<p class="cat-legend">
			{#each STATION_CATS as c (c.code ?? 'none')}
				<span class="cat"><span class="cat-dot" style:background={c.color}></span>{c.code ?? t.weather.station.noCategory}</span>
			{/each}
		</p>
		<p class="muted small">
			{t.weather.stationsNote}
		</p>
		<FeedStatus {...stationLine} onRefresh={refreshStations} disabled={!metarStations.showOnMap} />
	</fieldset>

	<fieldset class="group">
		<legend>SIGMET</legend>
		<label class="check">
			<input
				type="checkbox"
				checked={sigmets.showOnMap}
				onchange={(e) => setShowSigmetsOnMap(e.currentTarget.checked)}
			/>
			<span>{t.weather.showSigmets}</span>
		</label>
		<p class="cat-legend">
			{#each SIGMET_LEGEND as h (h)}
				<span class="cat"><span class="cat-dot" style:background={HAZARD_STYLES[h].color}></span>{t.weather.hazards[h]}</span>
			{/each}
		</p>
		{#if sigmetList.length > 0}
			<ul class="sigmet-list">
				{#each sigmetList as s (s.id)}
					<li>
						<button
							class="sigmet-row"
							onpointerenter={() => sigmetHover.set(s)}
							onpointerleave={() => sigmetHover.set(null)}
							onclick={() => onSigmetRow(s)}
						>
							<span class="cat-dot" style:background={HAZARD_STYLES[s.hazard].color}></span>
							<span class="sigmet-text">
								<span class="sigmet-what">{sigmetLabel(s, t.weather.sigmet)}</span>
								<span class="sigmet-where">{s.firName ?? s.fir ?? 'US'}, {sigmetUntil(s)}</span>
							</span>
						</button>
					</li>
				{/each}
			</ul>
		{/if}
		<FeedStatus {...sigmetLine} onRefresh={onSigmetRefresh} disabled={!display.liveWeather} />
		<p class="muted small">
			{t.weather.advisoriesBy}
		</p>
	</fieldset>

	<!-- Nothing of the radar reaches paper (docs/precipitation-radar.md): it is
	     supplementary awareness outside the regulated briefing. The PANE
	     goes with the map, which never prints, but this section's TEXT rides
	     the side panel, which a print with no window claimed still carries:
	     without this the colour scale, the intensity words and the frame's
	     age and publication time went onto a sheet that looks like flight
	     documentation. -->
	<fieldset class="group no-print">
		<legend>{t.weather.radar.legend}</legend>
		<label class="check">
			<input
				type="checkbox"
				checked={radar.showOnMap}
				onchange={(e) => setShowRadarOnMap(e.currentTarget.checked)}
			/>
			<span>{t.weather.radar.showRadar}</span>
		</label>
		<label class="check">
			<input
				type="checkbox"
				checked={radar.coverage}
				onchange={(e) => setRadarCoverage(e.currentTarget.checked)}
			/>
			<span>{t.weather.radar.coverageLimits}</span>
		</label>
		<label class="range-label row">
			<span>{t.weather.radar.opacity}</span>
			<input
				type="range"
				min={OPACITY_MIN_PCT}
				max={OPACITY_MAX_PCT}
				step="5"
				value={radar.opacityPct}
				aria-label={t.weather.radar.opacity}
				oninput={(e) => setRadarOpacity(Number(e.currentTarget.value))}
			/>
			<!-- i18n-ignore: % is locale-invariant -->
			<span class="hint">{radar.opacityPct}%</span>
		</label>
		<div class="range-label row">
			<span>{t.weather.radar.loopLabel}</span>
			<Segmented
				options={loopOptions}
				value={String(radar.loopMin)}
				onSelect={(v) => setRadarLoop(Number(v) as RadarLoopMin)}
				ariaLabel={t.weather.radar.loopAria}
			/>
		</div>
		<!-- The product: reflectivity or rain rate, two composites on two
		     grids at two cadences, the same hue ramp under either legend. -->
		<div class="range-label row">
			<span>{t.weather.radar.productLabel}</span>
			<Segmented
				options={productOptions}
				value={radar.product}
				onSelect={(v) => setRadarProduct(v as OperaProduct)}
				ariaLabel={t.weather.radar.productAria}
			/>
		</div>
		<!-- The legend at 100 %: one chip per scale step, the bound on it
		     and its Marshall-Palmer twin in the tooltip, then the hatch. -->
		<p class="cat-legend radar-legend">
			{#each radarScale.steps as s (s.min)}
				<!-- i18n-ignore: unit tokens, locale-invariant -->
				<span class="cat" title={chipTitle(s.min)}><span class="cat-dot" style:background={s.color}></span>{fmtBound(s.min)}</span>
			{/each}
			<span class="cat"><span class="cat-dot hatch"></span>{t.weather.radar.noCoverage}</span>
		</p>
		<p class="muted small radar-words">{radarWordLine()} {t.weather.radar.scaleUnits[radar.product]}</p>
		<p class="muted small">{t.weather.radar.caveat[radar.product]}</p>
		<FeedStatus {...radarFeedLine} onRefresh={refreshRadar} disabled={!radar.showOnMap || !display.liveWeather} />
		<!-- The producer differs per composite (the frames' own creator_name:
		     CIRRUS by Météo-France, NIMBUS by GeoSphere Austria). -->
		<p class="muted small">{t.weather.radar.credit[radar.product]}</p>
	</fieldset>

	<fieldset class="group">
		<legend>{t.weather.fronts.legend}</legend>
		{#if frontsListed.length > 0}
			<ul class="chart-list">
				{#each frontsListed as c (`${c.kind}|${c.ref}`)}
					<li>
						<a href={chartUrl(c)} target="_blank" rel="noopener noreferrer" title={t.weather.fronts.openTip}>
							<Icon name="map" size={13} />
							<span>{frontChartLabel(c)}</span>
						</a>
					</li>
				{/each}
			</ul>
		{/if}
		{#if frontsIndex && frontsIndex.undated.length > 0}
			<p class="muted small">{t.weather.fronts.undated(frontsIndex.undated.length)}</p>
		{/if}
		<FeedStatus {...frontsLine} onRefresh={refreshFrontCharts} disabled={!display.liveWeather} />
		<p class="muted small">
			{t.weather.fronts.creditPre}
			<a href={DWD_CHARTS_PAGE} target="_blank" rel="noopener noreferrer">{t.weather.fronts.dwdName}</a>, CC BY 4.0.
		</p>
		<p class="muted small">
			{t.weather.fronts.meteoFrancePre}
			<!-- i18n-ignore: service address, invariant -->
			<a href={METEO_FRANCE_FRONTS_PAGE} target="_blank" rel="noopener noreferrer">meteofrance.com/isofronts</a>
			{t.weather.fronts.meteoFranceSource}
		</p>
	</fieldset>

	<fieldset class="group">
		<legend>TEMSI &amp; WINTEM (SOFIA)</legend>
		<label class="range-label">
			<span>{t.weather.zone}</span>
			<select
				value={sofiaCharts.zone}
				onchange={(e) => setSofiaZone(e.currentTarget.value as SofiaZone)}
				aria-label={t.weather.chartZoneAria}
			>
				{#each SOFIA_ZONES as z (z)}
					<option value={z}>{z}</option>
				{/each}
			</select>
		</label>
		{#if sofiaEntry && (sofiaEntry.temsi.length > 0 || sofiaEntry.wintem.length > 0)}
			<ul class="chart-list">
				{#each [...sofiaEntry.temsi, ...sofiaEntry.wintem] as c (c.url)}
					<li>
						<a href={c.url} target="_blank" rel="noopener noreferrer" title={t.weather.downloadPdfTip}>
							<Icon name="download" size={13} />
							<span>{chartLabel(c)}</span>
						</a>
					</li>
				{/each}
			</ul>
		{/if}
		<FeedStatus {...sofiaLine} onRefresh={onSofiaRefresh} disabled={!display.liveWeather} />
		<p class="muted small">
			{t.weather.sofiaCreditPre}
			<a href={SOFIA_TEMSI_PAGE} target="_blank" rel="noopener noreferrer">SOFIA TEMSI</a>
			{t.weather.sofiaCreditAnd}
			<a href={SOFIA_WINTEM_PAGE} target="_blank" rel="noopener noreferrer">SOFIA WINTEM</a>
			(DGAC).
		</p>
	</fieldset>

	<p class="muted small attribution">
		{#if modelSpec.transport === 'nwp'}
			<!-- i18n-ignore-start: producer, service and licence names, invariant -->
			{t.weather.nwpCredit.pre}<a href="https://meteo.data.gouv.fr/" target="_blank" rel="noopener noreferrer"
				>Météo-France</a
			> (Licence Ouverte 2.0){t.weather.nwpCredit.and}<a
				href="https://www.ecmwf.int/en/forecasts/datasets/open-data"
				target="_blank"
				rel="noopener noreferrer">ECMWF</a
			> (CC BY 4.0){t.weather.nwpCredit.or}<a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer"
				>Open-Meteo.com</a
			> (CC BY 4.0) {t.weather.nwpCredit.post}
			<!-- i18n-ignore-end -->
		{:else}
			<a href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">{t.weather.openMeteoCredit}</a
			>, CC BY 4.0.
		{/if}
	</p>
</div>

<style>
	.tab-head {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.tab-head h2 {
		flex: 1;
		min-width: 0;
	}

	.tab-head .btn {
		display: inline-flex;
		align-items: center;
		gap: 5px;
	}

	.iso-row label {
		cursor: pointer;
	}

	.iso-row select {
		margin-left: auto;
		padding: 3px 6px;
		font: inherit;
		font-size: 11px;
		color: var(--text);
		background: var(--surface-2);
		border: 1px solid var(--border);
		border-radius: 4px;
	}

	.iso-row select:disabled {
		opacity: 0.5;
	}

	.cat-legend {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 12px;
		margin: 6px 0 0;
		font-size: 11px;
		color: var(--text-muted);
	}

	.cat {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}

	.cat-dot {
		width: 10px;
		height: 10px;
		border-radius: 50%;
	}

	.sigmet-list {
		max-height: 240px;
		margin: 6px 0 0;
		padding: 0;
		overflow-y: auto;
		list-style: none;
		font-size: 12px;
	}

	.sigmet-row {
		display: flex;
		align-items: center;
		gap: 6px;
		width: 100%;
		padding: 3px 0;
		font: inherit;
		text-align: left;
		color: var(--text);
		background: transparent;
		border: none;
		cursor: pointer;
	}

	.sigmet-row:hover .sigmet-what {
		color: var(--accent);
		text-decoration: underline;
	}

	.sigmet-row:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
	}

	.sigmet-row .cat-dot {
		flex: none;
	}

	/* The hazard over its FIR and validity, the NOTAM list's row shape: the
	   label wraps whole and only the secondary line is cut. */
	.sigmet-text {
		display: flex;
		min-width: 0;
		flex-direction: column;
	}

	.sigmet-what {
		font-weight: 600;
	}

	.sigmet-where {
		overflow: hidden;
		color: var(--text-muted);
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.chart-list {
		margin: 6px 0 0;
		padding: 0;
		list-style: none;
		font-size: 12px;
	}

	.chart-list a {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 3px 0;
		color: var(--text);
		text-decoration: none;
	}

	.chart-list a:hover {
		color: var(--accent);
		text-decoration: underline;
	}

	.range {
		display: flex;
		flex-direction: column;
		gap: 6px;
		margin-top: 6px;
	}

	.range-label {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 12px;
	}

	.range-label > span:first-child {
		flex: 0 0 50px;
		color: var(--text-muted);
	}

	/* The Model / Level rows folded into the winds group: air above each,
	   since they stand alone rather than inside the .range column's gap. */
	.range-label.row {
		margin-top: 6px;
	}

	.range-label input,
	.range-label select {
		flex: 1;
		min-width: 0;
		padding: 5px 7px;
		font: inherit;
		color: var(--text);
		background: var(--surface-2);
		border: 1px solid var(--border);
		border-radius: 4px;
	}

	.range-label input[type='range'] {
		padding: 0;
		border: none;
		background: transparent;
		accent-color: var(--accent);
	}

	.btn.play {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		flex: 0 0 auto;
	}

	.hint {
		flex: 0 0 56px;
		white-space: nowrap;
		font-size: 11px;
		color: var(--text-muted);
	}

	/* The box the legend effect draws into: full width, so the samples follow
	   the sidebar rather than sit at a width a narrow panel cannot seat, up to
	   the 264 px five samples take at their design pitch (5 x 52 + 4), beyond
	   which the bitmap is blank. */
	.legend {
		display: block;
		width: 100%;
		max-inline-size: 264px;
		height: 48px;
		margin-top: 6px;
		color: var(--text);
	}

	/* The bitmap is drawn at the width the box has on SCREEN, where the
	   section is flat (app.css, "A section is FLAT"), and the browser's own
	   print puts that bitmap in the section's card, 22 px narrower (10 px of
	   padding and
	   1 of border each side), squeezed. On screen the box keeps the card's
	   width, so the bitmap fits the card on paper at every sidebar width
	   (no ResizeObserver runs for print). */
	@media screen {
		.legend {
			inline-size: calc(100% - 22px);
		}
	}

	.small {
		font-size: 11px;
	}

	.slider-time {
		margin: 0;
	}

	/* The date takes the width its own value needs, not the whole row: with
	   the anchors moved off this line there is nothing left to stretch for,
	   and a box three times its content reads as a missing field. It shrinks
	   before it truncates, so a narrow sheet still fits. */
	.range-label input[type='date'] {
		flex: 0 1 auto;
	}

	/* Aligned under the fields it sets, past the label gutter. */
	.anchor-row {
		padding-left: 56px;
	}

	/* Why the map answers for another hour, or draws nothing: the nav log's
	   own advisory ink, never the fetch error's red. The forecast is not
	   missing, it simply does not reach that far. */
	.reach-note {
		margin: 0;
		color: var(--workbook-orange);
	}

	.warn-inline {
		color: var(--danger);
	}

	.attribution a {
		color: inherit;
	}

	/* The no-coverage chip: the same hatch the canvas draws. */
	.cat-dot.hatch {
		background: repeating-linear-gradient(135deg, #78909c 0 2px, transparent 2px 6px);
		border: 1px solid var(--border);
	}

	.radar-legend .cat {
		font-variant-numeric: tabular-nums;
	}

	.radar-words {
		margin: 2px 0 0;
	}
</style>
