<script lang="ts">
	import { t } from '$lib/state/i18n.svelte';
	import { onMount } from 'svelte';
	import Icon from './Icon.svelte';
	import ViewConditions from './ViewConditions.svelte';
	import PlanChip from './PlanChip.svelte';
	import LanguageToggle from './LanguageToggle.svelte';
	import ThemeToggle from './ThemeToggle.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import HeadOverlay from './HeadOverlay.svelte';
	import PlanMenuBody from './PlanMenuBody.svelte';
	import PlanSave from './PlanSave.svelte';
	import { planStateText } from './planStateText';
	import ChartsReadiness from './flightprep/ChartsReadiness.svelte';
	import BriefingReadiness from './flightprep/BriefingReadiness.svelte';
	import { ui, toggleSidebar, closeDetail, openPage } from '$lib/state/ui.svelte';
	import { display } from '$lib/state/display.svelte';
	import { fitMap, fitTargetsRoute, toolbarFolded } from '$lib/state/phoneNav.svelte';
	import AccountMenuBody from './AccountMenuBody.svelte';
	import { account, signedIn } from '$lib/state/account.svelte';
	import { accountMenu, freshAccountMenu, openAccountMenu } from '$lib/state/accountMenu.svelte';
	import { openLogin } from '$lib/state/loginModal.svelte';
	import { sync } from '$lib/state/sync.svelte';
	import { activeRoute, routes } from '$lib/state/route.svelte';
	import { newPlan, planDocument, planIdentity } from '$lib/state/planDocument.svelte';
	import { planUnsaved } from '$lib/state/activePlan.svelte';
	import { printBusy } from '$lib/state/printProgress.svelte';
	import { requestPackPrint } from '$lib/state/packPrint.svelte';
	import { registerAppPrinter } from '$lib/ui/surfacePrint.svelte';
	import { navLogModal, toggleNavLog } from '$lib/state/navLogModal.svelte';
	import { routeProfileModal, toggleRouteProfile } from '$lib/state/routeProfileModal.svelte';
	import { flightPrepModal, toggleFlightPrep } from '$lib/state/flightPrepModal.svelte';
	import { flightsModal, toggleFlights } from '$lib/state/flightsModal.svelte';
	import { nav } from '$lib/state/navRecording.svelte';
	import {
		choosePendingAlt,
		confirmPending,
		dismissPending,
		flightAction,
		flightButtonState,
		startFlight,
	} from '$lib/state/flightAction.svelte';
	import { acknowledgeRadarCaution, dismissRadarCaution, radar } from '$lib/state/radar.svelte';
	import { currentFlightStartMs } from '$lib/state/currentFlight';
	import { fmtClockUtc, fmtDurationMs } from '$lib/route/format';
	import { openAbout } from '$lib/state/aboutModal.svelte';
	import {
		offlineManagerAvailable,
		offlineModal,
		toggleOffline,
	} from '$lib/state/offlineModal.svelte';
	import { offlineQueue, queueFigures } from '$lib/state/offlineQueue.svelte';
	import ProgressRing from './ProgressRing.svelte';
	import { openSearchPalette } from '$lib/state/searchPalette.svelte';
	import { mapState } from '$lib/state/map.svelte';
	import { placementOf, workspace } from '$lib/state/workspace.svelte';
	import { visibleNotams } from '$lib/state/notam.svelte';
	import { fitToNotams } from '$lib/map/notamLayer';
	
	const fitCount = $derived(visibleNotams().length);

	/* The account presence (docs/accounts-sync.md, "UI surface"): a QUIET
	 * identity chip, never a sign-in nag. Signed out it is the bare person
	 * icon. Signed in it wears the address's initial, and the dot carries
	 * the attention states the account popup words (a sync refusal, an
	 * expired session). Signed OUT (or expired) a press opens the login
	 * DIALOG, and signed in the account POPUP, whose one action is Sign out
	 * and whose last row opens the account page. */
	const accountAttention = $derived(
		sync.errorCode !== null ? 'error' : account.authExpired ? 'warn' : null,
	);
	const accountLabel = $derived(signedIn() ? (account.email ?? '') : t.account.title);
	// The name a screen reader hears: who is signed in, the address its
	// visible text.
	const accountName = $derived(signedIn() ? t.account.signedInAs(account.email ?? '') : t.account.title);
	const accountDoor = $derived(signedIn() && !account.authExpired);

	/** The chip: the popup under it, its right edge on the chip's, so
	 *  PopupMenu's flip right-aligns it at the bar's end. */
	function openAccountPopup(e: MouseEvent): void {
		if (!accountDoor) {
			openLogin();
			return;
		}
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		openAccountMenu({ x: r.right, y: r.bottom + 4 });
	}

	/** The app menu's identity row: the popup's body as the sheet's second
	 *  level, the plan row's form, or the login dialog. */
	function openAccountLevel(): void {
		if (!accountDoor) {
			closeAppMenu();
			openLogin();
			return;
		}
		freshAccountMenu();
		menuView = 'account';
	}

	// The generated mark, shown alone where the wordmark does not fit. The tile
	// rather than assets/mark.svg: the bare spiral is drawn in the day accent,
	// which is wrong against the night toolbar, while the tile carries its own
	// ground and reads the same in both themes. Built from the Vite base, since
	// a root-relative string in a template is not rewritten at build time.
	const markSrc = `${import.meta.env.BASE_URL}favicon.svg`;

	let isFullscreen = $state(false);
	let moreOpen = $state(false);
	/** The app menu's level: its own rows, the plan menu's body, or the
	 *  account popup's. Every opening starts at the first, and the plan or
	 *  the identity row's press steps in (HeadOverlay's onBack). */
	let menuView = $state<'app' | 'plan' | 'account'>('app');
	const menuTitle = $derived(
		menuView === 'plan' ? t.plan.title : menuView === 'account' ? t.account.title : t.common.appMenu,
	);

	function openAppMenu(): void {
		menuView = 'app';
		moreOpen = true;
	}

	function closeAppMenu(): void {
		moreOpen = false;
	}

	function toggleAppMenu(): void {
		if (moreOpen) {
			closeAppMenu();
		} else {
			openAppMenu();
		}
	}

	function backToApp(): void {
		menuView = 'app';
	}

	/** The plan menu's body as the sheet's second level, which the plan row
	 *  opens. */
	function openPlanLevel(): void {
		menuView = 'plan';
	}

	/** New closes the sheet in the tick of the tap: the replace question it
	 *  may ask then takes over the sheet's history entry (ui/backClose). */
	function newFromMenu(): void {
		closeAppMenu();
		void newPlan();
	}

	const planId = $derived(planIdentity());
	const planStateLine = $derived(planStateText());
	/** A failed Save's words, under the state line where the pill was
	 *  pressed: the answer stands where the press was made, and nothing
	 *  opens over the sheet. */
	const saveError = $derived(
		planDocument.error?.op === 'save' ? t.plan.saveFailed(planDocument.error.detail) : '',
	);
	/** The plan's mark on the logo, the chip's on desktop: the check while a
	 *  save's receipt stands, the amber dot while the plan holds unsaved
	 *  work. The logo's label then names the plan and where it stands. */
	const planMark = $derived(planDocument.receipt != null ? 'saved' : planUnsaved() ? 'unsaved' : null);
	const logoLabel = $derived(
		planMark === null ? t.common.appMenu : t.plan.appMenuLabel({ plan: planId, state: planStateLine }),
	);


	/* Whether the desktop toolbar can seat the four labeled surface
	 * launchers beside everything else. Below it they fold into the one
	 * "Flight" disclosure, so nothing ever overflows the bar. The threshold
	 * is sized against the FRENCH labels (the wider language), and it keeps
	 * the cluster on a 1366-wide laptop, beside the plan chip at its whole
	 * name and the conditions chips whole at every setting that persists,
	 * because the launchers drop their icons under 1600px (80px, the labels
	 * saying the same) and the wordmark yields to the mark under 1100px and
	 * from here to 1500px (the style block below; the measurements are in
	 * docs/workspace-surfaces.md). The plan chip is the bar's first give,
	 * then the conditions chips, which absorb only the transient wider states
	 * (the recording pill, a custom period chip). Phones never see either
	 * form: their launchers are the Plan page's sections (PhonePages.svelte). */
	const TOOLBAR_LAUNCHERS_MEDIA = '(min-width: 1360px)';
	let clusterWide = $state(false);

	onMount(() => {
		const onChange = (): void => {
			isFullscreen = document.fullscreenElement !== null;
		};
		document.addEventListener('fullscreenchange', onChange);
		const mq = window.matchMedia(TOOLBAR_LAUNCHERS_MEDIA);
		const syncWide = (): void => {
			clusterWide = mq.matches;
		};
		syncWide();
		mq.addEventListener('change', syncWide);
		return () => {
			document.removeEventListener('fullscreenchange', onChange);
			mq.removeEventListener('change', syncWide);
		};
	});

	/* A paged surface takes the map's own box (display: none), so the fit
	 * would run against Leaflet's stale cached size. Nothing covers the
	 * toolbar while a page is up, so the fit buttons have to say so
	 * themselves. */
	const mapUsable = $derived(
		mapState.map !== null &&
			!(workspace.overlay !== null && placementOf(workspace.overlay) === 'page'),
	);

	/* The phone's toolbar folds away while a recording runs when the pilot
	 * chose so (Settings > Interface): the band's contact row then carries
	 * Stop and Layers. */
	const folded = $derived(toolbarFolded());
	/* The phone's fit button: the route when one is planned, else the NOTAMs,
	 * and its label names which. */
	const phoneFitDisabled = $derived(!mapUsable || (fitCount === 0 && !fitTargetsRoute()));
	const fitLabel = $derived(fitTargetsRoute() ? t.common.fitRoute : t.common.fitMap);

	function onFit(): void {
		if (mapUsable && mapState.map) {
			fitToNotams(mapState.map, visibleNotams());
		}
	}

	function onFullscreen(): void {
		if (document.fullscreenElement) {
			void document.exitFullscreen();
			return;
		}
		// Collapse the panels so the map fills the screen, then request real
		// fullscreen (silently ignored where the API is unavailable, e.g. iOS).
		ui.sidebarCollapsed = true;
		closeDetail();
		void document.documentElement.requestFullscreen().catch(() => {});
	}

	/* Each overflow action defined once: the desktop button row and the
	 * phone app menu render the same records, so an action edit reaches
	 * both. */
	interface ToolbarAction {
		id: string;
		icon: string;
		label: string;
		aria: string;
		disabled: boolean;
		run: () => void;
		/** True while the surface this action toggles is on screen; the
		 *  button reads as pressed, the way the in-tab launchers do. */
		pressed?: boolean;
		/** Shown as the title while disabled, saying why (the Route tab
		 *  states the same want as visible text). */
		tip?: string | undefined;
	}

	const searchAction: ToolbarAction = $derived({
		id: 'search',
		icon: 'search',
		label: t.search.palette.title,
		aria: t.search.palette.title,
		disabled: false,
		run: openSearchPalette,
	});

	/* The flight dossier's door: the whole paper of the flight, from
	 * anywhere (PackPrintHost). On desktop the printer opens a one-row menu
	 * with the lines saying which charts it would print and how the NOTAM
	 * briefing stands. On a phone the row and those lines ride the app
	 * menu, present once a route can print. */
	const printableRoutes = $derived(routes.list.filter((r) => r.waypoints.length >= 2));
	const dossierAction: ToolbarAction = $derived({
		id: 'dossier',
		icon: 'book',
		label: t.flightprep.printDossier,
		aria: t.flightprep.printDossier,
		disabled: printBusy() || printableRoutes.length === 0,
		tip: printableRoutes.length === 0 ? t.route.twoWaypointsHint : undefined,
		run: () => requestPackPrint('dossier'),
	});
	const showReadiness = $derived(display.liveWeather && printableRoutes.length > 0);

	const fullscreenAction: ToolbarAction = $derived({
		id: 'fullscreen',
		icon: 'maximize',
		label: isFullscreen ? t.common.exitFullScreen : t.common.fullScreen,
		aria: isFullscreen ? t.common.exitFullScreen : t.common.enterFullScreen,
		disabled: false,
		run: onFullscreen,
	});

	const aboutAction: ToolbarAction = $derived({
		id: 'about',
		icon: 'info',
		label: t.common.aboutApp,
		aria: t.common.aboutApp,
		disabled: false,
		run: openAbout,
	});

	/* The offline manager rides the UTILITY set, not the launcher cluster:
	 * that cluster is reserved for the flight tools (the nav log, the route
	 * profile, flight prep, the flights library), and this is a desk task.
	 * One record, two renditions (the desktop overflow row and
	 * the phone app menu), so the percentage reaches both. It shows only
	 * where a download can be made or something is already held. */
	const offlineEntry = $derived(offlineManagerAvailable());

	/* The whole queue's share done, the band's figure, which the ring draws
	 * around the icon, the phone's app menu row and the logo: null with no
	 * size known, the ring then a track alone, as the band's bar. */
	const queueShare = $derived(queueFigures().fraction);
	const queueTone = $derived(offlineQueue.wait === null ? 'accent' : 'muted');
	const offlineLabel = $derived(
		offlineQueue.busy && offlineQueue.wait === null && queueShare !== null
			? `${t.offline.title} ${t.offline.percent(Math.round(queueShare * 100))}`
			: t.offline.title,
	);

	const offlineAction: ToolbarAction = $derived({
		id: 'offline',
		icon: 'download',
		label: offlineLabel,
		// Announce what is SHOWN: a bare title would hide the percentage the
		// button exists to carry while a queue drains.
		aria: offlineLabel,
		disabled: false,
		pressed: offlineModal.open || offlineQueue.busy,
		run: () => toggleOffline(),
	});

	/* The workflow surfaces promoted into the chrome (docs/workspace-surfaces
	 * launcher doctrine: their own button toggles them, so an open surface
	 * reads as pressed and the next press puts it away). ONE record set,
	 * rendered two ways: the wide desktop cluster and the narrow-desktop
	 * Flight disclosure; on a phone the Plan page's sections carry the same
	 * surfaces (PhonePages.svelte) and the app menu the flights row. The route
	 * VERTICAL PROFILE rides with them (SkyDemon keeps its route profile
	 * permanently under the planning map; it is a primary planning surface
	 * here too); only the trace profile (a debrief tool, in the Navigation
	 * tab) and the positional profiles stay where their subject lives. */
	const launcherActions: ToolbarAction[] = $derived([
		{
			id: 'navlog',
			icon: 'navlog',
			label: t.route.navigationLog,
			aria: t.route.navigationLog,
			disabled: activeRoute().waypoints.length < 2,
			tip: t.route.twoWaypointsHint,
			pressed: navLogModal.open,
			run: toggleNavLog,
		},
		{
			id: 'route-profile',
			icon: 'profile',
			label: t.route.verticalProfile,
			aria: t.route.verticalProfile,
			disabled: activeRoute().waypoints.length < 2,
			tip: t.route.twoWaypointsHint,
			pressed: routeProfileModal.open,
			run: toggleRouteProfile,
		},
		{
			id: 'flight-prep',
			icon: 'clipboard-check',
			label: t.route.flightPreparation,
			aria: t.route.flightPreparation,
			disabled: false,
			pressed: flightPrepModal.open,
			run: () => toggleFlightPrep(),
		},
		{
			id: 'flights',
			icon: 'logbook',
			label: t.flights.title,
			aria: t.flights.title,
			disabled: false,
			pressed: flightsModal.open,
			// Arrow on purpose: toggleFlights takes an optional view, and a
			// bare reference handed to onclick would receive the MouseEvent.
			run: () => toggleFlights(),
		},
	]);

	/* The phone app menu's rows (the logo's caret): the library, the flight
	 * dossier's print row, and the two pages the bar has no destination for,
	 * then the utilities. Full screen left the phone (it rides the recording,
	 * docs/mobile-ui-review.md). */
	const settingsAction: ToolbarAction = $derived({
		id: 'settings',
		icon: 'sliders',
		label: t.tabs.settings,
		aria: t.tabs.settings,
		disabled: false,
		run: () => openPage('settings'),
	});
	const flightsAction = $derived(launcherActions.find((a) => a.id === 'flights') ?? launcherActions[launcherActions.length - 1]);
	/* No Layers row: the toolbar's own button opens the same page, and the
	   chrome is the launchers' ONE home, by decision. A second door to one
	   destination is the duplication the redesign took out of the tabs. */
	const phoneMenuActions = $derived([
		flightsAction,
		...(printableRoutes.length > 0 ? [dossierAction] : []),
		settingsAction,
		...(offlineEntry ? [offlineAction] : []),
		aboutAction,
	]);

	/** The narrow-desktop Flight disclosure (HeadOverlay, the route-actions
	 *  menu idiom), anchored on its button's own rect. */
	let flightMenuOpen = $state(false);
	let flightMenuAnchor = $state({ x: 0, y: 0 });

	function openFlightMenu(e: MouseEvent): void {
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		flightMenuAnchor = { x: r.left, y: r.bottom + 4 };
		flightMenuOpen = true;
	}

	/** The printer's one-row menu, anchored on its button whether a click
	 *  or Ctrl/Cmd+P opens it. */
	let printMenuOpen = $state(false);
	let printMenuAnchor = $state({ x: 0, y: 0 });
	let printBtn = $state<HTMLButtonElement | null>(null);

	function openPrintMenu(): void {
		const r = printBtn?.getBoundingClientRect();
		if (r) {
			printMenuAnchor = { x: r.left, y: r.bottom + 4 };
		}
		printMenuOpen = true;
	}

	/* Ctrl/Cmd+P with no window open presses this printer (ui/printKey.ts):
	 * its menu on desktop, on a phone the app menu that carries its row. */
	onMount(() =>
		registerAppPrinter(() => {
			if (ui.isMobile) {
				return printableRoutes.length > 0 ? () => openAppMenu() : null;
			}
			return dossierAction.disabled ? null : openPrintMenu;
		}),
	);

	/* The flight button's elapsed readout: nav.nowMs ticks at 1 Hz exactly
	 * while recording, even parked (the trace-span figure freezes on the
	 * stationary jitter gate); null before the first fix, so no misleading
	 * 0:00 while waiting for GPS. It times the flight being flown, not the
	 * trace, which may hold the flights before it (state/currentFlight). */
	const flightElapsed = $derived.by(() => {
		if (!nav.recording) {
			return null;
		}
		const start = currentFlightStartMs();
		return start != null ? fmtDurationMs(nav.nowMs - start) : null;
	});

	/* What a tap on the flight button does (state/flightAction): its label,
	 * title and aria say it, so a tap that resumes a recording is never a
	 * surprise. */
	const flightBtn = $derived(flightButtonState());
	const flightBtnTitle = $derived(
		flightBtn === 'stop'
			? t.navigation.stopFlight
			: flightBtn === 'resume'
				? t.navigation.resumeFlight
				: t.navigation.start,
	);

	/* The flight gesture's confirms render HERE because the toolbar is
	 * always mounted (the FileOpenHost idiom over state/flightAction);
	 * mapped in a $derived so an open dialog re-words on a locale switch. */
	const flightConfirm = $derived.by(() => {
		const q = flightAction.question;
		switch (flightAction.pending) {
			case 'stop':
				return { message: t.navigation.stopConfirm, label: t.navigation.stop, danger: true, alt: null };
			case 'resume': {
				// Never a landed trace: the decision starts a new flight over one.
				const end = q?.end === 'airborne' || q?.end === 'slow' ? q.end : 'ground';
				const at = q?.lastFixMs != null ? `${fmtClockUtc(q.lastFixMs)}Z` : '';
				return {
					message: t.navigation.resumeAsk[end](at),
					label: t.navigation.resumeFlight,
					danger: false,
					alt: t.navigation.newFlight,
				};
			}
			case 'discard':
				return {
					message: t.navigation.discard[q?.discard ?? 'unsaved'],
					label: t.navigation.discardAction,
					danger: true,
					alt: null,
				};
			// The last two destroy nothing: one offers a settings screen, the
			// other asks for consent, and Play wants a consent dialog worded
			// plainly and not dressed as a system warning.
			case 'battery':
				return {
					message: t.navigation.bgBatteryAsk,
					label: t.navigation.bgBatteryAction,
					danger: false,
					alt: null,
				};
			case 'location':
				return {
					message: t.navigation.locationDisclosure,
					label: t.navigation.locationAgree,
					danger: false,
					alt: null,
				};
			default:
				return null;
		}
	});
</script>

<svelte:window
	onkeydown={(e: KeyboardEvent) => {
		if (e.key === 'Escape' && moreOpen) {
			moreOpen = false;
		}
	}}
/>

{#if !folded}
<header class="toolbar" inert={ui.page !== null || undefined}>
	{#if ui.isMobile}
		<!-- The app menu on the phone: the logo, with a caret, opens the
		     app-level rows (the flight plan, account, flights, settings,
		     offline data, about, language, night), the mock's decision. The
		     sidebar toggle has no sidebar to toggle there. -->
		<button
			class="logo-btn"
			onclick={toggleAppMenu}
			aria-expanded={moreOpen}
			aria-label={logoLabel}
			title={logoLabel}
		>
			<span class="logo-mark">
				<!-- The ring only where the menu it opens offers Offline data. -->
				{#if offlineEntry && offlineQueue.busy}
					<span class="ring-slot"><ProgressRing kind="arc" fraction={queueShare} tone={queueTone} size={32} decorative /></span>
				{/if}
				<!-- i18n-ignore: brand name, invariant in both languages -->
				<img class="brand-mark" src={markSrc} alt="Loxodrome" width="20" height="20" />
				<!-- The plan's mark, over the mark's corner, and past the ring's
				     edge while the ring runs, where the corner would cut the
				     arc. -->
				{#if planMark !== null}
					<span
						class="plan-badge"
						class:ok={planMark === 'saved'}
						class:outside={offlineEntry && offlineQueue.busy}
						aria-hidden="true"
					>
						{#if planMark === 'saved'}<Icon name="check" size={9} />{/if}
					</span>
				{/if}
			</span>
			<Icon name="chevron-down" size={12} />
		</button>
	{:else}
	<button
		class="icon-btn"
		onclick={toggleSidebar}
		title={t.common.toggleSidebar}
		aria-label={t.common.toggleSidebar}
	>
		<Icon name="menu" />
	</button>
	{/if}

	<div class="brand" class:hidden={ui.isMobile}>
		<!-- i18n-ignore-start: brand name, invariant in both languages -->
		<img class="brand-mark" src={markSrc} alt="Loxodrome" width="20" height="20" />
		<span class="brand-name">Loxodrome</span>
		<!-- i18n-ignore-end -->
		<!-- i18n-ignore: release channel, invariant in both languages -->
		<span class="beta-badge" title={t.common.betaTip(__APP_VERSION__)}>BETA</span>
	</div>

	<!-- The flight plan, the document every surface works on: its name and
	     state, and its menu (PlanChip). A phone carries it at the head of the
	     logo's app menu and atop the Plan page instead (phone/PlanLine.svelte). -->
	{#if !ui.isMobile}
		<PlanChip />
	{/if}

	<ViewConditions />

	<div class="spacer"></div>

	{#if ui.isMobile}
		<!-- Search opens the search palette full screen, the one search of
		     every layout (docs/search.md): aerodromes, navaids and the rest.
		     Nearest, the alternate in flight, stays one tap away on the
		     bar's Airports. -->
		<button
			class="icon-btn"
			onclick={openSearchPalette}
			title={t.search.palette.title}
			aria-label={t.search.palette.title}
		>
			<Icon name="search" />
		</button>
		<!-- The flight gesture (docs/nav-live.md "In-flight ergonomics"): one
		     tap starts or resumes the recording and ends on the map; while
		     recording, the same button stops it. Never in the app menu (the
		     mode toggle must not hide behind a menu), and FILLED, so the
		     bar's one mode control cannot be mistaken for the utility icons
		     beside it. -->
		<button
			class="icon-btn flight-btn"
			class:rec={nav.recording}
			onclick={startFlight}
			aria-pressed={nav.recording}
			title={flightBtnTitle}
			aria-label={flightBtnTitle}
		>
			<Icon name={nav.recording ? 'stop' : 'navigation'} />
			{#if nav.recording}<span class="flight-dot" aria-hidden="true"></span>{/if}
		</button>
	{:else if clusterWide}
		<!-- The surface launchers, one click from anywhere; below the
		     TOOLBAR_LAUNCHERS_MEDIA width they fold into the Flight
		     disclosure instead, so the bar never overflows. -->
		{#each launcherActions as a (a.id)}
			<button
				class="btn launcher"
				class:on={a.pressed}
				aria-pressed={a.pressed}
				disabled={a.disabled}
				title={a.disabled && a.tip ? a.tip : a.label}
				onclick={() => a.run()}
			>
				<Icon name={a.icon} size={14} />
				{a.label}
			</button>
		{/each}
	{:else}
		<!-- Disclosure, not a menu (the app menu button's rule): a plain group of
		     buttons without menu keyboard semantics, so no aria-haspopup. -->
		<button class="btn" aria-expanded={flightMenuOpen} onclick={openFlightMenu}>
			{t.common.flightMenu}
			<Icon name="chevron-down" size={14} />
		</button>
	{/if}

	{#if ui.isMobile}
		{#if display.layersControl !== 'map'}
			<button
				class="icon-btn"
				onclick={fitMap}
				disabled={phoneFitDisabled}
				title={fitLabel}
				aria-label={fitLabel}
			>
				<Icon name="crosshair" />
			</button>
			<button
				class="icon-btn"
				onclick={() => openPage('layers')}
				title={t.tabs.layers}
				aria-label={t.tabs.layers}
			>
				<Icon name="layers" />
			</button>
		{/if}
	{:else}
	<button
		class="icon-btn"
		onclick={onFit}
		disabled={fitCount === 0 || !mapUsable}
		title={t.common.fitMap}
		aria-label={t.common.fitMap}
	>
		<Icon name="crosshair" />
	</button>
		{@render actionBtn(searchAction)}
		<button
			class="icon-btn"
			bind:this={printBtn}
			onclick={openPrintMenu}
			disabled={dossierAction.disabled}
			aria-expanded={printMenuOpen}
			title={dossierAction.tip ?? dossierAction.label}
			aria-label={dossierAction.aria}
		>
			<Icon name="printer" />
		</button>
		{@render actionBtn(fullscreenAction)}
		<!-- TRANSIENT on the desktop bar, deliberately: TOOLBAR_LAUNCHERS_MEDIA
		     and the width rules below are sized against the French bar's
		     measured width, so a permanently-present icon would push them. It
		     shows while the queue has something to say, which is also when a
		     pilot wants it, and the phone app menu carries the permanent
		     row. -->
		{#if offlineEntry && offlineQueue.busy}
			<span class="ring-btn">
				<span class="ring-slot">
					<ProgressRing
						kind="arc"
						fraction={queueShare}
						tone={queueTone}
						size={34}
						label={t.offline.title}
						valuetext={offlineLabel}
					/>
				</span>
				{@render actionBtn(offlineAction)}
			</span>
		{/if}
		<LanguageToggle />
		<ThemeToggle />
		{@render actionBtn(aboutAction)}
		<button
			class="icon-btn acct-btn"
			onclick={openAccountPopup}
			title={accountLabel}
			aria-label={accountName}
			aria-expanded={accountMenu.open ? true : accountDoor ? false : undefined}
		>
			{#if signedIn()}
				<span class="acct-initial" aria-hidden="true">
					{(account.email ?? '?').slice(0, 1).toUpperCase()}
				</span>
			{:else}
				<Icon name="user" />
			{/if}
			{#if accountAttention}
				<span class="acct-dot" class:warn={accountAttention === 'warn'} aria-hidden="true"
				></span>
			{/if}
		</button>
		<!-- The flight gesture at the bar's corner (docs/nav-live.md
		     "In-flight ergonomics"): the one filled control, one click to
		     start (or resume a recording stopped in flight, which it then
		     reads) and end on the map; recording, it carries the elapsed
		     time and stops. Both fills are the contrast-pinned .btn pairs
		     (accent-text on accent, surface on danger). -->
		<button
			class="btn flight-btn flight-pill"
			class:primary={!nav.recording}
			class:danger={nav.recording}
			onclick={startFlight}
			aria-pressed={nav.recording}
			title={flightBtnTitle}
			aria-label={flightBtnTitle}
		>
			<Icon name={nav.recording ? 'stop' : 'navigation'} size={15} />
			{nav.recording
				? (flightElapsed ?? t.navigation.recording)
				: flightBtn === 'resume'
					? t.navigation.resume
					: t.navigation.fly}
			{#if nav.recording}<span class="flight-dot" aria-hidden="true"></span>{/if}
		</button>
	{/if}
</header>
{/if}


{#snippet actionBtn(a: ToolbarAction)}
	<button class="icon-btn" onclick={a.run} disabled={a.disabled} title={a.label} aria-label={a.aria}>
		<Icon name={a.icon} />
	</button>
{/snippet}

{#if ui.isMobile}
	<!-- The app menu is the phone's own BOTTOM SHEET, on the shared
	     HeadOverlay chrome: the same presentation, Escape and system Back as
	     every other phone sheet, and with them the swipe down to close
	     (ui/sheet.ts). It hangs off the logo in the mock and reads as a menu
	     there, but a top-left dropdown on a 791 px screen sits at the far
	     end of the thumb's reach, and this menu is opened one-handed in the
	     cockpit. HeadOverlay's own backdrop dismisses on CLICK, which is
	     what keeps the same tap from falling through to the map (measured on
	     the Redmi: it opened EGKK). -->
	<HeadOverlay
		open={moreOpen}
		x={0}
		y={0}
		title={menuTitle}
		minWidthPx={220}
		onClose={closeAppMenu}
		onBack={menuView === 'app' ? undefined : backToApp}
	>
		<!-- Two levels in one sheet (HeadOverlay's onBack): the app's rows,
		     and under them the plan menu's body or the account popup's, which
		     Back and the system Back step up from. The flight plan leads the
		     first, the chip's place on desktop: its row opens the body, its
		     Save pill answers in place, a failure in words under the state
		     line. Then the identity row (the standard account position),
		     whose press opens the account popup's body, the flights library, the
		     flight dossier's print row with its charts and briefing lines,
		     the settings and layers pages, offline data, About, then the two
		     toggles. The surface launchers left this menu: the Plan page
		     carries them. -->
		{#if menuView === 'plan'}
			<PlanMenuBody onDone={closeAppMenu} />
		{:else if menuView === 'account'}
			<AccountMenuBody onDone={closeAppMenu} />
		{:else}
			<div class="plan-row">
				<button class="item more-item plan-open" onclick={openPlanLevel} aria-label={t.plan.chipTitle(planId, planStateLine)}>
					<Icon name="save" size={16} />
					<span class="plan-name" class:muted={planId === ''}>{planId === '' ? t.plan.title : planId}</span>
					<Icon name="chevron-right" size={16} />
				</button>
				<PlanSave errorHere />
			</div>
			<p class="plan-state muted small" aria-hidden="true">{planStateLine}</p>
			{#if saveError !== ''}
				<p class="error small plan-error" role="alert">{saveError}</p>
			{/if}
			<button class="item more-item" onclick={newFromMenu}>
				<Icon name="plus" size={16} />
				<span>{t.plan.newPlan}</span>
			</button>
			<div class="more-sep" aria-hidden="true"></div>
			<button class="item more-item" onclick={openAccountLevel} aria-label={accountName}>
				<Icon name="user" size={16} />
				<span class="acct-more-label">{accountLabel}</span>
				{#if accountAttention}
					<span class="acct-dot in-row" class:warn={accountAttention === 'warn'} aria-hidden="true"
					></span>
				{/if}
				<!-- A second level opens, as the plan row's does. The login
				     dialog is no level. -->
				{#if accountDoor}
					<span class="acct-level"><Icon name="chevron-right" size={16} /></span>
				{/if}
			</button>
			<div class="more-sep" aria-hidden="true"></div>
			{#each phoneMenuActions as a (a.id)}
				<button
					class="item more-item"
					onclick={() => {
						moreOpen = false;
						a.run();
					}}
					disabled={a.disabled}
					aria-label={a.aria}
				>
					{#if a.id === 'offline' && offlineQueue.busy}
						<span class="row-ring">
							<span class="ring-slot"><ProgressRing kind="arc" fraction={queueShare} tone={queueTone} size={26} decorative /></span>
							<Icon name={a.icon} size={14} />
						</span>
					{:else}
						<Icon name={a.icon} size={16} />
					{/if}
					<span>{a.label}</span>
				</button>
				{#if a.id === 'dossier' && showReadiness}
					<ChartsReadiness routes={printableRoutes} />
				{/if}
				{#if a.id === 'dossier'}
					<BriefingReadiness />
				{/if}
			{/each}
			<div class="more-toggles">
				<LanguageToggle />
				<ThemeToggle />
			</div>
		{/if}
	</HeadOverlay>
{/if}

{#if !ui.isMobile}
	<!-- The folded cluster's rows: the same records, the route-actions menu
	     presentation. The open flag carries the render conditions so a
	     breakpoint crossing can never strand a stale popup. -->
	<HeadOverlay
		open={flightMenuOpen && !clusterWide}
		x={flightMenuAnchor.x}
		y={flightMenuAnchor.y}
		title={t.common.flightMenu}
		minWidthPx={220}
		onClose={() => (flightMenuOpen = false)}
	>
		{#each launcherActions as a (a.id)}
			<button
				class="item"
				class:on={a.pressed}
				aria-pressed={a.pressed}
				disabled={a.disabled}
				title={a.disabled && a.tip ? a.tip : a.label}
				onclick={() => {
					flightMenuOpen = false;
					a.run();
				}}
			>
				<Icon name={a.icon} size={14} />
				{a.label}
			</button>
		{/each}
	</HeadOverlay>

	<!-- The printer's menu: the flight dossier, and what it would print of
	     the TEMSI / WINTEM and how the NOTAM briefing stands, said before
	     the click (it mounts with the menu). -->
	<HeadOverlay
		open={printMenuOpen}
		x={printMenuAnchor.x}
		y={printMenuAnchor.y}
		title={t.route.print}
		minWidthPx={240}
		onClose={() => (printMenuOpen = false)}
	>
		<button
			class="item"
			disabled={dossierAction.disabled}
			title={t.flightprep.printDossierTip}
			onclick={() => {
				printMenuOpen = false;
				dossierAction.run();
			}}
		>
			<Icon name="book" size={14} />
			{dossierAction.label}
		</button>
		{#if showReadiness}
			<ChartsReadiness routes={printableRoutes} />
		{/if}
		{#if printableRoutes.length > 0}
			<BriefingReadiness />
		{/if}
	</HeadOverlay>
{/if}

<!-- The radar's in-flight caution is hosted here, beside the flight
     confirms, because the bar is always mounted (this block sits outside
     the folded in-flight form) and because the Fly path raises the caution
     and may then offer the battery settings: the caution first, the
     pending confirm once it is answered, never two dialogs stacked. -->
{#if radar.cautionDue}
	<ConfirmDialog
		mode="acknowledge"
		message={t.weather.radar.caution}
		confirmLabel={t.common.understood}
		onConfirm={acknowledgeRadarCaution}
		onCancel={dismissRadarCaution}
	/>
{:else if flightConfirm}
	<ConfirmDialog
		message={flightConfirm.message}
		confirmLabel={flightConfirm.label}
		danger={flightConfirm.danger}
		altLabel={flightConfirm.alt ?? undefined}
		onAlt={flightConfirm.alt != null ? choosePendingAlt : undefined}
		onConfirm={confirmPending}
		onCancel={dismissPending}
	/>
{/if}

<style>
	/* Safe areas: the bar owns the top screen edge, so it grows by the top
	   inset and pads its row below it; the sides keep their 10px unless the
	   inset is larger (all four vars are 0 off-device). */
	.toolbar {
		display: flex;
		align-items: center;
		gap: 6px;
		height: calc(var(--toolbar-h) + var(--sat));
		flex: 0 0 calc(var(--toolbar-h) + var(--sat));
		padding: var(--sat) max(10px, var(--sar)) 0 max(10px, var(--sal));
		background: var(--surface);
		border-bottom: 1px solid var(--border);
		box-shadow: var(--shadow-1);
		z-index: 600;
	}

	.logo-btn {
		display: inline-flex;
		flex: none;
		gap: 2px;
		align-items: center;
		height: 44px;
		padding: 0 6px 0 4px;
		color: var(--text-muted);
		background: none;
		border: 0;
		border-radius: 8px;
	}

	.logo-btn .brand-mark {
		display: block;
	}

	/* The queue's ring: around the logo's mark and the app menu row's icon,
	   and around the transient download icon on the desktop bar. */
	.logo-mark,
	.ring-btn,
	.row-ring {
		position: relative;
		display: inline-grid;
		place-items: center;
	}

	.row-ring {
		width: 16px;
		height: 16px;
	}

	.ring-slot {
		position: absolute;
		top: 50%;
		left: 50%;
		pointer-events: none;
		transform: translate(-50%, -50%);
	}

	/* The plan's mark on the logo: the amber dot, or the check on the
	   accent, ringed in the bar's surface so it reads apart from the mark.
	   A tap passes through it to the button, as through the ring. */
	.plan-badge {
		position: absolute;
		top: -4px;
		right: -4px;
		z-index: 1;
		width: 9px;
		height: 9px;
		pointer-events: none;
		background: var(--workbook-orange);
		border: 1.5px solid var(--surface);
		border-radius: 999px;
	}

	.plan-badge.outside {
		top: -9px;
		right: -9px;
	}

	.plan-badge.ok {
		top: -6px;
		right: -6px;
		display: grid;
		place-items: center;
		width: 14px;
		height: 14px;
		color: var(--surface);
		background: var(--accent);
	}

	.plan-badge.ok.outside {
		top: -11px;
		right: -11px;
	}

	.brand.hidden {
		display: none;
	}

	/* Under 1600px the labeled launchers drop their icons, the one thing on
	   the bar their labels already say, and where the bar is shortest the
	   wordmark and its badge yield to the mark, the phone's own form: under
	   1100px, and from the cluster's threshold to 1500px. Both give the plan
	   chip room for its name: without them the French bar held the chip at
	   its floor and truncated the conditions chips at their defaults at 1366
	   and 1440. TOOLBAR_LAUNCHERS_MEDIA above holds the measurements. */
	@media (max-width: 1599px) {
		.launcher :global(svg) {
			display: none;
		}
	}

	@media (max-width: 1099px), (min-width: 1360px) and (max-width: 1499px) {
		.brand .brand-name,
		.brand .beta-badge {
			display: none;
		}

		.brand .brand-mark {
			display: block;
		}
	}

	.brand {
		display: flex;
		flex: none;
		white-space: nowrap;
		align-items: baseline;
		gap: 5px;
		margin-left: 2px;
		font-size: 16px;
		letter-spacing: 0.02em;
	}

	.brand-mark {
		display: none;
		flex: none;
		align-self: center;
		border-radius: 3px;
	}

	.brand-name {
		font-weight: 700;
		color: var(--accent);
	}

	.spacer {
		flex: 1;
	}

	/* The bar's fixed furniture never gives up width: the conditions chips are
	   the one shrinkable item, and they truncate with the value in their title.
	   Global because LanguageToggle / ThemeToggle own their own .icon-btn. */
	.toolbar :global(.icon-btn) {
		flex: none;
	}

	/* The labeled buttons (the launcher cluster, the Flight disclosure, the
	   fly pill) hold their width the same way; their labels never wrap. */
	.toolbar .btn {
		flex: none;
		white-space: nowrap;
	}

	/* The flight control: a pulsing dot on the corner while recording, drawn
	   in the label's own ink since both recording fills (.btn.danger on the
	   desktop pill, --danger on the phone circle) label with --surface. */
	.flight-btn {
		position: relative;
	}

	/* The elapsed readout rides inside the pill, so the digits must not
	   make it breathe every second. */
	.flight-pill {
		font-variant-numeric: tabular-nums;
	}

	.flight-dot {
		position: absolute;
		top: 3px;
		right: 3px;
		width: 8px;
		height: 8px;
		background: currentcolor;
		border-radius: 50%;
		animation: pulse 1.4s ease-in-out infinite;
	}

	@keyframes pulse {
		50% {
			opacity: 0.25;
		}
	}

	/* The phone keeps the 44px .icon-btn square (touch-ui pins it) but wears
	   the fill: the FILL is what sets the bar's one mode control apart, so
	   the shape stays the bar's own rounded square (user-decided; a circle
	   was the app's only circular control and read as imported FAB
	   vocabulary). Recording swaps to the danger fill; --surface is the
	   label value that clears AA on it in both themes (the .btn.danger
	   rationale). */
	:global(:root.mobile-ui) .flight-btn {
		background: var(--accent);
		color: var(--accent-text);
	}

	:global(:root.mobile-ui) .flight-btn:hover {
		background: var(--accent-hover);
	}

	:global(:root.mobile-ui) .flight-btn.rec {
		background: var(--danger);
		color: var(--surface);
	}

	:global(:root.mobile-ui) .flight-btn.rec:hover {
		background: var(--danger);
	}

	/* Phones need the width for the conditions chip, and the wordmark stops
	   resolving well below the toolbar's size anyway, so the mark carries the
	   brand alone (docs/brand.md "The wordmark"). */
	:global(:root.mobile-ui) .brand-name {
		display: none;
	}

	:global(:root.mobile-ui) .brand-mark {
		display: block;
	}

	/* The badge belongs to the wordmark, so a phone that drops the wordmark
	   drops it too: that width is the conditions chip's, and the About modal
	   states the beta status on every viewport. */
	:global(:root.mobile-ui) .beta-badge {
		display: none;
	}

	/* The account chip: the initial stands in for the icon when signed in,
	   and the dot flags what the account popup words (danger for a sync
	   refusal, amber for an expired session). Positioned against the
	   button, the flight-dot idiom. */
	.acct-btn {
		position: relative;
	}

	.acct-initial {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 20px;
		height: 20px;
		font-size: var(--fs-xs);
		font-weight: 600;
		color: var(--surface);
		background: var(--accent);
		border-radius: 50%;
	}

	.acct-dot {
		position: absolute;
		top: 5px;
		right: 5px;
		width: 8px;
		height: 8px;
		background: var(--danger);
		border: 1px solid var(--surface);
		border-radius: 50%;
	}

	.acct-dot.warn {
		background: var(--workbook-orange);
	}

	.acct-dot.in-row {
		position: static;
		flex: none;
		margin-left: auto;
		border: none;
	}

	.acct-more-label {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.acct-level {
		display: inline-flex;
		margin-inline-start: auto;
	}

	/* The flight plan's row: its name gives way first, the Save pill beside
	   it, the state line under the name. */
	.plan-row {
		display: flex;
		gap: 8px;
		align-items: center;
	}

	.plan-row .plan-open {
		flex: 1 1 auto;
		width: auto;
		min-width: 0;
	}

	.plan-name {
		flex: 1 1 auto;
		min-width: 0;
		overflow: hidden;
		font-weight: 600;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.plan-name.muted {
		font-weight: 400;
		color: var(--text-muted);
	}

	.plan-state {
		margin: -6px 0 4px;
		padding: 0 10px 0 36px;
	}

	/* The shared error notice (app.css), set under the name like the state
	   line. */
	.plan-error {
		margin: 0 10px 6px 36px;
	}

	/* The phone app menu's rows, in its bottom sheet (HeadOverlay). */
	.more-item {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		min-height: 44px;
		padding: 8px 10px;
		font: inherit;
		color: var(--text);
		text-align: left;
		background: transparent;
		border: none;
		border-radius: 6px;
		cursor: pointer;
	}

	.more-item:hover {
		background: var(--surface-3);
	}

	.more-item:disabled {
		opacity: 0.45;
		cursor: default;
	}


	.more-sep {
		margin: 2px 0;
		border-top: 1px solid var(--border);
	}

	.more-toggles {
		display: flex;
		gap: 4px;
		margin-top: 2px;
		padding-top: 4px;
		border-top: 1px solid var(--border);
	}
</style>
