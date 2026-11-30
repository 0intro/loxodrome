/* The offline manager (docs/offline-maps.md): the download queue, the chart
 * and AIP document packs, the terrain pinned for a plan, and what all of it
 * occupies on the device. Its own domain rather than a corner of `layers`,
 * because the subject is storage rather than what the map draws, and it is
 * now read from four places (the manager, the Layers tab's chip, the Route
 * tab's terrain row and the toolbar).
 *
 * Locale-invariant and so absent here: the chart product names (from
 * CHART_LAYERS), the AIRAC cycle, and formatPackBytes's GB / MB tokens. */

import { plural } from './plural';

export const offline = {
	// The surface, and the ways in
	title: 'Offline data',
	manage: 'Manage offline data',
	heldSummary: (p: { packs: number; size: string }) =>
		`${p.packs} ${plural(p.packs, 'download', 'downloads')} stored, ${p.size}`,
	nothingHeld: 'Nothing downloaded yet',
	webOnly:
		'Downloads are made in the Android application, which can promise the files will still be there at the aerodrome. A copy already downloaded keeps working here.',
	heldChip: 'Offline',
	heldChipTip: (date: string) => `Drawn from the offline copy of ${date}`,

	// The Android application's datasets (docs/data-updates.md): dates are
	// ISO days, `what` the families an update brings (format/dataUpdate.ts),
	// `time` formatZuluNear's, `dated` whether it carries its day.
	dataLegend: 'Aeronautical data',
	dataName: 'Aeronautical datasets',
	dataNote: 'The aerodromes, airspaces, obstacles and SUP AIP the map draws, from loxodrome.fr',
	dataHeld: (p: { date: string; size: string }) => `Published ${p.date}, ${p.size}`,
	dataSize: (size: string) => `About ${size}`,
	dataNew: (p: { what: string; size: string }) => `New: ${p.what}, about ${p.size}`,
	dataLost: (p: { what: string; size: string }) => `Missing: ${p.what}, about ${p.size}`,
	dataAiracInForce: 'AIRAC in force',
	dataAiracNext: 'Next cycle',
	dataInForce: (p: { cycle: string; date: string }) => `${p.cycle}, since ${p.date}`,
	dataNextHeld: (p: { cycle: string; date: string }) => `${p.cycle}, effective ${p.date}, on this device`,
	dataSupaip: 'SUP AIP list',
	dataZsm: 'Raptor sensitivity zones',
	dataCharts: 'Aerodrome charts',
	dataChecked: (p: { time: string; dated: boolean }) => `Checked ${p.time}.`,
	dataCheckNow: 'Check now',
	dataChecking: 'Checking…',

	// The band: the storage at rest, the queue's progress while it works
	onDevice: (size: string) => `${size} on this device`,
	inBrowser: (size: string) => `${size} in this browser`,
	free: (size: string) => `${size} free`,
	nothingHint: 'Charts, maps, documents and terrain downloaded here work with no network.',
	family: {
		charts: 'Charts',
		basemap: 'Base map',
		docs: 'Documents',
		terrain: 'Terrain',
		data: 'Data',
		tiles: 'Viewed tiles',
	},
	outcome: (p: { n: number; size: string }) => `${p.n} ${plural(p.n, 'download', 'downloads')} complete, ${p.size}`,
	downloadingOf: (p: { index: number; count: number }) => `Downloading ${p.index} of ${p.count}`,
	waitingWifiLead: 'Paused on mobile data',
	left: (size: string) => `${size} left`,
	leftUnknown: (p: { size: string; unknown: number }) => `${p.size} left and ${p.unknown} of unknown size`,
	leftUnknownOnly: (n: number) => `${n} ${plural(n, 'download', 'downloads')} of unknown size`,
	resumesNetwork: 'Resumes on its own when the network returns.',
	resumesWifi: 'Resumes on Wi-Fi.',
	resumesScreen: 'Resumes when Loxodrome is on screen.',
	waitingScreenLead: 'Paused in the background',
	screenOffNote: 'Continues with the screen off.',

	// The download service's notification
	serviceChannel: 'Downloads',
	servicePaused: 'Downloads paused',
	serviceResume: 'Open Loxodrome to resume.',
	doneChannel: 'Downloads complete',
	doneFailedTitle: (n: number) => `${n} ${plural(n, 'download', 'downloads')} failed`,
	doneFailedNames: (names: string) => `Failed: ${names}.`,
	percent: (pct: number) => `${pct} %`,

	// The readiness line: what the planned flight keeps offline
	readyLegend: 'This plan offline',
	readyAll: 'Ready to fly offline.',
	readyAllViewed: 'Ready to fly offline, the map showing the tiles you have viewed.',
	readyAllMapOnline: 'Ready to fly offline, the map online only.',
	readyNeeds: 'Needs a connection:',
	readyNeedsSpoken: 'Needs a connection.',
	readyChecking: 'Checking what this plan keeps offline…',
	readyLive: 'Weather, SIGMET and winds always need a connection.',
	readyDetails: 'Details',
	readyHeld: (name: string) => `${name}, on this device`,
	readyMissing: (name: string) => `${name}, needs a connection`,
	readyOnline: (name: string) => `${name}, online only`,
	readyViewed: (name: string) => `${name}, the tiles you have viewed`,
	readyBasemapHeld: (p: { name: string; zoom: number }) => `${p.name}, to zoom level ${p.zoom}`,
	readyTerrain: (p: { held: number; total: number }) =>
		`Terrain, ${p.held} of ${p.total} ${plural(p.total, 'tile', 'tiles')}`,
	readyTerrainShort: (p: { held: number; total: number }) =>
		`terrain (${p.held} of ${p.total} ${plural(p.total, 'tile', 'tiles')})`,
	readyVac: (p: { held: number; total: number }) =>
		`VAC charts, ${p.held} of ${p.total} ${plural(p.total, 'aerodrome', 'aerodromes')}`,
	readyVacShort: (p: { held: number; total: number }) =>
		`VAC charts (${p.held} of ${p.total} ${plural(p.total, 'aerodrome', 'aerodromes')})`,
	readyData: (cycle: string) => `Aeronautical data, AIRAC ${cycle}`,
	readyDataExpired: (cycle: string) => `Aeronautical data, AIRAC ${cycle}, expired`,
	readyDataMissing: 'Aeronautical data, to download',
	readyDataShort: 'aeronautical data',
	readyBriefing: (age: string) => `NOTAM briefing kept, loaded ${age}`,
	readyBriefingShortOf: (age: string) => `NOTAM briefing kept, loaded ${age}, short of the flight`,
	readyBriefingNone: 'NOTAM briefing, needs a connection',
	readyBriefingShort: 'NOTAM briefing',
	readyWeather: 'Weather, SIGMET and winds, online only',

	// The editions waiting
	notice: (p: { n: number; size: string }) => `${p.n} new ${plural(p.n, 'edition', 'editions')}, ${p.size}`,
	updateAllShort: 'Update all',
	updating: 'Updating…',

	// A row's state chip, its press and its menu
	chipNew: 'New edition',
	chipFailed: 'Failed',
	chipSuperseded: 'Superseded',
	failed: (detail: string) => `Download failed: ${detail}.`,
	act: {
		download: (name: string, size: string) => (size ? `Download ${name}, ${size}` : `Download ${name}`),
		remove: (name: string) => `Remove ${name} from the queue`,
		pause: (name: string) => `Pause ${name}`,
		cancel: (name: string) => `Cancel ${name}`,
		resume: (name: string) => `Resume ${name}`,
		update: (name: string, size: string) => (size ? `Update ${name}, ${size}` : `Update ${name}`),
		retry: (name: string) => `Retry ${name}`,
		more: (name: string) => `More for ${name}`,
	},
	menuDiscardPart: (size: string) => `Discard the ${size} downloaded`,
	menuDiscardUpdate: (size: string) => `Discard the update (${size})`,
	menuDelete: (size: string) => `Delete the offline copy (${size})`,
	menuDeletePins: (size: string) => `Delete the pinned terrain (${size})`,
	menuRepin: 'Pin this plan’s terrain again',
	menuClear: 'Clear the viewed tiles',

	// The charts' regions
	groupHeld: (p: { held: number; total: number }) => `${p.held} of ${p.total} on this device`,
	groupNone: (p: { total: number; size: string }) => `${p.total} ${plural(p.total, 'chart', 'charts')}, ${p.size}`,
	groupHeldOnly: (n: number) => `${n} on this device`,
	groupCount: (n: number) => `${n} ${plural(n, 'chart', 'charts')}`,
	terrainPinned: (p: { tiles: number; size: string | null; date: string }) =>
		`${p.tiles} ${plural(p.tiles, 'tile', 'tiles')} pinned, ${p.size === null ? '' : `${p.size}, `}${p.date}`,
	terrainPinnedOf: (p: { held: number; total: number; size: string | null; date: string }) =>
		`${p.held} of ${p.total} tiles pinned, ${p.size === null ? '' : `${p.size}, `}${p.date}`,

	// The map's cache
	cacheLegend: 'Map cache',
	cacheName: 'Viewed map tiles',
	cacheFacts: (p: { tiles: number; size: string }) => `${p.tiles} ${plural(p.tiles, 'tile', 'tiles')}, ${p.size}`,
	cacheEmpty: 'No tiles yet',

	// The queue
	queueOverflow: (free: string) =>
		`The queue does not fit: only ${free} free on this device.`,
	queued: 'Waiting',
	queuedAt: (n: number) => `Waiting, ${n} ahead`,
	stopAll: 'Stop all downloads',
	/** The band's worded press, beside the figures: its name is stopAll. */
	stopAllShort: 'Stop all',
	stopAllConfirm:
		'Stop every download and empty the queue? What has already been downloaded is kept, and a paused download resumes where it stopped.',
	wakeNote: 'Keep the screen on: a download is suspended while the screen is off.',
	continueMetered: 'Continue on mobile data',
	mobileDataAsk: (size: string) => `This phone is on mobile data. Download ${size} anyway?`,
	mobileDataAskUnsized: 'This phone is on mobile data. Download anyway?',
	/** How long the queue or a job has left at its rate: whole minutes, under
	 *  a minute said as such. */
	timeLeft: (seconds: number) => {
		const m = Math.round(seconds / 60);
		if (seconds < 60) {
			return 'less than a minute';
		}
		if (m < 60) {
			return `about ${m} min`;
		}
		return m % 60 === 0 ? `about ${m / 60} h` : `about ${Math.floor(m / 60)} h ${m % 60} min`;
	},
	figuresLeft: (p: { pct: number; done: string; total: string; time: string }) =>
		`${p.pct} %, ${p.done} of ${p.total}, ${p.time} left`,

	// Row actions and states
	download: 'Download',
	delete: 'Delete',
	discard: 'Discard',
	held: (p: { date: string; size: string }) => `Offline copy ${p.date}, ${p.size}`,
	paused: (p: { pct: number; done: string; total: string }) =>
		`Paused at ${p.pct} %, ${p.done} of ${p.total} kept`,
	waitingNetwork: (p: { pct: number; done: string; total: string }) =>
		`Waiting for the network, ${p.pct} %, ${p.done} of ${p.total} kept`,
	waitingNetworkShort: 'Waiting for the network',
	waitingWifi: (p: { pct: number; done: string; total: string }) =>
		`Waiting for Wi-Fi, ${p.pct} %, ${p.done} of ${p.total} kept`,
	waitingWifiShort: 'Waiting for Wi-Fi',
	updatePaused: (p: { pct: number; done: string; total: string }) =>
		`Update paused at ${p.pct} %, ${p.done} of ${p.total} kept`,
	figures: (p: { pct: number; done: string; total: string }) =>
		`${p.pct} %, ${p.done} of ${p.total}`,
	updatesAvailable: (n: number) => `${n} ${plural(n, 'update', 'updates')} available`,
	deleteConfirm: (p: { name: string; size: string }) =>
		`Delete the offline copy of ${p.name} (${p.size})? It can be downloaded again.`,
	discardConfirm: (p: { name: string; size: string }) =>
		`Discard the ${p.size} already downloaded of ${p.name}? The download would start again from the beginning.`,
	errors: {
		download: 'Download failed.',
		quota: 'Not enough free storage on this device.',
		unpublished: 'Not published on the server yet.',
		unsupported: 'Offline storage is not supported by this browser.',
	},

	// Aeronautical charts
	chartsLegend: 'Aeronautical charts',

	// Base maps
	basemapsLegend: 'Base maps',
	planignNote: (zoom: number) =>
		`France and its overseas territories, to zoom level ${zoom}. Closer in, the map enlarges these tiles offline and loads IGN\u2019s own online.`,
	basemapEdition: (date: string) => `IGN edition of ${date}`,
	basemapChipTip: (p: { date: string; zoom: number }) =>
		`Drawn from the offline copy of ${p.date} up to zoom level ${p.zoom}. Closer zooms need a connection.`,

	// AIP documents
	docsLegend: 'AIP documents',
	docsVac: 'VAC charts',
	docsVacNote: 'Visual approach charts for every French aerodrome and helistation.',
	docsSup: 'AIP Supplements in force',
	docsSupLang: (lang: string) => `in ${lang}`,
	docsNextCycle: (cycle: string) => `Next AIRAC cycle, ${cycle}`,
	docsStored: (p: { files: number; size: string; date: string }) =>
		`${p.files} ${plural(p.files, 'document', 'documents')}, ${p.size}, ${p.date}`,
	docsMissing: (n: number) =>
		`${n} ${plural(n, 'document', 'documents')} not published by the SIA.`,

	// Terrain
	terrainLegend: 'Terrain',
	// A region's pack (offline/terrainPacks.ts): the name its row, the queue
	// and the download notice give it, and what it covers.
	terrainPacks: {
		fr: {
			name: 'France terrain',
			note: 'Metropolitan France and Corsica, with at least 20 NM beyond the borders and the coasts.',
		},
		'fr-overseas': {
			name: 'Overseas France terrain',
			note: 'Guadeloupe, Martinique, Saint-Martin, Saint-Barthélemy, French Guiana, Réunion, Mayotte, New Caledonia, French Polynesia, Wallis and Futuna, Saint-Pierre and Miquelon.',
		},
	},
	terrainSubject: 'Route corridors',
	terrainScope: (p: { routes: number; radius: number }) =>
		`${p.routes} ${plural(p.routes, 'route', 'routes')}, ${p.radius} NM corridor`,
	// The plan's tiles a held terrain pack covers, which the pins leave to it.
	terrainScopePacked: (p: { routes: number; radius: number; packed: number }) =>
		`${p.routes} ${plural(p.routes, 'route', 'routes')}, ${p.radius} NM corridor, ${p.packed} ${plural(p.packed, 'tile', 'tiles')} in the downloaded terrain`,
	terrainInPacks: 'In the downloaded terrain',
	terrainEstimate: (p: { tiles: number; size: string }) => `${p.tiles} ${plural(p.tiles, 'tile', 'tiles')}, about ${p.size}`,
	terrainNoRoute: 'Plan a route of at least two waypoints to pin its terrain.',
	terrainRemoveConfirm:
		'Delete all the pinned terrain? Minimum altitudes, the vertical profile and terrain alerts would need a connection again.',
	// The same, the plan partly or wholly in the downloaded terrain.
	terrainRemoveConfirmPacked:
		'Delete all the pinned terrain? Outside the downloaded terrain, minimum altitudes, the vertical profile and terrain alerts would need a connection again.',

	// Settings
	settingsLegend: 'Settings',
	autoUpdate: 'Update downloads automatically on Wi-Fi',
	autoUpdateNote: 'A new edition of what this device holds downloads by itself on Wi-Fi, between flights.',
	mobileData: 'Download over mobile data without asking',
	mobileDataNote: 'Otherwise the app asks before a large download, and pauses when the phone leaves Wi-Fi.',

	// Storage
	storageTilesNote: 'What you have viewed keeps working offline. It clears itself when the cache is full.',
	clear: 'Clear',
	clearTilesConfirm: 'Clear the cached map tiles? Downloaded packs are not affected.',
};
