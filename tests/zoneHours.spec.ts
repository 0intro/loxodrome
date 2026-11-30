/* A French restricted area's published hours as activity rules
 * (data/zoneHours.ts): the HOR column of AIP France ENR 5.1, read off the
 * shipped rows. */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveActivity, type ActivityRule } from '$lib/data/activity';
import { PARIS_DAYS } from '$lib/data/civilDays';
import { winterUtcZone, zoneHoursRules } from '$lib/data/zoneHours';
import { isRtba } from '$lib/map/airspaceSymbology';

const d = JSON.parse(readFileSync('public/data/fr-airspaces.json', 'utf8')) as {
	fields: string[];
	rows: unknown[][];
};
const col = (k: string) => d.fields.indexOf(k);
const cell = (v: unknown): string => (typeof v === 'string' ? v : '');
const ROWS = d.rows.filter((r) => ['R', 'D', 'P', 'TRA'].includes(cell(r[col('type')])));
const rulesOf = (r: unknown[]): ActivityRule[] => {
	const id = cell(r[col('id')]);
	return zoneHoursRules(cell(r[col('workHr')]), cell(r[col('rmkWorkHr')]), isRtba(id), winterUtcZone(id));
};
const row = (id: string): unknown[] => {
	const r = ROWS.find((x) => x[col('id')] === id);
	if (!r) {
		throw new Error(`fr-airspaces has no row ${id}`);
	}
	return r;
};
const WEEKDAYS = [1, 2, 3, 4, 5];

describe('zoneHoursRules over the shipped rows', () => {
	const cases: [string, ActivityRule[]][] = [
		// H24, and "Possible activation H24" beside an H24 code.
		['LFR275', [{ mode: 'firm' }]],
		['LFR151', [{ mode: 'activable' }]],
		// A sun window, "LS+2HR - CS" in the French half.
		['LFR212', [{ mode: 'activable', sunFrom: 'SR-30', sunTo: 'SS+30' }]],
		['LFR204L4', [{ mode: 'activable', sunFrom: 'SR+120', sunTo: 'SS' }]],
		// Days and hours: firm under HJ or "Active", activable under HX.
		['LFR224', [{ mode: 'firm', from: '08:00', to: '19:00', summerEarlier: true }]],
		['LFR242', [{ mode: 'activable', from: '08:00', to: '17:00', summerEarlier: true }]],
		// Whole days, a metropolitan zone's counted in its civil days too.
		['LFD59', [{ mode: 'firm', days: WEEKDAYS, exceptHolidays: true, civil: PARIS_DAYS }]],
		[
			'LFR230',
			[
				{ mode: 'firm', days: [2, 4], exceptHolidays: true, from: '06:00', to: '23:00', summerEarlier: true },
				{ mode: 'firm', days: [3], exceptHolidays: true, from: '06:00', to: '16:00', summerEarlier: true },
			],
		],
		['LFR208', [{ mode: 'activable', days: WEEKDAYS, exceptHolidays: true, civil: PARIS_DAYS }]],
		['LFR174', [{ mode: 'notam', days: WEEKDAYS, exceptHolidays: true, civil: PARIS_DAYS }]],
		// An exception holds for its own group, and other hours are by NOTAM.
		[
			'LFR49L1',
			[
				{ mode: 'activable', days: WEEKDAYS, exceptHolidays: true, from: '07:00', to: '23:00', summerEarlier: true },
				{ mode: 'activable', days: [6], from: '07:00', to: '11:00', summerEarlier: true },
				{ mode: 'notam' },
			],
		],
		// Each clause in its own mode, a clause stating none in the one before.
		[
			'LFR71A',
			[
				{ mode: 'activable', days: WEEKDAYS, from: '06:00', to: '23:00', summerEarlier: true },
				{ mode: 'notam', days: [6], from: '06:00', to: '11:00', summerEarlier: true },
			],
		],
		[
			'LFR235',
			[
				{ mode: 'activable', days: [1, 5], exceptHolidays: true, from: '06:30', to: '18:30', summerEarlier: true },
				{ mode: 'activable', days: [2, 3, 4], exceptHolidays: true, from: '06:30', to: '22:00', summerEarlier: true },
				{ mode: 'notam', days: [6], civil: PARIS_DAYS },
			],
		],
		// Days a clause gives a mode and no window hold all day: "SAT : by NOTAM".
		[
			'LFD122A',
			[
				{ mode: 'activable', days: WEEKDAYS, exceptHolidays: true, from: '07:00', to: '17:00', summerEarlier: true },
				{ mode: 'notam', days: [6], civil: PARIS_DAYS },
			],
		],
		[
			'LFR229A',
			[
				{ mode: 'activable', days: WEEKDAYS, exceptHolidays: true, civil: PARIS_DAYS },
				{ mode: 'notam', days: [6], civil: PARIS_DAYS },
			],
		],
		// A day range printed with a spaced dash, "MON - FRI", is the range,
		// never its last day: overseas, "LUN - SAM : 0200 - 1500" (Réunion).
		['LFR264', [{ mode: 'activable', days: WEEKDAYS, from: '05:00', to: '23:00', summerEarlier: true }]],
		['LFR201A1', [{ mode: 'notam', days: WEEKDAYS, exceptHolidays: true, civil: PARIS_DAYS }]],
		['LFR201A2', [{ mode: 'notam', days: WEEKDAYS, exceptHolidays: true, civil: PARIS_DAYS }]],
		['FMD23', [{ mode: 'activable', days: [1, 2, 3, 4, 5, 6], from: '02:00', to: '15:00' }]],
		// Several groups on a line, a clause taking days off inside one
		// holding for that one: "MON, TUE, WED except HOL 0700- SS+3HR, THU
		// 1100-SS+3HR and FRI 0700-1500".
		[
			'LFR124',
			[
				{ mode: 'activable', days: [1, 2, 3], exceptHolidays: true, from: '07:00', sunTo: 'SS+180', summerEarlier: true },
				{ mode: 'activable', days: [4], from: '11:00', sunTo: 'SS+180', summerEarlier: true },
				{ mode: 'activable', days: [5], from: '07:00', to: '15:00', summerEarlier: true },
			],
		],
		// Days printed after the hours are those hours' days: "Active H24 #
		// MON - FRI except public HOL.", "Possible activation H24 # MON-SAT
		// except HOL".
		['LFD273', [{ mode: 'firm', days: WEEKDAYS, exceptHolidays: true, civil: PARIS_DAYS }]],
		['LFR203A', [{ mode: 'activable', days: [1, 2, 3, 4, 5, 6], exceptHolidays: true, civil: PARIS_DAYS }]],
		// By NOTAM outside the hours, however worded.
		[
			'LFD192S',
			[
				{ mode: 'activable', days: WEEKDAYS, exceptHolidays: true, from: '07:00', to: '20:00', summerEarlier: true },
				{ mode: 'notam', noticeMin: 2880 },
			],
		],
		[
			'LFR49H1',
			[
				{ mode: 'activable', days: WEEKDAYS, exceptHolidays: true, from: '07:00', to: '23:00', summerEarlier: true },
				{ mode: 'activable', days: [6], from: '07:00', to: '11:00', summerEarlier: true },
				{ mode: 'notam' },
			],
		],
		[
			'LFR55A',
			[
				{ mode: 'activable', days: [1, 2, 3, 4], civil: PARIS_DAYS },
				{ mode: 'activable', days: [5], sunFrom: 'SR', sunTo: 'SS' },
				{ mode: 'notam' },
			],
		],
		// The notice of an activation by NOTAM, on its rules by NOTAM.
		['LFR602', [{ mode: 'notam', noticeMin: 4320 }]],
		['LFR607A', [{ mode: 'notam', noticeMin: 4320 }]],
		['LFR239', [{ mode: 'notam', noticeMin: 1440 }]],
		['LFR163A', [{ mode: 'notam', days: WEEKDAYS, exceptHolidays: true, civil: PARIS_DAYS, noticeMin: 2880 }]],
		['LFR301', [{ mode: 'notam', days: WEEKDAYS, exceptHolidays: true, civil: PARIS_DAYS, noticeMin: 2880 }]],
		['LFD31', [{ mode: 'activable' }, { mode: 'notam', noticeMin: 10080 }]],
		// Read in part: the holidays as days of activity. A zone that may be
		// activated may be so at all times, activable where any clause says
		// so. The seasons: below.
		['LFR294B', [{ mode: 'activable' }]],
		['LFR105A', [{ mode: 'activable' }]],
		// A condition on another zone's or unit's activity dropped, the
		// zone's own hours holding whatever the other does: "during LIMOGES
		// ATS SKED", "except when LF-R 46 C is active", "except when LF-R 46
		// N1 CORBIERES, LF-R 46 F2 or LF-R 46 F3 are active, WE and public
		// HOL", "during SAINT- DIZIER CTR activity".
		['LFR51', [{ mode: 'activable' }]],
		['LFR263', [{ mode: 'activable', days: WEEKDAYS, exceptHolidays: true, from: '07:00', to: '19:00', summerEarlier: true }]],
		['LFR600N', [{ mode: 'notam', days: WEEKDAYS, exceptHolidays: true, civil: PARIS_DAYS, noticeMin: 4320 }]],
		['LFR215', [{ mode: 'activable', sunFrom: 'SR-30', sunTo: 'SS+30' }]],
		// Both halves with no "\\" between them, each rule once: "Activable
		// LUN-VEN 0600-2300 (ETE : - 1HR) # Activable par NOTAM en dehors de
		// ces HOR. # Possible activation MON-FRI 0600-2300 ...".
		['LFR330A', [{ mode: 'activable', days: WEEKDAYS, from: '06:00', to: '23:00', summerEarlier: true }, { mode: 'notam' }]],
		['LFR175A', [{ mode: 'activable' }]],
		// A zone activated with another may be active as that one is (LF-R
		// 175 B).
		['LFR175B', [{ mode: 'activable' }]],
		// A NOTAM announcing the hours of the unit the zone follows, never its
		// activation: "ATS SKED announced by NOTAM within 0500-2130 slot",
		// Toussus TWR's hours (AIP France ENR 5.1, LF-R 35 A and B).
		['LFR35A', [{ mode: 'activable', from: '05:00', to: '21:30', summerEarlier: true }]],
		['LFR35B', [{ mode: 'activable', from: '05:00', to: '21:30', summerEarlier: true }]],
	];
	it.each(cases)('%s', (id, want) => {
		expect(rulesOf(row(id))).toEqual(want);
	});

	it('keeps a firm timetable under a condition on another zone read in part', () => {
		expect(zoneHoursRules('HX', 'Active MON-FRI 0800-1700. Outside LF-R 99 activity.', false, true)).toEqual([{ mode: 'unread' }]);
		expect(zoneHoursRules('HX', 'Possible activation MON-FRI 0800-1700. Outside LF-R 99 activity.', false, true)).toEqual([
			{ mode: 'activable', days: WEEKDAYS, from: '08:00', to: '17:00', summerEarlier: true },
		]);
	});

	it('holds a clause printed after every group of a line for them all', () => {
		const rules = zoneHoursRules('HX', 'Possible activation MON-FRI 0800-1700 and SAT 0800-1200, except public HOL.', false, true);
		expect(rules.map((r) => [r.days, r.exceptHolidays])).toEqual([
			[[1, 2, 3, 4, 5], true],
			[[6], true],
		]);
	});

	it('bounds a briefing\'s silence on LF-R 602 by its 72 hours\' notice', () => {
		const rules = rulesOf(row('LFR602'));
		const t = Date.UTC(2026, 10, 23, 10);
		const reason = (agoH: number) =>
			resolveActivity({ rules, briefed: true, briefedAtMs: t - agoH * 3_600_000 }, t, t).reason;
		expect(reason(24)).toBe('notam-none');
		expect(reason(96)).toBe('notam-notice');
	});

	it('reads the RTBA timetable as the slots activation by NOTAM holds in', () => {
		const rules = rulesOf(row('LFR590A'));
		expect(rules.every((r) => r.mode === 'notam' && r.exceptHolidays === true)).toBe(true);
		expect(rules[0]).toEqual({ mode: 'notam', days: [1], exceptHolidays: true, from: '08:30', to: '11:00', summerEarlier: true });
		expect(rules).toContainEqual({ mode: 'notam', days: [2], exceptHolidays: true, sunFrom: 'SS+30', to: '23:59', summerEarlier: true });
		// Outside its slots the zone is inactive before any briefing: Sunday.
		const sunday = Date.UTC(2026, 10, 22, 10);
		expect(resolveActivity({ rules, rtba: true, briefed: false }, sunday, sunday).state).toBe('inactive');
		// In a slot, a NOTAM it lacks says nothing without the day's release.
		const monday = Date.UTC(2026, 10, 23, 9);
		const a = resolveActivity({ rules, rtba: true, briefed: false }, monday, monday);
		expect([a.state, a.reason]).toEqual(['activable', 'rtba-unbriefed']);
	});
});

// Each rule as mode, weekdays, holidays off, season, window, summer shift,
// cuts, civil days, notice: one line a reading, read off the texts by hand.
// The civil days are metropolitan France's ("paris") or their offsets.
const DAY = ['', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const brief = (r: ActivityRule): string =>
	[
		r.mode,
		r.days ? r.days.map((d) => DAY[d]).join(',') : '',
		r.exceptHolidays ? '-HOL' : '',
		r.season ? `${r.season.from}..${r.season.to}` : '',
		r.from || r.sunFrom ? `${r.from ?? r.sunFrom}-${r.to ?? r.sunTo}` : '',
		r.summerEarlier ? 'sum' : '',
		r.cutOpen ? 'cutOpen' : '',
		r.cutClose ? 'cutClose' : '',
		r.civil ? (r.civil === PARIS_DAYS ? 'paris' : `civil ${r.civil.eastH}/${r.civil.westH}`) : '',
		r.noticeMin !== undefined ? `pn${r.noticeMin}` : '',
	]
		.filter((x) => x !== '')
		.join(' ');

describe('zoneHoursRules: the phrases around the hours', () => {
	const PHRASES: [string, string, string[]][] = [
		['EXC public HOL', 'LFR4A', ['activable MON,WED -HOL 08:00-16:00 sum', 'activable TUE,THU -HOL 08:00-23:00 sum', 'activable FRI -HOL 08:00-14:00 sum']],
		['(EXC public HOL), in brackets', 'LFR62A', ['activable MON,TUE,WED,THU,FRI -HOL 07:00-19:00 sum']],
		['TUE, WED (except HOL)', 'LFD216', ['activable TUE,WED -HOL 07:00-23:00 sum', 'activable THU -HOL 07:00-16:00 sum']],
		['By NOTAM at D-48HR', 'LFR164', ['notam MON,TUE,WED,THU -HOL 08:00-23:00 sum pn2880', 'notam FRI -HOL 08:00-17:00 sum pn2880']],
		['As per protocol', 'LFR240', ['activable SR-SS']],
		['according to # protocol', 'LFR3105D', ['activable SR-30-SS+30']],
		['everyday from SR-30 to SS+30', 'LFR254', ['activable SR-30-SS+30']],
		['Daytime only, a bound', 'LFR3109A', ['activable 08:00-11:00 sum', 'activable 13:00-18:00 sum']],
		['Daytime alone, under HJ', 'TFR1', ['firm SR-SS']],
		['at night by NOTAM', 'LFR187A', ['activable MON,TUE,WED,THU,FRI,SAT -HOL 07:00-17:00 sum', 'notam SS-SR']],
		['SR-30 to # SS+30', 'LFR333', ['activable MON,TUE,WED,THU,FRI -HOL SR-30-SS+30']],
		['SR -15 à/to SS + 15', 'NTD24', ['firm SR-15-SS+15']],
		['Activation schedules stated in France AUP', 'LFD67', ['activable MON,TUE,WED,THU,FRI 06:30-16:30 sum', 'notam']],
		['Possible daily activation, Activityknown', 'LFR77B', ['activable 05:00-23:59 sum']],
		['Possible SR - SS activation', 'LFR613', ['activable SR-SS']],
		['except from 0600 to 0800 and public HOL', 'LFR7C', ['activable MON -HOL 08:00-24:00 sum cutClose paris', 'activable TUE,WED,THU -HOL paris', 'activable FRI -HOL 00:00-16:00 sum cutOpen paris']],
		['(0700-1800 local time)', 'NWR4', ['activable 20:00-07:00']],
	];
	it.each(PHRASES)('%s (%s)', (_, id, want) => {
		expect(rulesOf(row(id)).map(brief)).toEqual(want);
	});
});

describe('zoneHoursRules: the guards against a narrowed reading', () => {
	// Texts one wording away from shipped ones, each read whole where it can
	// be and in part, a superset, where it cannot.
	const MON_FRI = 'MON,TUE,WED,THU,FRI';
	const GUARDS: [string, string, string, string[]][] = [
		['a season after a list of days taken off holds', 'HX', 'Possible activation H24 except public HOL from 01 DEC to 15 APR', ['activable -HOL 12-01..04-15 paris']],
		['an H24 a day list heads stays that group\'s window', 'HX', 'Possible activation :#MON-FRI H24#SAT 0800 TO SUN 1800', [
			`activable ${MON_FRI} paris`,
			'activable SAT 08:00-24:00 sum cutClose paris',
			'activable SUN 00:00-18:00 sum cutOpen paris',
		]],
		['two stretches on a line both hold', 'HX', 'Possible activation from MON 0700 to WED 1200 and from THU 1300 to FRI 1700', [
			'activable MON 07:00-24:00 sum cutClose paris',
			'activable TUE paris',
			'activable WED 00:00-12:00 sum cutOpen paris',
			'activable THU 13:00-24:00 sum cutClose paris',
			'activable FRI 00:00-17:00 sum cutOpen paris',
		]],
		['a mode clause after the hours heads the days after it', 'HX', 'Possible activation H24#Activation by NOTAM : SAT, SUN', ['activable', 'notam SAT,SUN paris']],
		['a mode clause heading nothing after the hours reads in part', 'HX', 'SFC-2000FT : possible activation 0800-1700#2000FT-FL065 : activation by NOTAM', ['activable']],
		['a mode after the hours invents no firm period', 'H24', '0800-1700 : possible activation', ['activable']],
		['an aside in brackets keeps the text in part', 'H24', '0700-2300 (SAT 0800-1200)', ['unread']],
		['a slash before a day list keeps the text in part', 'H24', 'Active 0800-1200/SAT 0900-1100', ['unread']],
		['daytime after a day list is its window', 'HX', 'Possible activation : MON-FRI : 0700-1700#SAT, SUN : daytime', [
			`activable ${MON_FRI} 07:00-17:00 sum`,
			'activable SAT,SUN SR-30-SS+30',
		]],
		['daytime alone is civil twilight to civil twilight', 'HX', 'Possible activation in the daytime', ['activable SR-30-SS+30']],
		['the background keeps the smallest notice of its clauses', 'HX', 'Activable LUN-VEN 0600-2300 (ETE : - 1HR)#Activable par NOTAM en dehors de ces HOR.#Possible activation MON-FRI 0600-2300 (SUM : - 1HR)#Possible activation by NOTAM PN 48 HR outside these SKED.', [
			`activable ${MON_FRI} 06:00-23:00 sum`,
			'notam pn2880',
		]],
		['the French "activable par NOTAM" sets no base mode', 'H24', 'LUN-VEN 0800-1700, activable par NOTAM en dehors\\MON-FRI 0800-1700, activation by NOTAM outside these SKED', [
			`firm ${MON_FRI} 08:00-17:00 sum`,
			'notam',
		]],
		['the hours of a clause by NOTAM above a level are its own', 'H24', 'Active : 0800-1700#Activation by NOTAM ABV FL 060 : H24', ['firm 08:00-17:00 sum', 'notam']],
		['a group its exceptions leave no day keeps the text in part', 'H24', 'Active from FRI 1800 to MON 0600 except WE', ['unread']],
		// An "EXCEPT" beside a season that lists days or windows keeps them
		// apart from the hours' own days.
		['an EXCEPT listing days beside a season keeps the text in part', 'HX', 'Possible activation from 01 DEC to 30 APR : H24 except : SAT, SUN', ['activable']],
		['the "Except :" lines of a firm season keep the text in part', 'HX', 'Active, from 01st JAN to 30th JUN and from 16th SEP to 31st DEC#Except :#- WED from 1100 (SUM -1H) to SS+30#- SAT, SUN SR-30 to SS+30.', ['unread']],
		// The days around an exception dropped whole: those qualifying it go
		// with it, those its list continues with stay taken off, and the
		// rest keeps a clause of its own.
		['hours left out on a day go with that day', 'HX', 'Possible activation H24, except from 0600 to 0800 SAT', ['activable']],
		['hours left out "on SAT and SUN" go with those days', 'HX', 'Possible activation H24 except from 2200 to 0600 on SAT and SUN', ['activable']],
		['days a condition\'s list goes on with by "and" stay taken off', 'HX', 'Possible activation H24 except when LF-R 46 C is active and SAT, SUN', [`activable ${MON_FRI} paris`]],
		['a group after a condition keeps its own days', 'HX', 'Possible activation H24 except when LF-R 46 C is active, SAT 0800-1200', ['activable', 'activable SAT 08:00-12:00 sum']],
		// Hours or days printed after a condition on its clause, which the
		// condition would take with it.
		['hours after a condition on its clause keep the text in part', 'HX', 'Possible activation MON-FRI 0800-1700 during LF-R 3 B activity, SAT 0800-1200', ['activable']],
		['a group joined to a condition by "and" keeps the text in part', 'HX', 'Possible activation MON-FRI 0800-1700 outside LF-R 3 B activity and SAT 0800-1200', ['activable']],
		['daytime after hours on its clause keeps the text in part', 'HX', 'Possible activation H24, SAT and SUN daytime only', ['activable']],
		// What follows who knows the activity: its clauses by NOTAM hold, and
		// hours there keep the text in part.
		['a clause by NOTAM after who knows the activity holds', 'HX', 'Possible activation MON-FRI 0800-1700.#Actual activity known on LYON INFO.#Other times, possible activation by NOTAM.', [
			`activable ${MON_FRI} 08:00-17:00 sum`,
			'notam',
		]],
		['hours after who knows the activity keep the text in part', 'HX', 'Possible activation MON-FRI 0800-1700.#Actual activity known on LYON INFO.#SAT : 0800-1200', ['activable']],
		// A mode clause after a seasonal group closes the season, for the
		// days it completes as for those it heads, and a heading's own days
		// keep it.
		['days a mode clause completes after a seasonal group hold all year', 'HX', 'Possible activation MON-FRI 0800-1700#From 01 JUL to 31 AUG : SAT 0800-1200#SUN : by NOTAM', [
			`activable ${MON_FRI} 08:00-17:00 sum`,
			'activable SAT 07-01..08-31 08:00-12:00 sum',
			'notam SUN paris',
		]],
		['days a mode clause heads after a seasonal group hold all year', 'HX', 'Possible activation MON-FRI 0800-1700#From 01 JUL to 31 AUG : SAT 0800-1200#By NOTAM : SUN', [
			`activable ${MON_FRI} 08:00-17:00 sum`,
			'activable SAT 07-01..08-31 08:00-12:00 sum',
			'notam SUN paris',
		]],
		['a heading\'s own days its mode clause completes keep the season', 'HX', 'Possible activation MON-FRI 0800-1700#From 01 JUL to 31 AUG : SUN : by NOTAM', [
			`activable ${MON_FRI} 08:00-17:00 sum`,
			'notam SUN 07-01..08-31 paris',
		]],
	];
	it.each(GUARDS)('%s', (_, code, text, want) => {
		expect(zoneHoursRules(code, text, false, true).map(brief)).toEqual(want);
	});
});

describe('zoneHoursRules: the seasons', () => {
	// The 47 French zones outside the RTBA whose hours name a season, and
	// LF-R 600 S, its weekend taken off. A text naming its season with more
	// than this reader places keeps its reading in part: LF-R 48
	// (afternoons, a month's first Saturday), 220 A and B (from a month's
	// second Monday to another's second Friday), 234 B
	// (its season apart from its hours), 167 A and B (a
	// unit's hours), LF-D 42 A (an afternoon) and 42 B (live firing).
	const SEASONAL: [string, string[]][] = [
		['LFR118', ['activable MON,TUE,WED,THU,FRI 01-02..07-31 08:00-17:00 sum', 'activable MON,TUE,WED,THU,FRI 08-16..12-23 08:00-17:00 sum']],
		['LFR209', ['activable TUE,WED,THU,FRI -HOL 11-01..03-31 06:00-16:00 sum', 'activable TUE,WED,THU,FRI -HOL 11-01..03-31 21:00-01:00 sum', 'activable TUE,WED,THU,FRI -HOL 04-01..10-31 04:00-16:00 sum', 'activable TUE,WED,THU,FRI -HOL 04-01..10-31 21:00-01:00 sum']],
		['LFR14', ['activable MON,TUE,WED,THU -HOL 09-15..06-15 08:30-11:00 sum', 'activable MON,TUE,WED,THU -HOL 09-15..06-15 13:00-15:30 sum', 'activable FRI -HOL 09-15..06-15 08:30-13:00 sum', 'notam']],
		['LFR234B', ['activable']],
		['LFR116', ['activable MON,TUE,THU,FRI 01-16..12-14 05:00-23:00 sum']],
		['LFR331', ['activable 10-01..04-30 paris', 'activable TUE,WED,THU 05-01..09-30 06:00-10:00 sum', 'activable TUE,WED,THU 05-01..09-30 12:00-17:00 sum', 'activable TUE,WED,THU 05-01..09-30 SS-SR']],
		['LFR332A', ['activable MON,TUE,WED,THU,FRI -HOL 05-15..07-15 SR-SS', 'activable MON,TUE,WED,THU,FRI -HOL 08-16..11-30 SR-SS']],
		['LFR332B', ['notam SS-SR', 'notam 06-15..09-15 05:00-10:00 sum', 'notam 06-15..09-15 12:00-15:00 sum']],
		['LFR55AE', ['activable MON,TUE,WED,THU,FRI -HOL 10-15..05-15 08:30-09:45 sum', 'notam TUE,WED -HOL 14:50-16:00 sum', 'notam THU -HOL 11:30-12:45 sum']],
		['LFD42A', ['activable']],
		['LFD42B', ['activable']],
		['LFD19', ['activable TUE,THU -HOL 09-01..07-31 07:00-11:00 sum', 'activable TUE,THU -HOL 09-01..07-31 12:00-17:00 sum', 'activable TUE,THU -HOL 09-01..07-31 18:00-23:59 sum', 'activable FRI -HOL 09-01..07-31 07:00-11:00 sum']],
		['LFD227A', ['activable MON 08:00-11:00 sum', 'activable TUE,THU 08:00-11:00 sum', 'activable TUE,THU SS+30-23:59 sum', 'activable WED,FRI 00:00-00:59 sum', 'activable WED,FRI 08:00-11:00 sum', 'activable MON,TUE,THU 10-15..03-15 12:30-16:30 sum']],
		['LFR107', ['activable 05-02..10-30 SR-SS', 'activable 10-31..05-01 09:00-16:00 sum']],
		['LFR30B', ['activable 07-01..08-31 paris']],
		['LFR30A', ['activable 01-01..06-30 paris', 'activable 09-01..12-31 paris']],
		['LFR30C', ['activable 06-01..10-15 paris']],
		['LFR268', ['firm MON,TUE,WED,THU -HOL 11-01..03-31 04:00-23:00 sum', 'firm MON,TUE,WED,THU -HOL 04-01..10-31 04:00-01:00 sum']],
		// "0500-1700/2000- 0200", a slash between two windows.
		[
			'LFR102',
			[
				'activable 03-15..10-15 05:00-17:00 sum',
				'activable 03-15..10-15 20:00-02:00 sum',
				'activable MON,TUE,WED,THU,FRI,SAT -HOL 10-16..03-14 07:00-16:00 sum',
				'activable MON,TUE,WED,THU,FRI,SAT -HOL 10-16..03-14 18:00-23:00 sum',
				'notam SAT paris',
			],
		],
		// "Outside LF-R 3 B Vouziers-Séchault activity" dropped.
		['LFR3A', ['activable 01-01..06-30 paris', 'activable MON,TUE,WED,THU 07-01..12-31 paris', 'activable FRI 07-01..12-31 00:00-19:00 sum']],
		// Both halves with no "\\" between them, the French summer note and
		// the misprint "Acitive": "Active du 1er MAR au 23 DEC : 0800-2359".
		['LFR280', ['firm 03-01..12-23 08:00-23:59 sum']],
		['LFR26', ['activable MON,TUE,WED,THU -HOL 10-01..03-31 07:00-19:00 sum', 'activable MON,TUE,WED,THU -HOL 04-01..09-30 07:00-21:00 sum']],
		['LFR48', ['notam']],
		['LFR601', ['activable 12-01..04-30 SR-SS']],
		['LFR195', ['activable MON,TUE,WED,THU,FRI -HOL 10-01..05-31 07:00-SS+30 sum']],
		['LFR252', ['activable MON,TUE,WED,THU -HOL 06:00-17:00 sum', 'activable TUE,WED 10-01..03-31 19:00-21:00 sum', 'activable TUE,WED 04-01..09-30 20:00-22:00 sum']],
		[
			'LFR248',
			[
				'activable MON -HOL 09-16..06-14 05:00-24:00 sum cutClose paris',
				'activable TUE,WED,THU -HOL 09-16..06-14 paris',
				'activable FRI -HOL 09-16..06-14 00:00-11:00 sum cutOpen paris',
				'activable TUE -HOL 06-15..09-15 05:00-09:00 sum',
			],
		],
		['LFR19660', ['notam 01-01..06-30 paris', 'notam 09-16..12-31 paris']],
		['LFR19670', ['notam 01-01..06-30 paris', 'notam 09-16..12-31 paris']],
		['LFR19680', ['notam 01-01..06-30 paris', 'notam 09-16..12-31 paris']],
		['LFR19630', ['notam 01-01..06-30 paris', 'notam 09-16..12-31 paris']],
		['LFR196A2', ['notam 01-01..06-30 paris', 'notam 09-16..12-31 paris']],
		['LFR196B', ['notam 01-01..06-30 paris', 'notam 09-16..12-31 paris']],
		['LFR19610', ['notam 01-01..06-30 paris', 'notam 09-16..12-31 paris']],
		['LFR19620', ['notam 01-01..06-30 paris', 'notam 09-16..12-31 paris']],
		['LFR167B', ['notam']],
		['LFR167A', ['notam']],
		['LFR220A', ['activable']],
		['LFR233A', ['activable MON,TUE,WED,THU,FRI,SAT -HOL 09-01..07-31 paris']],
		[
			'LFR223',
			[
				'activable MON -HOL 09-16..06-14 SR-30-24:00 sum cutClose paris',
				'activable TUE,WED,THU,FRI -HOL 09-16..06-14 paris',
				'activable SAT -HOL 09-16..06-14 00:00-12:00 sum cutOpen paris',
				'activable MON,TUE,WED,THU,FRI -HOL 06-15..09-15 SR-30-22:00 sum',
				'activable SAT -HOL 06-15..09-15 SR-30-12:00 sum',
				'notam',
			],
		],
		['LFR610', ['activable MON,TUE,WED,THU,FRI -HOL 12-01..04-15 paris']],
		['LFR612', ['activable MON,TUE,WED,THU,FRI 01-02..03-31 paris']],
		['LFR611', ['activable MON,TUE,WED,THU,FRI -HOL 12-01..04-15 paris']],
		['LFR609', ['activable MON,TUE,WED,THU,FRI -HOL 12-01..04-15 paris']],
		['LFR608', ['activable MON,TUE,WED,THU,FRI 11-01..04-30 paris']],
		['LFR50C', ['activable MON,TUE,WED,THU,FRI,SAT -HOL 10-01..06-14 05:00-23:30 sum']],
		['LFR220B', ['activable']],
		['LFR600S', ['notam MON,TUE,WED,THU,FRI -HOL paris pn4320']],
	];

	it('reads each season as printed, and keeps in part what it cannot place', () => {
		for (const [id, want] of SEASONAL) {
			expect([...new Set(rulesOf(row(id)).map(brief))], id).toEqual(want);
		}
	});

	it('holds a season over the days of the year it names, a day wide at each end', () => {
		// LF-R 30 C, "H24 FROM 01 JUN TO 15 OCT".
		const rules = rulesOf(row('LFR30C'));
		const at = (iso: string) => resolveActivity({ rules, briefed: false }, Date.parse(iso), Date.parse(iso)).state;
		expect([at('2026-08-15T12:00:00Z'), at('2026-12-15T12:00:00Z')]).toEqual(['activable', 'inactive']);
		expect([at('2026-05-31T12:00:00Z'), at('2026-05-30T12:00:00Z')]).toEqual(['activable', 'inactive']);
		expect([at('2026-10-16T12:00:00Z'), at('2026-10-17T12:00:00Z')]).toEqual(['activable', 'inactive']);
		// One over the year's end: LF-R 608, "MON-FRI ... H24 FROM 01 NOV TO 30 APR".
		const wraps = rulesOf(row('LFR608'));
		const on = (iso: string) => resolveActivity({ rules: wraps, briefed: false }, Date.parse(iso), Date.parse(iso)).state;
		expect([on('2027-01-13T12:00:00Z'), on('2026-07-15T12:00:00Z'), on('2027-01-16T12:00:00Z')]).toEqual(['activable', 'inactive', 'inactive']);
		// LF-R 268, "ACTIVE MON-THU ... 01/11-31/03 : 0400-2300": firm in it.
		const firm = rulesOf(row('LFR268'));
		const t = Date.parse('2026-12-02T10:00:00Z');
		expect(resolveActivity({ rules: firm, briefed: false }, t, t).state).toBe('active');
	});

	it('takes seasons off the whole year, and holds a season printed once for its line', () => {
		// "Except from 24th DEC to 01st JAN and from 01st AUG to 15th AUG".
		const lfr118 = rulesOf(row('LFR118'));
		const at = (rules: ActivityRule[], iso: string) =>
			resolveActivity({ rules, briefed: false }, Date.parse(iso), Date.parse(iso)).state;
		expect([at(lfr118, '2026-08-06T10:00:00Z'), at(lfr118, '2026-08-20T10:00:00Z')]).toEqual(['inactive', 'activable']);
		// "MON, TUE AND THU(ONLY FROM 15TH OCT TO 15TH MAR) 1230-1630".
		const d227 = rulesOf(row('LFD227A'));
		expect([at(d227, '2026-07-06T13:00:00Z'), at(d227, '2026-12-07T13:00:00Z'), at(d227, '2026-07-06T09:00:00Z')]).toEqual([
			'inactive',
			'activable',
			'activable',
		]);
	});
});

describe('zoneHoursRules: weekly stretches', () => {
	// LF-R 336 A, "Possible activation from MON 0500 to FRI 1100, except
	// public HOL. SUM : - 1 HR".
	const rules = (): ActivityRule[] => rulesOf(row('LFR336A'));
	const at = (iso: string) => resolveActivity({ rules: rules(), briefed: false }, Date.parse(iso), Date.parse(iso));
	const ends = (id: string) => rulesOf(row(id)).map((r) => [r.mode, r.days, r.from, r.to]);

	it('reads a stretch as its first day from its opening, the days between whole, its last day to its close', () => {
		const civil = PARIS_DAYS;
		expect(rules()).toEqual([
			{ mode: 'activable', days: [1], exceptHolidays: true, from: '05:00', to: '24:00', summerEarlier: true, cutClose: true, civil },
			{ mode: 'activable', days: [2, 3, 4], exceptHolidays: true, civil },
			{ mode: 'activable', days: [5], exceptHolidays: true, from: '00:00', to: '11:00', summerEarlier: true, cutOpen: true, civil },
		]);
		// Every form the hours print it in: "MON 0700 - FRI 1400" (LF-R 505),
		// a line break before "TO FRI 1100" (LF-R 571), "H24" over it (LF-R
		// 5 A), by NOTAM to Saturday (LF-R 228 B).
		const week = (mode: string, close: string, last = 5) => [
			[mode, [1], expect.any(String), '24:00'],
			[mode, [2, 3, 4, 5, 6].filter((d) => d < last), undefined, undefined],
			[mode, [last], '00:00', close],
		];
		expect(ends('LFR505')).toEqual(week('activable', '14:00'));
		expect(ends('LFR571')).toEqual(week('activable', '11:00'));
		expect(ends('LFR5A')).toEqual(week('activable', '12:00'));
		// "except pubIic HOL", a misprint read as meant.
		expect(rulesOf(row('LFR5D'))).toEqual(rulesOf(row('LFR5A')));
		expect(ends('LFR228B')).toEqual(week('notam', '11:00', 6));
	});

	it('reads LF-R 223 in the French half\'s mode, its stretch from the sun, by NOTAM above FL060', () => {
		// "SFC-FL060 # Du 16/09 au 14/06 : Activable du LUN SR-30 au SAM 1200,
		// sauf JF", printed "Activation from MON SR-30 to SAT 1200" under HN,
		// and "Activation by NOTAM ABV FL 060" over the zone's whole volume.
		const rules = rulesOf(row('LFR223'));
		const sun = () => ({ sunriseMin: 5 * 60, sunsetMin: 19 * 60 });
		const on = (iso: string) => resolveActivity({ rules, sun, briefed: false }, Date.parse(iso), Date.parse(iso));
		// Monday 20 Apr 2026, summer time: open from 04:30Z, and still at
		// 23:30Z, the midnight Tuesday continues from left where it is.
		expect([on('2026-04-20T04:00:00Z').reason, on('2026-04-20T04:45:00Z').state, on('2026-04-20T23:30:00Z').state]).toEqual([
			'notam-unbriefed',
			'activable',
			'activable',
		]);
		// Saturday 25 Apr: open to 11:00Z, then by NOTAM above FL060.
		expect([on('2026-04-25T10:30:00Z').state, on('2026-04-25T11:30:00Z').reason]).toEqual(['activable', 'notam-unbriefed']);
	});

	it('holds the stretch as one period, its midnights unmoved in summer', () => {
		// Winter: Monday 30 Nov 05:00Z to Friday 4 Dec 11:00Z.
		const run = { startMs: Date.parse('2026-11-30T05:00:00Z'), endMs: Date.parse('2026-12-04T11:00:00Z') };
		expect(at('2026-12-02T03:00:00Z')).toEqual({ state: 'activable', reason: 'activable', period: run });
		expect([at('2026-11-30T04:30:00Z').state, at('2026-12-04T11:30:00Z').state]).toEqual(['inactive', 'inactive']);
		// Summer: an hour earlier at its ends, Monday 04:00Z to Friday 10:00Z,
		// unbroken at midnight.
		expect([at('2026-06-08T04:30:00Z').state, at('2026-06-08T23:30:00Z').state, at('2026-06-09T00:30:00Z').state]).toEqual([
			'activable',
			'activable',
			'activable',
		]);
		expect([at('2026-06-12T09:30:00Z').state, at('2026-06-12T10:30:00Z').state]).toEqual(['activable', 'inactive']);
		// A public holiday breaks it, Wednesday 11 Nov 2026, where it is the
		// holiday in both calendars: from UTC's midnight, the Tuesday local
		// 00:30 still Tuesday's, to the local one, 23:00Z in winter.
		expect([at('2026-11-10T12:00:00Z').state, at('2026-11-11T12:00:00Z').state]).toEqual(['activable', 'inactive']);
		expect([at('2026-11-10T23:30:00Z').state, at('2026-11-11T22:30:00Z').state]).toEqual(['activable', 'inactive']);
		expect(at('2026-11-11T23:30:00Z')).toEqual({
			state: 'activable',
			reason: 'activable',
			period: { startMs: Date.parse('2026-11-11T23:00:00Z'), endMs: Date.parse('2026-11-13T11:00:00Z') },
		});
	});

	it('opens a last day the sun closes at its civil midnight', () => {
		// "from MON 0700 to FRI SS+30", Ascension on Thursday 14 May 2026:
		// Friday opens at 22:00Z, its local midnight, as a clock close does.
		const sun = () => ({ sunriseMin: 4 * 60, sunsetMin: 19 * 60 });
		const t = Date.parse('2026-05-14T23:00:00Z');
		const on = (close: string) =>
			resolveActivity(
				{ rules: zoneHoursRules('HX', `Possible activation from MON 0700 to FRI ${close}, except public HOL.`, false, true), sun, briefed: false },
				t,
				t,
			);
		expect(on('SS+30')).toEqual({
			state: 'activable',
			reason: 'activable',
			period: { startMs: Date.parse('2026-05-14T22:00:00Z'), endMs: Date.parse('2026-05-15T19:30:00Z') },
		});
		expect(on('1500').period?.startMs).toBe(Date.parse('2026-05-14T22:00:00Z'));
	});
});

describe('zoneHoursRules: whole days in both calendars', () => {
	// LF-R 1 A, "Possible activation : MON-FRI except HOL : H24.": its days
	// open at the earlier midnight, local or UTC, and close at the later.
	const rules = (): ActivityRule[] => rulesOf(row('LFR1A'));
	const at = (iso: string) => resolveActivity({ rules: rules(), briefed: false }, Date.parse(iso), Date.parse(iso)).state;

	it('opens Monday at local midnight and closes Friday at UTC midnight', () => {
		expect(rules()).toEqual([{ mode: 'activable', days: WEEKDAYS, exceptHolidays: true, civil: PARIS_DAYS }]);
		// Summer, CEST: Sunday 7 June 2026 from 22:00Z, 00:00 local Monday.
		expect([at('2026-06-07T21:30:00Z'), at('2026-06-07T22:30:00Z'), at('2026-06-08T00:30:00Z')]).toEqual([
			'inactive',
			'activable',
			'activable',
		]);
		// Winter, CET: Sunday 29 November from 23:00Z.
		expect([at('2026-11-29T22:30:00Z'), at('2026-11-29T23:30:00Z')]).toEqual(['inactive', 'activable']);
		// Friday 4 December to UTC's midnight, 01:00 local Saturday.
		expect([at('2026-12-04T23:30:00Z'), at('2026-12-05T00:30:00Z')]).toEqual(['activable', 'inactive']);
	});

	it('takes a holiday off where it is the holiday in both calendars', () => {
		// Wednesday 11 Nov 2026: Tuesday by UTC to its midnight, Thursday
		// by the local calendar from 23:00Z.
		expect([at('2026-11-10T23:30:00Z'), at('2026-11-11T00:30:00Z'), at('2026-11-11T22:30:00Z')]).toEqual([
			'activable',
			'inactive',
			'inactive',
		]);
		expect(at('2026-11-11T23:30:00Z')).toBe('activable');
	});
});

describe('zoneHoursRules: winter UTC (AIP France GEN 2.1.2)', () => {
	it('moves every metropolitan clock window an hour earlier in summer, an overseas one as printed', () => {
		// "Possible activation : MON and WED : 0700-1600", no summer note.
		expect(rulesOf(row('LFR44C'))).toEqual([{ mode: 'activable', days: [1, 3], from: '07:00', to: '16:00', summerEarlier: true }]);
		// French Guiana keeps no summer time: "MON-SAT except HOL : 0500-2100".
		expect(rulesOf(row('SOR2')).every((x) => x.summerEarlier === undefined)).toBe(true);
	});
});

describe('zoneHoursRules: the census', () => {
	it('gives every row a rule, in the four modes', () => {
		for (const r of ROWS) {
			const rules = rulesOf(r);
			expect(rules.length, cell(r[col('id')])).toBeGreaterThan(0);
			for (const x of rules) {
				expect(['firm', 'activable', 'notam', 'unread']).toContain(x.mode);
			}
		}
	});

	it('reads 65 RTBA timetables, a season that takes slots off read as the year\'s', () => {
		const rtba = ROWS.filter((r) => isRtba(cell(r[col('id')])));
		const timetables = rtba.filter((r) => rulesOf(r).some((x) => x.days !== undefined));
		const seasonal = rtba.filter((r) => /july|august|juillet|aout|vacances|school/i.test(cell(r[col('rmkWorkHr')])));
		expect(timetables).toHaveLength(65);
		expect(seasonal).toHaveLength(24);
		for (const r of seasonal) {
			const rules = rulesOf(r);
			expect(rules.every((x) => x.mode === 'notam' && x.days !== undefined), cell(r[col('id')])).toBe(true);
		}
	});

	it('keeps the slots a season takes off a Wednesday, a superset of the activity', () => {
		const wed = (id: string): ActivityRule[] => rulesOf(row(id)).filter((x) => x.days?.includes(3));
		const w = (from: string, to: string): ActivityRule => ({
			mode: 'notam', days: [3], exceptHolidays: true, from, to, summerEarlier: true,
		});
		// "WED : 0900-1100 Except July and August : WED : NIL".
		expect(wed('LFR45A')).toEqual([w('09:00', '11:00')]);
		// July and August keep the evening, printed "SS+30 # 2359" in S4.
		for (const id of ['LFR45S1', 'LFR45S4']) {
			expect(wed(id), id).toContainEqual({ mode: 'notam', days: [3], exceptHolidays: true, sunFrom: 'SS+30', to: '23:59', summerEarlier: true });
			expect(wed(id), id).toContainEqual(w('08:30', '11:00'));
		}
		// "except JUL-AUG and school HOL : WED 0000-0059", and the same slot
		// printed with no day, "0000-0059 only".
		for (const id of ['LFR139A', 'LFR165A']) {
			expect(wed(id), id).toEqual([w('00:00', '00:59'), w('09:30', '11:00')]);
		}
	});

	it('reads as printed a season keeping a slot the day lacks, and any season off the RTBA', () => {
		const text = (season: string) =>
			`Activation by NOTAM.#Except public HOL#MON : 0900-1100#WED : 0900-1100#Except#July and August :#WED : ${season}#FRI : 0900-1100`;
		expect(zoneHoursRules('NOTAM', text('1300-1500'), true, true)).toEqual([{ mode: 'notam' }]);
		expect(zoneHoursRules('NOTAM', text('0900-1100'), true, true).every((x) => x.days !== undefined)).toBe(true);
		expect(zoneHoursRules('NOTAM', text('NIL'), false, true)).toEqual([{ mode: 'notam' }]);
	});

	it('finds every time a row read whole prints in one of its rules', () => {
		// Independent of the reader's grammar: the four-figure times of the
		// English half, against the clock ends its rules carry, but for the
		// times a reading drops on purpose: hours an activation leaves out,
		// a superset (LF-R 7 C), and an aside in local time (NW-R 4).
		const DROPPED: Record<string, string[]> = { LFR7C: ['0600'], NWR4: ['1800'] };
		let checked = 0;
		for (const r of ROWS) {
			const rules = rulesOf(r);
			const ends = new Set(rules.flatMap((x) => [x.from, x.to]).filter((t): t is string => !!t));
			if (ends.size === 0) {
				continue;
			}
			const text = cell(r[col('rmkWorkHr')]);
			const english = text.slice(text.lastIndexOf('\\') + 1);
			for (const m of english.matchAll(/\b(\d{2})(\d{2})\b/g)) {
				if (DROPPED[cell(r[col('id')])]?.includes(m[0])) {
					continue;
				}
				expect(ends, `${cell(r[col('id')])}: ${m[0]}`).toContain(`${m[1]}:${m[2]}`);
				checked++;
			}
		}
		expect(checked).toBeGreaterThan(300);
	});
});
