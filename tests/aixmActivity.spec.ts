/* A UK zone's activity from its activations' AIXM status
 * (data/aixmActivity.ts over the rmkWorkHr internal/aixm5 writes): each
 * line as NATS files it, read against the UK AIP of 29 October 2026, the
 * census over the shipped rows, and the alerts reading it. A German R or D
 * zone reads its DFS status the same way, a period from one weekday to
 * another unbroken as AIP Germany ENR 5.1 prints it, the DFS's remark read
 * beside it (tests/deActivity.spec.ts). */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveActivity, type ActivityRule } from '$lib/data/activity';
import { aixmActivityRules } from '$lib/data/aixmActivity';
import { rowToAirspace, type Airspace } from '$lib/data/airspaces';
import { airspaceVolumes } from '$lib/nav/alertVolumes';
import { datasetSlots } from './helpers/datasetSlots';

const WEEK = { mode: 'firm', summerEarlier: true } as const;

describe('a status line', () => {
	const cases: [string, string, ActivityRule[] | null][] = [
		// ENR 5.1 EGD141 HYTHE RANGES: "Hours: H24".
		['Active, no hours', 'Active', [{ mode: 'firm' }]],
		// ENR 5.1 EGD061 WOODBURY COMMON: "Hours: Activated by NOTAM."
		['by NOTAM', 'Available for activation: Activated by NOTAM.; activity periods to be published by NOTAM', [{ mode: 'notam' }]],
		// ENR 5.5 ALDEBURGH KITE FLYING SITE: "Hours: SR-SS. Activated by NOTAM."
		['by NOTAM in a window', 'Active: Activated by NOTAM.; SR-SS.', [{ mode: 'notam', sunFrom: 'SR', sunTo: 'SS' }]],
		// ENR 5.1 EGD006A FALMOUTH BAY.
		[
			'a timetable, by NOTAM at other times',
			'Active: Mon-Thu 0800-1700 (0700-1600), Fri 0800-1400 (0700-1300); and as activated by NOTAM.; OTHER',
			[
				{ ...WEEK, days: [1, 2, 3, 4], from: '08:00', to: '17:00' },
				{ ...WEEK, days: [5], from: '08:00', to: '14:00' },
				{ mode: 'notam' },
			],
		],
		[
			'a timetable and its NOTAM statement in one clause',
			'Active: Mon-Fri 0700-1900 (0600-1800), other times by NOTAM.; OTHER',
			[{ ...WEEK, days: [1, 2, 3, 4, 5], from: '07:00', to: '19:00' }, { mode: 'notam' }],
		],
		// ENR 5.2 NSGA AREA 6A: "Hours: HJ. Daylight hours."
		['a sun window', 'Active: SR-SS', [{ mode: 'firm', sunFrom: 'SR', sunTo: 'SS' }]],
		// ENR 5.2 AARA AREA 02: an area available for use at any time.
		['permanently available', 'Active: Permanently available.', [{ mode: 'activable' }]],
		['available for activation', 'Available for activation', [{ mode: 'activable' }]],
		['available in a window', 'Available for activation: SS-SR', [{ mode: 'activable', sunFrom: 'SS', sunTo: 'SR' }]],
		// The internal/aixm5 timesheet form.
		['a timesheet', 'Active: MON-FRI 05:00-17:00 (04:00-16:00)', [{ ...WEEK, days: [1, 2, 3, 4, 5], from: '05:00', to: '17:00' }]],
		// A period from one weekday to another, AIP Germany ENR 5.1 ED-R 32 A
		// MUNSTER A "Mon 0500 (0400) – Fri 1700 (1600)": its first day to
		// midnight, the days between whole, its last day from midnight.
		[
			'a period from Monday to Friday',
			'Active: MON 05:00-FRI 17:00 (04:00-16:00)',
			[
				{ ...WEEK, days: [1], from: '05:00', to: '24:00', cutClose: true },
				{ mode: 'firm', days: [2, 3, 4] },
				{ ...WEEK, days: [5], from: '00:00', to: '17:00', cutOpen: true },
			],
		],
		// ED-R 112 A SENNE A, "Sun 2300 (2200) – Fri 2300 (2200)".
		[
			'a period across the week',
			'Active: SUN 23:00-FRI 23:00 (22:00-22:00)',
			[
				{ ...WEEK, days: [7], from: '23:00', to: '24:00', cutClose: true },
				{ mode: 'firm', days: [1, 2, 3, 4] },
				{ ...WEEK, days: [5], from: '00:00', to: '23:00', cutOpen: true },
			],
		],
		// ED-R 22 HAGENOW, "Tue + Wed 0600 (0500) – 0100 (0000) of the next day".
		[
			'one night',
			'Active: TUE 06:00-WED 01:00',
			[
				{ mode: 'firm', days: [2], from: '06:00', to: '24:00', cutClose: true },
				{ mode: 'firm', days: [3], from: '00:00', to: '01:00', cutOpen: true },
			],
		],
		['a period whose summer times are another', 'Active: MON 05:00-FRI 17:00 (04:00-17:00)', [{ mode: 'unread' }]],
		// A close at 00:00 is the midnight that opens the last day.
		['a night closing at midnight', 'Active: TUE 06:00-WED 00:00', [{ mode: 'firm', days: [2], from: '06:00', to: '24:00', cutClose: true }]],
		[
			'a week closing at midnight',
			'Active: MON 05:00-SAT 00:00',
			[
				{ mode: 'firm', days: [1], from: '05:00', to: '24:00', cutClose: true },
				{ mode: 'firm', days: [2, 3, 4, 5] },
			],
		],
		// Read in part: firm widens to unread, by NOTAM holds at all times.
		['ENR 5.1 EGD118 PEMBREY, its start alone an hour earlier', 'Active: Mon-Thu 0900-1600 (0800-1600), Fri 0900-1400 (0800-1300); and as activated by NOTAM.; OTHER', [{ mode: 'unread' }, { mode: 'notam' }]],
		['normally', 'Active: Normally during daylight hours.; OTHER', [{ mode: 'unread' }]],
		[
			'a holiday',
			'Active: Mon-Fri 0830-1700 (0730-1630). Excluding English Public Holidays. TRA may be activated at other times by NOTAM.; OTHER',
			[{ mode: 'unread' }, { mode: 'notam' }],
		],
		['by NOTAM on days read in part', 'Available for activation: Not available Sat/Sun/PH.; Activated by NOTAM.', [{ mode: 'notam' }]],
		['a status the reader cannot vouch for', 'Other: SS-SR.', [{ mode: 'unread' }]],
		['a NOTAM statement alone under Active', 'Active: and as activated by NOTAM.', [{ mode: 'unread' }, { mode: 'notam' }]],
		// EGD129 WESTON-ON-THE-GREEN, UK AIP 29 Oct 2026 ENR 5.1: its window
		// firm, the activations by NOTAM beside it.
		[
			'a window and the activations by NOTAM beside it',
			'Active: Mon-Fri SR-SS and as activated by NOTAM.',
			[{ mode: 'firm', days: [1, 2, 3, 4, 5], sunFrom: 'SR', sunTo: 'SS' }, { mode: 'notam' }],
		],
		// A French hours remark is none of these.
		['no status', 'Activité réelle connue de : SEINE INFO\\\\Actual activity known on SEINE INFO', null],
	];
	for (const [label, text, want] of cases) {
		it(label, () => {
			expect(aixmActivityRules(text)).toEqual(want);
		});
	}
});

describe.each(datasetSlots('uk-airspaces'))('the shipped UK zones ($title)', (slot) => {
	const d = JSON.parse(readFileSync(slot.path, 'utf8')) as { rows: unknown[][] };
	const rows = d.rows.map((r) => rowToAirspace(r, 'uk')).filter((a): a is Airspace => a !== null && a.category === 'restricted');
	const stated = rows.filter((a) => a.rmkWorkHr !== '');

	it('read every status line, firm at all times only where the line says Active alone', () => {
		expect(stated.length).toBeGreaterThan(400);
		for (const a of stated) {
			const rules = aixmActivityRules(a.rmkWorkHr);
			expect(rules, a.id).not.toBeNull();
			const always = rules!.some((r) => r.mode === 'firm' && !r.from && !r.sunFrom && !r.days);
			expect(always ? a.rmkWorkHr.split('\n').includes('Active') : true, `${a.id}: ${a.rmkWorkHr}`).toBe(true);
		}
	});

	it('reach the alerts, the other publishers keeping their way', () => {
		const egd061 = rows.find((a) => a.id === 'EGD061')!;
		const hythe = rows.find((a) => a.id === 'EGD141')!;
		const [v061] = airspaceVolumes([egd061]);
		const [v141] = airspaceVolumes([hythe]);
		expect(v061.activity.rules).toEqual([{ mode: 'notam' }]);
		expect(v141.activity.rules).toEqual([{ mode: 'firm' }]);
		// A UK row with no status line keeps the way its activity is known.
		const bare = rows.find((a) => a.rmkWorkHr === '' && a.type === 'D');
		if (bare) {
			expect(airspaceVolumes([bare])[0]?.activity.rules).toEqual([{ mode: 'unread' }]);
		}
	});
});

describe.each(datasetSlots('de-airspaces'))('the shipped German zones ($title)', (slot) => {
	const d = JSON.parse(readFileSync(slot.path, 'utf8')) as { rows: unknown[][] };
	const rows = d.rows.map((r) => rowToAirspace(r, 'de')).filter((a): a is Airspace => a !== null);
	const stateAt = (a: Airspace, iso: string) => {
		const [v] = airspaceVolumes([a]);
		const t = Date.parse(iso);
		return resolveActivity({ ...v.activity, briefed: false }, t, t).state;
	};

	it('read an R or D zone active in its timetable and, with no briefing, may be active outside it', () => {
		// ED-R 32 A MUNSTER A, AIP Germany ENR 5.1 "Mon 0500 (0400) – Fri 1700
		// (1600)": one period, its nights included.
		const munster = rows.find((a) => a.id === 'EDR32A')!;
		expect(munster.rmkWorkHr).toBe('Active: MON 05:00-FRI 17:00 (04:00-16:00)');
		expect(stateAt(munster, '2026-11-23T10:00:00Z')).toBe('active');
		expect(stateAt(munster, '2026-11-23T20:00:00Z')).toBe('active');
		expect(stateAt(munster, '2026-11-25T03:00:00Z')).toBe('active');
		expect(stateAt(munster, '2026-11-27T16:30:00Z')).toBe('active');
		expect(stateAt(munster, '2026-11-27T17:30:00Z')).toBe('activable');
		expect(stateAt(munster, '2026-11-21T10:00:00Z')).toBe('activable');
		expect(stateAt(munster, '2026-11-23T04:30:00Z')).toBe('activable');
		// An hour earlier in summer, its days' midnights where they are.
		expect(stateAt(munster, '2026-07-06T04:30:00Z')).toBe('active');
		expect(stateAt(munster, '2026-07-10T16:30:00Z')).toBe('activable');
		// One run from its opening to its close.
		const [v] = airspaceVolumes([munster]);
		const t = Date.parse('2026-11-25T03:00:00Z');
		const period = resolveActivity({ ...v.activity, briefed: false }, t, t).period;
		expect(period && [new Date(period.startMs).toISOString(), new Date(period.endMs).toISOString()]).toEqual([
			'2026-11-23T05:00:00.000Z',
			'2026-11-27T17:00:00.000Z',
		]);
		// ED-R 112 A SENNE A, "Sun 2300 (2200) – Fri 2300 (2200)", across the
		// week's end.
		const senne = rows.find((a) => a.id === 'EDR112A')!;
		expect(['2026-11-22T22:30:00Z', '2026-11-22T23:30:00Z', '2026-11-27T22:30:00Z', '2026-11-27T23:30:00Z'].map((iso) => stateAt(senne, iso))).toEqual([
			'activable',
			'active',
			'active',
			'activable',
		]);
		// ED-R 22 HAGENOW, "Tue + Wed 0600 (0500) – 0100 (0000) of the next
		// day": active past Tuesday's midnight.
		const hagenow = rows.find((a) => a.id === 'EDR22')!;
		expect(stateAt(hagenow, '2026-11-25T00:30:00Z')).toBe('active');
		const zones = rows.filter((a) => (a.type === 'R' || a.type === 'D') && a.rmkWorkHr !== '');
		expect(zones.length).toBeGreaterThan(150);
		for (const a of zones) {
			for (const iso of ['2026-11-21T03:00:00Z', '2026-11-23T10:00:00Z', '2026-11-25T22:00:00Z']) {
				expect([a.id, stateAt(a, iso)]).not.toEqual([a.id, 'inactive']);
			}
		}
	});

	it('leave the other German rows to the way their activity is known', () => {
		const alert = rows.find((a) => a.type === 'A' && a.category === 'restricted' && a.rmkWorkHr !== '')!;
		const rules = airspaceVolumes([alert])[0]?.activity.rules ?? [];
		expect(rules.some((r) => r.days !== undefined || r.from !== undefined || r.sunFrom !== undefined)).toBe(false);
	});
});
