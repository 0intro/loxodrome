/* A French restricted area's published hours as activity rules: the HOR
 * column of AIP France ENR 5.1, which cmd/fr carries as `workHr` (the code:
 * H24, HX, HO, HJ, HN, NOTAM, OTHER, TIMSH) and `rmkWorkHr` (the text, a
 * French half and an English one parted by "\\").
 *
 * GEN 2.2 defines the codes: H24 "Service permanent de jour et de nuit", HJ
 * sunrise to sunset, HN sunset to sunrise, HX "Pas d'heures précises de
 * fonctionnement", HO "Service disponible selon les besoins de
 * l'exploitation". The text says how the zone holds in them: "Possible
 * activation H24" (LF-R 151), "Possible activation SR-30 to SS+30 according
 * to protocol", "MON-FRI except public HOL: 0700-2300", the RTBA's
 * "Activation by NOTAM. Except public HOL : - MON : 0830-1100 - TUE ...".
 *
 * The reader takes the English half, its day groups, weekly stretches
 * ("from MON 0500 to FRI 1100", one run), clock and sun windows, and
 * answers a rule per day group and window, its clock hours winter UTC as
 * GEN 2.1.2 says (winterUtcZone), its whole days and its stretches'
 * midnights civil days as much as UTC's (ActivityRule.civil), in the mode
 * its clause states
 * (activable, by NOTAM, active), a clause stating none in the mode stated
 * before it: LF-R 71 A prints "POSSIBLE ACTIVATION: - MON-FRI: 0600- 2300
 * ACTIVATION BY NOTAM - SAT: 0600-1100". A window printed with no mode word
 * holds firm only under a code of definite hours (H24, HJ, HN), and where
 * the French half says "Activable" alone it says so for the English: under
 * HX or HO the hours bound the zone's possible activity. A condition on
 * another zone's or unit's activity is dropped, the zone's own hours a
 * superset of its activity, where no firm rule results. A text it reads in
 * part (a season it cannot place, holidays as days of activity) widens: a
 * zone that may be activated may be so at all times, activable where any
 * clause says so, and a firm one reads unread. "Other times ...
 * by NOTAM" and "... by NOTAM outside these SKED" add a rule by NOTAM at all
 * times. The notice a clause states for an activation by NOTAM ("PN 48 HR",
 * "AT H-48HR", "with 7 days prior notice") goes on its rules by NOTAM.
 *
 * An RTBA timetable's season that takes slots off a day ("Except July and
 * August : WED : NIL", LF-R 45 A) is read as the year's timetable, a
 * superset of the zone's activity, where the slots it keeps are among the
 * day's (withoutSeason). 24 of the 65 print one.
 *
 * Pure, cached per text, pinned by tests/zoneHours.spec.ts. */

import { inSeasonDay, type ActivityMode, type ActivityRule } from './activity';
import { PARIS_DAYS } from './civilDays';
import { normalizeClause, permanentHours } from './airspaceEntry';

/** ISO weekdays (Monday 1), as a supplement activation's `days`. */
const WEEKDAYS: Record<string, number> = {
	MON: 1, TUE: 2, WED: 3, THU: 4, FRI: 5, SAT: 6, SUN: 7,
	LUN: 1, MAR: 2, MER: 3, JEU: 4, VEN: 5, SAM: 6, DIM: 7,
};
const DAY_NAME = '(?:MON|TUE|WED|THU|FRI|SAT|SUN|LUN|MAR|MER|JEU|VEN|SAM|DIM)';

/** A day list: "MON-FRI", "MON TO THU", "TUE, WED, THU AND FRI", "MON, WED-SAT". */
const DAYS_RE = new RegExp(
	`^${DAY_NAME}(?:\\s*(?:-|TO|AU|,|AND|ET)\\s*${DAY_NAME})*`,
);
/** A day range printed with a spaced dash, "MON - FRI" (LF-R 264, 201 A1),
 *  which the split on a list marker would part into its two ends. */
const SPACED_DAYS_RE = new RegExp(`\\b(${DAY_NAME})\\s+-\\s+(?=${DAY_NAME}\\b)`, 'g');
/** A stretch held each week, its ends a clock or a sun time as normalised:
 *  "FROM MON 0500 TO FRI 1100" (LF-R 336 A), "MON 0700 - FRI 1400" (LF-R
 *  505), "FROM MON 0700 # TO FRI 1100" (LF-R 571), "FROM MON SR-30 TO SAT
 *  1200" (LF-R 223). Replaced by its marker (STRETCH_MARK_RE). */
const STRETCH_END = String.raw`(?:\d{4}|S[RS](?:[+-]\d+)?)`;
const STRETCH_RE = new RegExp(
	`\\b(?:FROM\\s+)?(${DAY_NAME})\\s+(${STRETCH_END})[\\s#]*(?:-|TO|AU)[\\s#]*(${DAY_NAME})\\s+(${STRETCH_END})\\b`,
	'g',
);
const STRETCH_MARK_RE = /^§T(\d+)§/;
/** A clause taking days off, where the reader read it (EXCEPT_RE). */
const EXCEPT_MARK_RE = /^§E(\d+)§/;
/** "H24" printed over a stretch, saying it runs unbroken: "Possible
 *  activation H24 # MON 0700 to FRI 1200" (LF-R 5 A), "Possible activation
 *  H24 except HOL: # MON 0800 to FRI 1600" (LF-R 10). */
const STRETCH_H24_RE = new RegExp(
	`(?<!\\b${DAY_NAME}\\b[^#:§]*)\\bH24\\b(?=(?:\\s+(?:EXCEPT|SAUF)\\b[^#:§]*)?\\s*:?(?:\\s*#)*\\s*§T\\d+§)`,
	'g',
);
/** The days a clause takes off: "EXCEPT PUBLIC HOL", "EXCEPT SAT, SUN AND
 *  HOL", "SAUF JF", "SAUF WE ET JF" (the weekend). */
const OFF_DAY = `(?:(?:PUBLIC\\s+)?(?:HOL(?:IDAYS?)?|JF)|WE\\b|WEEK-?ENDS?\\b|${DAY_NAME})`;
const EXCEPT_RE = new RegExp(`(?:EXCEPT|EXC|SAUF)\\s+(${OFF_DAY}(?:\\s*(?:,|AND|ET)\\s*${OFF_DAY})*)`);
/** A sun end, French "LS" (lever) and "CS" (coucher) read as SR and SS. */
const SUN = '(?:SR|SS)(?:[+-]\\d{1,3}(?:HR?)?)?';
/** A window: "H24", "0800-1700", "SR-30-SS+30", "SS+30-2400", "SR-SS". */
const WINDOW_RE = new RegExp(`^(?:H24|(?:\\d{4}|${SUN})-(?:\\d{4}|${SUN}))`);
/** "(SUM : -1 HR)", "SUM: -1HR.", "SUM : - 1HR", the French "ETE : - 1 HR":
 *  hours printed in winter UTC. */
const SUMMER_RE = /\(?\s*\b(?:SUM|ETE)\s*:?\s*-\s*1\s*HR?S?\s*\.?\s*\)?/g;
/** The source's misprints of words the reader needs, each read as meant. */
const MISPRINTS: [RegExp, string][] = [
	// LF-R 280, "Acitive from MAR the 1st to DEC the 23rd".
	[/\bACITIVE\b/g, 'ACTIVE'],
	// LF-R 5 D, "except pubIic HOL", a capital I for the l.
	[/\bPUBIIC\b/g, 'PUBLIC'],
];
/** The notice of an activation by NOTAM: "PN 48 HR", "WITH PN 72HR",
 *  "WITH PPR 72 HR", "AT H-48HR", "WITH 7 DAYS PRIOR NOTICE". */
const NOTICE = String.raw`(?:WITH\s+(?:A\s+)?)?(?:\b(?:PN|PPR)\s*:?\s*(\d+)\s*(HRS?|HOURS?|H|DAYS?|MIN(?:UTES?)?)\b|\bAT\s+[HD]\s*-\s*(\d+)\s*(HRS?|H)\b|\b(\d+)\s*(DAYS?|HRS?|HOURS?)\s+PRIOR\s+NOTICE\b)`;
const NOTICE_RE = new RegExp(NOTICE);
/** "Other times, possible activation by NOTAM", "Other hours : activity
 *  announced by NOTAM", "Outside these SKED, activity notified by NOTAM"
 *  and "Possible activation by NOTAM PN 48 HR outside these SKED": a rule
 *  by NOTAM at all times, with the notice it states. So is "Activation by
 *  NOTAM ABV FL 060" (LF-R 223), the part above that level read over the
 *  zone's whole volume. */
const OTHER_TIMES_RE = new RegExp(
	[
		String.raw`(?:OTHER (?:TIMES|HOURS)|OUTSIDE (?:(?:THESE|THOSE|THE) )?(?:ACTIVITY )?(?:SKED|SCHEDULES?|HOURS|TIMES)),?[\s#]*:?[\s#]*(?:POSSIBLE ACTIVATION|ACTIVITY (?:ANNOUNCED|NOTIFIED)|ACTIVATION(?: ANNOUNCED)?|ANNOUNCED)?[\s#]*BY\s+NOTAM(?:\s+${NOTICE})?\.?`,
		String.raw`(?:POSSIBLE ACTIVATION|ACTIVATION|ACTIVITY ANNOUNCED)\s+BY\s+NOTAM(?:[\s#]+${NOTICE})?[\s#]+OUTSIDE\s+(?:THESE|THOSE|THE)\s+(?:SKED|SCHEDULES?|HOURS|TIMES)\.?`,
		String.raw`(?:POSSIBLE ACTIVATION|ACTIVATION)\s+BY\s+NOTAM[\s#]+(?:ABV|ABOVE)[\s#]+FL\s*\d{2,3}[^.#]*\.?`,
		// The French "Activable par NOTAM en dehors de ces HOR." of a text
		// printing both halves with no "\\" between them (LF-R 330 A).
		String.raw`(?:ACTIVABLE|ACTIVATION)\s+PAR\s+NOTAM\s+EN\s+DEHORS\s+DE\s+CES\s+(?:HOR(?:AIRES)?|CRENEAUX)\.?`,
	].join('|'),
	'g',
);
/** A condition on another zone's or unit's activity: "Outside LF-R 3 B
 *  Vouziers-Séchault activity", "during SAINT-DIZIER CTR activity", "during
 *  LIMOGES ATS SKED", "outside IFR activity to and from Metz Nancy Lorraine
 *  AD", "when CTR CAZAUX and LF-R31 A1 CAZAUX are not active". Dropped, the
 *  zone's own hours hold whatever the other does, a superset of its
 *  activity (user-decided 2026-11-26), where no firm rule results. The
 *  words after the other's name go with it, its tail (captured), up to the
 *  end of the clause. */
const CONDITION_RE = new RegExp(
	[
		String.raw`\bOUTSIDE\s+(?!(?:THESE|THOSE|THE)\s)[^.#:;]*?\bACTIVITY\b([^.#:;]*)`,
		String.raw`\bDURING\s+[^.#:;]*?\b(?:ACTIVITY|SKED|HOURS)\b([^.#:;]*)`,
		String.raw`\bWHEN\s+[^.#:;]*?\b(?:IS|ARE)\s+NOT\s+ACTIVE\b`,
	].join('|'),
	'g',
);
/** Words stating hours or days, which a condition's tail would take with
 *  it: the text then reads in part. */
const STATES_HOURS_RE = new RegExp(String.raw`\b\d{4}\b|\b(?:SR|SS|H24|HJ|HN|HOL|JF|WE)\b|\b${DAY_NAME}\b`);
/** A day list qualifying the exception before it ("except from 0600 to 0800
 *  SAT", "on SAT and SUN"), dropped with it. */
const QUALIFYING_DAYS = String.raw`(?:\s+(?:ON\s+)?${DAY_NAME}(?:\s*(?:-|TO|AU|,|AND|ET)\s*${DAY_NAME})*\b)?`;
/** "except when LF-R 46 C is active" (LF-R 263), and "except when LF-R 46
 *  N1 CORBIERES, LF-R 46 F2 or LF-R 46 F3 are active, WE and public HOL"
 *  (LF-R 600 N), whose days after the condition stay taken off
 *  (afterDropped). */
const EXCEPT_WHEN_RE = new RegExp(
	String.raw`\bEXCEPT\s+WHEN\s+[^.#:;]*?\b(?:IS|ARE)\s+ACTIVE\b${QUALIFYING_DAYS}(\s*,|\s+(?:AND|ET)\b)?`,
	'g',
);
/** Hours an activation leaves out, "except from 0600 to 0800 and public HOL"
 *  (LF-R 7 C): dropped as a condition is, the days after them kept
 *  (afterDropped). */
const EXCEPT_HOURS_RE = new RegExp(
	String.raw`\bEXCEPT\s+(?:FROM\s+)?\d{4}\s*(?:-|TO)\s*\d{4}\b${QUALIFYING_DAYS}(\s*,|\s+(?:AND|ET)\b)?`,
	'g',
);
/** Days taken off running to the end of their clause: "WE and public HOL." */
const OFF_LIST_RE = new RegExp(String.raw`^\s*${OFF_DAY}(?:\s*(?:,|AND|ET)\s*${OFF_DAY})*\s*(?=$|[#.:;(])`);
/** "Activation schedules stated in France AUP" (LF-D 67), "Activation SKED
 *  specified in AUP France" (LF-R 368 A): the day's activation inside the
 *  published hours, which hold as their superset, as a condition's do. */
const AUP_RE = /\bACTIVATION\s+(?:SCHEDULES?|SKED)\s+(?:STATED|SPECIFIED|PUBLISHED)\s+IN\s+(?:FRANCE\s+AUP|AUP(?:\s+FRANCE)?)\b\.?/g;
/** "Daytime", "in the daytime", "Daytime only": a window after a day list
 *  ("SAT, SUN : daytime") or where the text prints no time (TF-R 1), else
 *  a bound on the windows it prints, read as them (LF-R 3109 A). The
 *  window is sunrise to sunset under HJ, else SR-30 to SS+30: SERA's day
 *  runs from morning to evening civil twilight. */
const DAYTIME_RE = /\b(?:IN THE )?DAYTIME(?: ONLY)?\b/g;
const DAYTIME_AFTER_DAYS_RE = new RegExp(
	`(${DAY_NAME}(?:\\s*(?:-|TO|AU|,|AND|ET)\\s*${DAY_NAME})*)\\s*:?\\s*\\b(?:IN THE )?DAYTIME(?: ONLY)?\\b`,
	'g',
);
/** "Possible activation at night by NOTAM" (LF-R 187 A): sunset to sunrise. */
const NIGHT_RE = /\bAT NIGHT\b/g;
/** A wrapped phrase the split on line breaks would part: "according to #
 *  protocol" (LF-R 3105 D). */
const WRAPPED_PROTOCOL_RE = /\b(ACCORDING TO|AS PER)\s*#\s*(PROTOCOLS?)\b/g;
/** An aside giving the hours in local time, "(0700-1800 local time)" (NW-R
 *  4): the UTC hours before it hold. */
const LOCAL_TIME_RE = /\([^()]*\bLOCAL TIME\b[^()]*\)/g;
/** A level a band prints: "SFC", "FL060", "2000FT". */
const LEVEL = String.raw`(?:SFC|FL\s*\d{2,3}|\d{3,5}\s*FT(?:\s*(?:AMSL|ASFC|AGL))?)`;
/** The band a clause holds in, "SFC- FL060" (LF-R 223), "SFC-2000FT :" (LF-R
 *  247 A): the reader holds a clause over the zone's whole volume. */
const BAND_RE = new RegExp(String.raw`\b${LEVEL}\s*-\s*${LEVEL}\b\s*:?`, 'g');
/** The French half's mode words, read where the English half's clause
 *  states none: LF-R 223 prints "Activable du LUN SR-30 au SAM 1200" as
 *  "Activation from MON SR-30 to SAT 1200". */
const FRENCH_ACTIVABLE_RE = /\bACTIVABLES?\b(?!\s+(?:PAR|VIA)\s+NOTAM)/;
const FRENCH_ACTIVE_RE = /\bACTIVES?\b/;
/** A season taking slots off an RTBA day, with the slots the day keeps in
 *  it, as normalised: "# EXCEPT # JULY AND AUGUST : # WED : NIL" (LF-R 45
 *  A), ", EXCEPT JUL-AUG AND SCHOOL HOL : WED 0000-0059" (LF-R 139 A),
 *  "# EXCEPT JUL-AUG AND SCHOOL HOL : 0000-0059 ONLY." (LF-R 165 A). Its
 *  slots run to the next day group or list marker. It names its day, or
 *  holds for the day printed before it. */
const SEASON_RE = new RegExp(
	String.raw`(?:,|\s#)\s*EXCEPT\s+(?:#\s+)?(?:JULY\s+AND\s+AUGUST|JUL\s*-\s*AUG)(?:\s+AND\s+SCHOOL\s+HOL(?:IDAYS?)?)?\s*:\s*(?:#\s+)?(?:(${DAY_NAME}(?:\s*(?:-|,|AND)\s*${DAY_NAME})*)\s*:?\s*)?(.*?)(?=\s#\s*(?:-|${DAY_NAME}\b)|$)`,
	'g',
);
/** A month, English, whole or cut to three letters ("SEPT" too). */
const MONTH = '(?:JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUNE?|JULY?|AUG(?:UST)?|SEPT?(?:EMBER)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?)';
/** A month printed alone in a list of days taken off ("EXCEPT HOL AND
 *  AUG"), bare "MAR" being French Tuesday there. */
const BARE_MONTH = '(?:JAN(?:UARY)?|FEB(?:RUARY)?|MARCH|APR(?:IL)?|MAY|JUNE?|JULY?|AUG(?:UST)?|SEPT?(?:EMBER)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?)';
const ORD = '(?:ST|ND|RD|TH|ER)?';
/** A day of the year: "01 DEC", "15TH SEP", "16THSEP", "16TH OF JAN",
 *  "THE 15TH OF MAR", "APRIL 1ST", "MAR THE 1ST", "01/10". */
const DATE = `(?:(?:THE\\s*)?\\d{1,2}${ORD}\\s*(?:OF\\s+)?${MONTH}\\b|${MONTH}\\s+(?:THE\\s+)?\\d{1,2}${ORD}\\b|\\d{1,2}/\\d{1,2}\\b)`;
/** A season: "FROM 01 DEC TO 30 APR", "01/11-31/03", "1ER MAR AU 23 DEC",
 *  and "FROM THE 1ST TO THE 31ST OF AUG", its month printed once. */
const SEASON_RANGE_RE = new RegExp(
	`(?:\\bFROM\\s+)?(?:(?:THE\\s*)?(\\d{1,2})${ORD}\\s+TO\\s+(?:THE\\s*)?(\\d{1,2})${ORD}\\s+OF\\s+(${MONTH})\\b|\\b(${DATE})\\s*(?:-|TO|AU)\\s*(${DATE}))`,
	'g',
);
/** A month taken off whole in a list of days taken off. */
const MONTH_OFF_RE = new RegExp(`\\s*(?:\\bAND\\b|\\bET\\b|,)\\s*(${BARE_MONTH})\\b(?!\\s*\\d)`, 'g');
/** "EXCEPT :" opening the text's last lines, a list of the windows the
 *  activation leaves out (LF-R 196: "WED FROM 1100 TO SS+30", "SAT, SUN AND
 *  public HOL SR-30 TO SS+30"). */
const EXCEPT_BLOCK_RE = /\s#\s*(?:EXCEPT|SAUF)\s*:\s*#.*$/;
/** A season's marker in the text read: a heading's (S) holds for the groups
 *  after it, an "(only from ... to ...)" (O) for its own line. */
const SEASON_MARK_RE = /§([SO])(\d+)§/g;
const MONTH_NUMBER: Record<string, number> = {
	JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Every day list of a text, the last before a season giving its day. */
const DAY_LISTS_RE = new RegExp(`${DAY_NAME}(?:\\s*(?:-|TO|AU|,|AND|ET)\\s*${DAY_NAME})*`, 'g');
/** A sun end and a clock end a line or a space parts ("SS+30 # 2359", LF-R
 *  45 S4): one window. */
const SPLIT_WINDOW_RE = /\b((?:SR|SS)(?:[+-]\d+)?)\s+(?:#\s+)?(\d{4})\b/g;
/** The words that say a zone may be activated. */
const ACTIVABLE_RE = /POSSIBLE(?: [^.#:;]*?)? ACTIVATION|ACTIVATION POSSIBLE|\bACTIVABLES?\b/;
/** "According to protocol": activable where the text states no mode. */
const PROTOCOL_RE = /(?:ACCORDING TO|AS PER) PROTOCOLS?|SELON (?:LES )?(?:MODALITES? )?PROTOCOL/;
const NOTAM_RE = /\bNOTAM\b/;
/** A unit's schedule, which a NOTAM beside it announces where the zone
 *  follows that unit: "ATS SKED announced by NOTAM within 0500-2130 slot"
 *  (LF-R 35 A, Toussus TWR's hours, filed as an aerodrome NOTAM the
 *  activation join never reads). The zone may be active in the slot. */
const UNIT_SKED_RE = /\b(?:ATS|AFIS)\s+SKED\b|\bHOR\s+(?:ATS|AFIS)\b/;
const ACTIVE_RE = /\bACTIVE\b/;
/** A zone activated with another ("Activated simultaneously with LF-R 175
 *  A SUIPPES", LF-R 175 B): active as that zone is, which an activation
 *  NOTAM naming the other alone leaves unsaid. */
const FOLLOWS_RE = /\bSIMULTANEOUSLY WITH\b/;
/** A clock or sun time, after the reader's own normalising. */
const TIME_RE = /\b\d{4}\b|\b(?:SR|SS)(?:[+-]\d+)?\b/;
/** Who knows the activity, a list of units closing the hours. */
const KNOWN_RE = /\b(?:ACTUAL |REAL )?ACTIVITY ?(?:KNOWN|ANNOUNCED ON)|\bACTIVITE (?:REELLE )?CONNUE/;
/** Words stating hours, days or a mode in what follows who knows the
 *  activity, beside the clauses by NOTAM it may end on: the text then stays
 *  whole, read in part. */
const KNOWN_TAIL_STATES_RE = new RegExp(
	String.raw`${STATES_HOURS_RE.source}|\bNOTAM\b|\bPOSSIBLE\b|\bACTIV(?:E|ATED|ATION|ABLES?)\b`,
);
/** Words a statement wraps its hours in, which state none. */
const FILLER_RE =
	/POSSIBLE ACTIVATION|ACTIVATION POSSIBLE|\bPOSSIBLE\b|\bACTIVABLES?\b|(?:ACCORDING TO|AS PER) PROTOCOLS?|\bEVERY ?DAY\b|(?:ET )?SELON (?:LES )?(?:MODALITES? )?PROTOCOL(?:AIRES?|E)?S?|IN ACCORDANCE WITH LETTERS? OF AGREEMENT|ACTIVITY ANNOUNCED|ACTIVATED|ACTIVATION|\bACTIVE\b|\bACTIVITY\b|\b(?:BY|PAR|VIA)\s+NOTAM\b|\bNOTAM\b|\b(?:ATS|AFIS)\s+SKED\s+ANNOUNCED\b|\bWITHIN\b(?=\s+\d{4}-\d{4}\s+SLOT\b)|(?<=\d{4}-\d{4}\s+)SLOT\b|\bDAILY\b|TOUS LES JOURS|\bOTHER SLOTS?\b|\bFROM\b|\bON\b|\bDE\b|\bDU\b|\bWITHOUT RESTRICTIONS?\b|\bONLY\b|\bUNIQUEMENT\b/g;

/** A day rule: the weekdays a group holds on, absent for every day, and
 *  whether it skips the public holidays. */
interface Days {
	days?: number[] | undefined;
	exceptHolidays?: boolean | undefined;
}

interface Group extends Days {
	windows: string[];
	mode: ActivityMode;
	/** The notice of its activation by NOTAM, in minutes. */
	noticeMin: number | null;
	/** The seasons it holds in, absent for the whole year. */
	seasons?: Season[] | undefined;
	/** Its windows open (cutOpen) or close (cutClose) on a midnight a weekly
	 *  stretch's day boundary makes (ActivityRule.cutOpen). */
	cutOpen?: boolean | undefined;
	cutClose?: boolean | undefined;
}

/** A weekly stretch: its first weekday from its opening, the days between
 *  whole, its last weekday to its close. */
interface Stretch {
	first: number;
	open: string;
	last: number;
	close: string;
}

/** Days of the year, 'MM-DD' to 'MM-DD' inclusive, wrapping past the year's
 *  end where it opens after it closes (ActivityRule.season). */
type Season = { from: string; to: string };

const cache = new Map<string, ActivityRule[]>();

/** Does the zone's AIP print its schedules in winter UTC, an hour earlier
 *  in summer whether its text says so or not? AIP France GEN 2.1.2: "Sauf
 *  avis contraire, les horaires publiés dans l'AIP France sont exprimés en
 *  horaires UTC correspondants à la période d'hiver (HIV)". Metropolitan
 *  France (LF): the overseas territories keep no summer time. */
export function winterUtcZone(id: string): boolean {
	return id.startsWith('LF');
}

/** The rules a French restricted area's published hours state. An RTBA
 *  zone's are by NOTAM whatever its words say, its timetable the hours it
 *  may be activated in ("Les horaires d'activation possibles sont définis
 *  dans l'AIP France", the RTBA leaflet). `winterUtc` (winterUtcZone)
 *  moves every clock window an hour earlier in summer. */
export function zoneHoursRules(workHr: string, rmkWorkHr: string, rtba: boolean, winterUtc: boolean): ActivityRule[] {
	const key = `${rtba ? 1 : 0}${winterUtc ? 1 : 0}\u0000${workHr}\u0000${rmkWorkHr}`;
	let rules = cache.get(key);
	if (!rules) {
		rules = readHours(workHr, rmkWorkHr, rtba, winterUtc);
		cache.set(key, rules);
	}
	return rules;
}

function readHours(workHr: string, rmkWorkHr: string, rtba: boolean, winterUtc: boolean): ActivityRule[] {
	const code = normalizeClause(workHr);
	let text = MISPRINTS.reduce((t, [re, word]) => t.replace(re, word), englishHalf(rmkWorkHr));
	const lines = (s: string): string => s.replace(/[#\n\r]+/g, ' # ').replace(/\s+/g, ' ').trim();
	// Who knows the activity closes the hours, the clauses by NOTAM printed
	// after the list kept. A list followed by hours or a mode keeps the
	// whole text, read in part, and so does one alone with such a clause.
	const known = KNOWN_RE.exec(text);
	if (known) {
		const head = text.slice(0, known.index);
		const tail = lines(text.slice(known.index));
		const later = [...tail.matchAll(OTHER_TIMES_RE)].map((m) => m[0]);
		const whole = KNOWN_TAIL_STATES_RE.test(tail.replace(OTHER_TIMES_RE, ' ')) || (later.length > 0 && lines(head) === '');
		if (!whole) {
			text = [head, ...later].join('#');
		}
	}
	text = lines(text);
	if (text === '') {
		if (rtba || NOTAM_RE.test(code)) {
			return [{ mode: 'notam' }];
		}
		return permanentHours(workHr) ? [{ mode: 'firm' }] : [{ mode: 'unread' }];
	}
	// A summer note restates GEN 2.1.2 for the zones it governs.
	const summerEarlier = winterUtc || text.search(SUMMER_RE) >= 0;
	// A text whose words the reader rewrites or drops with hours or days at
	// stake reads in part.
	let inPart = false;
	text = text
		.replace(SUMMER_RE, ' ')
		.replace(BAND_RE, ' ')
		.replace(LOCAL_TIME_RE, ' ')
		.replace(WRAPPED_PROTOCOL_RE, '$1 $2')
		.replace(NIGHT_RE, ' SS-SR ');
	const daytime = code === 'HJ' ? 'SR-SS' : 'SR-30-SS+30';
	// A day list after hours on its clause could take those hours as its
	// own ("H24, SAT and SUN daytime only").
	text = text.replace(DAYTIME_AFTER_DAYS_RE, (_, days: string, at: number, all: string) => {
		const clause = clauseBefore(all, at);
		inPart ||= TIME_RE.test(clause) || /\bH24\b/.test(clause);
		return `${days} : ${daytime}`;
	});
	text = text.replace(DAYTIME_RE, TIME_RE.test(text.replace(DAYTIME_RE, ' ')) ? ' ' : ` ${daytime} `);
	// The background's notice is the smallest its clauses state.
	let background: ActivityRule | null = null;
	const backgrounds = [...text.matchAll(OTHER_TIMES_RE)];
	if (backgrounds.length > 0) {
		const stated = backgrounds.map((m) => noticeIn(m[0])).filter((n): n is number => n !== null);
		background = notamRule(stated.length > 0 ? Math.min(...stated) : null);
	}
	text = text.replace(OTHER_TIMES_RE, ' ');
	const conditioned = [CONDITION_RE, EXCEPT_WHEN_RE, EXCEPT_HOURS_RE, AUP_RE].some((re) => text.search(re) >= 0);
	const dropped = (whole: string, sep: string | undefined, at: number, all: string): string =>
		afterDropped(sep, all.slice(at + whole.length));
	text = text
		.replace(CONDITION_RE, (_, outside?: string, during?: string) => {
			inPart ||= STATES_HOURS_RE.test(outside ?? during ?? '');
			return ' ';
		})
		.replace(EXCEPT_WHEN_RE, dropped)
		.replace(EXCEPT_HOURS_RE, dropped)
		.replace(AUP_RE, ' ');
	// The mode a clause stating none holds in, before any clause states one:
	// activable where the French half says so alone.
	const french = frenchHalf(rmkWorkHr);
	const frenchActivable = FRENCH_ACTIVABLE_RE.test(french) && !FRENCH_ACTIVE_RE.test(french);
	const base: ActivityMode = rtba
		? 'notam'
		: PROTOCOL_RE.test(text) || frenchActivable || !(code === 'H24' || code === 'HJ' || code === 'HN')
			? 'activable'
			: 'firm';
	const read = rtba ? (withoutSeason(text, base) ?? readGroups(text, base, rtba)) : readSeasons(text, base);
	const { modes, notices } = read;
	// A firm period under a condition dropped would overstate it: read in part.
	const groups = inPart || (conditioned && read.groups?.some((g) => g.mode === 'firm')) ? null : read.groups;
	const out: ActivityRule[] = [];
	if (groups === null) {
		// The smallest notice stated: a notice only shortens the silence.
		const notice = notices.length > 0 ? Math.min(...notices) : null;
		// A firm period read in part is unread, and an activation by NOTAM
		// stated beside it stays.
		if (modes.has('activable')) {
			out.push({ mode: 'activable' });
		} else if (modes.has('firm')) {
			out.push({ mode: 'unread' }, ...(modes.has('notam') ? [notamRule(notice)] : []));
		} else {
			out.push(modes.has('notam') ? notamRule(notice) : { mode: 'unread' });
		}
	} else {
		for (const g of groups) {
			const mode = g.mode;
			const notice = mode === 'notam' && g.noticeMin !== null ? { noticeMin: g.noticeMin } : {};
			const days: Pick<ActivityRule, 'days' | 'exceptHolidays'> = {};
			if (g.days) {
				days.days = g.days;
			}
			if (g.exceptHolidays) {
				days.exceptHolidays = true;
			}
			for (const season of g.seasons ?? [undefined]) {
				const held = season ? { ...days, season } : days;
				// A metropolitan zone's whole days and its stretches' midnights
				// are civil days as much as UTC's (data/civilDays.ts).
				const civil = winterUtc && (g.days !== undefined || g.exceptHolidays || season) ? { civil: PARIS_DAYS } : {};
				if (g.windows.length === 0) {
					out.push({ mode, ...held, ...civil, ...notice });
					continue;
				}
				const cuts = { ...(g.cutOpen ? { cutOpen: true } : {}), ...(g.cutClose ? { cutClose: true } : {}) };
				for (const w of g.windows) {
					const whole = w === 'H24' || g.cutOpen || g.cutClose;
					out.push({
						mode,
						...held,
						...windowRule(w),
						...(summerEarlier && clockWindow(w) ? { summerEarlier } : {}),
						...cuts,
						...(whole ? civil : {}),
						...notice,
					});
				}
			}
		}
	}
	if (background) {
		out.push(background);
	}
	// A text printing both its halves with no "\\" between them gives each
	// rule twice (LF-R 280, 330 A).
	const seen = new Set<string>();
	return out.filter((r) => {
		const k = JSON.stringify(r);
		return !seen.has(k) && seen.add(k) !== null;
	});
}

/** What stands for an exception dropped whole (EXCEPT_WHEN_RE,
 *  EXCEPT_HOURS_RE), `sep` the comma or "and" after it and `rest` the text
 *  after that: the rest of its list where days taken off run to the end of
 *  their clause ("..., WE and public HOL."), else a clause of its own,
 *  which keeps what follows apart from the hours before it. */
function afterDropped(sep: string | undefined, rest: string): string {
	if (!sep) {
		return ' ';
	}
	return OFF_LIST_RE.test(rest) ? ' EXCEPT ' : ' # ';
}

/** A rule by NOTAM at all times, with its notice where one is stated. */
function notamRule(noticeMin: number | null): ActivityRule {
	return noticeMin === null ? { mode: 'notam' } : { mode: 'notam', noticeMin };
}

/** The notice a clause states, in minutes, or null. */
function noticeIn(s: string): number | null {
	const m = NOTICE_RE.exec(s);
	if (!m) {
		return null;
	}
	const n = Number(m[1] ?? m[3] ?? m[5]);
	const unit = m[2] ?? m[4] ?? m[6];
	return n * (/^D/.test(unit) ? 1440 : /^MIN/.test(unit) ? 1 : 60);
}

/** The English half of a bilingual text, the whole of any other. */
function englishHalf(s: string): string {
	const k = s.lastIndexOf('\\');
	return normalizeClause(k >= 0 ? s.slice(k + 1) : s);
}

/** The French half of a bilingual text, empty for any other. */
function frenchHalf(s: string): string {
	const k = s.lastIndexOf('\\');
	return k >= 0 ? normalizeClause(s.slice(0, k)) : '';
}

/** The mode a clause's words state: by NOTAM, activable, active, or null
 *  for a clause stating none. */
function clauseMode(piece: string): ActivityMode | null {
	if (NOTAM_RE.test(piece)) {
		return UNIT_SKED_RE.test(piece) ? 'activable' : 'notam';
	}
	if (ACTIVABLE_RE.test(piece) || FOLLOWS_RE.test(piece)) {
		return 'activable';
	}
	return ACTIVE_RE.test(piece) ? 'firm' : null;
}

/** The day groups and windows of a text, each in its mode, or null groups
 *  for a text holding something else: a date, a unit's hours, a zone's
 *  activity, the holidays as days of activity. `modes` is every mode its
 *  clauses state and its groups hold in, `base` where there is none. A
 *  clause's mode holds for the groups after it until another clause states
 *  one, and an RTBA zone's are by NOTAM whatever they say. A group with no
 *  window holds all day. A group naming days alone ("MON-FRI except HOL :")
 *  gives them to the windows after it, and holds all day in the mode a
 *  clause gives it where no window follows ("SAT : by NOTAM", LF-D 122 A).
 *  Printed after every window with no mode of its own, it gives them its
 *  days ("Active H24 # MON - FRI except public HOL", LF-D 273). A clause
 *  taking days off holds for the group it is printed in, and printed alone
 *  for every group of the text, before it or after it: the RTBA's "Except
 *  public HOL :" heads its days, LF-R 69's "EXCEPT HOL." closes them. */
function readGroups(
	text: string,
	base: ActivityMode,
	rtba: boolean,
	seasons: readonly Season[] = [],
): { groups: Group[] | null; modes: Set<ActivityMode>; notices: number[] } {
	const modes = new Set<ActivityMode>();
	const notices: number[] = [];
	let mode = base;
	let notice: number | null = null;
	let partial = false;
	// The seasons a heading printed (seasonsOf's markers), holding for the
	// groups after it until another, or until a clause stating a mode after
	// a group under it: "FROM 01ST OCT TO 31ST MAR 0700-1900 # FROM 01ST APR
	// TO 30TH SEP # 0700-2100" (LF-R 26). Each must hold a group.
	let current: { seasons: Season[]; used: boolean } | null = null;
	const opened: { seasons: Season[]; used: boolean }[] = [];
	const use = (held: Season[] | undefined): void => {
		for (const o of opened) {
			if (o.seasons === held) {
				o.used = true;
			}
		}
	};
	const stretches: Stretch[] = [];
	const s = text
		.replace(/\b(?:LS)\b/g, 'SR')
		.replace(/\b(?:CS)\b/g, 'SS')
		.replace(/\b(SR|SS)\s*([+-])\s*(\d{1,3})\s*(HRS?|H)?\b/g, (_, e: string, sign: string, n: string, hr?: string) =>
			`${e}${sign}${hr ? Number(n) * 60 : Number(n)}`,
		)
		// "SR-30 TO # SS+30" (LF-R 333), the bilingual "SR-15 A/TO SS+15" (NT-D 24).
		.replace(/\b(\d{4}|SR(?:[+-]\d+)?|SS(?:[+-]\d+)?)\s*(?:-|TO(?:\s*#)?|A\/TO|A)\s*(\d{4}|SR(?:[+-]\d+)?|SS(?:[+-]\d+)?)\b/g, '$1-$2')
		.replace(SPACED_DAYS_RE, '$1-')
		.replace(STRETCH_RE, (whole: string, a: string, open: string, b: string, close: string) => {
			const first = WEEKDAYS[a];
			const last = WEEKDAYS[b];
			if (!first || !last || first === last) {
				return whole;
			}
			stretches.push({ first, open, last, close });
			return ` §T${stretches.length - 1}§ `;
		})
		.replace(STRETCH_H24_RE, '');
	const groups: Group[] = [];
	const every: Off = { hol: false, days: new Set() };
	// A mode clause printed after a group in another mode, waiting for the
	// days it heads.
	let orphan: ActivityMode | null = null;
	let pending: {
		days: number[];
		off: Off;
		used: boolean;
		mode: ActivityMode | null;
		notice: number | null;
		seasons: Season[] | undefined;
	} | null = null;
	// A heading no window used holds all day in the mode a clause gave it.
	const flush = (): void => {
		if (pending && !pending.used && pending.mode) {
			groups.push(group(pending.days, [], pending.mode, pending.notice, [pending.off], pending.seasons));
			use(pending.seasons);
			modes.add(pending.mode);
		}
	};
	for (const piece of s.split(/\s#\s|\s-\s|[.;]\s|:\s|\s#$|^#\s/)) {
		const said = rtba ? null : clauseMode(piece);
		const marks = [...piece.matchAll(SEASON_MARK_RE)];
		// A clause stating a mode after a group under a heading closes the
		// heading's seasons.
		const closed = said && current?.used ? current.seasons : null;
		if (closed) {
			current = null;
		}
		const heads = marks.filter((x) => x[1] === 'S').map((x) => seasons[Number(x[2])]);
		if (heads.length > 0) {
			current = { seasons: heads, used: false };
			opened.push(current);
		}
		const only = marks.filter((x) => x[1] === 'O').map((x) => seasons[Number(x[2])]);
		const here = only.length > 0 ? only : current?.seasons;
		const stated = noticeIn(piece);
		if (said) {
			mode = said;
			notice = stated;
			modes.add(said);
		} else if (stated !== null) {
			notice = stated;
		}
		if (stated !== null) {
			notices.push(stated);
		}
		// The days its clauses take off, and each clause by its place
		// (EXCEPT_MARK_RE): on a line of several groups, a clause printed
		// inside one holds for that group alone.
		const off: Off = { hol: false, days: new Set() };
		const offs: Off[] = [];
		let rest = piece
			.replace(SEASON_MARK_RE, ' ')
			.replace(new RegExp(NOTICE, 'g'), ' ')
			.replace(FILLER_RE, ' ')
			.replace(new RegExp(EXCEPT_RE.source, 'g'), (_, list: string) => {
				const o: Off = { hol: false, days: new Set() };
				takeOff(list, o);
				takeOff(list, off);
				offs.push(o);
				return ` §E${offs.length - 1}§ `;
			})
			// A clause taking days off set in brackets, "MON-FRI (EXC public
			// HOL) : 0700-1900" (LF-R 62 A), "(sauf DIM et JF/except SUN and
			// public HOL)" (NT-D 12). Any other aside keeps the text in part.
			.replace(/\(\s*((?:§E\d+§[\s/]*)+)\)/g, (_, inner: string) => ` ${inner.replace(/\//g, ' ')} `)
			.replace(/[.:#]/g, ' ')
			.replace(/\s+/g, ' ')
			.trim()
			// A list marker the split left ("- TUE : 0830-1100"), a connector
			// a line wrapped ("0830-1100#and 1230-2359", LF-R 45 N2), the
			// commas a summer note leaves ("0600-1700, SUM : -1 HR,", LF-R 252).
			.replace(/^(?:[-–•*,]+|AND\b|ET\b)\s*/, '')
			.replace(/[\s,]+$/, '');
		if (marks.length > 0) {
			// The connectors the seasons were joined by ("H24 FROM ... AND FROM ...").
			rest = rest.replace(/^(?:[\s,]|\b(?:AND|ET)\b)+/, '').replace(/(?:[\s,]|\b(?:AND|ET)\b)+$/, '');
		}
		// Its days, before its windows or after them ("Active H24 MON-FRI"),
		// a day list after its windows opening a group of its own ("MON TO
		// FRI SR-30-2200 AND SAT SR-30-1200", LF-R 223), or a weekly stretch
		// alone. Each clause taking days off is placed: inside a group, or
		// after them all (null).
		let days: number[] | undefined;
		let windows: string[] = [];
		const before: { days: number[]; windows: string[] }[] = [];
		const placed: { off: Off; at: number | null }[] = [];
		const pieceStretches: Stretch[] = [];
		let read = true;
		while (rest !== '' && read) {
			const em = EXCEPT_MARK_RE.exec(rest);
			const tm = em ? null : STRETCH_MARK_RE.exec(rest);
			const next = em || tm || !days || windows.length === 0 ? null : DAYS_RE.exec(rest);
			const dm = em || tm || next || days ? null : DAYS_RE.exec(rest);
			const wm = em || tm || next || dm ? null : WINDOW_RE.exec(rest);
			if (em) {
				const o = offs[Number(em[1])];
				if (o) {
					placed.push({ off: o, at: before.length });
				}
			} else if (tm) {
				const t = stretches[Number(tm[1])];
				if (t) {
					pieceStretches.push(t);
				}
				read = !days && windows.length === 0;
			} else if (next && days) {
				before.push({ days, windows });
				days = dayList(next[0]);
				windows = [];
				read = days !== undefined;
			} else if (dm) {
				days = dayList(dm[0]);
				read = days !== undefined && pieceStretches.length === 0;
			} else if (wm) {
				windows.push(wm[0]);
				read = pieceStretches.length === 0;
			} else {
				read = false;
			}
			// What joins two windows: "AND", ",", the slash of LF-R 102's
			// "0500-1700/2000- 0200", a slash before a window alone.
			rest = rest
				.slice((em ?? tm ?? next ?? dm ?? wm)?.[0].length ?? 0)
				.replace(/^\s*(?:AND|ET|,|\/(?=\s*(?:\d{4}|S[RS]\b)))?\s*/, '');
			if (em && rest === '' && before.length > 0) {
				const last = placed[placed.length - 1];
				if (last) {
					last.at = null;
				}
			}
		}
		// A clause beyond the grammar leaves the text read in part, and the
		// walk goes on for the modes the rest of it states. One printing a
		// time holds a period in its mode this reader cannot place.
		if (!read) {
			partial = true;
			if (TIME_RE.test(piece)) {
				modes.add(mode);
			}
			continue;
		}
		if (pieceStretches.length > 0) {
			for (const t of pieceStretches) {
				groups.push(...stretchGroups(t, mode, notice, off, here));
			}
			orphan = null;
			use(here);
			modes.add(mode);
			continue;
		}
		if (before.length > 0) {
			// A line of groups, each with its days and windows, each taking
			// off the days a clause inside it names and those a clause after
			// them all names.
			if (!days || windows.length === 0) {
				partial = true;
				modes.add(mode);
				continue;
			}
			const line = [...before, { days, windows }];
			line.forEach((g, i) => {
				const its = placed.filter((p) => p.at === i || p.at === null).map((p) => p.off);
				groups.push(group(g.days, g.windows, mode, notice, its, here));
			});
			orphan = null;
			use(here);
			modes.add(mode);
			continue;
		}
		if (!days && windows.length === 0) {
			every.hol ||= off.hol;
			off.days.forEach((d) => every.days.add(d));
			if (said && pending && !pending.used) {
				pending.mode = said;
				pending.notice = notice;
				// The days it completes hold all year, as those after it do
				// ("SUN : by NOTAM" as "By NOTAM : SUN").
				if (closed && pending.seasons === closed) {
					pending.seasons = undefined;
				}
			} else if (said && groups.length > 0 && said !== groups[groups.length - 1]?.mode) {
				orphan = said;
			}
			continue;
		}
		if (days && windows.length === 0) {
			flush();
			// A mode clause printed after a group heads the days after it
			// ("Possible activation H24 # Activation by NOTAM : SAT, SUN").
			const heads = said ?? orphan;
			pending = { days, off, used: false, mode: heads, notice: heads ? notice : null, seasons: here };
			orphan = null;
			continue;
		}
		if (!days && pending) {
			pending.used = true;
		}
		const from = days ? null : pending;
		groups.push(group(days ?? from?.days, windows, mode, notice, [off, ...(from ? [from.off] : [])], here));
		orphan = null;
		use(here);
		modes.add(mode);
	}
	// A mode clause after the last group stating another mode than it, and
	// heading nothing, says how some of the hours hold and which: the text
	// reads in part ("SFC-2000FT : possible activation 0800-1700 #
	// 2000FT-FL065 : activation by NOTAM"). One stating the group's own mode
	// restates it ("From SR-30 to SS+30 : possible activation", LF-R 292).
	if (orphan !== null) {
		partial = true;
	}
	// Days printed after every window, with no mode of their own, are those
	// windows' days: "Active H24 # MON - FRI except public HOL." (LF-D 273).
	if (pending && !pending.used && !pending.mode && groups.length > 0 && groups.every((g) => g.days === undefined)) {
		for (const g of groups) {
			g.days = pending.days;
			applyOff(g, pending.off);
		}
		pending.used = true;
	}
	flush();
	if (partial) {
		return { groups: null, modes: modes.size > 0 ? modes : new Set([base]), notices };
	}
	if (groups.length === 0) {
		const held = pending?.seasons ?? current?.seasons;
		groups.push(group(pending?.days, [], mode, notice, pending ? [pending.off] : [], held));
		use(held);
		modes.add(mode);
	}
	// A season holding no group leaves its place to guess, and the text
	// reads in part: "- 0600-1500 # - FROM 1ST OCT TO 31ST MAY : MON-THU
	// EXCEPT HOL" (LF-R 234 B) prints its days and its season apart from
	// its hours.
	if (opened.some((o) => !o.used)) {
		return { groups: null, modes, notices };
	}
	for (const g of groups) {
		applyOff(g, every);
	}
	// A group its exceptions leave no day ("from FRI 1800 to MON 0600
	// except WE") would read as every day: the text reads in part.
	if (groups.some((g) => g.days?.length === 0)) {
		return { groups: null, modes, notices };
	}
	return { groups, modes, notices };
}

/** A weekly stretch's groups: its first day from its opening to midnight,
 *  the days between whole, its last day from midnight to its close, each
 *  midnight a cut that summer leaves where it is, so the stretch holds as
 *  one run (data/activity.ts runOf), as cmd/supaip's weeklyWindows. */
function stretchGroups(
	t: Stretch,
	mode: ActivityMode,
	notice: number | null,
	off: Off,
	seasons: Season[] | undefined,
): Group[] {
	const between: number[] = [];
	for (let d = (t.first % 7) + 1; d !== t.last; d = (d % 7) + 1) {
		between.push(d);
	}
	return [
		{ ...group([t.first], [`${t.open}-2400`], mode, notice, [off], seasons), cutClose: true },
		...(between.length > 0 ? [group(between, [], mode, notice, [off], seasons)] : []),
		{ ...group([t.last], [`0000-${t.close}`], mode, notice, [off], seasons), cutOpen: true },
	];
}

/** An RTBA text read as its year's timetable, each season that takes slots
 *  off a day dropped. Null, the text read as printed, where it prints no
 *  season, where the rest reads in part, or where a season keeps a slot
 *  the day's timetable lacks. A season dropped leaves the zone activable
 *  by NOTAM in the slots it takes off (WED 0900-1100 in July for LF-R 45
 *  A): a superset of its activity, every rule by NOTAM. */
function withoutSeason(text: string, base: ActivityMode): ReturnType<typeof readGroups> | null {
	const seasons = [...text.matchAll(SEASON_RE)];
	if (seasons.length === 0) {
		return null;
	}
	const year = readGroups(text.replace(SEASON_RE, ''), base, true);
	if (year.groups === null) {
		return null;
	}
	const groups = year.groups;
	for (const m of seasons) {
		const named = m[1];
		const before = named ? null : [...text.slice(0, m.index).matchAll(DAY_LISTS_RE)].pop();
		const days = dayList(named ?? before?.[0] ?? '');
		const slots = (m[2] ?? '').replace(SPLIT_WINDOW_RE, '$1-$2').trim();
		if (!days || slots === '') {
			return null;
		}
		if (/^NIL\b/.test(slots)) {
			continue;
		}
		const kept = readGroups(slots, base, true).groups;
		if (kept === null || kept.some((g) => g.days !== undefined || g.windows.length === 0)) {
			return null;
		}
		const windows = kept.flatMap((g) => g.windows);
		for (const d of days) {
			const day = groups.filter((g) => g.days === undefined || g.days.includes(d));
			if (!day.some((g) => g.windows.length === 0) && !windows.every((w) => day.some((g) => g.windows.includes(w)))) {
				return null;
			}
		}
	}
	return year;
}

/** A text outside the RTBA read with its seasons (seasonsOf): each group in
 *  the seasons printed over it, and every group in what the seasons a
 *  clause takes off leave of the year. Every other text reads as it is,
 *  and seasons taken off beside seasons held leave it read in part. */
function readSeasons(text: string, base: ActivityMode): ReturnType<typeof readGroups> {
	const found = seasonsOf(text);
	if (!found) {
		return readGroups(text, base, false);
	}
	const read = readGroups(found.text, base, false, found.seasons);
	if (read.groups === null || found.excluded.length === 0) {
		return read;
	}
	const left = complement(found.excluded);
	if (left === null || read.groups.some((g) => g.seasons)) {
		return { groups: null, modes: read.modes, notices: read.notices };
	}
	for (const g of read.groups) {
		g.seasons = left;
	}
	return read;
}

/** A text's seasons, each range replaced by its marker (SEASON_MARK_RE): a
 *  heading's ("FROM 01 DEC TO 30 APR", "- 01/11-31/03 :"), an "(only from
 *  ... to ...)" one, or taken out where a clause takes it off ("EXCEPT FROM
 *  24TH DEC TO 01ST JAN", "EXCEPT HOL AND AUG"). With seasons held, the
 *  "EXCEPT :" lines closing a text that states its activity possible or by
 *  NOTAM go: they take windows off, so the rest holds every slot the zone
 *  may be active in. An "EXCEPT" goes with the ranges it lists alone, and
 *  any other stays, keeping the text in part (readGroups). Null unless the
 *  text prints a season, and for a range naming a day past its month. */
function seasonsOf(text: string): { text: string; seasons: Season[]; excluded: Season[] } | null {
	const seasons: Season[] = [];
	const excluded: Season[] = [];
	let bad = false;
	let s = text
		// "POSSIBLE ACTIVATION FROM # 02 MAY TO 30 OCT" (LF-R 107).
		.replace(new RegExp(`\\b(FROM|TO|AND)\\s+#\\s+(?=(?:THE\\s*)?\\d|${MONTH})`, 'g'), '$1 ')
		.replace(
			SEASON_RANGE_RE,
			(whole: string, d1: string, d2: string, month: string, a: string, b: string, offset: number, all: string) => {
				const season = month ? seasonOf(`${d1} ${month}`, `${d2} ${month}`) : seasonOf(a, b);
				if (!season) {
					bad = true;
					return whole;
				}
				if (continuesExcept(clauseBefore(all, offset))) {
					excluded.push(season);
					return ' §X§ ';
				}
				seasons.push(season);
				return ` §${/\(\s*ONLY\s*$/.test(all.slice(0, offset)) ? 'O' : 'S'}${seasons.length - 1}§ `;
			},
		)
		.replace(MONTH_OFF_RE, (whole: string, month: string, offset: number, all: string) => {
			if (!/\b(?:EXCEPT|SAUF)\b/.test(clauseBefore(all, offset))) {
				return whole;
			}
			const m = MONTH_NUMBER[month.slice(0, 3)] ?? 0;
			excluded.push({ from: `${pad(m)}-01`, to: `${pad(m)}-${pad(MONTH_DAYS[m - 1] ?? 31)}` });
			return '';
		});
	if (bad || (seasons.length === 0 && excluded.length === 0)) {
		return null;
	}
	if (seasons.length > 0 && !ACTIVE_RE.test(s)) {
		s = s.replace(EXCEPT_BLOCK_RE, '');
	}
	s = s
		.replace(/\(\s*ONLY\s*(§O\d+§)\s*\)/g, ' $1 ')
		// An "EXCEPT" whose list the ranges were.
		.replace(/\b(?:EXCEPT|SAUF)\s*(?:(?:\bAND\b|\bET\b|,)?\s*§X§\s*)+(?=$|[#.:;,])/g, ' ')
		.replace(/\s*(?:\bAND\b|\bET\b|,)?\s*§X§/g, '');
	return { text: s.replace(/\s+/g, ' ').trim(), seasons, excluded };
}

/** Does a range printed after `clause` continue the list of a clause
 *  taking days off, as its first item or after a connector ("except from
 *  24th DEC to 01st JAN and from 01st AUG to 15th AUG", LF-R 118)? Its own
 *  season otherwise ("H24 except public HOL from 01 DEC to 15 APR"). */
function continuesExcept(clause: string): boolean {
	const m = /\b(?:EXCEPT|SAUF)\b(?![^]*\b(?:EXCEPT|SAUF)\b)([^]*)$/.exec(clause);
	if (!m) {
		return false;
	}
	const tail = (m[1] ?? '').trim();
	return tail === '' || /(?:\bAND|\bET|,)$/.test(tail);
}

/** The clause a range is printed in, up to it: from the line, the
 *  sentence or the colon before it. */
function clauseBefore(all: string, offset: number): string {
	return all.slice(0, offset).split(/#|;|\.\s|:\s/).pop() ?? '';
}

function pad(n: number): string {
	return String(n).padStart(2, '0');
}

/** A range's two days as a season, null where one is past its month. */
function seasonOf(a: string, b: string): Season | null {
	const from = monthDay(a);
	const to = monthDay(b);
	return from && to ? { from, to } : null;
}

/** A day of the year as 'MM-DD' ("01 DEC", "THE 15TH OF MAR", "APRIL 1ST",
 *  "01/10"), null for a day past its month. */
function monthDay(s: string): string | null {
	const n = /(\d{1,2})\s*\/\s*(\d{1,2})/.exec(s);
	let day: number;
	let month: number;
	if (n) {
		day = Number(n[1]);
		month = Number(n[2]);
	} else {
		const d = /\d{1,2}/.exec(s);
		const m = new RegExp(MONTH).exec(s);
		if (!d || !m) {
			return null;
		}
		day = Number(d[0]);
		month = MONTH_NUMBER[m[0].slice(0, 3)] ?? 0;
	}
	if (month < 1 || month > 12 || day < 1 || day > (MONTH_DAYS[month - 1] ?? 0)) {
		return null;
	}
	return `${pad(month)}-${pad(day)}`;
}

/** The days of the year the seasons taken off leave, as seasons, the one
 *  running over the year's end whole, or null where they take the whole
 *  year. */
function complement(excluded: readonly Season[]): Season[] | null {
	const days: string[] = [];
	MONTH_DAYS.forEach((n, m) => {
		for (let d = 1; d <= n; d++) {
			days.push(`${pad(m + 1)}-${pad(d)}`);
		}
	});
	const runs: [number, number][] = [];
	days.forEach((md, i) => {
		if (excluded.some((x) => inSeasonDay(x, md))) {
			return;
		}
		const last = runs[runs.length - 1];
		if (last && last[1] === i - 1) {
			last[1] = i;
		} else {
			runs.push([i, i]);
		}
	});
	const first = runs[0];
	const last = runs[runs.length - 1];
	if (!first || !last) {
		return null;
	}
	const at = (i: number): string => days[i] ?? '';
	if (runs.length > 1 && first[0] === 0 && last[1] === days.length - 1) {
		return [...runs.slice(1, -1).map(([a, b]) => ({ from: at(a), to: at(b) })), { from: at(last[0]), to: at(first[1]) }];
	}
	return runs.map(([a, b]) => ({ from: at(a), to: at(b) }));
}

/** The days a clause takes off: weekdays, and the public holidays. */
interface Off {
	hol: boolean;
	days: Set<number>;
}

function takeOff(list: string, off: Off): void {
	for (const tok of list.split(/\s*(?:,|AND|ET)\s*/)) {
		const t = tok.trim();
		if (/HOL|JF/.test(t)) {
			off.hol = true;
		} else if (/^WE$|^WEEK-?ENDS?$/.test(t)) {
			off.days.add(6);
			off.days.add(7);
		} else if (WEEKDAYS[t]) {
			off.days.add(WEEKDAYS[t]);
		}
	}
}

function group(
	days: number[] | undefined,
	windows: string[],
	mode: ActivityMode,
	noticeMin: number | null,
	offs: Off[],
	seasons?: Season[],
): Group {
	const g: Group = { days, windows, mode, noticeMin, ...(seasons ? { seasons } : {}) };
	for (const o of offs) {
		applyOff(g, o);
	}
	return g;
}

function applyOff(g: Group, o: Off): void {
	if (o.days.size > 0) {
		g.days = (g.days ?? [1, 2, 3, 4, 5, 6, 7]).filter((d) => !o.days.has(d));
	}
	if (o.hol) {
		g.exceptHolidays = true;
	}
	if (g.days?.length === 7) {
		g.days = undefined;
	}
}

/** The weekdays a day list names, a range wrapping through Sunday. */
export function dayList(text: string): number[] | undefined {
	const out = new Set<number>();
	const parts = text.split(/\s*(?:,|AND|ET)\s*/);
	for (const p of parts) {
		const r = /^(\w{3})\s*(?:-|TO|AU)\s*(\w{3})$/.exec(p);
		if (r) {
			const a = WEEKDAYS[r[1]];
			const b = WEEKDAYS[r[2]];
			if (!a || !b) {
				return undefined;
			}
			for (let d = a; ; d = (d % 7) + 1) {
				out.add(d);
				if (d === b) {
					break;
				}
			}
			continue;
		}
		const d = WEEKDAYS[p.trim()];
		if (!d) {
			return undefined;
		}
		out.add(d);
	}
	return [...out].sort((x, y) => x - y);
}

/** A window's ends as a rule's clock and sun ends. */
export function windowRule(w: string): Pick<ActivityRule, 'from' | 'to' | 'sunFrom' | 'sunTo'> {
	if (w === 'H24') {
		return {};
	}
	const [a, b] = splitWindow(w);
	const out: Pick<ActivityRule, 'from' | 'to' | 'sunFrom' | 'sunTo'> = {};
	if (/^\d{4}$/.test(a)) {
		out.from = `${a.slice(0, 2)}:${a.slice(2)}`;
	} else {
		out.sunFrom = a;
	}
	if (/^\d{4}$/.test(b)) {
		out.to = `${b.slice(0, 2)}:${b.slice(2)}`;
	} else {
		out.sunTo = b;
	}
	return out;
}

/** A window's two ends: "SR-30-SS+30" parts after the first end's offset. */
function splitWindow(w: string): [string, string] {
	const m = /^(\d{4}|(?:SR|SS)(?:[+-]\d+)?)-(.+)$/.exec(w);
	return m ? [m[1], m[2]] : [w, w];
}

/** Does a window print a clock time, which a summer note moves? */
function clockWindow(w: string): boolean {
	return /\d{4}/.test(w);
}
