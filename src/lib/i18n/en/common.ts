/* Cross-cutting UI strings: app chrome (toolbar, banner, panel controls),
 * shared atoms (modal close, sliders), and the language preference itself.
 * Keys are alphabetized; the French mirror is ../fr/common.ts. */

export const common = {
	aboutApp: 'About this app',
	airacSwitch: 'A new AIRAC cycle is now effective. Reload to load it.',
	// The BETA badge itself is invariant (it renders as a literal beside the
	// wordmark); only what it means is translated.
	betaTip: (version: string) =>
		`Loxodrome ${version}, beta release: the application is still under development.`,
	cancel: 'Cancel',
	ok: 'OK',
	understood: 'Understood',
	centerMap: 'Center the map on this item',
	centerMapAria: 'Center map on selected item',
	// The ✕ at the end of a search box.
	clearSearch: 'Clear the search',
	close: 'Close',
	closeDetail: 'Close detail panel',
	// The build's datasets are a whole AIRAC cycle behind their newest slot
	// (AiracBanner, src/lib/data/airacValidity.ts). The date is the ISO day.
	dataExpired: (p: { date: string }) =>
		`The aeronautical data in this version expired on ${p.date}. Update the application for the AIRAC cycle in force.`,
	// A dataset whose read failed and is being read again
	// (state/dataRetry.svelte.ts). `what` is the groups below, each followed
	// by its missing publishers in brackets (format/dataRetry.ts).
	dataRetry: (p: { what: string }) => `Some aeronautical data did not load: ${p.what}. Retrying automatically.`,
	// The reads a Retry now asked about did not land: what is still missing,
	// and the kind of failure those reads share as a sentence of its own
	// when they share one (dataRetryFailures, or the HTTP frame, which stays
	// English like every wire diagnostic).
	dataRetryStill: (p: { what: string; failure?: string }) =>
		`Some aeronautical data still did not load: ${p.what}.${p.failure ? ` ${p.failure}.` : ''} Retrying automatically.`,
	dataRetryFailures: {
		unanswered: 'No answer from the server',
		stalled: (s: number) => `No data for ${s} s`,
		unreadable: 'The file does not parse',
		offline: 'The device is offline',
	},
	// A Retry now landed everything the banner named. It holds a moment,
	// then the banner goes.
	dataRetryLoaded: 'The missing data loaded.',
	dataRetryGroups: {
		airports: 'airports',
		airspaces: 'airspaces',
		obstacles: 'obstacles',
		navaids: 'navaids',
		nature: 'parks and nature reserves',
		zsm: 'raptor sensitivity zones',
		supaip: 'SUP AIP',
		charts: 'aerodrome charts',
		facilities: 'aerodrome data',
		fuel: 'aerodrome fuel',
		vacgeo: 'VAC panels',
		phones: 'aerodrome telephone numbers',
		metarStations: 'METAR stations',
		designators: 'aircraft type designators',
		aircraft: 'aircraft library',
		places: 'towns',
	},
	// The Android application's datasets (components/DataBanner.svelte,
	// state/dataUpdate.svelte.ts). Sizes read as formatPackBytes writes them
	// ("21 MB"), dates as ISO days, `what` as format/dataUpdate.ts lists the
	// families an update brings, `detail` the upstream's own words.
	dataNone: 'No aeronautical data on this device.',
	dataNoneSize: (size: string) => `No aeronautical data on this device: download it, about ${size}.`,
	dataFirstQuestion: (p: { site: string; size: string }) =>
		`Loxodrome takes its aeronautical data from ${p.site}, about ${p.size}. Until it is downloaded, the map shows no aerodromes, airspaces or obstacles. Download it now?`,
	dataDownload: 'Download',
	dataAvailable: (p: { date: string; what: string; size: string }) =>
		`Aeronautical data of ${p.date}: ${p.what}, about ${p.size}.`,
	dataAvailableCycle: (p: { date: string; cycle: string; what: string; size: string }) =>
		`Aeronautical data of ${p.date}, with the AIRAC cycle of ${p.cycle}: ${p.what}, about ${p.size}.`,
	dataExpiredInUse: (date: string) => `The aeronautical data in use expired on ${date}.`,
	dataDownloading: (pct: number) => `Downloading the aeronautical data, ${pct} %.`,
	dataQueued: 'The aeronautical data downloads once the download under way ends.',
	dataLater: 'Later',
	dataWaiting: 'The site is publishing new data: the download goes on by itself.',
	dataReady: 'The aeronautical data is downloaded. Reload to use it.',
	dataFailed: (detail: string) => `The aeronautical data did not download: ${detail}.`,
	// Why, when the site gave no HTTP status to quote.
	dataFailure: {
		network: 'the site could not be reached',
		site: 'the site answered with unreadable data',
		'too-new': 'this version of Loxodrome cannot read it',
		quota: 'this device lacks the space',
		store: 'this device could not keep it',
		unsettled: 'the site was still publishing new files',
	},
	dataTooOld: 'This version of Loxodrome cannot read the aeronautical data now published. Update the application.',
	dataUnavailable: 'This device cannot keep the aeronautical data.',
	dataCurrent: 'The data in use is the newest published.',
	dataUnreachable: 'The site could not be reached.',
	dataCheckStatus: (status: number) => `The site answered HTTP ${status}.`,
	dataCheckUnreadable: 'The site answered with unreadable data.',
	dataMissing: (p: { what: string; size: string }) =>
		`Aeronautical data files are missing on this device: ${p.what}, about ${p.size}.`,
	dataChangesMore: (n: number) => `and ${n} more`,
	dataTerrain: 'terrain elevation',
	packsNew: (n: number) => `${n} offline ${n === 1 ? 'pack has' : 'packs have'} a new edition.`,
	packsView: 'View',
	discardChanges: 'Discard unsaved changes?',
	discardChangesAction: 'Discard',
	// A delete confirm's last sentence over a document the account holds
	// (components/deleteQuestion.ts).
	deleteReachesAccount: 'The deletion reaches your account and your other devices.',
	dismiss: 'Dismiss',
	dismissMenu: 'Dismiss menu',
	dockBottom: 'Dock below the map',
	dockRight: 'Dock beside the map',
	enterFullScreen: 'Enter full screen',
	exitFullScreen: 'Exit full screen',
	fitMap: 'Fit map to NOTAMs',
	fitRoute: 'Fit map to route',
	flightMenu: 'Flight',
	fullScreen: 'Full screen',
	langEnglish: 'English',
	langFrench: 'Français',
	langStatus: 'Language: English',
	langSwitch: 'Switch language to français',
	lowerBound: 'Lower bound',
	months: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
	more: 'More options',
	next: 'Next',
	nextNotam: 'Next NOTAM',
	openFileFailed: (name: string) => `Could not open ${name}.`,
	openFileUnknownName: 'this file',
	openFileUnsupported: (name: string) => `Loxodrome cannot read ${name}.`,
	/* A trace file arriving while a flight is recorded (state/openFile): it
	   would replace the trace being recorded, so the pilot stops first. */
	openFileWhileRecording: (name: string) => `Stop the flight before opening ${name}.`,
	pagePlacement: 'Fill the map area',
	panWindow: 'Pan the window',
	placement: 'Panel placement',
	prev: 'Prev',
	prevNotam: 'Previous NOTAM',
	reload: 'Reload',
	/** The running form of Reload, while the page is being replaced. */
	reloading: 'Reloading…',
	retryNow: 'Retry now',
	/** The running form of Retry now, while the reads it asked for run. */
	retrying: 'Retrying…',
	resizeDetail: 'Resize detail panel',
	resizePanel: 'Resize panel',
	paneDetent: 'Pane size',
	appMenu: 'Menu',
	back: 'Back',
	navBar: 'Main navigation',
	paneDetentTip: 'Tap for half or full height, drag to resize',
	/* Landscape: the same handle cycles the two WIDTHS, the pane being a
	   side dock there. */
	paneDetentTipWide: 'Tap for a narrow or wide pane, drag to resize',
	resizePanelTip: 'Drag to resize, double-click to reset',
	resizeSidebar: 'Resize sidebar',
	sidebarTabs: 'Sidebar tabs',
	stepThroughList: 'Step through NOTAM list',
	themeToDay: 'Switch to day theme',
	themeToNight: 'Switch to night theme',
	themeToggle: 'Toggle day / night theme',
	toggleSidebar: 'Toggle sidebar',
	updateApp: 'Update',
	updateReady: 'A new version is available.',
	/* What the expiry notice's Update came to, the page still there: the
	   site serves no newer version, or it could not be asked or its version
	   did not install (state/pwa.svelte.ts reloadApp). */
	updateCurrent: 'No newer version is available yet.',
	updateUnreachable: 'Could not get a newer version from the site.',
	/** The running form of Update, while the newest version is fetched. */
	updating: 'Updating…',
	upperBound: 'Upper bound',
	/** ISO order, Monday first. */
	weekdays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
};
