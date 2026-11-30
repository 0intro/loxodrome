/* A German R or D zone's activity read with the DFS's remark on it
 * (data/deActivity.ts): the remark's grammar as the DFS writes it, AIP
 * Germany GEN 2.1-3's nationwide holidays (data/deHolidays.ts), and the
 * shipped zones resolved at instants a pilot asks about, in every AIRAC
 * slot committed, the one in force among them. */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveActivity, type ActivityInput, type ActivityRule } from '$lib/data/activity';
import { germanActivityRules } from '$lib/data/deActivity';
import { germanHolidays, isGermanHoliday } from '$lib/data/deHolidays';
import { rowToAirspace, type Airspace } from '$lib/data/airspaces';
import { airspaceVolumes } from '$lib/nav/alertVolumes';
import { datasetSlots } from './helpers/datasetSlots';

describe("Germany's public holidays", () => {
	it('are the days GEN 2.1-3 marks for the whole country', () => {
		// AIP Germany GEN 2.1-3, 25 DEC 2025, column 3 "x".
		expect([...germanHolidays(2026)].sort()).toEqual([
			'2026-01-01',
			'2026-04-03',
			'2026-04-05',
			'2026-04-06',
			'2026-05-01',
			'2026-05-14',
			'2026-05-24',
			'2026-05-25',
			'2026-10-03',
			'2026-12-25',
			'2026-12-26',
		]);
		// Easter 2027 falls on 28 March: Good Friday, Easter Monday, Ascension.
		expect(['2027-03-26', '2027-03-29', '2027-05-06', '2027-05-17'].every(isGermanHoliday)).toBe(true);
		// Epiphany and Corpus Christi are some Länder's alone.
		expect(['2026-01-06', '2026-06-04', '2026-11-18'].some(isGermanHoliday)).toBe(false);
	});
});

/** What a row's rules say: by NOTAM at once, the holidays off, and what
 *  holds outside the timetable. */
function shape(rules: ActivityRule[] | null) {
	if (rules === null) {
		return null;
	}
	const last = rules[rules.length - 1];
	return {
		first: rules[0].mode,
		atOnce: rules.length === 1 && last.mode === 'notam' && last.noticeMin === 0,
		holidays: rules.some((r) => r.holidays === 'de' && r.exceptHolidays === true),
		outside: rules.length > 1 ? last.mode : null,
	};
}

const LEHNIN =
	'Im Bedarfsfall wird die zeitliche Wirksamkeit von Fri 1700 (1600) – Mon 0600 (0500) + HOL ausgedehnt. Dies wird durch NOTAM bekanntgemacht./If required, the times of activity will be extended from Fri 1700 (1600) – Mon 0600 (0500) + HOL. This will be announced by NOTAM.; TIMSH';
const STRETCH = 'Active: MON 06:00-FRI 17:00 (05:00-16:00)';
const WEEKDAYS = 'Active: MON 07:00-22:30 (06:00-21:30); TUE 07:00-22:30 (06:00-21:30); FRI 07:00-16:00 (06:00-15:00)';

describe("a German zone's remark", () => {
	const cases: [string, Pick<Airspace, 'id' | 'name' | 'rmk' | 'rmkWorkHr'> & { workHr?: string }, ReturnType<typeof shape>][] = [
		// ED-R 54 LEHNIN, ENR 5.1-15.
		['an extension to the holidays', { id: 'EDR54', name: 'LEHNIN', rmk: LEHNIN, rmkWorkHr: STRETCH }, { first: 'firm', atOnce: false, holidays: true, outside: 'notam' }],
		// ED-R 44, the English cut short by the DFS, the German whole.
		[
			'the German half where the English is cut',
			{
				id: 'EDR44',
				name: 'X',
				rmk: 'Im Bedarfsfall wird die zeitliche Wirksamkeit von Fri 1700 (1600) – Mon 0700 (0600) + HOL ausgedehnt. Dies wird durch NOTAM bekanntgemacht./If required, the times of activity will be extended from Fri 1700; TIMSH',
				rmkWorkHr: STRETCH,
			},
			{ first: 'firm', atOnce: false, holidays: true, outside: 'notam' },
		],
		// ED-R 43 A, German alone.
		[
			'the German "gesetzliche Feiertage"',
			{
				id: 'EDR43A',
				name: 'X',
				rmk: 'Im Bedarfsfall wird die zeitliche Wirksamkeit von Freitag 1700 (1600) Uhr bis Montag 0700 (0600) Uhr und auf gesetzliche Feiertage ausgedehnt. Dies wird mit NOTAM bekanntgegeben.; TIMSH',
				rmkWorkHr: STRETCH,
			},
			{ first: 'firm', atOnce: false, holidays: true, outside: 'notam' },
		],
		// ED-D 46.
		[
			'"and to holidays"',
			{
				id: 'EDD46',
				name: 'X',
				rmk: 'If required, the times of activity will be extended from Fri 1700 (1600) – Mon 0700 (0600) and to holidays. This will be announced by NOTAM.; TIMSH',
				rmkWorkHr: STRETCH,
			},
			{ first: 'firm', atOnce: false, holidays: true, outside: 'notam' },
		],
		// ED-R 131 LAMPOLDSHAUSEN: Saturdays alone.
		[
			'an extension leaving the holidays',
			{ id: 'EDR131', name: 'X', rmk: 'If required, the times of activity will also be extended to Saturdays. This will be announced by NOTAM.; TIMSH', rmkWorkHr: WEEKDAYS },
			{ first: 'firm', atOnce: false, holidays: false, outside: 'notam' },
		],
		// ED-R 170 B OBERPFALZ 1 B: the German sentence between.
		[
			'both NOTAM sentences after the English',
			{
				id: 'EDR170B',
				name: 'X',
				rmk: 'If required, the times of activity will be extended to Mon – Thu 0700 (0600) – 2200 (2100), Fri 1300 (1200) – 2200 (2100) + Sat 0800 (0700) – 1600 (1500). Dies wird durch NOTAM bekanntgemacht. / This will be announced by NOTAM.; TIMSH',
				rmkWorkHr: WEEKDAYS,
			},
			{ first: 'firm', atOnce: false, holidays: false, outside: 'notam' },
		],
		// TRA LAUTER 1 A: longer hours by NOTAM, the holidays off as a TRA.
		[
			'a TRA extended on application',
			{
				id: 'EDR205A',
				name: 'TRA LAUTER 1 A',
				rmk: 'In exceptional cases an application for extension of OPS HRS may be filed with MOD SK II 5 as follows: Fri until 1600 (1500). Extension times will be published by NOTAM.',
				rmkWorkHr: WEEKDAYS,
			},
			{ first: 'firm', atOnce: false, holidays: true, outside: 'notam' },
		],
		// TRA ALLGAEU 4 C.
		[
			'a TRA off on the holidays',
			{ id: 'EDR407C', name: 'TRA ALLGAEU 4 C', rmk: 'nicht während gesetzlicher Feiertage/not during public holidays; TIMSH', rmkWorkHr: WEEKDAYS },
			{ first: 'firm', atOnce: false, holidays: true, outside: 'unread' },
		],
		// VPA NORTHEAST MORE 101.
		[
			'a VPA off on the holidays',
			{ id: 'EDR4M101', name: 'VPA NORTHEAST MORE 101', rmk: 'Area is not effective on legal holidays.; TIMSH', rmkWorkHr: WEEKDAYS },
			{ first: 'firm', atOnce: false, holidays: true, outside: 'unread' },
		],
		// ED-R 136 B GRAFENWOEHR B, run by the US forces.
		[
			'a foreign range keeping its days',
			{
				id: 'EDR136B',
				name: 'GRAFENWOEHR B',
				rmk: 'If required, the times of activity will be extended to Saturdays, Sundays + HOL. This will be announced by NOTAM.; TIMSH',
				rmkWorkHr: 'Active: SUN 23:00-FRI 23:00 (22:00-22:00)',
			},
			{ first: 'firm', atOnce: false, holidays: false, outside: 'notam' },
		],
		// ED-R 161 A LANTA CLOPPENBURG A, its timetable a window for NOTAMs.
		[
			'the NOTAM code',
			{
				id: 'EDR161A',
				name: 'LANTA CLOPPENBURG A',
				rmk: ' Mon – Thu SS + 30 – 2300 (2200) Activation will be published by NOTAM. Information about the activation may be obtained from the aeronautical information service provided by the AIS-C from 1300 (1200) on the respective day.; NOTAM',
				rmkWorkHr: 'Active: MON SS+30-23:00; TUE SS+30-23:00; WED SS+30-23:00; THU SS+30-23:00',
			},
			{ first: 'notam', atOnce: true, holidays: false, outside: null },
		],
		// ED-R 32 C MUNSTER C, the code alone and no status line.
		['the code alone', { id: 'EDR32C', name: 'MUNSTER C', rmk: 'NOTAM', rmkWorkHr: '' }, { first: 'notam', atOnce: true, holidays: false, outside: null }],
		// ED-R 33 B: its use announced, coded TIMSH.
		[
			'the use announced by NOTAM',
			{
				id: 'EDR33B',
				name: 'X',
				rmk: 'The actual utilization of the area will be announced in advance by NOTAM.; TIMSH',
				rmkWorkHr: WEEKDAYS,
			},
			{ first: 'notam', atOnce: true, holidays: false, outside: null },
		],
		// ED-R 33 A: a level raised by NOTAM says nothing of the times.
		[
			'a level raised by NOTAM',
			{
				id: 'EDR33A',
				name: 'X',
				rmk: 'TIMSH; Hinweis/Note: Im Bedarfsfall wird die obere Begrenzung auf bis zu 40000 ft MSL angehoben. Dies Anhebung wird durch NOTAM bekanntgegeben./If required, the upper limit may be raised up to 40000 ft MSL. This will be announced by NOTAM.',
				rmkWorkHr: WEEKDAYS,
			},
			{ first: 'firm', atOnce: false, holidays: false, outside: 'unread' },
		],
		// ED-R 74 A ALTMARK A: "+ HOL" beside H24 includes them.
		['H24 with the holidays', { id: 'EDR74A', name: 'ALTMARK A', rmk: 'H24 + HOL; H24', rmkWorkHr: 'Active' }, { first: 'firm', atOnce: false, holidays: false, outside: 'unread' }],
		// ED-D 41 A SYLT A, an AMC manageable area: may be active in its hours.
		['the HX code', { id: 'EDD41A', name: 'SYLT A', rmk: 'HX', rmkWorkHr: WEEKDAYS }, { first: 'activable', atOnce: false, holidays: false, outside: 'unread' }],
		// ED-R 43 A ECKERNFOERDER BUCHT A states no status: its hours, one
		// stretch with its summer times, are ENR 5.1's "Mon 0700 (0600) – Fri
		// 1700 (1600)".
		[
			'hours stating no status',
			{ id: 'EDR43A', name: 'X', rmk: LEHNIN, rmkWorkHr: '', workHr: 'MON 07:00-FRI 17:00 (06:00-16:00)' },
			{ first: 'firm', atOnce: false, holidays: true, outside: 'notam' },
		],
		// ED-R 16 CALW: "MON 06:00-12:00" for ENR 5.1's "Mon 0600 (0500) – Fri
		// 1200 (1100)", and ED-R 73 D with no summer times.
		['hours cut short', { id: 'EDR16', name: 'X', rmk: LEHNIN, rmkWorkHr: '', workHr: 'MON 06:00-12:00' }, null],
		['hours with no summer times', { id: 'EDR73D', name: 'X', rmk: LEHNIN, rmkWorkHr: '', workHr: 'MON 06:00-FRI 17:00' }, null],
		['hours with no remark', { id: 'EDR301A', name: 'X', rmk: '', rmkWorkHr: '', workHr: 'MON 07:00-FRI 17:00 (06:00-16:00)' }, null],
		['no remark', { id: 'EDR1', name: 'X', rmk: '', rmkWorkHr: WEEKDAYS }, { first: 'firm', atOnce: false, holidays: false, outside: 'unread' }],
		['nothing at all', { id: 'EDR9', name: 'X', rmk: '', rmkWorkHr: '' }, null],
	];
	for (const [name, row, want] of cases) {
		it(`reads ${name}`, () => {
			expect(shape(germanActivityRules({ workHr: '', ...row }))).toEqual(want);
		});
	}
});

describe.each(datasetSlots('de-airspaces'))('the shipped German zones ($title)', (slot) => {
	const d = JSON.parse(readFileSync(slot.path, 'utf8')) as { rows: unknown[][] };
	const rows = d.rows.map((r) => rowToAirspace(r, 'de')).filter((a): a is Airspace => a !== null);
	const row = (id: string) => rows.find((a) => a.id === id)!;
	const ask = (a: Airspace, iso: string, briefed?: { atIso: string; confirmed?: ActivityInput['confirmed'] }) => {
		const [v] = airspaceVolumes([a]);
		const t = Date.parse(iso);
		const input: ActivityInput = briefed
			? { ...v.activity, briefed: true, briefedAtMs: Date.parse(briefed.atIso), confirmed: briefed.confirmed }
			: { ...v.activity, briefed: false };
		const answer = resolveActivity(input, t, t);
		return `${answer.state} ${answer.reason}`;
	};

	it('read every remark the grammar knows', () => {
		const zones = rows.filter((a) => a.type === 'R' || a.type === 'D');
		const shapes = zones.map((a) => shape(germanActivityRules(a)));
		expect(shapes.filter((s) => s?.outside === 'notam').length).toBeGreaterThanOrEqual(60);
		expect(shapes.filter((s) => s?.atOnce).length).toBeGreaterThanOrEqual(20);
		// 88 on 26 November 2026: 12 rows whose remark names the holidays
		// state no status over hours in any other form than a whole stretch
		// (ED-R 16, TRA FRIESLAND 2), and keep the way their activity is
		// known.
		expect(shapes.filter((s) => s?.holidays).length).toBeGreaterThanOrEqual(80);
		// Every remark extending the times by NOTAM is read so.
		for (const a of zones) {
			if (/WILL (?:ALSO )?BE EXTENDED|WIRKSAMKEIT[^.]*AUSGEDEHNT/i.test(a.rmk) && a.rmkWorkHr !== '' && !/(^|; )NOTAM($|;)/.test(a.rmk)) {
				expect([a.id, shape(germanActivityRules(a))?.outside]).toEqual([a.id, 'notam']);
			}
		}
	});

	it('take the holidays off ED-R 32 A MUNSTER A, by NOTAM there', () => {
		// "Mon 0500 (0400) – Fri 1700 (1600)", Christmas on Friday 25 December
		// 2026: the stretch ends at Thursday's midnight, the later of UTC's
		// and Germany's.
		const munster = row('EDR32A');
		const briefed = { atIso: '2026-12-24T08:00:00Z' };
		expect(ask(munster, '2026-12-24T23:30:00Z')).toBe('active published');
		expect(ask(munster, '2026-12-25T00:30:00Z', briefed)).toBe('inactive notam-none');
		expect(ask(munster, '2026-12-25T10:00:00Z', briefed)).toBe('inactive notam-none');
		expect(ask(munster, '2026-12-25T10:00:00Z')).toBe('activable notam-unbriefed');
		// An extension NOTAM over the holiday makes it active.
		const extended = { ...briefed, confirmed: [{ startMs: Date.parse('2026-12-25T00:00:00Z'), endMs: Date.parse('2026-12-25T17:00:00Z'), by: 'notam' as const }] };
		expect(ask(munster, '2026-12-25T10:00:00Z', extended)).toBe('active notam');
		// A weekend: inactive on a briefing holding no extension.
		expect(ask(munster, '2026-11-27T16:30:00Z', { atIso: '2026-11-27T08:00:00Z' })).toBe('active published');
		expect(ask(munster, '2026-11-28T10:00:00Z', { atIso: '2026-11-27T08:00:00Z' })).toBe('inactive notam-none');
	});

	it('open ED-R 54 LEHNIN at the civil midnight after Easter Monday', () => {
		// Summer time since 28 March 2027: Germany's Tuesday starts at 22:00Z.
		const lehnin = row('EDR54');
		const briefed = { atIso: '2027-03-29T06:00:00Z' };
		expect(ask(lehnin, '2027-03-29T10:00:00Z', briefed)).toBe('inactive notam-none');
		expect(ask(lehnin, '2027-03-29T22:30:00Z', briefed)).toBe('active published');
	});

	it('read a TRA and a VPA may be active on a holiday', () => {
		const tra = row('EDR407C');
		expect(ask(tra, '2027-05-17T10:00:00Z')).toBe('activable unread');
		expect(ask(tra, '2027-05-18T10:00:00Z')).toBe('active published');
		// Tuesday 3 October 2028.
		expect(ask(row('EDR4M101'), '2028-10-03T10:00:00Z')).toBe('activable unread');
	});

	it('read an HX area may be active in its hours', () => {
		// ED-D 41 A SYLT A, "Mon – Thu 0700 (0600) – 2300 (2200)".
		expect(ask(row('EDD41A'), '2026-11-30T10:00:00Z')).toBe('activable activable');
	});

	it('read ED-R 43 A from its hours, its status unstated, and leave ED-R 16 unread', () => {
		const eckernfoerde = row('EDR43A');
		expect(eckernfoerde.rmkWorkHr).toBe('');
		expect(ask(eckernfoerde, '2026-11-30T10:00:00Z')).toBe('active published');
		expect(ask(eckernfoerde, '2026-11-28T10:00:00Z', { atIso: '2026-11-27T08:00:00Z' })).toBe('inactive notam-none');
		expect(ask(row('EDR16'), '2026-12-01T10:00:00Z', { atIso: '2026-11-27T08:00:00Z' })).toBe('activable unread');
	});

	it('keep the timetable of a range foreign forces run', () => {
		// ED-R 136 B GRAFENWOEHR B, "Sun 2300 (2200) – Fri 2300 (2200)".
		expect(ask(row('EDR136B'), '2026-12-25T10:00:00Z')).toBe('active published');
	});

	it('leave a zone activated by NOTAM may be active under a briefing', () => {
		// ED-R 161 A LANTA CLOPPENBURG A, its activation known from 1300 (1200)
		// of the day itself, and ED-R 73 B ALTENGRABOW B.
		const briefed = { atIso: '2026-11-23T08:00:00Z' };
		expect(ask(row('EDR161A'), '2026-11-23T20:00:00Z', briefed)).toBe('activable notam-notice');
		expect(ask(row('EDR161A'), '2026-11-23T20:00:00Z')).toBe('activable notam-unbriefed');
		expect(ask(row('EDR73B'), '2026-11-25T10:00:00Z', briefed)).toBe('activable notam-notice');
	});
});
