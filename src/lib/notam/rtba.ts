/* French military RTBA (Réseau Très Basse Altitude) restricted-area activation
 * NOTAMs, the AZBA programme. The air force activates its low-altitude zones,
 * each with its OWN time windows, in NOTAMs whose E) section reads:
 *
 *   E) ZONES AIRFORCE RTBA ACT
 *   ZONE R45C ARBOIS
 *   1130-1230:ACTIVE
 *   ZONE R45S2 LANGRES
 *   1130-1330:ACTIVE
 *   ZONE R46A
 *   0800-1000:ACTIVE
 *   ...
 *
 * A day's programme comes out the day before, one NOTAM per section of the
 * network (R45, R45N with R69, the centre's R139 to R145 and R165, R46, R166),
 * up to five a day, each zone in one of them: A) names FIRs, B) opens the
 * day's first slot and C) closes its last (18 programmes of February to
 * November 2026 and Z0634/26). A zone line names the zone after its token or
 * prints the token alone ("ZONE R46A", Z0080/26).
 *
 * The bare zone token (R45C, R45S2, R45S6.1, R45NS, R69) maps to the airspace id
 * by prefixing LF (LFR45C, ...); those rows exist in fr-airspaces.json as type-R
 * restricted areas. The Q-code is QRRCA (restricted area, activated). This is the
 * only E-block wording in the corpus; the same block arrives whether the NOTAM is
 * published in SIA French (DU:/AU:) or ICAO English (B)/C)) form, so "both
 * languages" is just the two date layouts, normalised by parseNotamDates.
 *
 * Pure module (no Svelte runes): parses zones and anchors each HHMM-HHMM window
 * to real UTC dates off the NOTAM's startDate, so the per-zone activation can be
 * shown and the map overlay hatched precisely (R45C off at 12:30 while the others
 * run to 13:30). The link wiring lives in state/notamLinks.svelte.ts. */

import { ALL_RTBA_DAYS, dayKey } from './briefingVerdict';
import { parseNotamDates, parseSections } from './parser';
import { notamEText } from './sections';
import { isActivationQCode } from './qcode';
import type { Notam } from './types';

const DAY_MS = 86_400_000;

// The RTBA E-section header. Case-insensitive; "ZONE(S) AIRFORCE RTBA ACT" is the
// single form seen across the corpus, on a line of its own.
const RTBA_HEADER_RE = /\bZONES?\s+AIRFORCE\s+RTBA\s+ACT\b/i;
const RTBA_HEADER_LINE_RE = /^\s*ZONES?\s+AIRFORCE\s+RTBA\s+ACT\s*$/i;

// A zone line: "ZONE R45S6.1 MACONNAIS NORD EST", or the token alone, "ZONE
// R46A". Token = R + digit + optional [A-Z0-9.] tail (covers R45C, R45S2, the
// R45S6.1 decimal and the R45NS suffix the generic extractAirspaceIds regex
// can't represent). The rest, where printed, is the name.
const RTBA_ZONE_RE = /^\s*ZONE\s+(R\d[A-Z0-9.]*)(?:\s+(.+?))?\s*$/i;

// A window: "1130-1330:ACTIVE", spaces read around its marks ("1130 - 1330 :
// ACTIVE"). ACTIF is accepted defensively though only ACTIVE appears in real
// data. The window line that follows a zone line opens on one and may hold
// several ("0900-1000:ACTIVE 1400-1500:ACTIVE", two slots).
const RTBA_WINDOW = String.raw`(\d{2})(\d{2})\s*-\s*(\d{2})(\d{2})\s*:\s*ACTI(?:VE|F)\b`;
const RTBA_WINDOW_LINE_RE = new RegExp(String.raw`^\s*` + RTBA_WINDOW, 'i');
const RTBA_WINDOWS_RE = new RegExp(RTBA_WINDOW, 'gi');

// A clock window ("0900-1100") where a zone line prints its name.
const CLOCK_WINDOW_RE = /\d{4}\s*-\s*\d{4}/;

// A programme's shape in a NOTAM the reader takes as none: its header
// however spaced ("ZONES AIR FORCE RTBA ACT"), or a zone line with a
// window.
const SHAPE_HEADER_RE = /\bZONES?\s*AIR\s*FORCE\s*RTBA\s*ACT/i;
const SHAPE_ZONE_RE = /^\s*(?:E\)\s*)?ZONE\s+R\d/im;
const SHAPE_WINDOW_RE = new RegExp(RTBA_WINDOW, 'i');

/** One parsed RTBA zone line pair, before date anchoring. */
export interface RtbaZone {
	/** The raw NOTAM token, e.g. "R45S6.1". */
	token: string;
	/** The airspaces.json id, "LF" + token, e.g. "LFR45S6.1". */
	airspaceId: string;
	/** The descriptive name on the ZONE line, e.g. "MACONNAIS NORD EST", empty
	 *  where the line prints the token alone. */
	name: string;
	/** Activation start, "HHMM" (UTC). */
	startHHMM: string;
	/** Activation end, "HHMM" (UTC); may be on the next day (see anchoring). */
	endHHMM: string;
}

/** An RTBA zone activation with its window anchored to real UTC dates. */
export interface RtbaActivation {
	airspaceId: string;
	name: string;
	start: Date;
	end: Date;
}

/** True when the NOTAM is a French air-force RTBA activation: an activation
 *  Q-code (QRRCA family) whose E) section carries the RTBA header. */
export function isRtbaActivationNotam(notam: Notam): boolean {
	if (!isActivationQCode(notam.qCode)) {
		return false;
	}
	const e = notamEText(notam);
	return RTBA_HEADER_RE.test(e);
}

/** The zones an RTBA NOTAM lists, in body order, with their raw HHMM windows.
 *  Scans the E) section line by line (robust to indentation / blank lines):
 *  each ZONE line is paired with EVERY window line that follows it, one returned
 *  entry per window, so a zone active in both a morning and an evening slot
 *  ("0800-1000:ACTIVE" then "2013-2259:ACTIVE") yields two entries. Returns []
 *  for any NOTAM that is not an RTBA activation. The airspaceId is a candidate;
 *  the caller keeps only ids present in the loaded airspace set. */
export function parseRtbaZones(notam: Notam): RtbaZone[] {
	// Cheap gate: skip the section parse unless the body mentions RTBA at all.
	if (!/RTBA/i.test(notam.fullContent) || !isActivationQCode(notam.qCode)) {
		return [];
	}
	const e = notamEText(notam);
	if (!RTBA_HEADER_RE.test(e)) {
		return [];
	}
	const lines = e.split('\n');
	const out: RtbaZone[] = [];
	for (let i = 0; i < lines.length; i++) {
		const zm = lines[i].match(RTBA_ZONE_RE);
		if (!zm) {
			continue;
		}
		const token = zm[1].toUpperCase();
		const name = (zm[2] ?? '').trim();
		// A ZONE line can be followed by MORE THAN ONE window: a zone active in
		// both a morning and an evening slot prints two ":ACTIVE" lines
		// ("0800-1000:ACTIVE" then "2013-2259:ACTIVE"), or both on one line.
		// Consume the whole run and emit one entry per window so each anchors
		// and hatches on its own. Blank lines between windows are tolerated, and
		// the run stops at the next ZONE line (or any line opening on other text).
		let j = i + 1;
		for (; j < lines.length; j++) {
			if (lines[j].trim() === '') {
				continue;
			}
			if (!RTBA_WINDOW_LINE_RE.test(lines[j])) {
				break;
			}
			for (const w of lineWindows(lines[j]).windows) {
				out.push({ token, airspaceId: 'LF' + token, name, ...w });
			}
		}
		// Resume the outer scan at the line that stopped the run; the outer loop's
		// i++ lands there from j - 1 (i is unchanged when no window followed).
		i = j - 1;
	}
	return out;
}

/** The windows a window line holds, in line order, and the text left
 *  beside them: '' for a line of windows alone. */
function lineWindows(line: string): { windows: { startHHMM: string; endHHMM: string }[]; rest: string } {
	const windows: { startHHMM: string; endHHMM: string }[] = [];
	const rest = line
		.replace(RTBA_WINDOWS_RE, (_m: string, sh: string, sm: string, eh: string, em: string) => {
			windows.push({ startHHMM: sh + sm, endHHMM: eh + em });
			return ' ';
		})
		.trim();
	return { windows, rest };
}

/** Does the reader place every line of an RTBA programme: the header alone,
 *  a zone line with its windows after it, or a line of those windows alone?
 *  A line holding other text (a window line with more after its windows, a
 *  zone line whose name holds a clock window, a header line holding more),
 *  and a programme ending on a zone owing its window or holding no zone with
 *  one, read in part. A programme read in part names zones the reader cannot
 *  see, so it proves no day's silence (rtbaUnreadDays). */
export function rtbaReadWhole(notam: Notam): boolean {
	// Where the walk stands: before any zone, on a zone owing its first
	// window, or among a zone's windows.
	let at: 'start' | 'zone' | 'windows' = 'start';
	for (const raw of notamEText(notam).split('\n')) {
		const line = raw.trim();
		if (line === '' || RTBA_HEADER_LINE_RE.test(line)) {
			continue;
		}
		const zone = line.match(RTBA_ZONE_RE);
		if (zone) {
			if (at === 'zone' || CLOCK_WINDOW_RE.test(zone[2] ?? '')) {
				return false;
			}
			at = 'zone';
		} else if (at !== 'start' && RTBA_WINDOW_LINE_RE.test(line) && lineWindows(line).rest === '') {
			at = 'windows';
		} else {
			return false;
		}
	}
	return at === 'windows';
}

/** Anchor each zone's HHMM window to real UTC Date pairs using the NOTAM's
 *  startDate (which parseNotamDates fills from either the B)/C) or the DU:/AU:
 *  form, so the result is identical for both). The base day is startDate's UTC
 *  date; a zone whose start falls before the NOTAM's own start instant belongs
 *  to the next day (late-night NOTAMs), and an end at or before the start means
 *  the window crosses midnight. A close at 2359 is the day's end, as a
 *  timetable's (data/supaip.ts dayClose). Returns [] when the NOTAM has no
 *  startDate. */
export function rtbaZoneActivations(notam: Notam): RtbaActivation[] {
	const base = notam.startDate;
	if (!base) {
		return [];
	}
	const baseMs = base.getTime();
	const y = base.getUTCFullYear();
	const mo = base.getUTCMonth();
	const d = base.getUTCDate();
	const out: RtbaActivation[] = [];
	for (const z of parseRtbaZones(notam)) {
		const sH = +z.startHHMM.slice(0, 2);
		const sM = +z.startHHMM.slice(2);
		const eH = +z.endHHMM.slice(0, 2);
		const eM = +z.endHHMM.slice(2);
		let startMs = Date.UTC(y, mo, d, sH, sM);
		if (startMs < baseMs) {
			startMs += DAY_MS;
		}
		// End on the (possibly shifted) start day, rolled forward when it does
		// not come strictly after the start.
		const sd = new Date(startMs);
		const dayEnd = eH === 23 && eM === 59;
		let endMs = Date.UTC(
			sd.getUTCFullYear(),
			sd.getUTCMonth(),
			sd.getUTCDate(),
			dayEnd ? 24 : eH,
			dayEnd ? 0 : eM,
		);
		if (endMs <= startMs) {
			endMs += DAY_MS;
		}
		out.push({
			airspaceId: z.airspaceId,
			name: z.name,
			start: new Date(startMs),
			end: new Date(endMs),
		});
	}
	return out;
}

/** The RTBA zones whose anchored window overlaps [fromMs, toMs]. Pure and
 *  time-injected so the precision logic is testable without mocking the clock.
 *  The map overlay calls this with the active evaluation window: the date
 *  filter's range, or the single instant `now` (under the 60 s heartbeat) when
 *  the filter is off. */
export function rtbaActiveDuring(
	notam: Notam,
	fromMs: number,
	toMs: number,
): RtbaActivation[] {
	return rtbaZoneActivations(notam).filter(
		(z) => z.start.getTime() <= toMs && z.end.getTime() >= fromMs,
	);
}

/** The RTBA zones active at the instant `nowMs`; the degenerate single-instant
 *  case of rtbaActiveDuring. */
export function rtbaActiveAt(notam: Notam, nowMs: number): RtbaActivation[] {
	return rtbaActiveDuring(notam, nowMs, nowMs);
}

/** Does a NOTAM's text hold an RTBA programme's shape: its header however
 *  spaced, or a zone line with a window? A NOTAM about the network in prose
 *  holds neither. */
export function rtbaShaped(text: string): boolean {
	return SHAPE_HEADER_RE.test(text) || (SHAPE_ZONE_RE.test(text) && SHAPE_WINDOW_RE.test(text));
}

/** Add to `out` the UTC days from `start` to `end` (its start's day where
 *  it states no end), every day where it states no start. */
function addDays(out: Set<string>, start: Date | null, end: Date | null): void {
	if (!start) {
		out.add(ALL_RTBA_DAYS);
		return;
	}
	const from = start.getTime();
	const to = end?.getTime() ?? from;
	for (let d = Math.floor(from / DAY_MS) * DAY_MS; d <= to; d += DAY_MS) {
		out.add(dayKey(d));
	}
}

/** The UTC days ('2026-11-26') whose RTBA silence nothing proves, a
 *  briefing's or the France-wide zone NOTAMs' alike: those from its B) to
 *  its C) of a programme of `notams` read in part, or shaped as one where
 *  the reader takes it as none (another Q-code, the header spaced
 *  otherwise), or among `unplaced`, the texts of the NOTAMs the parse left
 *  with no position (ParseOptions.onUnplaced). A zone line or a window the
 *  reader cannot place could be the slot of a zone it would read inactive
 *  (notam/briefingVerdict.ts knowsRtba). One stating no start reaches every
 *  day (ALL_RTBA_DAYS). */
export function rtbaUnreadDays(notams: readonly Notam[], unplaced: readonly string[] = []): Set<string> {
	const out = new Set<string>();
	for (const n of notams) {
		const read = isRtbaActivationNotam(n) ? n.startDate !== null && rtbaReadWhole(n) : !rtbaShaped(n.fullContent ?? '');
		if (!read) {
			addDays(out, n.startDate, n.endDate);
		}
	}
	for (const text of unplaced) {
		if (rtbaShaped(text)) {
			const dates = parseNotamDates(parseSections(text), text);
			addDays(out, dates.start, dates.end);
		}
	}
	return out;
}
