/* The Settings-tab preferences: downloaded-content languages, live data,
 * position, appearance, the interface. Map and NOTAM visibility proper
 * lives in filter / layers, and the consumers span the app. EVERY field
 * persists (docs/preferences.md), each through its setter
 * and each stored only away from its default, so an untouched preference
 * leaves no storage behind: the booleans through setDisplayFlag and the
 * FLAGS table below, the rest through their own setters. The NOTAM Viewer
 * reads the same fields and offers its own controls for the ones its panels
 * use (docs/notam-viewer.md, "The preferences it reads"). */

import type { LangPref } from '$lib/i18n/locale';
import type { AltDatumPref } from '$lib/nav/altitudeDatum';
import { isTraceFormat, type TraceFormat } from '$lib/nav/traceExport';
import { readItem, removeItem, writeItem } from './persist';

const GPS_ALT_DATUM_KEY = 'loxodrome:gps-alt-datum';
const SUPAIP_LANG_KEY = 'loxodrome:supaip-lang';
const SOFIA_LANG_KEY = 'loxodrome:sofia-lang';
const AIP_REMARK_LANG_KEY = 'loxodrome:aip-remark-lang';
const TRACE_EXPORT_FORMAT_KEY = 'loxodrome:trace-export-format';
const LAYERS_CONTROL_KEY = 'loxodrome:layers-control';
const TOOLBAR_IN_FLIGHT_KEY = 'loxodrome:toolbar-in-flight';

/** The boolean preferences, one row each: the key, the default, and the
 *  token stored while the flag is AWAY from that default, 'off' for a
 *  default-on flag and 'on' for a default-off one, unless an older key
 *  already stored something else ('1'), kept so a stored choice reads back
 *  unchanged. Anything else stored reads as the default. */
const FLAGS = {
	cursorCoords: { key: 'loxodrome:cursor-coords', def: true },
	profileAllAirspaces: { key: 'loxodrome:profile-all-airspaces', def: true },
	liveWeather: { key: 'loxodrome:live-weather', def: true },
	autoNotams: { key: 'loxodrome:auto-notams', def: true },
	viewerZoneNotams: { key: 'loxodrome:viewer-zone-notams', def: true },
	convertImportedTraces: { key: 'loxodrome:trace-convert-imported', def: false, token: '1' },
	flightFullscreen: { key: 'loxodrome:flight-fullscreen', def: true },
	lockRouteInFlight: { key: 'loxodrome:route-lock-in-flight', def: true },
	offlineMobileData: { key: 'loxodrome:offline-mobile-data', def: false },
	offlineAutoUpdate: { key: 'loxodrome:offline-auto-update', def: false },
} as const satisfies Record<string, { key: string; def: boolean; token?: string }>;

/** A boolean display preference, one row of FLAGS. */
export type DisplayFlag = keyof typeof FLAGS;

function flagToken(flag: DisplayFlag): string {
	const row: { def: boolean; token?: string } = FLAGS[flag];
	return row.token ?? (row.def ? 'off' : 'on');
}

function readFlag(flag: DisplayFlag): boolean {
	const { key, def } = FLAGS[flag];
	return readItem(key) === flagToken(flag) ? !def : def;
}

// The retired single content-language key: a pinned value seeds all three
// split prefs (written through, so the pin survives the key's removal),
// then the key clears.
const LEGACY_AIP_CONTENT_LANG_KEY = 'loxodrome:aip-content-lang';
{
	const legacy = readItem(LEGACY_AIP_CONTENT_LANG_KEY);
	if (legacy === 'en' || legacy === 'fr') {
		for (const k of [SUPAIP_LANG_KEY, SOFIA_LANG_KEY, AIP_REMARK_LANG_KEY]) {
			if (readItem(k) === null) {
				writeItem(k, legacy);
			}
		}
	}
	removeItem(LEGACY_AIP_CONTENT_LANG_KEY);
}

// The keys of the retired NOTAM marker options (docs/retired-notam-options.md),
// erased at load: the map draws each option at its default, whatever an older
// build stored.
for (const key of [
	'loxodrome:notam-type-icons',
	'loxodrome:notam-qline-radius',
	'loxodrome:notam-qline-markers',
	'loxodrome:hide-airport-notam-markers',
	'loxodrome:show-in-airspaces',
	'loxodrome:affected-airspaces',
]) {
	removeItem(key);
}

function initialAltDatum(): AltDatumPref {
	const v = readItem(GPS_ALT_DATUM_KEY);
	return v === 'ellipsoid' || v === 'msl' ? v : 'auto';
}

function initialLangPref(key: string): LangPref {
	const v = readItem(key);
	return v === 'en' || v === 'fr' ? v : 'auto';
}

function initialTraceExportFormat(): TraceFormat {
	const v = readItem(TRACE_EXPORT_FORMAT_KEY);
	return isTraceFormat(v) ? v : 'gpx';
}

/** Where the phone's layers button sits: on the toolbar, or floating on the
 *  map beside the recentre control. */
export type LayersControlPref = 'toolbar' | 'map';
/** What the phone's toolbar does while a recording runs: stays, or folds
 *  away so the map takes its row, Stop and Layers riding the band. */
export type ToolbarInFlightPref = 'kept' | 'folded';

function initialLayersControl(): LayersControlPref {
	return readItem(LAYERS_CONTROL_KEY) === 'map' ? 'map' : 'toolbar';
}

function initialToolbarInFlight(): ToolbarInFlightPref {
	return readItem(TOOLBAR_IN_FLIGHT_KEY) === 'folded' ? 'folded' : 'kept';
}

export const display = $state<{
	/** Show the live cursor-coordinates chip in the bottom-left of the
	 *  map. Off hides the chip entirely. */
	cursorCoords: boolean;
	/** Vertical profiles plot every relevant airspace (on by default); off
	 *  restricts them to the airspaces currently displayed on the map (the
	 *  Layers menu category + publisher toggles). */
	profileAllAirspaces: boolean;
	/** Preferred language for the SUP AIP subject text (shown in the detail
	 *  panel). 'auto' follows the UI locale; 'en' / 'fr' pin it. French
	 *  supplements carry an English subject only when an _en.pdf exists; the
	 *  resolved language falls back to French otherwise. Persisted through
	 *  setSupaipLang. */
	supaipLang: LangPref;
	/** Preferred language for the NOTAM free text fetched from SOFIA-Briefing
	 *  (the E-item; French supplements carry both an English and a French
	 *  form). 'auto' follows the UI locale; a NOTAM with only one form keeps
	 *  it. Read by the SOFIA route fetch, the default NOTAM source. Persisted
	 *  through setSofiaLang. */
	sofiaLang: LangPref;
	/** Preferred language for the SIA AIP free-text remarks (the airspace and
	 *  obstacle detail panels). The AIXM export encodes some remarks
	 *  bilingually as "French\\English"; 'auto' follows the UI locale, 'en' /
	 *  'fr' pin it. A single-language remark is shown as published. Persisted
	 *  through setAipRemarkLang. */
	aipRemarkLang: LangPref;
	/** Fetch live METAR / TAF (NOAA Aviation Weather Center via the notam
	 *  proxy): the airport panel's Weather section and the flight-prep
	 *  performance defaults. Off disables every weather fetch and hides the
	 *  weather UI. */
	liveWeather: boolean;
	/** Fetch the NOTAM briefing for the planned flight by itself
	 *  (components/BriefingHost.svelte): on the ground, when the verdict
	 *  holds a reason a fetch cures, or the briefing grows old in use. The
	 *  flight app alone reads it, and its map asks for the France-wide zone
	 *  NOTAMs behind it (MapView). */
	autoNotams: boolean;
	/** The NOTAM Viewer's own switch for the France-wide zone NOTAMs
	 *  (state/zoneNotams.svelte.ts): its map asks for them while it lies over
	 *  France outside the loaded briefing (NotamMapView), the viewer's
	 *  Settings carrying the control. A key of its own, so that the two apps,
	 *  sharing their storage on loxodrome.fr, keep their switches apart. */
	viewerZoneNotams: boolean;
	/** Which datum the device's GNSS altitude arrives on. 'auto' follows the
	 *  platform (Apple reports MSL through Core Location, everything else the
	 *  W3C ellipsoidal height); the other two pin it. It exists because the
	 *  platform answer is a ~150 ft default, not a verdict, and a pilot can
	 *  check it on the ground against the field elevation
	 *  (nav/altitudeDatum.ts, docs/nav-live.md). */
	gpsAltDatum: AltDatumPref;
	/** Which file format a recorded trace is exported as: GPX (the default,
	 *  universal), IGC (gliding, OLC and club debriefing) or KML (Google
	 *  Earth). It governs the Navigation tab's export, a filed outing's row
	 *  export and the flights ZIP alike, which is why it is a preference and
	 *  not a per-button choice; those surfaces name the format in force
	 *  rather than carrying their own control (nav/traceExport.ts,
	 *  docs/trace-files.md). Persisted through setTraceExportFormat.
	 *
	 *  It governs what the APPLICATION RECORDS. An imported trace is exported
	 *  as the file it arrived as, since the app models neither an IGC's
	 *  security record and pressure altitude nor a GPX's extensions, and
	 *  re-synthesising one would hand back a different document under the
	 *  same claim (state/traceFile.ts). */
	traceExportFormat: TraceFormat;
	/** Convert IMPORTED traces to `traceExportFormat` on export too, instead
	 *  of handing back their own bytes. Off by default: a pilot who asks for
	 *  one format throughout means it, but nobody's third-party file should
	 *  be rewritten without being asked. */
	convertImportedTraces: boolean;
	/** Settings › Interface (phones; docs/mobile-ui-review.md): the layers
	 *  button on the toolbar (default) or floating on the map, where the
	 *  fit-route button joins it. Persisted through setLayersControl. */
	layersControl: LayersControlPref;
	/** The toolbar while recording: kept (default) or folded away, the band's
	 *  contact row then carrying Stop and Layers. Persisted through
	 *  setToolbarInFlight. */
	toolbarInFlight: ToolbarInFlightPref;
	/** Full screen rides the recording on phones: the browser's fullscreen
	 *  (the PWA's URL bar goes) or the Android shell's immersive mode (the
	 *  system bars go) while a recording runs. On by default; the opt-out is
	 *  for a pilot who wants the clock and the battery in sight. Persisted
	 *  through setFlightFullscreen. */
	flightFullscreen: boolean;
	/** While a recording runs, the route's pins and legs do not drag on the
	 *  map (state/routeLock.svelte.ts): a pan that starts on a pin pans, and
	 *  a waypoint moves only through the menu's Move waypoint, one drag at a
	 *  time. On by default; off, the map edits the route in flight as on the
	 *  ground. Persisted through setLockRouteInFlight. */
	lockRouteInFlight: boolean;
	/** Offline data's "Download over mobile data without asking". Off by
	 *  default: a large download asks first, and the queue pauses when the
	 *  phone leaves Wi-Fi (state/offlineNetwork.svelte.ts). Persisted
	 *  through setOfflineMobileData. */
	offlineMobileData: boolean;
	/** Offline data's "Update downloads automatically on Wi-Fi". Off by
	 *  default: a held pack's new edition waits for the pilot's press
	 *  (state/offlineAutoUpdate.svelte.ts). Persisted through
	 *  setOfflineAutoUpdate. */
	offlineAutoUpdate: boolean;
}>({
	cursorCoords: readFlag('cursorCoords'),
	profileAllAirspaces: readFlag('profileAllAirspaces'),
	supaipLang: initialLangPref(SUPAIP_LANG_KEY),
	sofiaLang: initialLangPref(SOFIA_LANG_KEY),
	aipRemarkLang: initialLangPref(AIP_REMARK_LANG_KEY),
	liveWeather: readFlag('liveWeather'),
	autoNotams: readFlag('autoNotams'),
	viewerZoneNotams: readFlag('viewerZoneNotams'),
	gpsAltDatum: initialAltDatum(),
	traceExportFormat: initialTraceExportFormat(),
	convertImportedTraces: readFlag('convertImportedTraces'),
	layersControl: initialLayersControl(),
	toolbarInFlight: initialToolbarInFlight(),
	flightFullscreen: readFlag('flightFullscreen'),
	lockRouteInFlight: readFlag('lockRouteInFlight'),
	offlineMobileData: readFlag('offlineMobileData'),
	offlineAutoUpdate: readFlag('offlineAutoUpdate'),
});

/** Set one boolean preference and remember it: its key holds the flag's
 *  token while the value is away from the default and is removed at the
 *  default, so an untouched preference leaves no storage behind. */
export function setDisplayFlag(flag: DisplayFlag, on: boolean): void {
	display[flag] = on;
	const { key, def } = FLAGS[flag];
	if (on === def) {
		removeItem(key);
	} else {
		writeItem(key, flagToken(flag));
	}
}

/** Flip the live-weather fetches and remember the choice (a network kill
 *  switch must survive a reload). */
export function setLiveWeather(on: boolean): void {
	setDisplayFlag('liveWeather', on);
}

/** Pin the GNSS altitude datum, or hand it back to the platform default.
 *  Stored only when pinned, so the default leaves no storage behind. */
export function setGpsAltDatum(pref: AltDatumPref): void {
	display.gpsAltDatum = pref;
	if (pref === 'auto') {
		removeItem(GPS_ALT_DATUM_KEY);
	} else {
		writeItem(GPS_ALT_DATUM_KEY, pref);
	}
}

/** Pin the trace export format. Stored only away from the GPX default, so
 *  an untouched preference leaves no storage behind. */
export function setTraceExportFormat(format: TraceFormat): void {
	display.traceExportFormat = format;
	if (format === 'gpx') {
		removeItem(TRACE_EXPORT_FORMAT_KEY);
	} else {
		writeItem(TRACE_EXPORT_FORMAT_KEY, format);
	}
}

/** Flip the convert-on-export choice. */
export function setConvertImportedTraces(on: boolean): void {
	setDisplayFlag('convertImportedTraces', on);
}

function setLangPref(key: string, apply: (v: LangPref) => void, pref: LangPref): void {
	apply(pref);
	if (pref === 'auto') {
		removeItem(key);
	} else {
		writeItem(key, pref);
	}
}

/** Pin the SUP AIP subject language, or hand it back to the UI locale.
 *  Stored only when pinned, so the default leaves no storage behind. */
export function setSupaipLang(pref: LangPref): void {
	setLangPref(SUPAIP_LANG_KEY, (v) => (display.supaipLang = v), pref);
}

/** Pin the SOFIA NOTAM text language; the same store-only-when-pinned rule. */
export function setSofiaLang(pref: LangPref): void {
	setLangPref(SOFIA_LANG_KEY, (v) => (display.sofiaLang = v), pref);
}

/** Pin the AIP free-text remark language; the same rule. */
export function setAipRemarkLang(pref: LangPref): void {
	setLangPref(AIP_REMARK_LANG_KEY, (v) => (display.aipRemarkLang = v), pref);
}

/** Flip which airspaces the vertical profiles plot, and remember it. Reachable
 *  from the Settings tab AND from every profile chart's own header. */
export function setProfileAllAirspaces(on: boolean): void {
	setDisplayFlag('profileAllAirspaces', on);
}

/** Pin where the phone's layers control sits; stored only away from the
 *  toolbar default. */
export function setLayersControl(pref: LayersControlPref): void {
	display.layersControl = pref;
	if (pref === 'toolbar') {
		removeItem(LAYERS_CONTROL_KEY);
	} else {
		writeItem(LAYERS_CONTROL_KEY, pref);
	}
}

/** Pin what the toolbar does in flight; stored only while folded. */
export function setToolbarInFlight(pref: ToolbarInFlightPref): void {
	display.toolbarInFlight = pref;
	if (pref === 'kept') {
		removeItem(TOOLBAR_IN_FLIGHT_KEY);
	} else {
		writeItem(TOOLBAR_IN_FLIGHT_KEY, pref);
	}
}

/** Flip full screen in flight. */
export function setFlightFullscreen(on: boolean): void {
	setDisplayFlag('flightFullscreen', on);
}

/** Lock the route on the map while recording, or not. */
export function setLockRouteInFlight(on: boolean): void {
	setDisplayFlag('lockRouteInFlight', on);
}

/** Every field of `display`, each with the one call that puts it back to its
 *  default through its own setter, so the stored key goes with it. Typed
 *  over the whole of `display`: a field added without its line here fails
 *  the type check, which is what keeps Restore default settings complete. */
const RESTORE_DEFAULT = {
	cursorCoords: () => setDisplayFlag('cursorCoords', FLAGS.cursorCoords.def),
	profileAllAirspaces: () => setDisplayFlag('profileAllAirspaces', FLAGS.profileAllAirspaces.def),
	supaipLang: () => setSupaipLang('auto'),
	sofiaLang: () => setSofiaLang('auto'),
	aipRemarkLang: () => setAipRemarkLang('auto'),
	liveWeather: () => setDisplayFlag('liveWeather', FLAGS.liveWeather.def),
	autoNotams: () => setDisplayFlag('autoNotams', FLAGS.autoNotams.def),
	viewerZoneNotams: () => setDisplayFlag('viewerZoneNotams', FLAGS.viewerZoneNotams.def),
	gpsAltDatum: () => setGpsAltDatum('auto'),
	traceExportFormat: () => setTraceExportFormat('gpx'),
	convertImportedTraces: () =>
		setDisplayFlag('convertImportedTraces', FLAGS.convertImportedTraces.def),
	layersControl: () => setLayersControl('toolbar'),
	toolbarInFlight: () => setToolbarInFlight('kept'),
	flightFullscreen: () => setDisplayFlag('flightFullscreen', FLAGS.flightFullscreen.def),
	lockRouteInFlight: () => setDisplayFlag('lockRouteInFlight', FLAGS.lockRouteInFlight.def),
	offlineMobileData: () => setDisplayFlag('offlineMobileData', FLAGS.offlineMobileData.def),
	offlineAutoUpdate: () => setDisplayFlag('offlineAutoUpdate', FLAGS.offlineAutoUpdate.def),
} satisfies { [K in keyof typeof display]: () => void };

/** One field of `display`. */
export type DisplayPref = keyof typeof RESTORE_DEFAULT;

/** Every field of `display`, the default scope of restoreDisplayDefaults. */
export const DISPLAY_PREFS = Object.keys(RESTORE_DEFAULT) as DisplayPref[];

/** Put preferences back to their defaults, in place, storage included: all
 *  of them for Loxodrome's Restore default settings, the ones the NOTAM
 *  Viewer offers for its own (which shares the storage on loxodrome.fr). */
export function restoreDisplayDefaults(which: readonly DisplayPref[] = DISPLAY_PREFS): void {
	for (const pref of which) {
		RESTORE_DEFAULT[pref]();
	}
}
