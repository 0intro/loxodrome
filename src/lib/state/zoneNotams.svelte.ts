/* The zone NOTAMs of the five French FIRs, series R and Z (the restricted,
 * danger and temporary zones, and the RTBA), which the proxy answers every
 * client with (/notam/fr-zones, workers.md). Both apps ask for them while
 * their map lies over France outside the loaded briefing, the flight app
 * behind Fetch NOTAMs for the planned flight (MapView), the NOTAM Viewer
 * behind its own switch (NotamMapView, display.viewerZoneNotams), and hold
 * the answer in memory with its age, live data never stored (offline.md).
 *
 * The answer stays out of the loaded briefing and its list. It joins the
 * activation periods every zone state reads (notam.svelte.ts joinNotams), so
 * it adds the activations it holds, and a zone's silence stays the loaded
 * briefing's to judge: the query holds what is filed under the five FIRs,
 * while a third of France's activation NOTAMs are filed under an aerodrome
 * (R3249/26 activates LF-R 185 under LFLP). An RTBA zone's silence is the
 * answer's too, by the briefing's rule: the day's programme comes whole
 * under the FIRs (notam.svelte.ts answerKnowsRtba). A NOTAM of it creating a zone
 * of its own is drawn with the briefing's (notam.svelte.ts drawnNotams),
 * addressed by a negative index (answerIndex), its panel opened from the
 * map and from an alert. An answer no newer one follows within
 * ZONE_MAX_AGE_MS is let go: live data holds only while the map keeps it
 * fresh. docs/zone-activity.md. */

import { proxyBase } from '$lib/autorouter/state.svelte';
import { rowToIcaoText, type AutorouterRow } from '$lib/autorouter/client';
import { parseNotams } from '$lib/notam';
import type { Notam } from '$lib/notam/types';
import type { Bbox } from '$lib/notam/geometry';
import { closeNotamMenu } from './notamMenu.svelte';
import { closeDetail, ui } from './ui.svelte';

export const zoneNotamState = $state<{
	at: number | null;
	notams: Notam[];
	positionless: string[];
	complete: boolean;
	error: string | null;
}>({
	at: null,
	notams: [],
	// The texts of the rows the parse left with no position, which the RTBA
	// reader reads for programmes (notam.svelte.ts joinedRtbaUnread).
	positionless: [],
	// The proxy's paging reached the end of autorouter's answer: an answer
	// cut short adds its activations alone.
	complete: true,
	error: null,
});

/** How often the map asks again while it wants them: the proxy's edge
 *  keeps an answer five minutes. */
export const ZONE_REFRESH_MS = 5 * 60_000;
/** How long an answer holds with no newer one, three refreshes. */
export const ZONE_MAX_AGE_MS = 15 * 60_000;
/** How long one ask may take, the budget of the app's autorouter fetches
 *  through the proxy (autorouter/session.ts): an ask in flight holds every
 *  later one. */
export const ZONE_FETCH_TIMEOUT_MS = 30_000;
/** A box around metropolitan France and its coasts, the five FIRs the
 *  answer covers, the edges of the neighbours inside it: both apps'
 *  privacy texts name its bounds. */
export const METRO_FRANCE: Bbox = { minLat: 41.2, maxLat: 51.2, minLon: -5.6, maxLon: 9.8 };

let inflight: Promise<void> | null = null;
let askedAt = Number.NEGATIVE_INFINITY;
let expiry: ReturnType<typeof setTimeout> | null = null;

/** Ask the proxy again, once per ZONE_REFRESH_MS. */
export function refreshZoneNotams(nowMs = Date.now()): Promise<void> | null {
	if (inflight || nowMs - askedAt < ZONE_REFRESH_MS) {
		return inflight;
	}
	askedAt = nowMs;
	inflight = (async () => {
		try {
			const res = await fetch(`${proxyBase()}/notam/fr-zones`, {
				cache: 'no-store',
				signal: AbortSignal.timeout(ZONE_FETCH_TIMEOUT_MS),
			});
			if (!res.ok) {
				throw new Error(`HTTP ${res.status}`);
			}
			const body = (await res.json()) as { at?: unknown; rows?: unknown; complete?: unknown };
			// A body of another shape is a failure, the answer held kept to
			// its own lapse.
			if (typeof body.at !== 'number' || !Array.isArray(body.rows)) {
				// i18n-ignore: wire diagnostic, stays EN (docs/i18n.md rule 7)
				throw new Error('malformed answer');
			}
			applyZoneAnswer(body.at, body.rows as AutorouterRow[], body.complete === true);
		} catch (e) {
			zoneNotamState.error = e instanceof Error ? e.message : String(e);
		} finally {
			inflight = null;
		}
	})();
	return inflight;
}

/** Ask again each time ZONE_REFRESH_MS runs out after the last fetch, the
 *  first time from now: a caller's view may change between, which restarts
 *  no period. Returns the cancel. */
export function scheduleZoneRefresh(ask: () => void): () => void {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const next = (): void => {
		const due = ZONE_REFRESH_MS - (Date.now() - askedAt);
		timer = setTimeout(
			() => {
				ask();
				next();
			},
			due > 0 ? due : ZONE_REFRESH_MS,
		);
	};
	next();
	return () => clearTimeout(timer);
}

/** The index the answer's `i`th NOTAM takes beside the loaded briefing's:
 *  -1 for its first, so the map, the panel and a selection address it apart
 *  (notam.svelte.ts notamAt). */
export function answerIndex(i: number): number {
	return -1 - i;
}

/** When the answer held was made, where the proxy says it cut it short
 *  (`complete` false): the zones list says so. Null otherwise. */
export function zoneAnswerCutAt(): number | null {
	return zoneNotamState.at !== null && !zoneNotamState.complete ? zoneNotamState.at : null;
}

/** The answer's position a negative index names (answerIndex's inverse). */
export function answerSlot(index: number): number {
	return -1 - index;
}

/** Hold an answer: its rows read as the NOTAMs they are, until
 *  ZONE_MAX_AGE_MS passes with no newer one, a cut answer with no row too.
 *  `complete` is the proxy's word that its paging reached the end, an
 *  answer stating none read as cut. Rows that throw as they are read leave
 *  the answer held as it was, to its own lapse. A panel
 *  open on one of its NOTAMs, the panel's way back and the Q-radius circle
 *  follow their NOTAM's entry into the new answer, and let go where it is
 *  gone. */
export function applyZoneAnswer(at: number, rows: readonly AutorouterRow[], complete = true): void {
	const positionless: string[] = [];
	const notams =
		rows.length > 0 ? parseNotams(rows.map(rowToIcaoText).join('\n\n'), { onUnplaced: (content) => positionless.push(content) }) : [];
	if (expiry !== null) {
		clearTimeout(expiry);
		expiry = null;
	}
	if (rows.length > 0 || !complete) {
		expiry = setTimeout(() => {
			expiry = null;
			applyZoneAnswer(at, []);
			zoneNotamState.at = null;
		}, ZONE_MAX_AGE_MS);
	}
	const old = zoneNotamState.notams;
	// The stacked-NOTAM menu selects by index into the answer this replaces.
	closeNotamMenu();
	zoneNotamState.notams = notams;
	zoneNotamState.positionless = positionless;
	zoneNotamState.at = at;
	zoneNotamState.complete = complete;
	zoneNotamState.error = null;
	// An index into the old answer follows its NOTAM into the new one, by
	// its id and its rank among that NOTAM's entries: null where it is gone.
	const follow = (index: number): number | null => {
		const slot = answerSlot(index);
		const n = old[slot];
		if (n === undefined) {
			return null;
		}
		const rank = old.slice(0, slot).filter((m) => m.id === n.id).length;
		const i = zoneNotamState.notams.flatMap((m, j) => (m.id === n.id ? [j] : []))[rank];
		return i === undefined ? null : answerIndex(i);
	};
	const d = ui.detail;
	if (d?.kind === 'notam' && d.index < 0) {
		const i = follow(d.index);
		if (i === null) {
			closeDetail();
		} else if (i !== d.index) {
			ui.detail = { ...d, index: i };
		}
	}
	const back = ui.detailBack;
	if (back?.kind === 'notam' && back.index < 0) {
		const i = follow(back.index);
		if (i !== back.index) {
			ui.detailBack = i === null ? null : { ...back, index: i };
		}
	}
	if (ui.qRadiusIndex !== null && ui.qRadiusIndex < 0) {
		const i = follow(ui.qRadiusIndex);
		if (i !== ui.qRadiusIndex) {
			ui.qRadiusIndex = i;
		}
	}
}
