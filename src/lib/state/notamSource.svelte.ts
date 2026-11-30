/* The NOTAMs tab's fetch view above its two sources: which live service the
 * "NOTAMs for route" fetch uses, whether SOFIA's options are unfolded, the
 * NOTAM Viewer's own SOFIA corridor and radius, and whether any NOTAM fetch
 * is running.
 *
 * The source is SOFIA-Briefing (French SIA) or autorouter (Eurocontrol EAD,
 * Europe-wide); both are anonymous to the user, autorouter's shared
 * credential living in the proxy. Persisted so the choice is remembered
 * across sessions; defaults to SOFIA (zero setup). Both fetch paths end at
 * the same seam (notamState.rawText -> parseInput), so this only selects
 * which fetch function the button calls. */

import { autorouter } from '$lib/autorouter/state.svelte';
import { DEFAULT_AERODROME_RADIUS_NM, DEFAULT_CORRIDOR_RADIUS_NM } from '$lib/route/notamCorridor';
import { SOFIA_MAX_RADIUS_NM, SOFIA_MAX_WIDTH_NM } from '$lib/sofia/client';
import { sofia } from '$lib/sofia/state.svelte';
import { aerodromeRefresh } from './aerodromeRefresh.svelte';
import { readItem, removeItem, writeItem } from './persist';

export type NotamSource = 'sofia' | 'autorouter';

const LS_KEY = 'loxodrome:notam-source';
const OPTIONS_OPEN_KEY = 'loxodrome:sofia-options-open';
const VIEWER_CORRIDOR_KEY = 'loxodrome:viewer-sofia-corridor';
const VIEWER_RADIUS_KEY = 'loxodrome:viewer-sofia-radius';

const validCorridor = (nm: number): boolean => Number.isFinite(nm) && nm >= 1 && nm <= SOFIA_MAX_WIDTH_NM;
const validRadius = (nm: number): boolean => Number.isInteger(nm) && nm >= 1 && nm <= SOFIA_MAX_RADIUS_NM;

/** A stored figure the setter would accept, else the default. */
function storedFigure(key: string, valid: (nm: number) => boolean, def: number): number {
	const raw = readItem(key);
	const nm = raw === null ? NaN : Number(raw);
	return valid(nm) ? nm : def;
}

// Default SOFIA (no login, works immediately); only an explicit 'autorouter'
// override switches it. readItem degrades to null on storage failure, so the
// default stands. The key exists only while it says autorouter
// (docs/preferences.md): a stored 'sofia', which an older build wrote on
// every pick, is the default and is dropped.
if (readItem(LS_KEY) === 'sofia') {
	removeItem(LS_KEY);
}
export const notamSource = $state<{
	source: NotamSource;
	sofiaOptionsOpen: boolean;
	/** The NOTAM Viewer's SOFIA corridor half-width and radius, NM: it has
	 *  no plan to carry them, which the flight app's routeSettings does. */
	viewerCorridorNM: number;
	viewerRadiusNM: number;
}>({
	source: readItem(LS_KEY) === 'autorouter' ? 'autorouter' : 'sofia',
	sofiaOptionsOpen: readItem(OPTIONS_OPEN_KEY) === 'on',
	viewerCorridorNM: storedFigure(VIEWER_CORRIDOR_KEY, validCorridor, DEFAULT_CORRIDOR_RADIUS_NM),
	viewerRadiusNM: storedFigure(VIEWER_RADIUS_KEY, validRadius, DEFAULT_AERODROME_RADIUS_NM),
});

export function setNotamSource(s: NotamSource): void {
	notamSource.source = s;
	if (s === 'sofia') {
		removeItem(LS_KEY);
	} else {
		writeItem(LS_KEY, s);
	}
}

/** Unfold the fetch view's SOFIA options, or fold them back to the line
 *  naming what SOFIA is asked, and remember it (stored only while open). */
export function setSofiaOptionsOpen(open: boolean): void {
	notamSource.sofiaOptionsOpen = open;
	if (open) {
		writeItem(OPTIONS_OPEN_KEY, 'on');
	} else {
		removeItem(OPTIONS_OPEN_KEY);
	}
}

/** Set the NOTAM Viewer's SOFIA corridor, a half-width SOFIA accepts (1 to
 *  99 NM, the viewer's corridor feeding SOFIA alone), stored while off its
 *  default. */
export function setViewerCorridorNM(nm: number): void {
	if (!validCorridor(nm)) {
		return;
	}
	notamSource.viewerCorridorNM = nm;
	if (nm === DEFAULT_CORRIDOR_RADIUS_NM) {
		removeItem(VIEWER_CORRIDOR_KEY);
	} else {
		writeItem(VIEWER_CORRIDOR_KEY, String(nm));
	}
}

/** Set the NOTAM Viewer's SOFIA radius, a whole number of NM from 1 to the
 *  most SOFIA accepts, stored while off its default. */
export function setViewerRadiusNM(nm: number): void {
	if (!validRadius(nm)) {
		return;
	}
	notamSource.viewerRadiusNM = nm;
	if (nm === DEFAULT_AERODROME_RADIUS_NM) {
		removeItem(VIEWER_RADIUS_KEY);
	} else {
		writeItem(VIEWER_RADIUS_KEY, String(nm));
	}
}

/** SOFIA's options back to their defaults, in place: folded, and the
 *  viewer's corridor and radius (Restore default settings, in both apps,
 *  which share one storage on loxodrome.fr). */
export function restoreSofiaOptionsDefaults(): void {
	setSofiaOptionsOpen(false);
	setViewerCorridorNM(DEFAULT_CORRIDOR_RADIUS_NM);
	setViewerRadiusNM(DEFAULT_AERODROME_RADIUS_NM);
}

/** Whether ANY NOTAM fetch is running, whichever source and whichever button
 *  started it. Every fetch commits by replacing notamState.rawText and
 *  re-parsing, so two in flight means the slower one silently replaces the
 *  briefing the faster one just landed: this is the one predicate the fetch
 *  entry points and their buttons ask, the airport panel's included (its
 *  fetch amends the very briefing a tab fetch would replace). */
export function notamFetchBusy(): boolean {
	return autorouter.fetching !== null || sofia.fetching || aerodromeRefresh.fetching !== null;
}

/** What a route fetch did: committed a briefing, refused an answer short of
 *  the loaded briefing (`wholeOnly`), failed, stopped by the pilot before
 *  anything it may commit landed, or started nothing (another fetch
 *  running, no proxy, no route, a period already past). */
export type FetchOutcome = 'committed' | 'refused' | 'failed' | 'stopped' | 'skipped';
