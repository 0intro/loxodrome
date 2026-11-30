/* Top-level fetch orchestrator: validate inputs, derive the ICAO list from
 * the current viewport, page through /notam, hand the rows to the parser.
 *
 * The transport (autorouter -> proxy -> proxied JSON) is in session.ts;
 * the viewport math is in viewport.ts; this module is the user-visible
 * action behind the NotamLoader's "Fetch this view" row. */

import { t } from '$lib/state/i18n.svelte';
import { errorTextOf } from '$lib/i18n/errorText';
import { airspacesOver, firIdent } from '$lib/data/airspaces';
import { DEFAULT_CORRIDOR_RADIUS_NM } from '$lib/route/notamCorridor';
import { NM_TO_METERS } from '$lib/notam/units';
import { askableFirRings, boxCovered, corridorsCovered, pointsCovered, type FirRing } from '$lib/route/firRings';
import { notamBlocks } from '$lib/notam/parser';
import { rowToIcaoText, type AutorouterRow } from './client';
import { getJson } from './session';
import { autorouter, proxyBase } from './state.svelte';
import {
	MAX_VIEWPORT_DEG_PER_SIDE,
	describeEmptyViewport,
	routeIcaos,
	unionRouteIcaos,
	viewportBbox,
	viewportIcaos,
	viewportTooLarge,
} from './viewport';
import {
	airportByIdent,
	ensureAirports,
	ensureAirspaces,
	ensureNavaids,
	firRingsLoaded,
	getAirspaces,
} from '$lib/state/data.svelte';
import type { FetchScope } from '$lib/state/fetchScope.svelte';
import { briefingGeneration, commitBriefing } from '$lib/state/notam.svelte';
import { notamFetchBusy, type FetchOutcome } from '$lib/state/notamSource.svelte';
import { routes, routeSettings } from '$lib/state/route.svelte';

// Per-call `itemas` chunk size. autorouter silently drops entries past an
// undocumented cutoff; passing the whole viewport at once means the
// airports past that point return no NOTAMs even when they exist. The
// sibling Go client, internal/autorouter of github.com/0intro/notam, pins
// this at maxCodes = 40. We use the same value here.
const ITEMAS_CHUNK_SIZE = 40;

// Forward-looking window the request asks for; NOTAMs starting later than
// this aren't returned.
export const VALIDITY_WINDOW_DAYS = 30;

export async function fetchNotamsForViewport(): Promise<void> {
	// Decline before touching any status field, so a call made while another
	// fetch runs cannot clobber that fetch's report. Every source counts: all
	// three fetches commit through commitBriefing, replacing one briefing.
	if (notamFetchBusy()) {
		return;
	}
	// Claim the shared status for this button before the pre-flight guards
	// below, which report an error without ever reaching `fetching`.
	autorouter.error = null;
	autorouter.lastKind = 'viewport';

	if (!autorouter.proxyUrl) {
		autorouter.error = () => t.errors.proxyNotConfigured;
		return;
	}

	// Hard viewport-size limit. Whole-world doesn't work: 41k airports
	// would explode the call count.
	const bbox = viewportBbox();
	if (bbox && viewportTooLarge(bbox)) {
		const latH = bbox.maxLat - bbox.minLat;
		const lonW = bbox.maxLon - bbox.minLon;
		const hDeg = latH.toFixed(0);
		const wDeg = lonW.toFixed(0);
		autorouter.error = () =>
			t.errors.viewportTooLarge({ hDeg, wDeg, maxDeg: MAX_VIEWPORT_DEG_PER_SIDE });
		return;
	}

	autorouter.fetching = 'viewport';
	try {
		// Ensure reference datasets are loaded before we look up airports
		// / FIRs by viewport. Normally they are by the time the user
		// opens the panel; on a cold session they may not be.
		await Promise.all([ensureAirports(), ensureAirspaces()]);

		// The exact region this fetch covers; viewportIcaos() selects its
		// airports + FIRs from this same box. Captured before the await so it
		// matches what we fetch even if the user pans while paging. A viewport
		// IS a rectangle, so here the box is the exact test and not a
		// simplification of one.
		const box = viewportBbox();
		if (box && !firsKnown((rings) => boxCovered(box, rings))) {
			autorouter.error = () => t.errors.firRingsMissing;
			return;
		}
		const { airports, firs } = viewportIcaos();
		const fetchScope: FetchScope | null = box ? { kind: 'bbox', bbox: box } : null;
		const itemas = [...airports, ...firs];
		if (itemas.length === 0) {
			autorouter.error = describeEmptyViewport();
			return;
		}

		const window = requestWindow();
		const { rows, partial } = await fetchAllNotamRows(itemas, window);

		// Reconstruct ICAO text per row and run it through the existing
		// parser. Same E-section coord extraction + Q-line fallback as
		// paste/upload: PSN markers (red) when the comment has parseable
		// coordinates, qualifier-line markers (blue) when it doesn't.
		// fetchScope restricts the displayed NOTAMs to those whose area of
		// effect reaches this viewport: a fetch pulls in every FIR overlapping
		// the view, and each FIR returns NOTAMs spread across its whole
		// (multi-hundred-NM) extent, so without it the map fills with NOTAMs
		// far outside the screen. briefed is the window the requests asked
		// for, the period whole FIRs were briefed over.
		commitBriefing(
			rows
				.map(rowToIcaoText)
				.filter((s) => s.length > 0)
				.join('\n\n'),
			{
				source: 'autorouter',
				kind: 'viewport',
				briefed: briefedSpan(window),
				partial,
				fetchScope,
				// A map view aims at no flight: its box is all it asked.
				asked: box ? { region: { kind: 'box', bbox: box }, aim: 'period' } : null,
			},
		);
		// Don't fit the map: the user just picked the viewport by
		// panning, so re-centring fights their intent. The Fit button
		// in the toolbar is still there for an explicit recentre.
	} catch (e) {
		autorouter.error = errorTextOf(e);
	} finally {
		autorouter.fetching = null;
	}
}

/** A route track's label, "LFPL-LFPK", from its endpoints' idents, else its
 *  rank. */
function trackLabel(waypoints: readonly { ident?: string | undefined }[], i: number): string {
	const a = waypoints[0]?.ident?.trim();
	const b = waypoints[waypoints.length - 1]?.ident?.trim();
	return a && b ? (a === b ? a : `${a}-${b}`) : `#${i + 1}`;
}

/** Fetch NOTAMs for every drawn route: derive the airports within each route's
 *  corridor plus the FIRs each corridor crosses, union (and dedup) those ICAO
 *  sets, page through /notam for them, and gate the display to the union of the
 *  corridor bounding boxes. Parallels fetchNotamsForViewport but keyed off the
 *  routes instead of the viewport. */
export async function fetchNotamsForRoute(opts: { wholeOnly?: boolean; since?: number } = {}): Promise<FetchOutcome> {
	if (notamFetchBusy()) {
		return 'skipped';
	}
	autorouter.error = null;
	autorouter.lastKind = 'route';

	if (!autorouter.proxyUrl) {
		autorouter.error = () => t.errors.proxyNotConfigured;
		return 'skipped';
	}
	// Every route with a drawable corridor (the empty / single-waypoint ones are
	// skipped, not an error, so a half-built route doesn't block the rest).
	const drawn = routes.list.filter((r) => r.waypoints.length >= 2);
	if (drawn.length === 0) {
		autorouter.error = () => t.errors.needTwoWaypoints;
		return 'skipped';
	}

	autorouter.fetching = 'route';
	let outcome: FetchOutcome = 'failed';
	try {
		// Reference datasets: airports for the corridor scan, airspaces for the
		// FIR derivation, navaids so the nav-log frequencies resolve.
		await Promise.all([ensureAirports(), ensureAirspaces(), ensureNavaids()]);

		const radius = routeSettings.corridorRadiusNM;
		const tracks = drawn.map((r) => r.waypoints.map((w) => ({ lat: w.lat, lon: w.lon })));
		if (!firsKnown((rings) => corridorsCovered(tracks, radius * NM_TO_METERS, rings))) {
			autorouter.error = () => t.errors.firRingsMissing;
			return 'failed';
		}
		// Per-route corridors, unioned: dedup the airports + FIRs (a shared one
		// is fetched once) and envelope the corridor boxes for the display gate.
		const { airports, firs } = unionRouteIcaos(
			drawn.map((r) => routeIcaos(r.waypoints, radius)),
		);
		const fetchScope: FetchScope = {
			kind: 'corridor',
			tracks,
			halfWidthNM: radius,
		};
		const itemas = [...airports, ...firs];
		if (itemas.length === 0) {
			autorouter.error = () => t.errors.corridorEmpty;
			return 'failed';
		}

		const window = requestWindow();
		const { rows, partial } = await fetchAllNotamRows(itemas, window);
		// The automatic refresh of a briefing that still covers the plan keeps
		// it over an empty answer.
		// The app's own run drops an answer landing after another briefing
		// was loaded (a paste, a file, a Clear).
		if (opts.since !== undefined && briefingGeneration() !== opts.since) {
			return 'skipped';
		}
		if (opts.wholeOnly && rows.length === 0) {
			autorouter.error = () => t.errors.briefingEmpty;
			return 'refused';
		}
		// fetchScope gates the displayed NOTAMs to the union of the corridors,
		// by the SAME point-to-polyline test that selected the airports above.
		// It used to be the union of their bounding boxes, which on a long
		// diagonal route showed NOTAMs in the box corners well beyond the
		// radius: the selection was exact and the display was not.
		commitBriefing(
			rows
				.map(rowToIcaoText)
				.filter((s) => s.length > 0)
				.join('\n\n'),
			{
				source: 'autorouter',
				kind: 'route',
				briefed: briefedSpan(window),
				partial,
				fetchScope,
				// The corridor it asked, every route landed: the fetch is one
				// request set, committed whole or not at all.
				asked: {
					region: {
						kind: 'tracks',
						tracks: drawn.map((r, i) => ({
							label: trackLabel(r.waypoints, i),
							path: fetchScope.tracks[i],
							landed: true,
							ends: null,
						})),
						halfWidthNM: radius,
					},
					aim: 'flight',
				},
			},
		);
		outcome = 'committed';
	} catch (e) {
		autorouter.error = errorTextOf(e);
	} finally {
		autorouter.fetching = null;
	}
	return outcome;
}

/** Are the FIRs a fetch over some ground asks all known? Always once the
 *  worldwide rings have landed. While they wait for their retry, where the
 *  national rings at hand cover the ground (`covered`, route/firRings.ts). */
function firsKnown(covered: (rings: FirRing[]) => boolean): boolean {
	return firRingsLoaded() || covered(askableFirRings(getAirspaces() ?? []));
}

/** The FIRs the named aerodromes sit in. The fallback for a briefing whose
 *  idents this app's own airports dataset does not carry, so no track can be
 *  drawn through them: an aerodrome briefing that omitted the enroute NOTAMs
 *  of its own FIR would not be one. */
function firsForAerodromes(idents: readonly string[]): string[] {
	const all = getAirspaces();
	if (!all) {
		return [];
	}
	// A local dedup index, not reactive state.
	const out = new Set<string>();
	for (const ident of idents) {
		const ap = airportByIdent(ident);
		if (!ap) {
			continue;
		}
		for (const sp of airspacesOver(all, ap.lat, ap.lon)) {
			const id = firIdent(sp);
			if (id) {
				out.add(id);
			}
		}
	}
	return [...out];
}

/** Fetch NOTAMs for a list of aerodrome idents, plus the FIRs they sit in.
 *
 *  The one autorouter path that needs neither a map viewport nor a route
 *  workspace, which is what a NOTAM viewer has. Unknown idents are still
 *  asked for: the airports dataset is this app's, not the service's, and a
 *  field it does not carry may well be briefed.
 *
 *  The rule behind the display gate, worth stating once: fetchScope is set
 *  when the source returns MORE than was asked for, never when it returns
 *  exactly what was asked for. A corridor request does over-return, because
 *  autorouter answers whole FIRs, so this commits the corridor it briefed;
 *  a briefing too short to draw one commits null and shows whole, every row
 *  of it having been asked for by name. */
export async function fetchNotamsForIdents(idents: readonly string[]): Promise<void> {
	if (notamFetchBusy()) {
		return;
	}
	autorouter.error = null;
	autorouter.lastKind = 'aerodromes';

	if (!autorouter.proxyUrl) {
		autorouter.error = () => t.errors.proxyNotConfigured;
		return;
	}
	if (idents.length === 0) {
		autorouter.error = () => t.errors.needAerodrome;
		return;
	}

	autorouter.fetching = 'aerodromes';
	try {
		// Airports to place the idents and resolve the A)-ident links;
		// airspaces for the FIR containment and the airspace links. Not
		// navaids: those are the nav log's need and this app has none.
		await Promise.all([ensureAirports(), ensureAirspaces()]);

		// The TRACK the named aerodromes describe, in the order they were
		// named. With it the briefing is the same shape SOFIA answers for the
		// same question: the aerodromes ALONG the corridor, not only the two
		// typed, and the FIRs the corridor actually crosses.
		const track = idents
			.map((i) => airportByIdent(i))
			.filter((a): a is NonNullable<typeof a> => a !== null)
			.map((a) => ({ lat: a.lat, lon: a.lon }));
		if (
			!firsKnown((rings) =>
				track.length >= 2
					? corridorsCovered([track], DEFAULT_CORRIDOR_RADIUS_NM * NM_TO_METERS, rings)
					: pointsCovered(track, rings),
			)
		) {
			autorouter.error = () => t.errors.firRingsMissing;
			return;
		}
		const corridor = track.length >= 2 ? routeIcaos(track, DEFAULT_CORRIDOR_RADIUS_NM) : null;

		// Every ident is asked for by name whether or not it placed: the
		// airports dataset is this app's, not the service's, and a field it
		// does not carry may well be briefed.
		const named = idents.map((i) => i.toUpperCase());
		const itemas = [
			...new Set(
				corridor
					? [...named, ...corridor.airports, ...corridor.firs]
					: [...named, ...firsForAerodromes(idents)],
			),
		];

		// The gate follows the rule: a scope is set when the source returns MORE
		// than was asked for. A corridor request does, because autorouter
		// answers whole FIRs; without it a 170 NM track answers with every
		// NOTAM in two entire FIRs. It is the corridor itself, so what shows is
		// what SOFIA would have briefed for the same track, and the named idents
		// pass it by name, placed or not: their NOTAMs are what was asked for.
		// Without a track there is nothing to gate against.
		const fetchScope: FetchScope | null =
			track.length >= 2
				? { kind: 'corridor', tracks: [track], halfWidthNM: DEFAULT_CORRIDOR_RADIUS_NM, named }
				: null;

		const window = requestWindow();
		const { rows, partial } = await fetchAllNotamRows(itemas, window);
		commitBriefing(
			rows
				.map(rowToIcaoText)
				.filter((s) => s.length > 0)
				.join('\n\n'),
			{
				source: 'autorouter',
				kind: 'aerodromes',
				briefed: briefedSpan(window),
				partial,
				fetchScope,
				// What it asked, for the airport panel: every aerodrome along
				// the track by name, else the named ones alone.
				asked: {
					region: {
						kind: 'tracks',
						tracks: [{ label: named.join('-'), path: track, landed: true, ends: track.length >= 2 ? null : named }],
						halfWidthNM: DEFAULT_CORRIDOR_RADIUS_NM,
					},
					aim: 'period',
				},
			},
		);
	} catch (e) {
		autorouter.error = errorTextOf(e);
	} finally {
		autorouter.fetching = null;
	}
}

interface RequestWindow {
	startSec: number;
	endSec: number;
}

/** The validity window a request asks for, epoch seconds: now to the 30-day
 *  look-ahead. Taken once per fetch, so every chunk asks the same window and
 *  the caller knows which one was asked. */
function requestWindow(): RequestWindow {
	const startSec = Math.floor(Date.now() / 1000);
	return { startSec, endSec: startSec + VALIDITY_WINDOW_DAYS * 86400 };
}

/** The period a fetch over `w` briefed, epoch milliseconds: autorouter
 *  returns every NOTAM whose validity overlaps the window, schedules
 *  regardless. */
function briefedSpan(w: RequestWindow): { from: number; to: number } {
	return { from: w.startSec * 1000, to: w.endSec * 1000 };
}

/** The rows of a fetch, and the codes whose own pages came back short of
 *  the total they stated. */
interface NotamRows {
	rows: AutorouterRow[];
	partial: string[];
}

/** A page's rows, autorouter's most. */
const PAGE_ROWS = 100;

async function fetchAllNotamRows(itemas: string[], window: RequestWindow, signal?: AbortSignal): Promise<NotamRows> {
	const all: AutorouterRow[] = [];
	const partial: string[] = [];
	// Chunk the ICAO list so the API can't silently drop entries past an
	// undocumented cutoff. Each chunk paginates independently via offset.
	for (let i = 0; i < itemas.length; i += ITEMAS_CHUNK_SIZE) {
		const chunk = itemas.slice(i, i + ITEMAS_CHUNK_SIZE);
		all.push(...(await fetchChunk(chunk, window.startSec, window.endSec, partial, signal)));
	}
	// parseNotams dedupes by NOTAM id at the parse step, so the same
	// NOTAM returned by two chunks (e.g. AE-scope on both an airport and
	// its FIR) collapses to one entry downstream.
	return { rows: all, partial };
}

/** The NOTAMs filed under one aerodrome, for its panel (state/aerodromeNotams.ts):
 *  `itemas` names the ident ALONE, never its FIRs, since the answer replaces
 *  exactly the aerodrome's own NOTAMs in a briefing that keeps everything else.
 *  One ICAO block per NOTAM whose Item A) names the ident, reconstructed like
 *  every autorouter row; a row that rebuilds into no NOTAM header is left out
 *  (its text would read as the tail of whichever NOTAM it followed).
 *  `briefed` is the window asked for, which is what this source's selection
 *  covers: autorouter returns what overlaps it, schedules regardless.
 *  `whole` is false where the ident's pages came back short of the total
 *  they stated, an answer that withdraws nothing.
 *
 *  Reports to its caller only: autorouter.error and autorouter.fetching belong
 *  to the NOTAMs tab's own buttons. */
export async function fetchAerodromeFromAutorouter(
	ident: string,
	signal: AbortSignal,
): Promise<{ answer: string[]; briefed: { from: number; to: number }; whole: boolean }> {
	const id = ident.toUpperCase();
	const window = requestWindow();
	const { rows, partial } = await fetchAllNotamRows([id], window, signal);
	const answer: string[] = [];
	for (const row of rows) {
		const itema = Array.isArray(row.itema) ? row.itema : String(row.itema ?? '').split(/\s+/);
		if (!itema.some((code) => code.toUpperCase() === id)) {
			continue;
		}
		const text = rowToIcaoText(row);
		if (notamBlocks(text).length === 1) {
			answer.push(text);
		}
	}
	return { answer, briefed: briefedSpan(window), whole: partial.length === 0 };
}

/** The rows of the NOTAMs of `codes`, each once. autorouter pages a query
 *  of several codes wrongly: a later page repeats rows of an earlier one in
 *  place of its own, the same at each request (internal/autorouter of
 *  github.com/0intro/notam, bdb02f1), and its total counts a NOTAM once
 *  per code it names. A part whose first page states more than a page is
 *  split in halves, until each part answers in one page or holds one code,
 *  whose total is its exact count. A code whose pages come back short of
 *  it goes to `partial`. */
async function fetchChunk(
	codes: string[],
	startSec: number,
	endSec: number,
	partial: string[],
	signal?: AbortSignal,
): Promise<AutorouterRow[]> {
	const out: AutorouterRow[] = [];
	const held = new Set<string>();
	let stated: number | undefined;
	let offset = 0;
	for (;;) {
		// A stop between pages ends the loop rather than starting another.
		signal?.throwIfAborted();
		const url =
			proxyBase() +
			'/notam?' +
			new URLSearchParams({
				itemas: JSON.stringify(codes),
				limit: String(PAGE_ROWS),
				offset: String(offset),
				startvalidity: String(startSec),
				endvalidity: String(endSec),
			}).toString();
		const data = await getJson<{ total?: number; rows?: AutorouterRow[] }>(url, signal);
		const rows = data.rows ?? [];
		if (offset === 0) {
			stated = typeof data.total === 'number' ? data.total : undefined;
			if (stated !== undefined && stated > PAGE_ROWS && codes.length > 1) {
				const half = Math.ceil(codes.length / 2);
				const head = await fetchChunk(codes.slice(0, half), startSec, endSec, partial, signal);
				const tail = await fetchChunk(codes.slice(half), startSec, endSec, partial, signal);
				return [...head, ...tail];
			}
		}
		let fresh = 0;
		for (const r of rows) {
			const key = rowKey(r);
			if (!held.has(key)) {
				held.add(key);
				out.push(r);
				fresh++;
			}
		}
		offset += rows.length;
		// An empty page ends the paging, and so does a page of rows read
		// already, which an answer ignoring the offset would send forever.
		// The total ends it too, however many pages it takes: one code of a
		// whole FIR passes 5000 rows on a wide view. Only a reply without a
		// total meets the runaway guard.
		if (fresh === 0 || (stated !== undefined ? offset >= stated : offset >= 5000)) {
			break;
		}
	}
	if (codes.length === 1 && stated !== undefined && held.size < stated) {
		partial.push(codes[0]);
	}
	return out;
}

/** A row's NOTAM: autorouter's id, else its number and locations. */
function rowKey(r: AutorouterRow): string {
	return r.id !== undefined ? String(r.id) : [r.series, r.number, r.year, JSON.stringify(r.itema ?? null)].join('|');
}
