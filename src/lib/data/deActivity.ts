/* A German R or D zone's activity: its DFS status lines (data/aixmActivity.ts)
 * read with the remark the DFS annotates its activation with, which
 * internal/aixm5 files in the row's rmk, the German half and the English
 * half as the DFS writes them. Read against AIP Germany ENR 5.1 and GEN 2.1
 * of 26 November 2026:
 *
 *   - "If required, the times of activity will be extended from Fri 1700
 *     (1600) – Mon 0500 (0400) + HOL. This will be announced by NOTAM."
 *     (ED-R 32 A), its German twin ("Dies wird durch NOTAM bekanntgemacht"),
 *     whole where the DFS cut the English short (ED-R 44), and TRA LAUTER's
 *     "Extension times will be published by NOTAM": outside its timetable
 *     the zone is by NOTAM. Where the extension names the holidays ("+ HOL",
 *     "and to holidays", "auf gesetzliche Feiertage"), the timetable leaves
 *     them out.
 *   - "not during public holidays", "Area is not effective on legal
 *     holidays.", and every TRA and VPA (GEN 2.1-3 remark a: "TRA and VPA
 *     deactivated"): the timetable leaves the holidays out.
 *   - NOTAM, the AIXM 4.5 working hours code the DFS files as a remark of
 *     its own beside TIMSH and H24 ("Activation by NOTAM", the LANTAs'
 *     "Activation will be published by NOTAM", known from 1300 (1200) of the
 *     day itself), and "The actual utilization of the area will be announced
 *     in advance by NOTAM" (ED-R 33 B): by NOTAM at any time and at no
 *     notice, so a NOTAM activates the zone and under a briefing holding
 *     none it may be active (user-decided).
 *   - HX, the code for no specific working hours (the North Sea's AMC
 *     manageable danger areas, ED-D 41 A SYLT A): may be active in its
 *     hours, as data/zoneHours.ts reads HX (user-decided).
 *   - "If required, the upper limit may be raised ... This will be
 *     announced by NOTAM." concerns the levels alone.
 *
 * An activation stating no status leaves the row's hours in workHr alone.
 * Where the remark extends them by NOTAM and they are one weekly stretch
 * with its summer times, the form ENR 5.1 prints (ED-R 43 A
 * "Mon 0700 (0600) – Fri 1700 (1600)"), they are its timetable
 * (user-decided). Hours in any other form stay unread: ED-R 16 CALW's
 * "MON 06:00-12:00" stands for ENR 5.1's "Mon 0600 (0500) – Fri 1200 (1100)".
 *
 * A zone whose remark is silent on the time outside its timetable may be
 * active there, never inactive (user-decided). The holidays are the eleven
 * GEN 2.1-3 marks for all of Germany (data/deHolidays.ts), off only where the
 * UTC day and Germany's civil day both hold them. Germany keeps Paris's time,
 * so Paris's civil days serve. The ranges foreign forces run keep every day of
 * their timetable: GEN 2.1-3 lists the US forces' holidays beside Germany's,
 * so their HOL may be another calendar. Pinned by tests/deActivity.spec.ts. */

import type { ActivityRule } from './activity';
import { activeHoursRules, aixmActivityRules } from './aixmActivity';
import type { Airspace } from './airspaces';
import { PARIS_DAYS } from './civilDays';

/** May be active at all times, how being unread. */
const MAY_BE_ACTIVE: ActivityRule = { mode: 'unread' };

/** By NOTAM at the times no other rule holds. */
const OUTSIDE_BY_NOTAM: ActivityRule = { mode: 'notam' };

/** By NOTAM at any time, the activation taking effect once published. */
const BY_NOTAM_AT_ONCE: ActivityRule = { mode: 'notam', noticeMin: 0 };

/** The ranges foreign forces run, by ENR 5.1's column 5: SENNE (ED-R 112),
 *  "B.F.P.O. 16", GRAFENWOEHR (ED-R 136), "APO AE 09114", HOHENFELS (ED-R
 *  137), "APO AE 09173", and VILSECK (ED-R 172), placed with them as it lies
 *  inside the Grafenwöhr training area (ENR 5.1-30 prints three columns). */
const FOREIGN_RANGE = /^EDR(?:112|136|137|172)[A-Z]?$/;

/** The clauses extending a timetable by NOTAM, the extension in the first
 *  group: English, German, and TRA LAUTER's longer hours on application. */
const EXTENSIONS: readonly RegExp[] = [
	/\bTIMES OF ACTIVITY WILL (?:ALSO )?BE EXTENDED\b([^.]*)\.\s*(?:DIES WIRD (?:DURCH|MIT) NOTAM BEKANNT ?GE(?:MACHT|GEBEN)\.\s*\/?\s*)?THIS WILL BE ANNOUNCED BY NOTAM\b/,
	/\bZEITLICHE WIRKSAMKEIT\b([^.]*)\.\s*DIES WIRD (?:DURCH|MIT) NOTAM BEKANNT ?GE(?:MACHT|GEBEN)\b/,
	/\bEXTENSION TIMES WILL BE PUBLISHED BY NOTAM\b()/,
	/\bVERLÄNGERTE BETRIEBSZEITEN WERDEN PER NOTAM VERÖFFENTLICHT\b()/,
];

/** An extension reaching the holidays. */
const TO_HOLIDAYS = /\+\s?HOL\b|\bHOLIDAYS\b|\bFEIERTAGE\b/;

/** A remark taking the holidays out of the timetable. */
const NOT_ON_HOLIDAYS = /\bNOT DURING PUBLIC HOLIDAYS\b|\bNOT EFFECTIVE ON LEGAL HOLIDAYS\b|\bNICHT WÄHREND GESETZLICHER FEIERTAGE\b/;

/** A remark announcing the zone's use itself by NOTAM. */
const USE_BY_NOTAM = /\bUTILIZATION OF THE AREA WILL BE ANNOUNCED IN ADVANCE BY NOTAM\b/;

/** The zones GEN 2.1-3 remark a deactivates on the holidays. */
const TRA_OR_VPA = /^(?:TRA|VPA) /;

/** One weekly stretch with its summer times: "MON 07:00-FRI 17:00
 *  (06:00-16:00)". */
const WHOLE_STRETCH = /^[A-Z]{3} \d{2}:\d{2}-[A-Z]{3} \d{2}:\d{2} \(\d{2}:\d{2}-\d{2}:\d{2}\)$/;

const cache = new Map<string, ActivityRule[] | null>();

/** The activity rules a German R or D row states, or null where neither its
 *  status lines nor its remark say anything of its times. */
export function germanActivityRules(a: GermanRow): ActivityRule[] | null {
	const key = `${a.id}\n${a.name}\n${a.rmk}\n${a.rmkWorkHr}\n${a.workHr}`;
	let rules = cache.get(key);
	if (rules === undefined) {
		rules = readRules(a);
		cache.set(key, rules);
	}
	return rules;
}

type GermanRow = Pick<Airspace, 'id' | 'name' | 'rmk' | 'rmkWorkHr' | 'workHr'>;

function readRules(a: GermanRow): ActivityRule[] | null {
	const text = a.rmk.replace(/\s+/g, ' ').toUpperCase();
	const codes = a.rmk.split(';').map((s) => s.trim());
	if (codes.includes('NOTAM') || USE_BY_NOTAM.test(text)) {
		return [BY_NOTAM_AT_ONCE];
	}
	const extension = EXTENSIONS.map((re) => re.exec(text)).find((m) => m !== null);
	const status =
		aixmActivityRules(a.rmkWorkHr) ?? (extension && WHOLE_STRETCH.test(a.workHr) ? activeHoursRules(a.workHr) : null);
	if (status === null) {
		return null;
	}
	const holidaysOff =
		!FOREIGN_RANGE.test(a.id) &&
		((extension !== undefined && TO_HOLIDAYS.test(extension[1])) || NOT_ON_HOLIDAYS.test(text) || TRA_OR_VPA.test(a.name));
	let timetable = holidaysOff ? status.map(withoutHolidays) : status;
	if (codes.includes('HX')) {
		timetable = timetable.map((r): ActivityRule => (r.mode === 'firm' ? { ...r, mode: 'activable' } : r));
	}
	return [...timetable, extension ? OUTSIDE_BY_NOTAM : MAY_BE_ACTIVE];
}

/** A firm rule with Germany's holidays taken off, each off where both the
 *  UTC day and the civil day hold it. */
function withoutHolidays(r: ActivityRule): ActivityRule {
	return r.mode === 'firm' ? { ...r, exceptHolidays: true, holidays: 'de', civil: PARIS_DAYS } : r;
}
