/* Geometric link between NOTAMs and airspaces.
 *
 * The two helpers both read `filteredNotams()` and the loaded airspace list so
 * any active filter (date, altitude, status, kind, text) propagates without
 * extra wiring, the activation links adding the France-wide zone answer's
 * NOTAMs (activationListNotams). Reading them inside a derived/template
 * expression tracks everything they touch. */

import type { Airspace } from '$lib/data/airspaces';
import { activationFirPublisher, linksActivations } from '$lib/data/publishers';
import {
	compareAirspaceByBand,
	firIdent,
	inAirspace,
	isFlightPlanBuffer,
} from '$lib/data/airspaces';
import { bandIntersects, notamBandFt } from '$lib/vertical/limits';
import {
	bboxesOverlap,
	notamBbox,
	pointCircleInRing,
	ringsOverlap,
} from '$lib/notam/geometry';
import {
	controlAirspaceType,
	isActivationQCode,
	isFlightInfoServiceQCode,
} from '$lib/notam/qcode';
import { notamEText } from '$lib/notam/sections';
import {
	hasRestrictedAreaSubject,
	isTriggerNotam,
	notamReferences,
	notamReplacement,
} from '$lib/notam/relations';
import {
	extractActivatedSups,
	extractAipSups,
	extractAipSupsFor,
	notamSupPublisher,
} from '$lib/notam/aipSup';
import {
	AIRSPACE_ID_RE,
	bracketSubLetters,
	cbaNameKey,
	designatorKey,
	extractCbaCitations,
	extractCitedDesignators,
	extractBareDesignatorIds,
	extractGermanSectors,
	extractSpacedSubZoneIds,
	type GermanSectors,
	extractUsSuaCitations,
	jammedSubZoneKeys,
	notamPublisher,
	usSuaCitable,
} from '$lib/notam/airspaceIds';
import { isReferenceContext } from '$lib/notam/citationContext';
import {
	isRtbaActivationNotam,
	parseRtbaZones,
	rtbaZoneActivations,
	type RtbaActivation,
} from '$lib/notam/rtba';
import { NM_TO_METERS } from '$lib/notam/units';
import { radiusToNM } from '$lib/notam/radius';
import type { Notam } from '$lib/notam/types';
import {
	activationListNotams,
	activeEvalWindow,
	answerOnlyNotams,
	firNotamIndex,
	notamState,
	filteredNotams,
	rawIndexedNotams,
	scopedNotams,
	type IndexedNotam,
} from './notam.svelte';
import { getAirspaces } from './data.svelte';
import { activeAltitudeBand } from './filter.svelte';
import type { Publisher } from './layers.svelte';

/** Mirrors entryPasses() in airspaceLayer.ts so airspacesForNotam respects
 *  the same altitude filter that hides airspaces on the map. */
function airspacePassesAltitude(
	a: Airspace,
	band: { floor: number; ceiling: number } | null,
): boolean {
	if (!band) {
		return true;
	}
	return bandIntersects(a.vLower, a.vUpper, band);
}

/** NOTAM vertical band (operational F)/G) items first, else the Q-line
 *  band, per OPADD) vs airspace vertical limits, in feet. Datum-aware and
 *  conservative on both sides; a NOTAM with no vertical statement or an
 *  airspace with a missing side keeps the pair. */
function altitudesOverlap(n: Notam, a: Airspace): boolean {
	const nb = notamBandFt(n.fgLower, n.fgUpper, n.qualifier);
	if (!nb) {
		return true;
	}
	return bandIntersects(a.vLower, a.vUpper, { floor: nb.floor, ceiling: nb.ceiling });
}

/** Tolerance (metres) for matching a Q-line fallback coordinate to an
 *  airspace. Covers the Q-line centre's arc-minute rounding (~1 km) so a
 *  NOTAM genuinely about a tiny zone isn't dropped, without using the coarse
 *  Q) scope radius (commonly 25 NM+) that would enclose every airspace for
 *  tens of NM. */
const QLINE_TOLERANCE_M = 2000;

// Exported for the airspace-overlap spec; not part of the public state API.
export function geometryOverlap(n: Notam, a: Airspace): boolean {
	if (n.isPolygon && n.coordinates.length >= 3) {
		const ring = n.coordinates.map(
			(c) => [c.lat, c.lon] as [number, number],
		);
		return ringsOverlap(ring, a.ring);
	}
	// Non-polygon NOTAMs may carry several positions, each drawn separately
	// on the map with its own radius. Match the map: a hit on any of them
	// links the NOTAM to the airspace.
	for (const c of n.coordinates) {
		// The Q-line fallback coordinate carries the Q) scope radius, a coarse
		// ATC bound, not the NOTAM's real area. Used whole it floods small
		// airspaces: a few-km aerial-activity zone sits inside every regional
		// NOTAM's scope circle, so the panel fills with unrelated NOTAMs.
		// Match only within a small tolerance of the (rounded) Q-line centre.
		if (c.type === 'qualifierLine') {
			if (pointCircleInRing(c.lat, c.lon, QLINE_TOLERANCE_M, a.ring)) {
				return true;
			}
			continue;
		}
		if (c.radius != null && c.radiusUnit) {
			const rM = radiusToNM(c.radius, c.radiusUnit) * NM_TO_METERS;
			if (pointCircleInRing(c.lat, c.lon, rM, a.ring)) {
				return true;
			}
		} else if (inAirspace(a, c.lat, c.lon)) {
			return true;
		}
	}
	return false;
}

function overlaps(n: Notam, a: Airspace): boolean {
	if (!altitudesOverlap(n, a)) {
		return false;
	}
	if (!bboxesOverlap(notamBbox(n), a.bbox)) {
		return false;
	}
	return geometryOverlap(n, a);
}

/** Visible NOTAMs related to the airspace row, in `filteredNotams()` order.
 *  Rows sharing an id (ENAIRE files UIR, FIR and TMA CANARIAS under GCCC,
 *  the SIA a TMA and a CTR under LFPV) are each judged on their own type
 *  and name.
 *
 *  FIR-like rows (FIR / UIR / OCA / ARTCC) get their own briefing: the NOTAMs
 *  filed under the FIR's indicator in their Item A) (firNotamIndex), exactly
 *  what a FIR briefing request returns; this replaces the old geometric flood
 *  where every NOTAM whose position fell inside the FIR polygon listed here.
 *
 *  Every other airspace lists its RELATIONSHIP links: activation by id
 *  (activatedAirspaceIds: cited codes + RTBA zones, so a multi-zone RTBA
 *  NOTAM whose single Q-line centroid sits far from this zone still lists),
 *  organisation-airspace NOTAMs that name it in their E) text
 *  (notamNamesAirspace), and special-use NOTAMs that cite its designator
 *  whatever the condition (notamMentionsAirspace, so a "limits amended"
 *  QRRCD reaches its zone). Returns `[]` while the airspaces are loading. */
export function notamsForAirspace(a: Airspace): IndexedNotam[] {
	const all = getAirspaces();
	if (!all) {
		return [];
	}
	const fir = firIdent(a);
	if (fir) {
		return firNotamIndex().briefing.get(fir) ?? [];
	}
	// Memoised per airspace on the briefing and the dataset: the three link
	// tests are pure per (NOTAM, airspace) and do not depend on the clock, yet
	// the FIS closure resolve ran this twice per candidate row on every
	// minute tick, a walk of the whole filtered briefing each time (869 ms a
	// tick on a phone-class CPU with a 7,500-NOTAM briefing;
	// docs/performance-2026-09.md). Reactive reads before the cache check.
	const items = filteredNotams();
	if (!forAirspaceCache || forAirspaceCache.items !== items || forAirspaceCache.all !== all) {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a memo, rebuilt with its keys, never rendered
		forAirspaceCache = { items, all, byKey: new Map() };
	}
	const hit = forAirspaceCache.byKey.get(a.key);
	if (hit) {
		return hit;
	}
	const out = items.filter((it) => relatesToAirspace(it.notam, a));
	forAirspaceCache.byKey.set(a.key, out);
	return out;
}

/** The three relationship links of a non-FIR row (notamsForAirspace):
 *  activation by id, the name, the designator's citation. */
function relatesToAirspace(n: Notam, a: Airspace): boolean {
	return activatedAirspaceIds(n).includes(a.id) || notamNamesAirspace(n, a) || notamMentionsAirspace(n, a);
}

/** The France-wide zone answer's NOTAMs the briefing lacks related to the
 *  row by the same three links (answerOnlyNotams): the zone's panel lists
 *  them beside the briefing's, so a zone the answer amends names the NOTAM
 *  that does (15 French zones under its 8 change NOTAMs, 2026-11-23). A
 *  FIR-like row keeps its own briefing. */
export function answerNotamsForAirspace(a: Airspace): IndexedNotam[] {
	if (!getAirspaces() || firIdent(a)) {
		return [];
	}
	return answerOnlyNotams().filter((it) => relatesToAirspace(it.notam, a));
}

let forAirspaceCache: {
	items: IndexedNotam[];
	all: Airspace[];
	byKey: Map<string, IndexedNotam[]>;
} | null = null;

/** Airspaces the NOTAM geometrically crosses (its area or Q-line position
 *  touches the ring), ordered highest-band first (smallest area breaks ties),
 *  the column the NOTAM panel's profile draws. The explicit by-name link is
 *  separate (see airspacesNamedByNotam), so a NOTAM that names an airspace it
 *  does not sit inside is not conflated with location. Listed regardless of
 *  the airspace layer toggles, so it shows even with every airspace category
 *  hidden. Only the active altitude filter excludes rows (matching the map). */
export function airspacesForNotam(notam: Notam): Airspace[] {
	const all = getAirspaces();
	if (!all) {
		return [];
	}
	const band = activeAltitudeBand();
	return all
		.filter((a) => airspacePassesAltitude(a, band) && overlaps(notam, a))
		.sort(compareAirspaceByBand);
}

/* ------------------------------------------------------------------ */
/* Identity-based link: a NOTAM that activates a named special-use     */
/* airspace (e.g. LFR45A) → that airspace, by ICAO code match against  */
/* airspaces.json. Complements the geometric link above; doesn't       */
/* replace it.                                                         */
/* ------------------------------------------------------------------ */

// The designator grammar lives in $lib/notam/airspaceIds (shared with the
// citation tier); re-exported here so the activation spec and existing
// callers keep their import path.
export { extractAirspaceIds } from '$lib/notam/airspaceIds';

/** Every airspace id this NOTAM activates BY IDENTITY: the special-use codes its
 *  body cites ("LF-R262" → LFR262) plus the RTBA zone ids it lists ("ZONE R45C
 *  ARBOIS" → LFR45C, notam/rtba.ts), or, for another publisher whose
 *  activation NOTAMs the app links (data/publishers.ts linksActivations), the
 *  numbered designators it cites under that State's grammar ("DANGER AREA
 *  EGD061 WOODBURY COMMON ACTIVATED" → EGD061). Deduped, in body order, gated to
 *  activation Q-codes (QRRCA family) so a non-activation NOTAM that merely
 *  mentions a code yields nothing. Codes sitting in a reference / exclusion
 *  clause are skipped (isReferenceContext), so a ZRT-creation NOTAM that
 *  "REPLACES ... EXCEPT LF-R400E ..." does not read as activating LF-R400E. The
 *  single source of truth for the id-based activation link in both directions
 *  (activatesAirspaces forward, notamsForAirspace reverse). Exported for the
 *  activation spec. */
// One extraction per NOTAM. The scan is a matchAll over the whole body plus
// the RTBA zone read, and half a dozen callers run it over the entire
// briefing (the activation map, the alert volumes, the profile overlays, the
// per-airspace panels), several of them once a minute. Keyed on the object,
// so a re-parse hands out fresh NOTAMs and therefore a fresh cache.
const activatedIdsCache = new WeakMap<Notam, { src: Airspace[] | null; ids: string[] }>();

export function activatedAirspaceIds(notam: Notam): string[] {
	if (!isActivationQCode(notam.qCode)) {
		return [];
	}
	// Keyed on the dataset identity as well as the NOTAM: the detached-suffix
	// candidates are confirmed against the loaded rows, so an answer computed
	// before those arrived must not outlive them. The array stays the SAME
	// while the data is unchanged, which the downstream memos depend on.
	const src = getAirspaces();
	const hit = activatedIdsCache.get(notam);
	if (hit && hit.src === src) {
		return hit.ids;
	}
	const ids = extractActivatedAirspaceIds(notam);
	activatedIdsCache.set(notam, { src, ids });
	return ids;
}

function extractActivatedAirspaceIds(notam: Notam): string[] {
	// The French grammar reads a French NOTAM alone, or one with no Q-line to
	// say which. French is the FIR's, else the A) location's where no dataset
	// belongs to the FIR (notamPublisher: the Antilles are filed under Q) TTZP,
	// A) TFFF). Read over another State's text it finds French ids in prose
	// once the spaced forms are allowed ("LF-R 174", "LF R174"): a US TFR
	// NOTAM writes "TFR 5/2345", the 5 being the year's last digit, and TFR5
	// is a real Martinique zone. Another State's NOTAM is read under its own
	// grammar, the citation tier's, and only for a publisher the join is
	// pinned for.
	const fir = notam.qualifier?.fir;
	const publisher = fir ? (notamPublisher(fir, notam.icaoCodes) ?? activationFirPublisher(fir)) : 'fr';
	if (publisher !== 'fr') {
		if (publisher === null || !linksActivations(publisher)) {
			return [];
		}
		return publisher === 'faa' ? usActivatedIds(notam) : citedActivatedIds(notam);
	}
	const out: string[] = [];
	// Local, intentionally non-reactive dedup index.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not reactive state
	const seen = new Set<string>();
	for (const m of notam.fullContent.matchAll(AIRSPACE_ID_RE)) {
		if (isReferenceContext(notam.fullContent, m.index ?? 0)) {
			continue;
		}
		const id = m[1] + m[2] + m[3];
		if (!seen.has(id)) {
			seen.add(id);
			out.push(id);
		}
	}
	// The SIA's detached sub-lettering ("LF-R368 A B C1 C2"): candidates until
	// a loaded row carries the id, since a lone letter is prose too.
	const index = airspaceIdIndex();
	if (index) {
		const candidates = [
			...extractSpacedSubZoneIds(notam.fullContent),
			...extractBareDesignatorIds(notam.fullContent),
		];
		for (const c of candidates) {
			if (seen.has(c.id) || !index.has(c.id)) {
				continue;
			}
			if (isReferenceContext(notam.fullContent, c.index)) {
				continue;
			}
			seen.add(c.id);
			out.push(c.id);
		}
	}
	// A cross-border area ("LF-CBA16B ACT."), whose row another State's
	// dataset may hold: the one place French text reaches another State's
	// row (notam/airspaceIds.ts cbaNameKey).
	const keyed = designatorIdIndex();
	if (keyed) {
		for (const c of extractCbaCitations(notam.fullContent)) {
			if (isReferenceContext(notam.fullContent, c.index)) {
				continue;
			}
			for (const id of keyed.get(c.key) ?? []) {
				if (!seen.has(id)) {
					seen.add(id);
					out.push(id);
				}
			}
		}
	}
	for (const z of parseRtbaZones(notam)) {
		if (!seen.has(z.airspaceId)) {
			seen.add(z.airspaceId);
			out.push(z.airspaceId);
		}
	}
	return out;
}

/** The loaded rows an activation NOTAM of another linked State activates:
 *  every loaded row bearing a key it cites (citedRowKeys). The key carries
 *  the State's prefix, so one State's text never reaches another's rows. */
function citedActivatedIds(notam: Notam): string[] {
	const index = designatorIdIndex();
	if (!index) {
		return [];
	}
	const out: string[] = [];
	for (const key of citedRowKeys(notam, index)) {
		for (const id of index.get(key) ?? []) {
			if (!out.includes(id)) {
				out.push(id);
			}
		}
	}
	return out;
}

/** The designator keys a NOTAM cites outside a reference clause, under the
 *  grammar of its own Q) FIR (extractCitedDesignators), each as it reads,
 *  and with the loaded rows in `index` the sub-zones it stands for: a
 *  jammed sub-lettering's where no row bears it (jammedKeys) and a German
 *  number's sectors (sectorsNamed). One reading for the activation join and
 *  the citation tier. */
function citedRowKeys(notam: Notam, index: Map<string, string[]> | null): string[] {
	const out: string[] = [];
	const add = (key: string): void => {
		if (!out.includes(key)) {
			out.push(key);
		}
	};
	for (const c of extractCitedDesignators(
		notam.fullContent,
		notam.qualifier?.fir ?? '',
		notam.icaoCodes,
	)) {
		if (isReferenceContext(notam.fullContent, c.index)) {
			continue;
		}
		add(c.key);
		if (index && !index.has(c.key)) {
			jammedKeys(index, c.key, notam.fullContent, c.index).forEach(add);
		}
	}
	if (!index) {
		return out;
	}
	for (const c of extractGermanSectors(notam.fullContent, notam.qualifier?.fir ?? '', notam.icaoCodes)) {
		if (!isReferenceContext(notam.fullContent, c.index)) {
			sectorsNamed(index, c).forEach(add);
		}
	}
	return out;
}

/** The keys of the loaded sectors a German number names
 *  (notam/airspaceIds.ts extractGermanSectors): each letter a loaded sector
 *  of the number bears, and all its sectors for the number alone where no
 *  row bears the number itself. */
function sectorsNamed(index: Map<string, string[]>, c: GermanSectors): readonly string[] {
	const sectors = germanSectors(c.head);
	if (c.letters.length > 0) {
		return c.letters.map((letter) => c.head + letter).filter((key) => sectors.includes(key));
	}
	return index.has(c.head) ? [] : sectors;
}

let sectorIndexSrc: Airspace[] | null = null;
let sectorIndex: Map<string, string[]> | null = null;

/** The designator keys of the loaded German sectors of a number, EDR205A
 *  to EDR205D under EDR205, rebuilt with the dataset. A flight plan buffer
 *  (EDR305Z) is a row of its own and no sector. */
function germanSectors(head: string): readonly string[] {
	const all = getAirspaces();
	if (!all) {
		return [];
	}
	if (all !== sectorIndexSrc || !sectorIndex) {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not reactive state
		const m = new Map<string, string[]>();
		for (const a of all) {
			const key = a.source === 'de' && !isFlightPlanBuffer(a) ? designatorKey(a.id) : null;
			const parts = key === null ? null : /^(.+\d)([A-Z]+)$/.exec(key);
			if (key !== null && parts) {
				const keys = m.get(parts[1]) ?? [];
				if (!keys.includes(key)) {
					keys.push(key);
				}
				m.set(parts[1], keys);
			}
		}
		sectorIndexSrc = all;
		sectorIndex = m;
	}
	return sectorIndex.get(head) ?? [];
}

/** The keys a jammed sub-lettering stands for, ED-R 76 A and B for
 *  "EDR76AB" (notam/airspaceIds.ts jammedSubZoneKeys): each of its letters
 *  a loaded zone's, and a bracket listing sub-letters after it ("EDR76CD
 *  (OBERLAUSITZ C D)", bracketSubLetters) listing the same letters, in any
 *  order. None otherwise: the caller asks only where the jammed key names
 *  no row. */
function jammedKeys(index: Map<string, string[]>, key: string, text: string, at: number): string[] {
	const keys = jammedSubZoneKeys(key);
	if (keys.length === 0 || keys.some((k) => !index.has(k))) {
		return [];
	}
	const rows = airspaceIdIndex();
	const names = keys.flatMap((k) => index.get(k) ?? []).flatMap((id) => rows?.get(id)?.name ?? []);
	const listed = bracketSubLetters(text, at, names);
	const own = keys.map((k) => k.slice(-1));
	if (listed !== null && (new Set(listed).size !== own.length || own.some((letter) => !listed.includes(letter)))) {
		return [];
	}
	return keys;
}

/** The FAA special-use areas an activation NOTAM cites outside a reference
 *  clause (extractUsSuaCitations), each resolved to its most precise loaded
 *  row: a part where the NOTAM names one, else every part of the whole
 *  ("W13A ACT" reaches W-13A HIGH and W-13A LOW). */
function usActivatedIds(notam: Notam): string[] {
	const index = airspaceIdIndex();
	if (!index) {
		return [];
	}
	const out: string[] = [];
	const push = (id: string) => {
		if (!out.includes(id)) {
			out.push(id);
		}
	};
	for (const c of extractUsSuaCitations(notam.fullContent)) {
		if (isReferenceContext(notam.fullContent, c.index)) {
			continue;
		}
		const exact = c.ids.find((id) => index.has(id));
		if (exact) {
			push(exact);
			continue;
		}
		for (const id of usSuaParts(c.ids[c.ids.length - 1])) {
			push(id);
		}
	}
	return out;
}

let usPartsSrc: Airspace[] | null = null;
let usParts: Map<string, string[]> | null = null;

/** The loaded FAA rows filed as parts of `base` ("W-13A HIGH" of W-13A). */
function usSuaParts(base: string): string[] {
	const all = getAirspaces();
	if (!all) {
		return [];
	}
	if (all !== usPartsSrc || !usParts) {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not reactive state
		const m = new Map<string, string[]>();
		for (const a of all) {
			const space = a.id.indexOf(' ');
			if (a.source === 'faa' && space > 0 && usSuaCitable(a.id)) {
				const whole = a.id.slice(0, space);
				m.set(whole, [...(m.get(whole) ?? []), a.id]);
			}
		}
		usPartsSrc = all;
		usParts = m;
	}
	return usParts.get(base) ?? [];
}

let designatorIndexSrc: Airspace[] | null = null;
let designatorIndex: Map<string, string[]> | null = null;

/** The loaded rows' ids by designator key (designatorKey), rebuilt with the
 *  dataset: "EGD006A" and "EG D6A" meet at EGD6A. A cross-border area is
 *  keyed by the designator its name leads with (cbaNameKey). */
function designatorIdIndex(): Map<string, string[]> | null {
	const all = getAirspaces();
	if (!all) {
		return null;
	}
	if (all !== designatorIndexSrc || !designatorIndex) {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not reactive state
		const m = new Map<string, string[]>();
		for (const a of all) {
			const key = designatorKey(a.id) ?? cbaNameKey(a.name);
			if (key) {
				const ids = m.get(key) ?? [];
				if (!ids.includes(a.id)) {
					ids.push(a.id);
				}
				m.set(key, ids);
			}
		}
		designatorIndexSrc = all;
		designatorIndex = m;
	}
	return designatorIndex;
}

/** True iff the NOTAM's validity window overlaps [fromMs, toMs]. Permanent
 *  NOTAMs are always active; NOTAMs without dates are excluded (no way to
 *  know). The single source of truth for the "is this active" time test behind
 *  every map cue; isActiveNow is the degenerate single-instant case.
 *  Exported for the activation spec; not part of the public state API. */
export function isActiveDuring(notam: Notam, fromMs: number, toMs: number): boolean {
	if (notam.permanent) {
		return true;
	}
	if (!notam.startDate || !notam.endDate) {
		return false;
	}
	return notam.startDate.getTime() <= toMs && notam.endDate.getTime() >= fromMs;
}

/** True iff the NOTAM's validity window contains the instant `nowMs`. */
export function isActiveNow(notam: Notam, nowMs: number): boolean {
	return isActiveDuring(notam, nowMs, nowMs);
}

/** The special-use airspaces this NOTAM activates by id match
 *  (activatedAirspaceIds: cited codes + RTBA zones, qCode-filtered to activation
 *  subjects/conditions). The time window is *not* applied here; callers that need
 *  "active now" should additionally check isActiveDuring() (or, for RTBA, the
 *  per-zone rtbaActiveDuring); callers that want every activation in the loaded set
 *  (e.g. the NotamDetail "Activates" section) read this directly. */
export function activatesAirspaces(notam: Notam): Airspace[] {
	if (!isActivationQCode(notam.qCode)) {
		return [];
	}
	const index = airspaceIdIndex();
	if (!index) {
		return [];
	}
	const out: Airspace[] = [];
	for (const id of activatedAirspaceIds(notam)) {
		const a = index.get(id);
		if (a) {
			out.push(a);
		}
	}
	return out;
}

// id → Airspace over the loaded set, rebuilt only when the array itself is
// replaced (the merge hands out a new one whenever a country arrives), the
// firRowsForIdent idiom. It used to be built INSIDE activatesAirspaces, i.e.
// once per NOTAM: ten thousand Map inserts each, for every activation NOTAM
// in the briefing, on every repaint of the activation hatch.
let idIndexSrc: Airspace[] | null = null;
let idIndex: Map<string, Airspace> | null = null;

/** The loaded airspaces keyed by their shared `id`, or null before the
 *  dataset arrives. Reads getAirspaces(), so reactive callers track the load.
 *  Several rows can share an id (MOA parent + exclusion rings); the last
 *  wins, exactly as the per-call build it replaces did. Exported for the
 *  activation-hatch effect, which needs the same index per tick. */
export function airspaceIdIndex(): Map<string, Airspace> | null {
	const all = getAirspaces();
	if (!all) {
		return null;
	}
	if (all !== idIndexSrc || !idIndex) {
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not reactive state
		const m = new Map<string, Airspace>();
		for (const a of all) {
			m.set(a.id, a);
		}
		idIndexSrc = all;
		idIndex = m;
	}
	return idIndex;
}

/* ------------------------------------------------------------------ */
/* Affecting link by NAME: a NOTAM about an organisation airspace      */
/* (TMA / CTA / CTR) names it in free text ("HORAIRES TMA SEINE ...",  */
/* "TMA BEAUVAIS ET CTL D'AD") with no structured code and no usable   */
/* geometry (only the coarse Q-line position), never citing the        */
/* airspace id (LFPM1). It does not ACTIVATE the airspace the way a    */
/* restricted area is switched on; the airspace is permanent and the   */
/* NOTAM merely concerns it, so the match feeds the geometric          */
/* "affecting" relationship (notamsForAirspace / airspacesForNotam),   */
/* NOT activatesAirspaces. Scoped by Q-subject → type and Q-line FIR → */
/* publisher, so cross-type ("SEINE" SIV / TMZ) and cross-country      */
/* names cannot match. Conservative: matches nothing when no carried   */
/* name appears, the ~half of these NOTAMs that only say "HORAIRES     */
/* ATS:" with the aerodrome in the A) line.                            */
/*                                                                     */
/* The same path links a Flight Information Service NOTAM (Q-subject    */
/* CA / SE / UE, isFlightInfoServiceQCode) to its SIV sector rows:      */
/* "FIS SEINE INFORMATION (FIS 4 AND 5)" → SEINE 4 + SEINE 5. The SIV  */
/* branch adds two guards over the bare TMA name match (fisServiceNamed */
/* + citedSectors): the base name must sit next to an FIS callsign      */
/* (so a generic CA aerodrome-radio NOTAM cannot match a same-named     */
/* SIV), and when the NOTAM names sector numbers only those sectors     */
/* match (bare "SEINE INFO" with no number falls back to the whole      */
/* base).                                                              */
/* ------------------------------------------------------------------ */

// Trailing slice suffix on a France organisation-airspace name: integer "1" /
// "10", zero-padded "01", decimal "1.1", dash "1-1", a single sector letter
// "H", or a short cardinal "NE" / "W". Anchored at end, stripped once to the
// base ("SEINE 7.2" → "SEINE", "AQUITAINE NE" → "AQUITAINE"). Full French
// cardinal WORDS ("PARIS NORD") are intentionally left in place: a safe miss,
// never a false hit.
const FR_NAME_SUFFIX_RE = /\s+(?:\d+(?:[.-]\d+)?|[A-Z]|N[EW]?|S[EW]?|[EW])$/;

// UK / Spain embed the type word in the name ("LONDON TMA 14", "TMA MADRID").
// Strip only a trailing index / "AREA N" / "PARTE N" / cardinal, keeping the
// type word so bare towns ("LONDON", "MADRID") cannot over-match.
const INTL_NAME_SUFFIX_RE =
	/\s+(?:(?:AREA|PARTE)\s+)?(?:\d+|NORTH|SOUTH|EAST|WEST|[NSEW])$/;

// Direction / filler words and the lone <=3-char FR control base ("AIX") too
// generic to look for safely in free text.
const NAME_BLOCKLIST = new Set([
	'NORD', 'SUD', 'EST', 'OUEST', 'CENTRE',
	'NORTH', 'SOUTH', 'EAST', 'WEST', 'CENTRAL',
	'AREA', 'PARTE', 'AIX',
]);

/** True when a derived name token is safe to look for in free text: long
 *  enough, not numeric-only, not a blocklisted filler / direction word. */
function isSafeNameToken(token: string): boolean {
	if (token.length <= 3 || /^\d+$/.test(token)) {
		return false;
	}
	return !NAME_BLOCKLIST.has(token);
}

/** The whole-word token to look for in a NOTAM's E) text for this airspace,
 *  or null when its name is too risky to match. France reduces to a bare base;
 *  UK / Spain keep the embedded type word. Exported for the name-match spec. */
export function airspaceNameToken(a: Airspace): string | null {
	const name = a.name.trim().toUpperCase();
	let token = (
		a.source === 'fr'
			? name.replace(FR_NAME_SUFFIX_RE, '')
			: name.replace(INTL_NAME_SUFFIX_RE, '')
	).trim();
	if (a.type === 'FIC') {
		// FIR-level FIS sectors are named base + cardinal WORD, optionally
		// numbered (PARIS OUEST, MARSEILLE NORD 1); the on-air callsign is
		// the bare base ("PARIS INFO", "MARSEILLE INFORMATION"). SIV rows
		// keep their full word suffixes (BASTIA SUD is called BASTIA SUD).
		token = token.replace(/\s+(?:NORD|SUD|EST|OUEST)$/, '').trim();
	}
	return isSafeNameToken(token) ? token : null;
}

/** True when `token` occurs as a whole word in `textUpper`. Tokens may contain
 *  spaces ("LONDON TMA") and hyphens ("SAINT-YAN"), so \b is unsafe; require a
 *  non-alphanumeric char (or a string edge) on each side. Exported for the
 *  activation spec. */
export function nameTokenInText(token: string, textUpper: string): boolean {
	const esc = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	return new RegExp(`(?:^|[^A-Z0-9])${esc}(?:[^A-Z0-9]|$)`).test(textUpper);
}

/** A sector number ends here: the next character is not a digit, not a
 *  point with a digit behind it, and not a comma with TWO digits behind it.
 *
 *  Each refusal is the narrowest that holds, because refusing too much fails
 *  in the worst direction: citing NOTHING means "the whole base", which links
 *  every sector of the base and raises a spurious flag on each one that does
 *  not publish the withdrawn value. A bare '.' is a sentence period ("SIV
 *  SEINE 4 ET 5.", "FIS AREA 2."), so only a point FOLLOWED BY A DIGIT
 *  continues a number (the SIA dots its sector designators in both languages,
 *  "SIV 1, 1.1, 1.2"). A comma is the French decimal separator AND a list
 *  connector, so "4,5" is read as the list it always was and only a comma
 *  carrying two digits or more ("0,16NM") continues a number. A frequency
 *  never reaches the comma at all: three integer digits fail the first test. */
const NOT_PART_OF_A_NUMBER = '(?!\\d)(?!\\.\\d)(?!,\\d{2})';

/** True when SIV base name `token` is referenced as a Flight Information
 *  Service callsign in `textUpper`: "<NAME> INFO[RMATION]", "<NAME> FIS",
 *  "FIS <NAME>", "FIS AREA '<NAME>'", "FIS SECTOR 2 <NAME>" (the name may be
 *  single-quoted). French SIV are called "<NAME> INFO"; this adjacency is the
 *  guard that lets the generic CA subject in without an aerodrome-radio NOTAM
 *  ("TOULOUSE TWR ...") matching the same-named SIV.
 *
 *  SIV is accepted beside FIS as the marker word, because the SIA's own
 *  French half writes the service that way and nothing else does: "SIV 2
 *  BEAUVAIS FERME" where the English half writes "'BEAUVAIS' FIS AREA 2
 *  CLOSED" (A5453/26), "FREQ INFO SIV PROVENCE 5" against "FIS PROVENCE 5
 *  INFO FREQ" (A5595/26). Without it the two halves of one NOTAM link
 *  different sectors. Exported for the FIS spec. */
export function fisServiceNamed(token: string, textUpper: string): boolean {
	const esc = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	// Callsign after the name: "SEINE INFORMATION", "LILLE INFO", "'BEAUVAIS' FIS",
	// "MARSEILLE SIV" (F1160/26), "CHAMBERY FREQ INFO" (D4227/26).
	const after = new RegExp(
		`(?:^|[^A-Z0-9])['"]?${esc}['"]?\\s+(?:FREQ\\s+)?(?:INFO(?:RMATION)?|FIS|SIV)\\b`,
	);
	// Marker before the name: "FIS SEINE", "FIS AREA 'BASTIA SUD'", "FIS 2
	// 'LILLE", "SIV 2 BEAUVAIS".
	const before = new RegExp(
		`\\b(?:FIS|SIV)(?:\\s+(?:AREAS?|SECTORS?|SECTEURS?))?(?:\\s+\\d{1,2}(?:\\.\\d)?)?\\s+['"]?${esc}(?:[^A-Z0-9]|$)`,
	);
	return after.test(textUpper) || before.test(textUpper);
}

/** The sector numbers a NOTAM names for SIV base `token`, or null when it names
 *  none (→ the whole base). Collects digit lists introduced by the base name or
 *  an FIS keyword ("FIS 4 AND 5", "FIS 2", "SECTOR 2", "SEINE 4 AND 5",
 *  "SIV 1 ET 4", "FIS AREA 2"). Connectors: AND / ET / & / , / /. Ranges
 *  ("4 TO 6") are not expanded, they degrade to the first number (a safe miss).
 *  Each base mention is scoped to a window so a second SIV in the same NOTAM
 *  ("... LILLE FIS 2") cannot narrow this one.
 *
 *  A number must END where it is read (`NOT_PART_OF_A_NUMBER`), which is what
 *  keeps a FREQUENCY from reading as a sector. The 1-2 digit shape alone does
 *  not: it matches the HEAD of one, so "SIV BASTIA SUD 135.135MHZ" cited
 *  sector "13", no row is designated 13, and the NOTAM linked NOTHING
 *  (A6001/26; A6090/26 and F1936/26 the same way through "'STRASBOURG' APP
 *  134.575MHZ"). Exported for the FIS spec. */
export function citedSectors(token: string, textUpper: string): Set<string> | null {
	const esc = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const num = `\\d{1,2}(?:\\.\\d)?${NOT_PART_OF_A_NUMBER}`;
	const list = `${num}(?:\\s*(?:AND|ET|&|,|/)\\s*${num})*`;
	const anchor = new RegExp(
		`(?:FIS|SIV|SECTORS?|SECTEURS?|${esc})(?:\\s+(?:AREAS?|SECTORS?|SECTEURS?))?\\s*:?\\s*(${list})`,
		'g',
	);
	const base = new RegExp(`(?:^|[^A-Z0-9])${esc}(?:[^A-Z0-9]|$)`, 'g');
	const split = /\s*(?:AND|ET|&|,|\/)\s*/;
	// Local, intentionally non-reactive accumulator.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not reactive state
	const out = new Set<string>();
	for (const b of textUpper.matchAll(base)) {
		const i = b.index ?? 0;
		const window = textUpper.slice(Math.max(0, i - 60), i + token.length + 60);
		for (const m of window.matchAll(anchor)) {
			for (const n of m[1].split(split)) {
				out.add(n);
			}
		}
	}
	return out.size > 0 ? out : null;
}

/** A SIV row's trailing sector number ("SEINE 4" → "4", "IROISE 4.2" → "4.2"),
 *  or null for a letter-suffixed ("RENNES COTENTIN B") or bare ("TOULOUSE")
 *  name. Pairs with citedSectors. Exported for the FIS spec. */
export function fisSectorDesignator(name: string): string | null {
	const m = name.toUpperCase().match(/\s(\d{1,2}(?:\.\d)?)$/);
	return m ? m[1] : null;
}

/** English spellings of the trailing cardinal a French FIS sector name
 *  carries. The row is named in French ("BASTIA SUD") and the English half of
 *  the same NOTAM says "FIS BASTIA SOUTH AREA" (A6001/26), so without this the
 *  two halves of one bilingual NOTAM link different sectors. Only the TRAILING
 *  word is translated, and only for the FIS branch: an airspace whose name
 *  merely contains a cardinal is not the same thing. */
const CARDINAL_EN: Record<string, readonly string[]> = {
	NORD: ['NORTH', 'NORTHERN'],
	SUD: ['SOUTH', 'SOUTHERN'],
	EST: ['EAST', 'EASTERN'],
	OUEST: ['WEST', 'WESTERN'],
};

/** The spellings of an FIS base name to look for, the published one first. */
function fisNameVariants(token: string): string[] {
	const m = token.match(/^(.*)\s(NORD|SUD|EST|OUEST)$/);
	const en = m ? CARDINAL_EN[m[2]] : undefined;
	return en ? [token, ...en.map((w) => `${m![1]} ${w}`)] : [token];
}

/** A clause that DESIGNATES a unit to call rather than reporting on it.
 *
 *  The comma is a clause fence here, not just the full stop: the SIA separates
 *  these with commas and bullets, and in French the comma is ALSO the decimal
 *  separator, so without it the scan runs back through a substitute's own
 *  frequency into its CONTACTER. Measured on the real shape
 *  "FREQUENCE 119,800MHZ INDISPONIBLE, CONTACTER PARIS INFO 125,700MHZ,
 *  SIV 2 BEAUVAIS FERME": the subject sector read as substitute-only and did
 *  not link at all, so no dashed sector, no NOTAM in its panel and the nav log
 *  went on handing out the withdrawn frequency. The English half of the same
 *  NOTAM was saved only by the dot inside "125.700MHZ". */
const SUBSTITUTE_LEAD = /\b(?:CONTACT(?:ER|EZ)?|CALL|APPELER|APPELEZ)\b[^.;:,]*$/;

/** True when EVERY callsign-adjacent mention of `token` sits inside a
 *  "contact ..." clause, i.e. the NOTAM names this service as the one to call
 *  INSTEAD, not as one it concerns.
 *
 *  A5453/26 withdraws BEAUVAIS 2's frequency and says "CONTACT 'PARIS INFO'
 *  125.700MHZ". PARIS INFO is the answer, not the subject, and listing the
 *  three FIC PARIS sectors as affected was wrong twice over: the panel and the
 *  map highlight named five airspaces for a NOTAM about one, and because
 *  resolveAirspaceRadios applies closures per row, each of those rows raised a
 *  spurious "closure could not be applied" flag in the nav log, the schedule
 *  and its own panel. The test is ALL mentions, so a NOTAM that both reports a
 *  service and designates it ("X INFO NOT AVBL, CONTACT X INFO ON ...") still
 *  links. Exported for the FIS spec. */
export function fisSubstituteOnly(token: string, textUpper: string): boolean {
	const esc = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const mention = new RegExp(
		`(?:^|[^A-Z0-9])['"]?${esc}['"]?\\s+(?:FREQ\\s+)?(?:INFO(?:RMATION)?|FIS|SIV)\\b` +
			`|\\b(?:FIS|SIV)(?:\\s+(?:AREAS?|SECTORS?|SECTEURS?))?(?:\\s+\\d{1,2}(?:\\.\\d)?)?\\s+['"]?${esc}(?:[^A-Z0-9]|$)`,
		'g',
	);
	let seen = 0;
	let substitutes = 0;
	for (const m of textUpper.matchAll(mention)) {
		seen++;
		if (SUBSTITUTE_LEAD.test(textUpper.slice(Math.max(0, (m.index ?? 0) - 45), (m.index ?? 0) + 1))) {
			substitutes++;
		}
	}
	return seen > 0 && substitutes === seen;
}

/** A NOTAM's reusable name-match context: the Airspace.type its Q-subject
 *  concerns (AT→TMA, AE→CTA, AC→CTR, or SIV for an FIS subject), the publisher
 *  it scopes to (notamPublisher: its FIR's, else its A) locations' where no
 *  dataset belongs to the FIR), its upper-cased E) text, and whether this is
 *  the FIS/SIV
 *  variant. `typed` marks a NOTAM whose subject is OUTSIDE the organisation /
 *  FIS gate ("GUIDAGE RADAR NON ASSURE DANS LA CTR ET TMA LORIENT" under a
 *  radar subject): it may still name an airspace, but only through the
 *  stricter TYPE-WORD-ADJACENT match (typeAdjacentNameInText), the adjacency
 *  standing in for the guard the subject gate provided. null when the FIR has
 *  no dataset or there is no E) text. */
interface NameMatch {
	type: string;
	source: Publisher;
	eText: string;
	fis: boolean;
	typed: boolean;
}

// Per-Notam context cache: with the typed mode every subject reaches the E)
// parse, so memoise it (the notams array is replaced wholesale on re-parse,
// entries age out with their keys).
const nameMatchCache = new WeakMap<Notam, NameMatch | null>();

function computeNameMatchContext(notam: Notam): NameMatch | null {
	if (!notam.qualifier) {
		return null;
	}
	let type = controlAirspaceType(notam.qCode);
	let fis = false;
	if (!type && isFlightInfoServiceQCode(notam.qCode)) {
		type = 'SIV';
		fis = true;
	}
	const source = notamPublisher(notam.qualifier.fir, notam.icaoCodes);
	if (!source) {
		return null;
	}
	// Folded to single spaces: a line break in an E) text is a WRAP, and a
	// name it falls inside would otherwise not match ('RENNES\nSUD' in
	// A6082/26). Only the name matching folds; the fuel, runway and
	// aerodrome grammars read the line as the clause and must not.
	const eText = notamEText(notam).toUpperCase().replace(/\s+/g, ' ');
	if (!eText) {
		return null;
	}
	return { type, source, eText, fis, typed: !type };
}

function nameMatchContext(notam: Notam): NameMatch | null {
	let ctx = nameMatchCache.get(notam);
	if (ctx === undefined) {
		ctx = computeNameMatchContext(notam);
		nameMatchCache.set(notam, ctx);
	}
	return ctx;
}

/** Organisation / mandatory-zone types whose explicit "<TYPE> <NAME>"
 *  citation links under ANY Q-subject (the typed mode). */
const TYPED_NAME_TYPES = new Set(['TMA', 'CTA', 'CTR', 'RMZ', 'TMZ']);

/** True when `token` sits beside the airspace's TYPE WORD in `textUpper`,
 *  in EITHER order: "TMA LORIENT", "CTR DE BIARRITZ" (French articles
 *  tolerated), the conjunction hop "CTR ET TMA LORIENT" (the CTR row matches
 *  across "ET TMA"), and the SIA's own quoted reversal, "'LOGNES
 *  EMERAINVILLE' RMZ", "'LE HAVRE' RMZ". The reversal is what the RMZ and TMZ
 *  NOTAMs are written in: their subject (QAZ, aerodrome traffic zone) maps to
 *  no type of its own, so the adjacency is the only link they have, and
 *  reading one order only left them attached to nothing at all. Exported for
 *  the name-match spec. */
export function typeAdjacentNameInText(
	type: string,
	token: string,
	textUpper: string,
): boolean {
	const esc = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const types = [...TYPED_NAME_TYPES].join('|');
	const before = new RegExp(
		`\\b${type}(?:\\s*(?:ET|AND|,|/|&)\\s*(?:${types}))*` +
			`(?:\\s+(?:DE\\s+LA|DE\\s+L'|DE|DU|DES|LA|LE))?\\s+['"]?${esc}(?:[^A-Z0-9]|$)`,
	);
	// The name carries its own quotes in the reversed form, and the type word
	// follows it directly; nothing may sit between, which is what keeps a
	// neighbouring sentence from pairing a name with someone else's type.
	const after = new RegExp(`['"]?\\b${esc}['"]?\\s+${type}\\b`);
	return before.test(textUpper) || after.test(textUpper);
}

/** True when airspace `a` matches a NOTAM's precomputed name context: same
 *  type and publisher, and its (suffix-stripped) name appears in the E) text.
 *  Organisation airspaces match on a bare whole-word name; SIV rows (ctx.fis)
 *  require an FIS callsign next to the name and, when the NOTAM names sector
 *  numbers, the row's sector among them (else the whole base matches). A
 *  typed context (subject outside the gate) matches only through the
 *  type-word-adjacent form, against the TYPED_NAME_TYPES rows. */
function airspaceMatchesName(a: Airspace, ctx: NameMatch): boolean {
	if (ctx.typed) {
		if (!TYPED_NAME_TYPES.has(a.type) || a.source !== ctx.source) {
			return false;
		}
		const typedToken = airspaceNameToken(a);
		if (typedToken == null) {
			return false;
		}
		// UK / ES tokens keep the embedded type word ("LONDON TMA"), so the
		// plain whole-word test is type-adjacent by construction.
		return a.source === 'fr'
			? typeAdjacentNameInText(a.type, typedToken, ctx.eText)
			: nameTokenInText(typedToken, ctx.eText);
	}
	if (a.source !== ctx.source) {
		return false;
	}
	// The FIS tier names a SERVICE, which both Flight Information Sector
	// types provide: the APP SIVs and the FIR-level FIC sectors ("PARIS
	// INFO" must reach PARIS OUEST). Every other context stays exact-type.
	const typeOk = ctx.fis
		? a.type === 'SIV' || a.type === 'FIC'
		: a.type === ctx.type;
	if (!typeOk) {
		return false;
	}
	const token = airspaceNameToken(a);
	if (token == null) {
		return false;
	}
	if (!ctx.fis) {
		return nameTokenInText(token, ctx.eText);
	}
	// The spelling the NOTAM actually used, so the sector narrowing below
	// looks for numbers beside THAT one (an English half writes BASTIA SOUTH
	// where the row is named BASTIA SUD).
	const named = fisNameVariants(token).find((v) => fisServiceNamed(v, ctx.eText));
	if (named === undefined) {
		return false;
	}
	// Named only as the unit to call instead: the answer, not the subject.
	if (fisSubstituteOnly(named, ctx.eText)) {
		return false;
	}
	const cited = citedSectors(named, ctx.eText);
	if (cited === null) {
		return true;
	}
	const des = fisSectorDesignator(a.name);
	return (
		des !== null &&
		(cited.has(des) || (des.includes('.') && cited.has(des.split('.')[0])))
	);
}

/** True when `notam` names THIS airspace in its E) text: organisation /
 *  FIS subjects match bare names ("HORAIRES TMA SEINE ...", "FIS SEINE
 *  INFORMATION (FIS 4 AND 5)"); ANY other subject matches through the
 *  type-word-adjacent form only ("... DANS LA CTR ET TMA LORIENT" under a
 *  radar subject). `strictOnly` rejects the widened (typed) matches; the
 *  frequency-override resolver passes it so a widened link can never move a
 *  frequency. Pure; exported for the name-match spec and folded into
 *  notamsForAirspace / airspacesForNotam, so a named airspace surfaces under
 *  "Affecting NOTAMs" and in the panel's profile, not as an activation. */
export function notamNamesAirspace(
	notam: Notam,
	a: Airspace,
	strictOnly = false,
): boolean {
	const ctx = nameMatchContext(notam);
	if (ctx == null || (strictOnly && ctx.typed)) {
		return false;
	}
	return airspaceMatchesName(a, ctx);
}

/** Organisation airspaces (TMA / CTA / CTR) or FIS sectors (SIV) this NOTAM
 *  names in its E) text (see notamNamesAirspace), altitude filtered and ordered
 *  highest-band first. The explicit by-name link, surfaced as its own
 *  NotamDetail section ("Affected airspaces") so it reads as a named
 *  relationship, distinct from where the NOTAM lies (airspacesForNotam).
 *  Listed regardless of the airspace layer toggles. */
export function airspacesNamedByNotam(notam: Notam): Airspace[] {
	const all = getAirspaces();
	if (!all) {
		return [];
	}
	const ctx = nameMatchContext(notam);
	if (!ctx) {
		return [];
	}
	const band = activeAltitudeBand();
	return all
		.filter((a) => airspaceMatchesName(a, ctx) && airspacePassesAltitude(a, band))
		.sort(compareAirspaceByBand);
}

/** Does `notam` name a loaded airspace through the STRICT by-name link, at
 *  any level? The frequency resolver's hand-over test: a NOTAM naming a
 *  sector is the sector's to place, and the level band says what the map
 *  draws, never whose frequency a NOTAM moves. null while no airspace of the
 *  NOTAM's publisher is loaded (its part still on its way, or failed), when
 *  the link cannot be judged at all. */
export function notamNamesAnyAirspace(notam: Notam): boolean | null {
	const ctx = nameMatchContext(notam);
	if (!ctx || ctx.typed) {
		return false;
	}
	let judged = false;
	for (const a of getAirspaces() ?? []) {
		if (a.source !== ctx.source) {
			continue;
		}
		judged = true;
		if (airspaceMatchesName(a, ctx)) {
			return true;
		}
	}
	return judged ? false : null;
}

/* ------------------------------------------------------------------ */
/* Affecting link by DESIGNATOR CITATION: a special-use airspace NOTAM */
/* cites the zone's designator in its body without being an activation */
/* ("LF-R45 LIMITES MODIFIEES", QRRCD). The activation link            */
/* (activatedAirspaceIds) is deliberately gated to activation Q-codes; */
/* this tier is condition-agnostic so amendments / cancellations /     */
/* schedule changes still reach the zone's panel, and it speaks the    */
/* UK / ES designator grammars the FR-only activation extraction does  */
/* not. Three gates keep it honest: the citation family follows the    */
/* NOTAM's own Q-line FIR, the Q-code subject must concern special-use */
/* or control airspace, and the canonical key must match a loaded id.  */
/* ------------------------------------------------------------------ */

// Per-Notam citation cache; the notams array is replaced wholesale on every
// re-parse, so entries age out with their keys.
const citedKeysCache = new WeakMap<Notam, { src: Airspace[] | null; keys: Set<string> }>();

/** Designator keys this NOTAM cites outside reference / exclusion clauses
 *  (isReferenceContext), family-scoped by its own Q-line FIR, with the
 *  loaded sub-zones a jammed sub-lettering or a German number stands for
 *  (citedRowKeys): "EDR76CD UPPER LIMIT RAISED" cites ED-R 76 C and D.
 *  Keyed on the dataset as well as the NOTAM, the sub-zones being the
 *  loaded rows'. Empty for NOTAMs without a qualifier. */
function citedAirspaceKeys(notam: Notam): Set<string> {
	const src = getAirspaces();
	const hit = citedKeysCache.get(notam);
	if (hit && hit.src === src) {
		return hit.keys;
	}
	const keys = new Set<string>(citedRowKeys(notam, designatorIdIndex()));
	citedKeysCache.set(notam, { src, keys });
	return keys;
}

/** True when the NOTAM's subject family may cite airspace designators:
 *  special-use restrictions (RR/RT/RD/RP/RA/RM) or organisation airspace
 *  (TMA / CTA / CTR subjects). */
function hasCitationSubject(notam: Notam): boolean {
	return hasRestrictedAreaSubject(notam) || controlAirspaceType(notam.qCode) !== '';
}

/** True when this NOTAM is ABOUT special-use / control airspace and cites
 *  THIS airspace's designator in its body, whatever the condition: a QRRCD
 *  "limits amended" links here where the activation tier stays silent.
 *  Activation NOTAMs pass too; the airspace panel folds those into its
 *  "Activated by" section by id. Pure; exported for the mentions spec. */
export function notamMentionsAirspace(notam: Notam, a: Airspace): boolean {
	if (!hasCitationSubject(notam)) {
		return false;
	}
	const key = designatorKey(a.id);
	return key !== null && citedAirspaceKeys(notam).has(key);
}

/** Loaded airspaces this NOTAM cites by designator (notamMentionsAirspace),
 *  minus the ones it ACTIVATES (those render under "Activates"), deduped by
 *  id, altitude filtered and ordered like airspacesNamedByNotam. */
export function airspacesMentionedByNotam(notam: Notam): Airspace[] {
	const all = getAirspaces();
	if (!all || !hasCitationSubject(notam) || citedAirspaceKeys(notam).size === 0) {
		return [];
	}
	// Local, intentionally non-reactive dedup index.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not reactive state
	const taken = new Set<string>(activatedAirspaceIds(notam));
	const band = activeAltitudeBand();
	const out: Airspace[] = [];
	for (const a of all) {
		if (taken.has(a.id)) {
			continue;
		}
		if (notamMentionsAirspace(notam, a) && airspacePassesAltitude(a, band)) {
			taken.add(a.id);
			out.push(a);
		}
	}
	return out.sort(compareAirspaceByBand);
}

/** Named ∪ mentioned: every loaded airspace this NOTAM explicitly references
 *  in its body, by organisation name (airspacesNamedByNotam) or special-use
 *  designator (airspacesMentionedByNotam), deduped by key and ordered
 *  highest-band first. Feeds the NotamDetail "Affected airspaces" list and
 *  the map highlight so both render the same set. */
export function airspacesReferencedByNotam(notam: Notam): Airspace[] {
	const named = airspacesNamedByNotam(notam);
	const mentioned = airspacesMentionedByNotam(notam);
	if (mentioned.length === 0) {
		return named;
	}
	if (named.length === 0) {
		return mentioned;
	}
	// Local, intentionally non-reactive dedup index.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not reactive state
	const seen = new Set(named.map((a) => a.key));
	const out = named.slice();
	for (const a of mentioned) {
		if (!seen.has(a.key)) {
			seen.add(a.key);
			out.push(a);
		}
	}
	return out.sort(compareAirspaceByBand);
}

/* ------------------------------------------------------------------ */
/* Triggers <-> Triggered NOTAM relation.                              */
/*                                                                     */
/* The "TRIGGER NOTAM" body keyword (and its French "NOTAM TRIGGER"    */
/* sibling) marks a NOTAM as a DORMANT framework: it defines an        */
/* upcoming restricted-area and points at the AIP SUP that carries     */
/* the full text. It is NOT the trigger itself; it is the *triggered*  */
/* end, waiting to be brought into force.                              */
/*                                                                     */
/* The actual triggers are the per-cycle ACTIVATION NOTAMs published   */
/* later with Q-codes like QRRCA / QRTCA / QRDCA / QRPCA / QRACA /     */
/* QRMCA (`isActivationQCode`). Both ends quote the SAME AIP SUP       */
/* number in their body: the framework opens with "TRIGGER NOTAM -    */
/* AIP SUP NNN/YY"; the activation cites the same SUP in prose ("AIP  */
/* SUP NNN/YY : 'ZRT LOURDES' ACT", or "...ZRT OCHEY (AIP SUP 167/25)"*/
/* ...). The shared SUP number is the bridge. Framework bodies don't  */
/* name specific airspace identifiers (the SUP itself enumerates the  */
/* IDs) so an airspace-id bridge does not fire on real corpus data.   */
/*                                                                     */
/* Concrete pairs verified in /home/djc/tmp/france.txt:                */
/*  - SUP 167/25: R2166/25 (framework, Nancy Ochey ZRT)               */
/*               <-> R0916/26 (activation, "ZRT OCHEY (AIP SUP        */
/*               167/25)").                                            */
/*  - SUP 93/26:  R1420/26 (framework, Lourdes ZRT)                   */
/*               <-> R1484/26 (activation, "AIP SUP 093/26 : 'ZRT     */
/*               LOURDES' ACT").                                       */
/*  - Plus five more pairs in the same briefing (SUP 188/25, 199/25,  */
/*    35/26, 84/26, 188/25): total 7 real pairs.                      */
/*                                                                     */
/* The two helpers mirror each other for the two NotamDetail panel    */
/* sections: "Triggered by" on the framework, "Triggers" on the       */
/* activation. */

/** Canonical AIP SUP key for matching: "<number>/<4-digit year>". */
function supKey(ref: ReturnType<typeof extractAipSups>[number]): string {
	return `${ref.number}/${ref.year}`;
}

/** True iff this NOTAM is the dormant framework end of the trigger
 *  relation: body starts with "TRIGGER NOTAM" / "NOTAM TRIGGER" AND
 *  the qCode subject is in the restricted-area family
 *  (RR/RT/RD/RP/RA/RM). The body-text gate is robust; the qCode gate
 *  filters out non-airspace triggers (lighting QLETT, friction QFATT,
 *  snow QSTTT, IFR procedure QPITT, obstacle QOBTT, ...). */
export function isTriggeredFramework(notam: Notam): boolean {
	return isTriggerNotam(notam) && hasRestrictedAreaSubject(notam);
}

/** True iff this NOTAM is the *active* trigger end of the relation:
 *  its Q-code declares activation (QR_CA / QR_GA family,
 *  isActivationQCode) AND its body names at least one concrete
 *  target, either an airspace id (LF-R262) or an AIP SUP number
 *  (AIP SUP 167/25). The body-target gate keeps ambiguous activations
 *  (rare, but real in the corpus) from lighting up the panel badge
 *  with nothing to point at; it's a stable signal that doesn't depend
 *  on which other NOTAMs are loaded. */
export function isActiveTrigger(notam: Notam): boolean {
	if (!isActivationQCode(notam.qCode)) return false;
	if (activatedAirspaceIds(notam).length > 0) return true;
	// extractActivatedSups, not extractAipSups: a NOTAM that only references a
	// SUP it joins / excepts ("PUBLISHED BY AIP SUP 188/25") is not a trigger.
	// In the NOTAM's OWN publisher's grammar: a Spanish activation cites its
	// supplement bare ("SUP 149/26"), which the French grammar never reads.
	if (extractActivatedSups(notam.fullContent, notamSupPublisher(notam) ?? 'fr').length > 0) {
		return true;
	}
	return false;
}

/** The supplement keys a NOTAM cites, in ITS publisher's grammar and
 *  namespaced by that publisher: France and Spain each publish a
 *  "093/2026", and a briefing spanning both must never pair a French
 *  framework with a Spanish activation over the shared number. Every other
 *  State numbers its own supplements too, so a NOTAM of neither publisher
 *  is read in the French grammar and namespaced by its State, the ICAO
 *  prefix of its Q) FIR (else of its first A) location): the UK's AIP SUP
 *  051/2026 (J1561/26, EGD391) is no French SUP 051/26. */
function supKeysOf(notam: Notam, activatedOnly: boolean): Set<string> {
	const pub = notamSupPublisher(notam);
	const ns = pub ?? statePrefix(notam);
	const refs = activatedOnly
		? extractActivatedSups(notam.fullContent, pub ?? 'fr')
		: extractAipSupsFor(notam.fullContent, pub ?? 'fr');
	return new Set(refs.map((r) => `${ns}:${supKey(r)}`));
}

/** For a triggered-framework NOTAM, the loaded activation NOTAMs that
 *  bring it into force. Match rule: any AIP SUP number cited by the
 *  framework's body intersects with any AIP SUP number cited by an
 *  activation NOTAM's body. Returns empty for non-framework NOTAMs.
 *  Reactive on notamState.tick so panels re-evaluate as a briefing is
 *  re-pasted or activation windows shift. */
export function notamTriggeredBy(notam: Notam): IndexedNotam[] {
	void notamState.tick;
	if (!isTriggeredFramework(notam)) return [];
	const keys = supKeysOf(notam, false);
	if (keys.size === 0) return [];
	const out: IndexedNotam[] = [];
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not reactive state
	const seen = new Set<string>();
	for (const it of filteredNotams()) {
		if (it.notam.id === notam.id || seen.has(it.notam.id)) continue;
		if (!isActivationQCode(it.notam.qCode)) continue;
		// Candidate is an activation: pair only on a SUP it genuinely activates,
		// not one it merely references / excepts.
		for (const k of supKeysOf(it.notam, true)) {
			if (keys.has(k)) {
				seen.add(it.notam.id);
				out.push(it);
				break;
			}
		}
	}
	return out;
}

/** For an activation NOTAM, the loaded triggered-framework NOTAMs it
 *  brings into force. Inverse direction of notamTriggeredBy; same
 *  shared-AIP-SUP-number bridge. Returns empty for non-activation
 *  NOTAMs. */
export function notamTriggers(notam: Notam): IndexedNotam[] {
	void notamState.tick;
	if (!isActivationQCode(notam.qCode)) return [];
	// The SUPs this activation genuinely brings into force (references excluded).
	const keys = supKeysOf(notam, true);
	if (keys.size === 0) return [];
	const out: IndexedNotam[] = [];
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not reactive state
	const seen = new Set<string>();
	for (const it of filteredNotams()) {
		if (it.notam.id === notam.id || seen.has(it.notam.id)) continue;
		if (!isTriggeredFramework(it.notam)) continue;
		for (const k of supKeysOf(it.notam, false)) {
			if (keys.has(k)) {
				seen.add(it.notam.id);
				out.push(it);
				break;
			}
		}
	}
	return out;
}

/** Cross-NOTAM relations a detail panel can render: the predecessor this
 *  NOTAM replaces (from NOTAMR), every NOTAM it explicitly references in
 *  its body (REF NOTAM …), and the reverse direction (loaded NOTAMs that
 *  replace or reference this one). Loaded entries linkify; unloaded ones
 *  render as muted text. */
export interface NotamReferenceLinks {
	replaces: NotamRef | null;
	references: NotamRef[];
	referencedBy: IndexedNotam[];
}

/** A cited NOTAM: `loaded` once the filtered briefing holds it, `hidden`
 *  when the briefing holds it and a data filter hides it (the query, the
 *  rules, the band), which the panel says rather than "not in this
 *  briefing". One outside the region the briefing was fetched for reads as
 *  missing. */
export interface NotamRef {
	id: string;
	loaded: IndexedNotam | null;
	hidden: boolean;
}

export function notamReferenceLinks(notam: Notam): NotamReferenceLinks {
	const all = filteredNotams();
	// Local index by bare number, a small set: it runs in under 1 ms even
	// on a busy briefing.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not reactive state
	const byNumber = new Map<string, IndexedNotam[]>();
	for (const it of all) {
		const k = bareNotamId(it.notam.id);
		byNumber.set(k, [...(byNumber.get(k) ?? []), it]);
	}
	// What Show all would bring back, indexed only when a cited id is
	// missing from the filtered briefing.
	let held: Map<string, { notam: Notam }[]> | null = null;
	const ref = (id: string): NotamRef => {
		const loaded = citedEntry(notam, id, byNumber.get(bareNotamId(id)) ?? []);
		if (loaded) {
			return { id, loaded, hidden: false };
		}
		if (!held) {
			// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not reactive state
			held = new Map();
			for (const n of scopedNotams()) {
				const k = bareNotamId(n.id);
				held.set(k, [...(held.get(k) ?? []), { notam: n }]);
			}
		}
		return { id, loaded, hidden: citedEntry(notam, id, held.get(bareNotamId(id)) ?? []) !== null };
	};
	const replacesId = notamReplacement(notam);
	const refs = notamReferences(notam);
	// The entries this NOTAM's number could stand for, itself among them
	// even while a filter hides it.
	const bare = bareNotamId(notam.id);
	const pool: { notam: Notam }[] = byNumber.get(bare) ?? [];
	const own = pool.some((it) => it.notam.id === notam.id) ? pool : [...pool, { notam }];
	const means = (citing: Notam, id: string | null): boolean =>
		id !== null &&
		bareNotamId(id) === bare &&
		citedEntry(citing, id, own)?.notam.id === notam.id;
	const referencedBy: IndexedNotam[] = [];
	// Local, intentionally non-reactive dedup index.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not reactive state
	const seen = new Set<string>();
	for (const it of all) {
		if (it.notam.id === notam.id || seen.has(it.notam.id)) {
			continue;
		}
		if (
			means(it.notam, notamReplacement(it.notam)) ||
			notamReferences(it.notam).some((id) => means(it.notam, id))
		) {
			seen.add(it.notam.id);
			referencedBy.push(it);
		}
	}
	return {
		replaces: replacesId ? ref(replacesId) : null,
		references: refs.map(ref),
		referencedBy,
	};
}

/** The ICAO prefix standing for the State that issued a NOTAM: the first
 *  two letters of its Q) FIR, else of its first A) location. A State
 *  numbers its NOTAMs and its supplements in series of its own. */
function statePrefix(notam: Notam): string {
	return (notam.qualifier?.fir || notam.icaoCodes[0] || '').slice(0, 2);
}

/** A NOTAM id without the location some forms prefix it with: the SOFIA
 *  office ("LFFA-W2578/25", "LFFA W2578/25") or the parser's collision
 *  label ("LOWS-A0958/26"). */
function bareNotamId(id: string): string {
	return id.replace(/^[A-Z]{4}[\s-]/, '');
}

/** Which of `cands`, the entries carrying the number, a NOTAM means by the
 *  id it cites, or null. A prefixed id is matched as written first. A
 *  number is read within the citing NOTAM's State, since every State
 *  numbers its own series and the parser gives the bare id to the first
 *  NOTAM it meets: in a world briefing the A0086/25 a Ukrainian NOTAMR
 *  replaces can be filed under KECG. Among several of the State, the one
 *  filed under the citing NOTAM's own A) location wins, the US numbering
 *  per aerodrome. */
function citedEntry<T extends { notam: Notam }>(
	citing: Notam,
	cited: string,
	cands: readonly T[],
): T | null {
	if (cited !== bareNotamId(cited)) {
		const written = cited.replace(/\s/, '-');
		const exact = cands.find((it) => it.notam.id === written);
		if (exact) {
			return exact;
		}
	}
	const state = statePrefix(citing);
	const same = cands.filter((it) => statePrefix(it.notam) === state);
	const loc = citing.icaoCodes[0];
	return same.find((it) => loc !== undefined && it.notam.icaoCodes.includes(loc)) ?? same[0] ?? null;
}

/** All airspaces activated by at least one visible NOTAM, or one of the
 *  France-wide zone answer's (activationListNotams), whose validity window
 *  overlaps the active evaluation window: the period condition's range, or
 *  now → the future when the filter is off (see activeEvalWindow), so
 *  upcoming activations show by default. Keyed by airspace id, value is the
 *  list of NOTAMs activating it: a zone panel's "Activated by". A verdict
 *  reads activatedAirspaceLinksRaw. */
export function activatedAirspaceLinks(): Map<string, IndexedNotam[]> {
	// Every reactive input, read unconditionally and before the cache checks
	// (the notamCorridor idiom), so a caller inside $derived / $effect tracks
	// exactly what a derived would. getAirspaces() tracks the lazy dataset
	// load, so the overlay hatches the moment it resolves rather than waiting
	// for a filter change or the tick.
	const { from, to } = activeEvalWindow();
	const cands = candidates(activationListNotams(), airspaceIdIndex(), shownCands);
	if (windowCache && windowCache.candidates === cands && windowCache.from === from && windowCache.to === to) {
		return windowCache.out;
	}
	const out = activationsIn(cands, from, to);
	windowCache = { candidates: cands, from, to, out };
	return out;
}

/** The same links over the RAW briefing and the window the caller names: the
 *  airspaces a verdict about the planned flight reads as activated (the route
 *  profile's crossings strip and its NO-GO), which neither a list filter nor
 *  the viewing period may change. supZoneActivationsRaw is the SUP AIP twin.
 *  Memoised on the briefing, the airspaces and the window. */
export function activatedAirspaceLinksRaw(win: { from: number; to: number }): Map<string, IndexedNotam[]> {
	const cands = candidates(rawIndexedNotams(), airspaceIdIndex(), rawCands);
	if (rawWindowCache && rawWindowCache.candidates === cands && rawWindowCache.from === win.from && rawWindowCache.to === win.to) {
		return rawWindowCache.out;
	}
	const out = activationsIn(cands, win.from, win.to);
	rawWindowCache = { candidates: cands, from: win.from, to: win.to, out };
	return out;
}

/** The airspaces `cands` activate at some point of [from, to]. */
function activationsIn(cands: ActivationCandidate[], from: number, to: number): Map<string, IndexedNotam[]> {
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not reactive state
	const out = new Map<string, IndexedNotam[]>();
	const push = (id: string, item: IndexedNotam) => {
		const arr = out.get(id);
		if (arr) {
			arr.push(item);
		} else {
			out.set(id, [item]);
		}
	};
	for (const c of cands) {
		// An RTBA NOTAM hatches each zone only while one of its OWN windows
		// overlaps the evaluation window, not for the whole B)-C) span (R45C off
		// at 12:30 while the rest run to 13:30; a zone can also have both a
		// morning and an evening slot). A zone with several overlapping windows
		// comes back more than once, so record each activated id just once (the
		// value list is "NOTAMs activating this airspace").
		if (c.rtba) {
			// eslint-disable-next-line svelte/prefer-svelte-reactivity -- not reactive state
			const seen = new Set<string>();
			for (const z of c.rtba) {
				if (z.start.getTime() <= to && z.end.getTime() >= from && !seen.has(z.airspaceId)) {
					seen.add(z.airspaceId);
					push(z.airspaceId, c.item);
				}
			}
			continue;
		}
		if (!isActiveDuring(c.item.notam, from, to)) {
			continue;
		}
		for (const id of c.ids) {
			push(id, c.item);
		}
	}
	return out;
}

/** One activation NOTAM reduced to what the window test needs: either its
 *  anchored RTBA zone windows, or the loaded airspace ids it activates for
 *  its whole B)-C) validity. */
interface ActivationCandidate {
	item: IndexedNotam;
	/** Non-null for RTBA NOTAMs; each zone carries its own anchored window. */
	rtba: RtbaActivation[] | null;
	/** Loaded ids only, so an RTBA zone or a cited code with no matching
	 *  airspace row is never recorded. */
	ids: string[];
}

// The two stages. The extract walks the whole briefing, reads each activation
// NOTAM's text and resolves its ids; it depends only on the briefing and the
// loaded airspaces, so it survives the minute tick. The window pass over its
// result is a pair of date comparisons per candidate, which is what the tick
// actually needs to redo. The filtered and the raw briefings keep a slot
// each, so reading both never evicts the other's.
interface CandidateSlot {
	cache: { items: IndexedNotam[]; index: Map<string, Airspace> | null; out: ActivationCandidate[] } | null;
}
type WindowCache = { candidates: ActivationCandidate[]; from: number; to: number; out: Map<string, IndexedNotam[]> } | null;
const shownCands: CandidateSlot = { cache: null };
const rawCands: CandidateSlot = { cache: null };
let windowCache: WindowCache = null;
let rawWindowCache: WindowCache = null;

function candidates(
	items: IndexedNotam[],
	index: Map<string, Airspace> | null,
	slot: CandidateSlot,
): ActivationCandidate[] {
	const hit = slot.cache;
	if (hit && hit.items === items && hit.index === index) {
		return hit.out;
	}
	const out: ActivationCandidate[] = [];
	for (const item of items) {
		const n = item.notam;
		if (!isActivationQCode(n.qCode)) {
			continue;
		}
		if (isRtbaActivationNotam(n)) {
			const zones = rtbaZoneActivations(n).filter((z) => index?.has(z.airspaceId));
			if (zones.length > 0) {
				out.push({ item, rtba: zones, ids: [] });
			}
			continue;
		}
		const ids: string[] = [];
		for (const id of activatedAirspaceIds(n)) {
			if (index?.has(id)) {
				ids.push(id);
			}
		}
		if (ids.length > 0) {
			out.push({ item, rtba: null, ids });
		}
	}
	slot.cache = { items, index, out };
	return out;
}
