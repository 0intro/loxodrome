/* SIGMET session cache: ONE small global fetch (the two AWC feeds cover
 * the whole world in ~100 KB), TTL-paced, auto-refreshed by the shared
 * minute tick through the MapView ensure effect (the 4a2dafe rules:
 * every attempt stamps its own pacing clock, so outages retry at the TTL,
 * never per minute). Each feed's last answer is held apart and kept
 * through a failure of that feed, a failed refresh and a closed gate: a
 * session keeps what it fetched, and the status says which feed it could
 * not refresh. Reactivity contract (the metarStations one): the
 * normalised list lives in a plain module variable and consumers
 * re-derive through the `seq` counter; ensure-path status writes happen
 * inside untrack(). Everything is gated on display.liveWeather; the map
 * draw additionally on the show-on-map toggle, but a SELECTED sigmet
 * keeps the fetch alive so its panel fills with the layer off (linked
 * lists always show), and so does a planned route, whose advisories the
 * Overview and the print review state (state/planSigmets.svelte.ts). */

import { untrack } from 'svelte';
import { readItem, removeItem, writeItem } from './persist';
import { isFresh } from './asyncCache';
import { display } from './display.svelte';
import { routes } from './route.svelte';
import { ui } from './ui.svelte';
import { activeAltitudeBand } from './filter.svelte';
import { activeEvalWindow } from './notam.svelte';
import { firRowsForIdent } from './data.svelte';
import { pointInRing } from '$lib/data/airspaces';
import { ringAreaM2 } from '$lib/notam/geometry';
import { fetchAirsigmets, fetchIsigmets } from '$lib/weather/awc';
import {
	fromAirsigmet,
	fromIsigmet,
	sigmetActiveDuring,
	sigmetInBand,
	uniqueSigmetIds,
	type Sigmet,
} from '$lib/weather/sigmet';

const SHOW_KEY = 'loxodrome:sigmet-map';
const TTL_MS = 5 * 60_000;

/** The feeds an attempt failed to refresh. */
export type SigmetFeedFailure = 'intl' | 'us' | 'both';

export const sigmets = $state<{
	/** The areas drawn on the map, on from the start (docs/sigmets.md). */
	showOnMap: boolean;
	/** The Weather tab is rendered (its list shows with the map toggle
	 *  off, so it keeps the fetch alive too); session-only. */
	tabOpen: boolean;
	/** The last attempt's outcome ('idle' before the first). */
	status: 'idle' | 'loading' | 'ok' | 'error';
	/** The feeds the last attempt failed to refresh, set with 'error'. */
	failed: SigmetFeedFailure | null;
	/** The first failure's wire line, in English (docs/i18n.md rule 7). */
	error: string | null;
	/** When both feeds last answered: the age of what the list holds. */
	fetchedAtMs: number;
	/** Bumped per settled attempt and per Refresh: consumers re-derive
	 *  through it. */
	seq: number;
}>({
	showOnMap: readItem(SHOW_KEY) !== 'off',
	tabOpen: false,
	status: 'idle',
	failed: null,
	error: null,
	fetchedAtMs: 0,
	seq: 0,
});

export function setShowSigmetsOnMap(on: boolean): void {
	sigmets.showOnMap = on;
	if (on) {
		removeItem(SHOW_KEY);
	} else {
		writeItem(SHOW_KEY, 'off');
	}
}

// Plain (non-reactive) bookkeeping; see the contract in the header.
/** Each feed's last answer. `all` is their merge. */
const held: { intl: Sigmet[]; us: Sigmet[] } = { intl: [], us: [] };
let all: Sigmet[] = [];
/** Which feeds the last settled attempt brought. A feed that failed keeps
 *  its last answer held, which lacks what was issued since. */
const lastAnswer = { intl: false, us: false };
/** When each feed last answered, 0 before its first answer: the age of
 *  what a failed refresh leaves held. */
const answeredAtMs = { intl: 0, us: 0 };
/** Whether an attempt has settled: before one, no feed has failed yet. */
let settled = false;
/** Which feeds the attempt before the last brought, null before two have
 *  settled: what tells a recovery from a first answer. */
let previousAnswer: { intl: boolean; us: boolean } | null = null;
let inflight: Promise<void> | null = null;
/** When the last attempt settled, answered or failed: what paces the next
 *  one. A Refresh zeroes it. */
let attemptedAtMs = 0;

/** Whether anything needs the SIGMET set: the map layer, the Weather
 *  tab's list, an open sigmet panel (which must fill even with the layer
 *  off), or a planned route. Tracked. */
export function sigmetsWanted(): boolean {
	return (
		sigmets.showOnMap ||
		sigmets.tabOpen ||
		ui.detail?.kind === 'sigmet' ||
		routes.list.some((r) => r.waypoints.length >= 2)
	);
}

/** A settled feed's failure as its wire line, null when it answered. */
function failureOf(r: PromiseSettledResult<unknown>): string | null {
	if (r.status === 'fulfilled') {
		return null;
	}
	return r.reason instanceof Error ? r.reason.message : String(r.reason);
}

/** Start (or keep) the global fetch. Cheap when fresh. Every attempt
 *  stamps the pacing clock, so the minute tick retries a failure at the
 *  TTL. A feed that fails keeps its last answer beside the other's (a
 *  safety layer degrades, never blanks), and the outcome stands until the
 *  next attempt, whatever the gate does meanwhile. */
export function ensureSigmets(nowMs = Date.now()): void {
	if (!display.liveWeather || !sigmetsWanted()) {
		return;
	}
	if (inflight || isFresh(attemptedAtMs, TTL_MS, nowMs)) {
		return;
	}
	untrack(() => {
		if (all.length === 0) {
			sigmets.status = 'loading';
		}
	});
	// Each feed is normalised inside its own promise, so a record the
	// normaliser cannot read fails that feed, which the tab and the map say.
	inflight = Promise.allSettled([
		fetchIsigmets().then((records) => records.map(fromIsigmet)),
		fetchAirsigmets().then((records) => records.map(fromAirsigmet)),
	])
		.then(([intl, us]) => {
			attemptedAtMs = Date.now();
			if (intl.status === 'fulfilled') {
				held.intl = intl.value;
				answeredAtMs.intl = attemptedAtMs;
			}
			if (us.status === 'fulfilled') {
				held.us = us.value;
				answeredAtMs.us = attemptedAtMs;
			}
			previousAnswer = settled ? { ...lastAnswer } : null;
			lastAnswer.intl = intl.status === 'fulfilled';
			lastAnswer.us = us.status === 'fulfilled';
			settled = true;
			const intlError = failureOf(intl);
			const usError = failureOf(us);
			if (intlError === null || usError === null) {
				all = uniqueSigmetIds([...held.intl, ...held.us]);
			}
			sigmets.seq++;
			if (intlError === null && usError === null) {
				sigmets.status = 'ok';
				sigmets.failed = null;
				sigmets.error = null;
				sigmets.fetchedAtMs = attemptedAtMs;
				return;
			}
			sigmets.status = 'error';
			sigmets.failed = intlError === null ? 'us' : usError === null ? 'intl' : 'both';
			sigmets.error = intlError ?? usError;
		})
		.finally(() => {
			inflight = null;
		});
}

/** A fresh set for a print: asks again past the TTL, or at once after an
 *  attempt that failed a feed, and settles once that attempt has (at once
 *  while the gate is closed). */
export function sigmetsSettled(nowMs = Date.now()): Promise<void> {
	if (!inflight && attemptedAtMs > 0 && !(lastAnswer.intl && lastAnswer.us)) {
		attemptedAtMs = 0;
	}
	ensureSigmets(nowMs);
	return inflight ?? Promise.resolve();
}

/** Whether the last attempt brought the feeds a plan needs, the
 *  international one always and the US one for a plan reaching the
 *  Americas: what lets a surface say none meets the plan rather than that
 *  it cannot tell. Tracked via seq. */
export function sigmetsKnown(needUs = false): boolean {
	void sigmets.seq;
	return lastAnswer.intl && (!needUs || lastAnswer.us);
}

/** West of this longitude a plan or a view reaches the Americas, where
 *  AWC's US feed holds the domestic advisories. */
export const AMERICAS_LON = -30;

/** Whether a view reaches the Americas, its edges as Leaflet gives them,
 *  unwrapped once a pan crosses the antimeridian. */
export function viewReachesAmericas(west: number, east: number): boolean {
	const span = east - west;
	// The west edge in [-180, 180): a view reaches the Americas from there,
	// or past the antimeridian, which they lie east of.
	const w = ((((west + 180) % 360) + 360) % 360) - 180;
	return span >= 360 || w < AMERICAS_LON || w + span >= 180;
}

/** A failed refresh of the feeds a surface needs. */
export interface SigmetOutage {
	/** When the failed feeds last answered, the oldest of them: 0 when one
	 *  never has. */
	sinceMs: number;
	/** The feed that failed when the surface needs both and the other
	 *  answered, null when every feed it needs failed. */
	feed: 'intl' | 'us' | null;
}

/** The outage of the SIGMET feeds a surface needs, the international one
 *  and the US one with `needUs`: the last settled attempt failed one of
 *  them. Null while they answered and before any attempt settled. It
 *  stands through a retry until the retry settles. Tracked via seq. */
export function sigmetOutage(needUs: boolean): SigmetOutage | null {
	if (sigmetsKnown(needUs) || !settled) {
		return null;
	}
	const failed = (['intl', 'us'] as const).filter((f) => (f === 'intl' || needUs) && !lastAnswer[f]);
	return {
		sinceMs: Math.min(...failed.map((f) => answeredAtMs[f])),
		feed: needUs && failed.length === 1 ? failed[0] : null,
	};
}

/** The outage the map says, over the view it shows (`coverage.viewport`),
 *  while its layer draws the advisories. Tracked. */
export function sigmetMapOutage(view: { minLon: number; maxLon: number } | null): SigmetOutage | null {
	if (!display.liveWeather || !sigmets.showOnMap) {
		return null;
	}
	return sigmetOutage(view !== null && viewReachesAmericas(view.minLon, view.maxLon));
}

/** Whether the map has a recovery to say over the view it shows, while its
 *  layer draws the advisories: the last attempt brought the feeds the view
 *  needs, and the one before it failed one of them. Tracked via seq. */
export function sigmetMapRecovered(view: { minLon: number; maxLon: number } | null): boolean {
	if (!display.liveWeather || !sigmets.showOnMap) {
		return false;
	}
	const needUs = view !== null && viewReachesAmericas(view.minLon, view.maxLon);
	// sigmetsKnown reads seq, and before the plain bookkeeping, so a caller
	// tracks every settle whatever the answer was.
	if (!sigmetsKnown(needUs) || previousAnswer === null) {
		return false;
	}
	return !previousAnswer.intl || (needUs && !previousAnswer.us);
}

/** Every advisory held, whatever the viewing period and level band: what a
 *  surface about the planned flight judges. Tracked via seq. */
export function allSigmets(): Sigmet[] {
	void sigmets.seq;
	return all;
}

/** Refetch on the next ensure pass (the Refresh button). What is held stays
 *  listed and drawn until an answer replaces it. */
export function refreshSigmets(): void {
	attemptedAtMs = 0;
	sigmets.status = 'loading';
	sigmets.seq++;
}

/** The advisories active in the evaluation window (the viewing period when set,
 *  else now onwards on the minute tick) and overlapping the altitude
 *  filter band. Tracked via seq / the window / the band. */
export function visibleSigmets(): Sigmet[] {
	void sigmets.seq;
	const w = activeEvalWindow();
	const band = activeAltitudeBand();
	return all.filter((s) => sigmetActiveDuring(s, w.from, w.to) && sigmetInBand(s, band));
}

/** The rings a sigmet draws: its own, one per area, else the loaded rings
 *  of its FIR (a FIR-wide advisory, several rows per ident being normal).
 *  Reactive on the airspace dataset load through firRowsForIdent. */
export function sigmetRings(s: Sigmet): [number, number][][] {
	if (s.rings.length > 0) {
		return s.rings;
	}
	if (!s.fir) {
		return [];
	}
	return firRowsForIdent(s.fir)
		.map((a) => a.ring)
		.filter((r) => r.length >= 3);
}

/** One advisory by id, from the full set (selection is filter-independent
 *  so an expired selection still shows its panel). */
export function sigmetById(id: string): Sigmet | null {
	void sigmets.seq;
	return all.find((s) => s.id === id) ?? null;
}

/** The selected sigmet, once the cache holds it. */
export function selectedSigmet(): Sigmet | null {
	return ui.detail?.kind === 'sigmet' ? sigmetById(ui.detail.id) : null;
}

/** An advisory under the point, with the footprint of the RING that contained
 *  it: what the click resolver ranks against the other area kinds. A FIR-wide
 *  advisory has no ring of its own and is hit-tested against its FIR's rows, so
 *  measuring the advisory rather than the ring would leave it unmeasurable. */
export interface SigmetAreaHit {
	sigmet: Sigmet;
	areaM2: number;
}

/** The smallest visible advisory containing the point; the map hit-test
 *  (gated on the toggle: a hidden layer is not clickable, the house
 *  invariant; panel links still reach hidden advisories). */
export function sigmetAreaAt(lat: number, lon: number): SigmetAreaHit | null {
	if (!display.liveWeather || !sigmets.showOnMap) {
		return null;
	}
	let best: SigmetAreaHit | null = null;
	for (const s of visibleSigmets()) {
		for (const ring of sigmetRings(s)) {
			if (pointInRing(lat, lon, ring)) {
				// Same shoelace ordering this always used, now in the metres
				// the cross-kind ranking needs: the cos(lat) scale is monotone,
				// so the advisory this picks is unchanged.
				const areaM2 = ringAreaM2(ring);
				if (!best || areaM2 < best.areaM2) {
					best = { sigmet: s, areaM2 };
				}
				break;
			}
		}
	}
	return best;
}

/** The same answer without the footprint, for callers that only need the row. */
export function sigmetAt(lat: number, lon: number): Sigmet | null {
	return sigmetAreaAt(lat, lon)?.sigmet ?? null;
}

/** Every visible advisory containing the point (the context menu). */
export function sigmetsAt(lat: number, lon: number): Sigmet[] {
	if (!display.liveWeather || !sigmets.showOnMap) {
		return [];
	}
	return visibleSigmets().filter((s) =>
		sigmetRings(s).some((ring) => pointInRing(lat, lon, ring)),
	);
}
