/* A zone's activity: the rules' periods and the one reading of them
 * (data/activity.ts). The ladder is one table, each rung's case beside the
 * rungs above it that must not catch it. The periods are pinned on both
 * paths, a dated rule read whole and a dateless one walked over the days of
 * the question, and over the shipped supplements the reading answers as the
 * eager windows it replaces did, period for period. */

import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
	nextChange,
	nextDatedStart,
	nextRaise,
	nextRuleStart,
	resolveActivity,
	rulePeriods,
	type ActivePeriod,
	type ActivityInput,
	type ActivityMode,
	type ActivityRule,
	type ConfirmedPeriod,
	type NotedState,
} from '$lib/data/activity';
import {
	activationHolds,
	hasDayRule,
	hasSunEnd,
	loadSupAip,
	supZoneSun,
	sunWindow,
	validityEmpty,
	zoneSchedule,
	SUPAIP_URL,
	type SupAip,
	type SupAipActivation,
	type SupAipStanding,
} from '$lib/data/supaip';
import { supaipVolumes } from '$lib/nav/alertVolumes';
import { parseItemD, type SunLookup } from '$lib/notam/schedule';
import { fromNotamLimit } from '$lib/vertical/limits';

const H = 3_600_000;
const DAY = 24 * H;
const T = Date.UTC(2026, 10, 23, 10, 0); // Monday 23 November 2026, 10:00Z

function input(over: Partial<ActivityInput>): ActivityInput {
	return { rules: [], briefed: false, ...over };
}

describe('resolveActivity: the ladder', () => {
	const at = (startH: number, endH: number): ConfirmedPeriod => ({
		startMs: T + startH * H,
		endMs: T + endH * H,
		by: 'notam',
	});
	const today = '2026-11-23';
	const noted = (state: NotedState['state'], fromH: number, toH: number): NotedState => ({
		state,
		notedAtMs: T + fromH * H,
		untilMs: T + toH * H,
	});
	const cases: [string, Partial<ActivityInput>, string, string][] = [
		['a firm rule holding at all times', { rules: [{ mode: 'firm' }] }, 'active', 'permanent'],
		// The permanent rung answers before a NOTAM: the zone holds anyway.
		['a permanent zone a NOTAM activates', { rules: [{ mode: 'firm' }], confirmed: [at(-1, 1)] }, 'active', 'permanent'],
		['an activation NOTAM over the range', { rules: [{ mode: 'notam' }], confirmed: [at(-1, 1)] }, 'active', 'notam'],
		// A NOTAM's D) item: in force in its windows alone, whole where unread.
		[
			'an activation NOTAM in a window of its D)',
			{ rules: [{ mode: 'notam' }], confirmed: [{ ...at(-48, 48), schedule: parseItemD('MON 0900-1100') }] },
			'active',
			'notam',
		],
		[
			'an activation NOTAM between the windows of its D)',
			{ rules: [{ mode: 'notam' }], confirmed: [{ ...at(-48, 48), schedule: parseItemD('TUE-FRI H24') }], briefed: true },
			'inactive',
			'notam-none',
		],
		[
			'an activation NOTAM whose D) is unread',
			{ rules: [{ mode: 'notam' }], confirmed: [{ ...at(-48, 48), schedule: null }], briefed: true },
			'active',
			'notam-unread',
		],
		[
			'an activation NOTAM whose D) needs a sun it lacks',
			{ rules: [{ mode: 'notam' }], confirmed: [{ ...at(-48, 48), schedule: parseItemD('SR-SS') }], briefed: true },
			'active',
			'notam-unread',
		],
		[
			'the RTBA programme over the range',
			{ rules: [{ mode: 'notam' }], rtba: true, confirmed: [{ ...at(-1, 1), by: 'rtba' }] },
			'active',
			'rtba',
		],
		['a firm period', { rules: [{ mode: 'firm', date: today, from: '09:00', to: '11:00' }] }, 'active', 'published'],
		// A firm period beats an activable one beside it.
		[
			'a firm period beside an activable one',
			{
				rules: [
					{ mode: 'activable', date: today },
					{ mode: 'firm', date: today, from: '09:00', to: '11:00' },
				],
			},
			'active',
			'published',
		],
		['an activable period', { rules: [{ mode: 'activable', date: today }] }, 'activable', 'activable'],
		['an unread period', { rules: [{ mode: 'unread' }] }, 'activable', 'unread'],
		['activation by NOTAM, the briefing silent', { rules: [{ mode: 'notam' }] }, 'activable', 'notam-unbriefed'],
		['activation by NOTAM, briefed', { rules: [{ mode: 'notam' }], briefed: true }, 'inactive', 'notam-none'],
		['the RTBA before its release', { rules: [{ mode: 'notam' }], rtba: true }, 'activable', 'rtba-unbriefed'],
		['the RTBA briefed', { rules: [{ mode: 'notam' }], rtba: true, briefed: true }, 'inactive', 'rtba-none'],
		// A notice bounds the silence: an activation published since the
		// briefing holds no earlier than its time plus the notice.
		[
			'activation by NOTAM at 30 minutes\' notice, briefed an hour ago',
			{ rules: [{ mode: 'notam', noticeMin: 30 }], briefed: true, briefedAtMs: T - H },
			'activable',
			'notam-notice',
		],
		[
			'the same, briefed ten minutes ago',
			{ rules: [{ mode: 'notam', noticeMin: 30 }], briefed: true, briefedAtMs: T - 10 * 60_000 },
			'inactive',
			'notam-none',
		],
		[
			'the notice running out inside the range',
			{ rules: [{ mode: 'notam', noticeMin: 30 }], briefed: true, briefedAtMs: T - 27 * 60_000 },
			'activable',
			'notam-notice',
		],
		[
			'activation by NOTAM at 48 hours\' notice, briefed a day ago',
			{ rules: [{ mode: 'notam', noticeMin: 2880 }], briefed: true, briefedAtMs: T - DAY },
			'inactive',
			'notam-none',
		],
		[
			'activation by NOTAM stating no notice, briefed a day ago',
			{ rules: [{ mode: 'notam' }], briefed: true, briefedAtMs: T - DAY },
			'inactive',
			'notam-none',
		],
		[
			'a notice the briefing\'s silence never reached',
			{ rules: [{ mode: 'notam', noticeMin: 30 }], briefedAtMs: T - H },
			'activable',
			'notam-unbriefed',
		],
		// A NOTAM over another range confirms nothing over this one.
		['a NOTAM over another range', { rules: [{ mode: 'notam' }], confirmed: [at(2, 3)], briefed: true }, 'inactive', 'notam-none'],
		['a firm period over another day', { rules: [{ mode: 'firm', date: '2026-11-24' }] }, 'inactive', 'outside'],
		['no rule at all', { rules: [] }, 'inactive', 'outside'],
		// A NOTAM changing the zone lifts an inactive answer, never an active one.
		['a briefed by-NOTAM zone a NOTAM changes', { rules: [{ mode: 'notam' }], briefed: true, amended: true }, 'activable', 'amended'],
		['outside its periods, a NOTAM changing it', { rules: [{ mode: 'firm', date: '2026-11-24' }], amended: true }, 'activable', 'amended'],
		['a firm period a NOTAM changes', { rules: [{ mode: 'firm', date: today, from: '09:00', to: '11:00' }], amended: true }, 'active', 'published'],
		// The pilot's note settles a zone that may be active over a range it
		// covers whole, and nothing firm.
		['a zone the unit says is inactive', { rules: [{ mode: 'activable' }], note: noted('inactive', -1, 1) }, 'inactive', 'noted'],
		['a zone the unit says is active', { rules: [{ mode: 'activable' }], note: noted('active', -1, 1) }, 'active', 'noted'],
		['a zone the briefing leaves open, noted', { rules: [{ mode: 'notam' }], note: noted('inactive', -1, 1) }, 'inactive', 'noted'],
		['a zone a NOTAM changes, noted', { rules: [{ mode: 'notam' }], briefed: true, amended: true, note: noted('inactive', -1, 1) }, 'inactive', 'noted'],
		['a note taken after the range begins', { rules: [{ mode: 'activable' }], note: noted('inactive', 0.5, 2) }, 'activable', 'activable'],
		['a note ending inside the range', { rules: [{ mode: 'activable' }], note: { state: 'inactive', notedAtMs: T - H, untilMs: T + 60_000 } }, 'activable', 'activable'],
		['a firm period noted inactive', { rules: [{ mode: 'firm', date: today, from: '09:00', to: '11:00' }], note: noted('inactive', -1, 1) }, 'active', 'published'],
		['outside its periods, noted active', { rules: [{ mode: 'firm', date: '2026-11-24' }], note: noted('active', -1, 1) }, 'inactive', 'outside'],
	];
	it.each(cases)('%s', (_, over, state, reason) => {
		const a = resolveActivity(input(over), T, T + 5 * 60_000);
		expect([a.state, a.reason]).toEqual([state, reason]);
	});

	it('names the period behind the answer', () => {
		const a = resolveActivity(input({ rules: [{ mode: 'activable', date: '2026-11-23', from: '09:00', to: '11:00' }] }), T, T);
		expect(a.period).toEqual({ startMs: T - H, endMs: T + H });
		expect(resolveActivity(input({ rules: [{ mode: 'firm' }] }), T, T).period).toBeNull();
		// A note's period is its own, from its time to its end.
		const n = resolveActivity(input({ rules: [{ mode: 'activable' }], note: noted('inactive', -1, 2) }), T, T);
		expect(n.period).toEqual({ startMs: T - H, endMs: T + 2 * H });
	});

	it('names a NOTAM\'s window of its D) as its period, and its validity where the D) is unread', () => {
		const confirmed = (schedule: ConfirmedPeriod['schedule']) =>
			input({ confirmed: [{ ...at(-48, 48), schedule }] });
		expect(resolveActivity(confirmed(parseItemD('MON 0900-1100')), T, T).period).toEqual({ startMs: T - H, endMs: T + H });
		expect(resolveActivity(confirmed(null), T, T).period).toEqual({ startMs: T - 48 * H, endMs: T + 48 * H });
		// The sun the period carries sets an SR/SS window.
		const sun: SunLookup = () => ({ sunriseMin: 7 * 60, sunsetMin: 16 * 60 });
		const a = resolveActivity(input({ confirmed: [{ ...at(-48, 48), schedule: parseItemD('SR-SS'), sun }] }), T, T);
		expect([a.reason, a.period]).toEqual(['notam', { startMs: T - 3 * H, endMs: T + 6 * H }]);
	});
});

describe('a window the sun and the clock bound, its hours printed in winter UTC', () => {
	// A summer Monday, the sun rising at 04:00Z and setting at 19:00Z.
	const D = Date.UTC(2026, 5, 15);
	const sun: SunLookup = () => ({ sunriseMin: 4 * 60, sunsetMin: 19 * 60 });
	const around = (r: ActivityRule, atMs: number) =>
		rulePeriods(r, atMs, atMs, sun).find((p) => p.startMs <= atMs && p.endMs >= atMs);

	it('moves its clock bounds an hour earlier in summer, the sun\'s staying', () => {
		// The RTBA's "SS+30 - 2400 ... SUM : -1HR": sunset plus 30 min to 23:00Z.
		expect(around({ mode: 'notam', sunFrom: 'SS+30', to: '24:00', summerEarlier: true }, D + 20 * H)).toEqual({
			startMs: D + 19.5 * H,
			endMs: D + 23 * H,
		});
		// Its morning half, "0000 - SR-30", opens at 23:00Z the day before, so
		// the night holds whole.
		expect(around({ mode: 'notam', from: '00:00', sunTo: 'SR-30', summerEarlier: true }, D)).toEqual({
			startMs: D - H,
			endMs: D + 3.5 * H,
		});
		// A clock opening before a sun close, "0800 - SS".
		expect(around({ mode: 'activable', from: '08:00', sunTo: 'SS', summerEarlier: true }, D + 12 * H)).toEqual({
			startMs: D + 7 * H,
			endMs: D + 19 * H,
		});
	});

	it('keeps them as printed in winter', () => {
		const W = Date.UTC(2026, 0, 12);
		expect(around({ mode: 'notam', sunFrom: 'SS+30', to: '24:00', summerEarlier: true }, W + 20 * H)).toEqual({
			startMs: W + 19.5 * H,
			endMs: W + 24 * H,
		});
	});
});

describe('a window printed in winter UTC across a switch night', () => {
	// The clocks go back on Sunday 25 October 2026 at 01:00Z and forward on
	// Sunday 29 March 2026 at 01:00Z.
	const sun: SunLookup = () => ({ sunriseMin: 6 * 60, sunsetMin: 16 * 60 + 30 });
	const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16);
	const periods = (r: ActivityRule, fromMs: number, toMs: number) =>
		rulePeriods(r, fromMs, toMs, sun).map((p) => `${iso(p.startMs)}..${iso(p.endMs)}`);

	it('moves each clock end by the summer time at that end', () => {
		// "SAT 2000-0300", local 21:00 to 04:00: in October from 19:00Z to
		// 03:00Z, local 04:00 once the clocks are back.
		const night: ActivityRule = { mode: 'firm', days: [6], from: '20:00', to: '03:00', summerEarlier: true };
		expect(periods(night, Date.UTC(2026, 9, 24, 12), Date.UTC(2026, 9, 25, 12))).toEqual(['2026-10-24T19:00..2026-10-25T03:00']);
		// In March from 20:00Z to 02:00Z, local 04:00 once they are forward.
		expect(periods(night, Date.UTC(2026, 2, 28, 12), Date.UTC(2026, 2, 29, 12))).toEqual(['2026-03-28T20:00..2026-03-29T02:00']);
		// LF-R 137 A's "0700 to 0100", local 08:00 to 02:00: local 02:00 comes
		// twice that October night, and the window holds to the later.
		const slot: ActivityRule = { mode: 'notam', from: '07:00', to: '01:00', summerEarlier: true };
		expect(periods(slot, Date.UTC(2026, 9, 24, 12), Date.UTC(2026, 9, 24, 12))).toEqual(['2026-10-24T06:00..2026-10-25T01:00']);
	});

	it('holds a night split at midnight whole on the sun path', () => {
		// "SAT : SS+30-2359 # SUN : 0000-SR-30": the Sunday half opens at
		// 23:00Z, local 01:00 before the clocks go back, where the Saturday
		// half closes.
		const z = input({
			rules: [
				{ mode: 'notam', days: [6], sunFrom: 'SS+30', to: '23:59', summerEarlier: true },
				{ mode: 'notam', days: [7], from: '00:00', sunTo: 'SR-30', summerEarlier: true },
			],
			sun,
		});
		const t = Date.UTC(2026, 9, 24, 23, 30);
		expect(resolveActivity(z, t, t)).toEqual({
			state: 'activable',
			reason: 'notam-unbriefed',
			period: { startMs: Date.UTC(2026, 9, 24, 17), endMs: Date.UTC(2026, 9, 25, 5, 30) },
		});
	});
});

describe("an activation NOTAM's levels", () => {
	it('ride the answer it gives, and only that one', () => {
		const levels = { lower: fromNotamLimit('SFC'), upper: fromNotamLimit('FL235') };
		const notam: ConfirmedPeriod = { startMs: T - H, endMs: T + H, by: 'notam', levels };
		expect(resolveActivity(input({ rules: [{ mode: 'notam' }], confirmed: [notam] }), T, T)).toMatchObject({ reason: 'notam', levels });
		const bare: ConfirmedPeriod = { startMs: T - H, endMs: T + H, by: 'notam' };
		expect(resolveActivity(input({ rules: [{ mode: 'notam' }], confirmed: [bare] }), T, T)).not.toHaveProperty('levels');
		expect(resolveActivity(input({ rules: [{ mode: 'activable' }] }), T, T)).not.toHaveProperty('levels');
	});
});

describe('nextChange', () => {
	const today = '2026-11-23';
	const firm = input({ rules: [{ mode: 'firm', date: today, from: '11:00', to: '13:00' }] });

	it('gives the start of the next period, and the end of the one in force', () => {
		const n = nextChange(firm, T, T + DAY);
		expect([n?.atMs, n?.answer.state, n?.answer.reason]).toEqual([T + H, 'active', 'published']);
		// In the period, its end: the state changes the millisecond after.
		const m = nextChange(firm, T + 2 * H, T + DAY);
		expect([m?.atMs, m?.answer.state]).toEqual([T + 3 * H + 1, 'inactive']);
	});

	it('gives the end of a briefing\'s silence at its notice', () => {
		const z = input({ rules: [{ mode: 'notam', noticeMin: 30 }], briefed: true, briefedAtMs: T - 10 * 60_000 });
		const n = nextChange(z, T, T + DAY);
		expect([n?.atMs, n?.answer.reason]).toEqual([T + 20 * 60_000, 'notam-notice']);
	});

	it('gives the next window of a NOTAM\'s D) item', () => {
		const z = input({
			rules: [{ mode: 'notam' }],
			briefed: true,
			confirmed: [{ startMs: T - DAY, endMs: T + 2 * DAY, by: 'notam', schedule: parseItemD('1400-1600') }],
		});
		const n = nextChange(z, T, T + DAY);
		expect([n?.atMs, n?.answer.state, n?.answer.reason]).toEqual([T + 4 * H, 'active', 'notam']);
	});

	it('reads the days of a D) item meeting at midnight as one stretch', () => {
		// R3338/26, "22 1300-2359, 23-25 0000-2359, 26 0000-1300".
		const z = input({
			rules: [{ mode: 'notam' }],
			briefed: true,
			confirmed: [
				{
					startMs: T - DAY,
					endMs: T + 4 * DAY,
					by: 'notam',
					schedule: parseItemD('22 1300-2359, 23-25 0000-2359, 26 0000-1300'),
				},
			],
		});
		const n = nextChange(z, T, T + 7 * DAY);
		expect([n?.atMs, n?.answer.state]).toEqual([Date.UTC(2026, 10, 26, 13) + 1, 'inactive']);
		// The period it reports is the whole stretch.
		expect(resolveActivity(z, T, T).period).toEqual({
			startMs: Date.UTC(2026, 10, 22, 13),
			endMs: Date.UTC(2026, 10, 26, 13),
		});
	});

	it('keeps a weekly stretch whole across its midnights in summer', () => {
		// "du LUN 0500 au VEN 1100 (SUM-1HR)" as cmd/supaip writes it: Monday
		// to midnight, Tuesday to Thursday whole, Friday from midnight, the
		// midnights its cuts.
		const z = input({
			rules: [
				{ mode: 'firm', from: '05:00', to: '24:00', days: [1], summerEarlier: true, cutClose: true },
				{ mode: 'firm', days: [2, 3, 4], summerEarlier: true },
				{ mode: 'firm', from: '00:00', to: '11:00', days: [5], summerEarlier: true, cutOpen: true },
			],
		});
		const at = (ms: number) => resolveActivity(z, ms, ms).state;
		// Monday 8 June 2026: from 04:00Z, through 23:30Z, to Friday 10:00Z.
		expect(at(Date.UTC(2026, 5, 8, 3, 30))).toBe('inactive');
		expect(at(Date.UTC(2026, 5, 8, 4, 30))).toBe('active');
		expect(at(Date.UTC(2026, 5, 8, 23, 30))).toBe('active');
		expect(at(Date.UTC(2026, 5, 12, 9, 30))).toBe('active');
		expect(at(Date.UTC(2026, 5, 12, 10, 30))).toBe('inactive');
	});

	it('reports a weekly stretch printed day by day as one period', () => {
		// The same rules: on Monday 8 June and on Wednesday the period runs
		// from Monday 04:00Z to Friday 10:00Z, where its state changes.
		const z = input({
			rules: [
				{ mode: 'firm', from: '05:00', to: '24:00', days: [1], summerEarlier: true, cutClose: true },
				{ mode: 'firm', days: [2, 3, 4], summerEarlier: true },
				{ mode: 'firm', from: '00:00', to: '11:00', days: [5], summerEarlier: true, cutOpen: true },
			],
		});
		const week = { startMs: Date.UTC(2026, 5, 8, 4), endMs: Date.UTC(2026, 5, 12, 10) };
		const mon = Date.UTC(2026, 5, 8, 12);
		expect(resolveActivity(z, mon, mon).period).toEqual(week);
		expect(resolveActivity(z, Date.UTC(2026, 5, 10, 12), Date.UTC(2026, 5, 10, 12)).period).toEqual(week);
		expect(nextChange(z, mon, mon + 7 * DAY)?.atMs).toBe(week.endMs + 1);
		// A rule's own days meeting at midnight are one period too.
		const own = input({ rules: [{ mode: 'activable', from: '00:00', to: '24:00', days: [1, 2, 3] }] });
		expect(resolveActivity(own, mon, mon).period).toEqual({ startMs: Date.UTC(2026, 5, 8), endMs: Date.UTC(2026, 5, 11) });
	});

	it('reads a window closing at 2359 and one opening at 0000 as one stretch', () => {
		// "1500-2359" then "0000-0700": no minute's hole before midnight.
		const z = input({
			rules: [
				{ mode: 'firm', from: '15:00', to: '23:59' },
				{ mode: 'firm', from: '00:00', to: '07:00' },
			],
		});
		const n = nextChange(z, T + 6 * H, T + 2 * DAY);
		expect([n?.atMs, n?.answer.state]).toEqual([Date.UTC(2026, 10, 24, 7) + 1, 'inactive']);
		expect(resolveActivity(z, Date.UTC(2026, 10, 23, 23, 59, 30), Date.UTC(2026, 10, 23, 23, 59, 30)).state).toBe('active');
		// The RTBA's "SS+30-2359" closes at midnight too.
		const sun = () => ({ sunriseMin: 7 * 60, sunsetMin: 16 * 60 });
		const day = Date.UTC(2026, 10, 24);
		expect(sunWindow({ sunFrom: 'SS+30', to: '23:59' }, day, sun)).toEqual([day + 16.5 * H, day + DAY]);
	});

	it('reads the briefing and the amendments as they stand at each change', () => {
		// A zone activated by NOTAM, inactive on a briefing whose period ends
		// in two hours: may be active from then on.
		const silent = input({ rules: [{ mode: 'notam' }], briefed: true, briefedUntilMs: T + 2 * H });
		expect(resolveActivity(silent, T, T).reason).toBe('notam-none');
		const n = nextChange(silent, T, T + DAY);
		expect([n?.atMs, n?.answer.state, n?.answer.reason]).toEqual([T + 2 * H + 1, 'activable', 'notam-unbriefed']);
		// A zone outside its period, a NOTAM changing it from an hour on.
		const changed = input({
			rules: [{ mode: 'firm', from: '20:00', to: '21:00' }],
			amended: false,
			amendedWindows: [{ startMs: T + H, endMs: T + 3 * H }],
		});
		const m = nextChange(changed, T, T + DAY);
		expect([m?.atMs, m?.answer.state, m?.answer.reason]).toEqual([T + H, 'activable', 'amended']);
	});

	it('gives the end of the pilot\'s note', () => {
		const z = input({ rules: [{ mode: 'activable' }], note: { state: 'inactive', notedAtMs: T - H, untilMs: T + H } });
		const n = nextChange(z, T, T + DAY);
		expect([n?.atMs, n?.answer.state, n?.answer.reason]).toEqual([T + H + 1, 'activable', 'activable']);
	});

	it('gives the first change raising a state past the ones lowering it', () => {
		// May be active 10:00 to 11:00, a NOTAM from 11:30 to 12:00, crossed
		// from 10:15 to 10:45: the raise is the NOTAM's, at 11:30.
		const d = Date.UTC(2026, 10, 23);
		const z = input({
			rules: [{ mode: 'activable', from: '10:00', to: '11:00' }],
			confirmed: [{ startMs: d + 11.5 * H, endMs: d + 12 * H, by: 'notam' }],
		});
		const crossing = resolveActivity(z, d + 10.25 * H, d + 10.75 * H).state;
		expect(crossing).toBe('activable');
		expect(nextChange(z, d + 10.75 * H, d + DAY)?.answer.state).toBe('inactive');
		const up = nextRaise(z, crossing, d + 10.75 * H, d + DAY);
		expect([up?.atMs, up?.answer.state, up?.answer.reason]).toEqual([d + 11.5 * H, 'active', 'notam']);
		expect(nextRaise(z, 'active', d + 10.75 * H, d + DAY)).toBeNull();
	});

	it('is null for a zone whose state holds through', () => {
		expect(nextChange(input({ rules: [{ mode: 'firm' }] }), T, T + DAY)).toBeNull();
		expect(nextChange(firm, T + 4 * H, T + 5 * H)).toBeNull();
	});
});

describe('nextDatedStart', () => {
	// Weekdays 0800-1700 from Monday 30 November to Friday 11 December.
	const range: ActivityRule = { mode: 'firm', date: '2026-11-30', dateTo: '2026-12-11', days: [1, 2, 3, 4, 5], from: '08:00', to: '17:00' };
	const wed = Date.UTC(2026, 10, 25, 12);
	const tue = Date.UTC(2026, 11, 1, 18);

	it('takes the opening of a firm dated rule, never a window after it', () => {
		expect(nextDatedStart({ rules: [range] }, wed, wed + 10 * DAY)).toBe(Date.UTC(2026, 10, 30, 8));
		// Its Wednesday comes round again: the rule's next start, no dated one.
		expect(nextRuleStart({ rules: [range] }, tue, tue + 10 * DAY)).toBe(Date.UTC(2026, 11, 2, 8));
		expect(nextDatedStart({ rules: [range] }, tue, tue + 10 * DAY)).toBeNull();
		// Beyond the question's end.
		expect(nextDatedStart({ rules: [range] }, wed, wed + 2 * DAY)).toBeNull();
	});

	it('takes the start of a validity printing no hours', () => {
		const validity: ActivityRule = { mode: 'firm', startMs: Date.UTC(2026, 11, 3), endMs: Date.UTC(2026, 11, 17) };
		expect(nextDatedStart({ rules: [validity] }, wed, wed + 10 * DAY)).toBe(Date.UTC(2026, 11, 3));
	});

	it('leaves out a standing rule, a period that may be active, one by NOTAM and a timetable', () => {
		const rules: ActivityRule[] = [
			{ ...range, standing: true },
			{ ...range, mode: 'activable' },
			{ ...range, mode: 'notam' },
			{ ...range, mode: 'unread' },
			{ mode: 'firm', days: [1, 2, 3, 4, 5], from: '08:00', to: '17:00' },
		];
		for (const r of rules) {
			expect(nextDatedStart({ rules: [r] }, wed, wed + 10 * DAY)).toBeNull();
		}
	});
});

describe('rulePeriods', () => {
	it('holds a rule with a NOTAM\'s D) in its windows between its bounds, whole where unread', () => {
		const week = { startMs: T - DAY, endMs: T + 6 * DAY };
		const r: ActivityRule = { mode: 'firm', ...week, schedule: parseItemD('MON-FRI 0800-1700') };
		const days = rulePeriods(r, -Infinity, Infinity).map((p) => new Date(p.startMs).toISOString().slice(0, 16));
		expect(days).toEqual(['2026-11-23T08:00', '2026-11-24T08:00', '2026-11-25T08:00', '2026-11-26T08:00', '2026-11-27T08:00']);
		expect(rulePeriods({ ...r, schedule: null }, T, T)).toEqual([week]);
		// A D) without bounds holds in its windows, never at all times.
		const perm: ActivityRule = { mode: 'firm', schedule: parseItemD('SAT 0800-1700') };
		expect(resolveActivity(input({ rules: [perm] }), T, T)).toEqual({ state: 'inactive', reason: 'outside', period: null });
	});

	it('gives each D) stretch once, the next one after it', () => {
		// "MON-FRI H24" for a month, asked on Wednesday 25 November at noon:
		// this week's stretch, then next week's, from Monday 30 at 00:00Z.
		const r: ActivityRule = {
			mode: 'activable',
			startMs: Date.UTC(2026, 10, 16),
			endMs: Date.UTC(2026, 11, 14),
			schedule: parseItemD('MON-FRI H24'),
		};
		const wed = Date.UTC(2026, 10, 25, 12);
		const iso = (ms: number) => new Date(ms).toISOString().slice(0, 16);
		expect(rulePeriods(r, wed, wed + 10 * DAY, undefined, 2).map((p) => [iso(p.startMs), iso(p.endMs + 1)])).toEqual([
			['2026-11-23T00:00', '2026-11-28T00:00'],
			['2026-11-30T00:00', '2026-12-05T00:00'],
		]);
		expect(nextRuleStart({ rules: [r] }, wed, wed + 10 * DAY)).toBe(Date.UTC(2026, 10, 30));
	});

	it('walks a dateless weekly rule over the days asked about', () => {
		// "MON-FRI 0830-1100": Monday 23 November to Saturday 28, then the
		// next Monday, three weeks on.
		const r: ActivityRule = { mode: 'notam', days: [1, 2, 3, 4, 5], from: '08:30', to: '11:00' };
		const p = rulePeriods(r, T, T + 5 * DAY);
		expect(p.map((x) => new Date(x.startMs).toISOString())).toEqual([
			'2026-11-23T08:30:00.000Z',
			'2026-11-24T08:30:00.000Z',
			'2026-11-25T08:30:00.000Z',
			'2026-11-26T08:30:00.000Z',
			'2026-11-27T08:30:00.000Z',
		]);
		expect(rulePeriods(r, Date.UTC(2026, 11, 12), Date.UTC(2026, 11, 15), undefined, 1)).toEqual([
			{ startMs: Date.UTC(2026, 11, 14, 8, 30), endMs: Date.UTC(2026, 11, 14, 11, 0) },
		]);
	});

	it('finds a run of held days from its first day to its last', () => {
		// Weekdays H24, asked about on a Wednesday: the run is Monday to
		// Friday whole.
		const r: ActivityRule = { mode: 'firm', days: [1, 2, 3, 4, 5] };
		expect(rulePeriods(r, T + 2 * DAY, T + 2 * DAY)).toEqual([
			{ startMs: Date.UTC(2026, 10, 23), endMs: Date.UTC(2026, 10, 28) },
		]);
		expect(rulePeriods(r, Date.UTC(2026, 10, 28, 12), Date.UTC(2026, 10, 29, 12))).toEqual([]);
	});

	it('cuts its periods at its own bounds, never at the range asked about', () => {
		// The night from 22:00 to 06:00, its source holding from 23:00 to 04:00.
		const r: ActivityRule = { mode: 'firm', from: '22:00', to: '06:00', startMs: T + 13 * H, endMs: T + 18 * H };
		expect(rulePeriods(r, T + 14 * H, T + 14 * H)).toEqual([{ startMs: T + 13 * H, endMs: T + 18 * H }]);
		expect(rulePeriods({ mode: 'firm', startMs: T, endMs: T + H }, T - DAY, T + DAY)).toEqual([
			{ startMs: T, endMs: T + H },
		]);
		expect(rulePeriods({ mode: 'firm', startMs: T, endMs: T + H }, T + 2 * H, T + 3 * H)).toEqual([]);
	});

	it('keeps a dated rule within its days', () => {
		const r: ActivityRule = { mode: 'firm', date: '2026-11-23', dateTo: '2026-11-24', from: '08:00', to: '09:00' };
		expect(rulePeriods(r, -Infinity, Infinity)).toHaveLength(2);
		expect(rulePeriods(r, Date.UTC(2026, 10, 25), Infinity)).toEqual([]);
	});

	it('stops a dateless walk at its last day', () => {
		const r: ActivityRule = { mode: 'notam', dateTo: '2026-11-24', from: '08:00', to: '09:00' };
		expect(rulePeriods(r, T, T + 7 * DAY).map((x) => x.startMs)).toEqual([
			Date.UTC(2026, 10, 24, 8, 0),
		]);
	});
});

/** European summer time, from the last Sunday of March to the last Sunday
 *  of October at 01:00Z, written apart from route/airspaceHours.ts. */
function summer(ms: number): boolean {
	const y = new Date(ms).getUTCFullYear();
	const lastSunday = (month: number) => {
		const d = new Date(Date.UTC(y, month + 1, 0, 1));
		return d.getTime() - d.getUTCDay() * DAY;
	};
	return ms >= lastSunday(2) && ms < lastSunday(9);
}

/** Each region's civil time as tzdata names it, the one with the widest
 *  offset where a region holds several. */
const REGION_TZ: Record<string, string> = {
	metropole: 'Europe/Paris',
	be: 'Europe/Brussels',
	es: 'Europe/Madrid',
	'car-sam-nam': 'America/Martinique',
	'pac-p': 'Pacific/Tahiti',
	'pac-n': 'Pacific/Wallis',
	run: 'Indian/Reunion',
};

const tzFormats = new Map<string, Intl.DateTimeFormat>();

/** The offset of `tz` from UTC at `ms`, by the platform's tzdata. */
function tzOffsetMs(tz: string, ms: number): number {
	let f = tzFormats.get(tz);
	if (!f) {
		f = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' });
		tzFormats.set(tz, f);
	}
	const name = f.formatToParts(ms).find((p) => p.type === 'timeZoneName')?.value ?? '';
	const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
	return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) * 60_000 : 0;
}

/** The earlier and the later of UTC's midnight `day` and the local one
 *  opening the same date in `tz`. */
function midnights(tz: string | undefined, day: number): [number, number] {
	if (!tz) {
		return [day, day];
	}
	const local = day - tzOffsetMs(tz, day - tzOffsetMs(tz, day));
	return [Math.min(day, local), Math.max(day, local)];
}

/** A sun code ("SS+30") on a day's sunrise and sunset at the zone, in ms
 *  after the day's midnight, null for an undefined code. */
function sunEnd(code: string | undefined, day: { sunriseMin: number; sunsetMin: number }): number | null {
	const m = code ? /^(SR|SS)([+-]\d+)?$/.exec(code) : null;
	return m ? ((m[1] === 'SR' ? day.sunriseMin : day.sunsetMin) + Number(m[2] ?? 0)) * 60_000 : null;
}

/** The eager windows of a supplement's schedule as the alerts read them
 *  until the rules replaced them (nav/alertVolumes.ts at 81722f1b), the
 *  reference the reading must answer as, written apart from data/supaip.ts
 *  sunWindow and data/activity.ts clockEnds: a standing rule's clock hours,
 *  a sun window's clock ends with them, each an hour earlier where summer
 *  time holds at it (an opening on either side of the hour before it, a
 *  close on both), an end a weekly stretch cuts at midnight at the earlier
 *  of UTC's and the local one in `tz` where it opens a day and the later
 *  where it closes one, and whole days alike. A sun window opens at the
 *  later of its sun and clock openings and closes at the earlier of its
 *  closes, the next day's where that comes first, and holds from its
 *  clock opening to the next day's clock close where the sun is unknown. */
function eagerWindows(
	activations: (Omit<SupAipActivation, 'mode'> & Pick<SupAipStanding, 'summerEarlier' | 'cutOpen' | 'cutClose'>)[],
	sun?: SunLookup,
	tz?: string,
): ActivePeriod[] {
	const opens = (d: number) => midnights(tz, d)[0];
	const closes = (d: number) => midnights(tz, d)[1];
	const dayStart = (date: string): number | null => {
		const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
		return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
	};
	const clock = (t: string | undefined): number | null => {
		const m = t ? /^(\d{2}):(\d{2})$/.exec(t) : null;
		if (!m) {
			return null;
		}
		const min = Number(m[1]) * 60 + Number(m[2]);
		return Number(m[2]) < 60 && min <= 24 * 60 ? min * 60_000 : null;
	};
	const out: ActivePeriod[] = [];
	for (const act of activations) {
		const d0 = dayStart(act.date);
		if (d0 == null) {
			continue;
		}
		const d1 = act.dateTo ? (dayStart(act.dateTo) ?? d0) : d0;
		const from = clock(act.from);
		const to = clock(act.to === '23:59' ? '24:00' : act.to);
		const rule = hasDayRule(act);
		const winter = act.summerEarlier === true;
		const openAt = (ms: number) => (act.cutOpen ? opens(ms) : winter && (summer(ms - H) || summer(ms)) ? ms - H : ms);
		const closeAt = (ms: number) => (act.cutClose ? closes(ms) : winter && summer(ms - H) && summer(ms) ? ms - H : ms);
		if (hasSunEnd(act)) {
			const to24 = act.to === '23:59' ? '24:00' : act.to;
			const clockClose = (day: number): number | null => (to == null ? null : closeAt(day + to));
			for (let d = d0; d <= d1; d += DAY) {
				if (rule && !activationHolds(act, d)) {
					continue;
				}
				const clockOpen = from == null ? null : openAt(d + from);
				const today = sun?.(d);
				if (!today) {
					out.push({ startMs: clockOpen ?? d, endMs: clockClose(d + DAY) ?? d + 2 * DAY });
					continue;
				}
				const sunOpen = sunEnd(act.sunFrom, today);
				const open = sunOpen === null ? (clockOpen ?? d) : Math.max(d + sunOpen, clockOpen ?? -Infinity);
				const closeOn = (day: number, times: { sunriseMin: number; sunsetMin: number }): number => {
					const s = sunEnd(act.sunTo, times);
					const c = clockClose(day);
					return s === null ? (c ?? day + DAY) : Math.min(day + s, c ?? Infinity);
				};
				let close = closeOn(d, today);
				if (act.from === '00:00' && sunOpen !== null && close <= d + sunOpen) {
					// A stretch's last day holds the night before it to its close.
					out.push({ startMs: clockOpen ?? d, endMs: close });
					continue;
				}
				if (close <= open && open < d + DAY && to24 === '24:00') {
					// A stretch's first day holds its night to midnight.
					out.push({ startMs: open, endMs: clockClose(d) ?? d + DAY });
					continue;
				}
				if (close <= open) {
					const next = act.sunTo ? sun?.(d + DAY) : today;
					close = next ? closeOn(d + DAY, next) : (clockClose(d + DAY) ?? d + 2 * DAY);
				}
				out.push({ startMs: open, endMs: close });
			}
			continue;
		}
		if (from == null && to == null) {
			if (!rule) {
				if (d1 >= d0) {
					out.push({ startMs: opens(d0), endMs: closes(d1 + DAY) });
				}
				continue;
			}
			let run: number | null = null;
			for (let d = d0; d <= d1 + DAY; d += DAY) {
				const held = d <= d1 && activationHolds(act, d);
				if (held && run === null) {
					run = d;
				} else if (!held && run !== null) {
					out.push({ startMs: opens(run), endMs: closes(d) });
					run = null;
				}
			}
			continue;
		}
		const open = from ?? 0;
		const close = to ?? DAY;
		for (let d = d0; d <= d1; d += DAY) {
			if (rule && !activationHolds(act, d)) {
				continue;
			}
			const end = close > open ? d + close : d + close + DAY;
			out.push({ startMs: openAt(d + open), endMs: closeAt(end) });
		}
	}
	return out;
}

type ModePeriod = ActivePeriod & { mode: ActivityMode };

/** A zone's eager windows with the mode each reads in, its standing rules
 *  held day by day over the validity, or 'unknown' where the old model read
 *  none. */
function eagerZone(s: SupAip, i: number): ModePeriod[] | 'unknown' {
	const z = s.zones[i];
	const sun = supZoneSun(s, z);
	const tz = REGION_TZ[s.region];
	const schedule = zoneSchedule(s, z);
	const standing = validityEmpty(s) || !s.validFrom || !s.validTo ? [] : z.standing;
	if (schedule || standing.length > 0) {
		return [
			...(schedule ?? []).flatMap((a) =>
				eagerWindows([a], sun, tz).map((p): ModePeriod => ({ ...p, mode: a.mode ?? 'firm' })),
			),
			...standing.flatMap((st) =>
				eagerWindows([{ ...st, date: s.validFrom!, dateTo: s.validTo! }], sun, tz).map(
					(p): ModePeriod => ({ ...p, mode: st.mode ?? 'firm' }),
				),
			),
		];
	}
	if (validityEmpty(s)) {
		return [];
	}
	const from = s.validFrom ? Date.parse(`${s.validFrom}T00:00:00Z`) : null;
	const to = s.validTo ? Date.parse(`${s.validTo}T00:00:00Z`) : null;
	if (from == null && to == null) {
		return 'unknown';
	}
	return [{ startMs: from != null ? midnights(tz, from)[0] : 0, endMs: to != null ? midnights(tz, to + DAY)[1] : Infinity, mode: 'firm' }];
}

/** The ladder's order among a zone's own periods: firm, may be activated,
 *  unread, by NOTAM. */
const RANK: Record<ActivityMode, number> = { firm: 0, activable: 1, unread: 2, notam: 3 };

/** A window run on through the windows of its mode that continue it, as
 *  the reading reports a period: each one holding at the instant after the
 *  run closes or before it opens. */
function eagerRun(windows: readonly ModePeriod[], w: ModePeriod): ActivePeriod {
	let { startMs, endMs } = w;
	for (let moved = true; moved; ) {
		moved = false;
		for (const q of windows) {
			if (q.mode !== w.mode) {
				continue;
			}
			if (q.startMs <= endMs + 1 && q.endMs > endMs) {
				endMs = q.endMs;
				moved = true;
			}
			if (q.endMs >= startMs - 1 && q.startMs < startMs) {
				startMs = q.startMs;
				moved = true;
			}
		}
	}
	return { startMs, endMs };
}

/** The columns of a supplements dataset (cmd/supaip api.go outputFields). */
const SUPAIP_FIELDS = [
	'id', 'title', 'region', 'descriptionFr', 'descriptionEn', 'lieu', 'urlPdf', 'validFrom', 'validTo',
	'ifr', 'vfr', 'airac', 'fir', 'adhp', 'zones', 'bbox', 'geometrySource', 'parseConfidence', 'warnings',
	'urlPdfEn', 'contacts', 'penetration', 'manager', 'phones',
];

/** Supplements of the metropole read as a dataset row, `zones` their
 *  zones' standing rules by name. */
async function loadSupplements(rows: { id: string; validFrom: string; validTo: string; zones: Record<string, object[]> }[]): Promise<SupAip[]> {
	const zone = (name: string, standing: object[]) => ({
		name,
		geometry: { type: 'polygon', ring: [[45.81, 6.05], [45.81, 6.11], [45.77, 6.11], [45.77, 6.04]] },
		bbox: [45.77, 6.04, 45.81, 6.11],
		lower: ['HEI', '0', 'FT'],
		upper: ['ALT', '6000', 'FT'],
		geometrySource: 'pdf-polygon',
		activations: [],
		standing,
	});
	const data = rows.map((r, k) => [
		r.id, `${990 + k}/26`, 'metropole', 'Essai', 'Test', '', '', r.validFrom, r.validTo,
		false, true, false, ['LFMM'], [], Object.entries(r.zones).map(([name, st]) => zone(name, st)),
		[45.77, 6.04, 45.81, 6.11], 'pdf-polygon', 'high', [], '', [], null, '', null,
	]);
	vi.stubGlobal('fetch', () =>
		Promise.resolve(
			new Response(JSON.stringify({ fields: SUPAIP_FIELDS, rows: data }), { headers: { 'content-type': 'application/json' } }),
		),
	);
	try {
		return await loadSupAip('/data/essai-supaip.json');
	} finally {
		vi.unstubAllGlobals();
	}
}

describe('a status no reader here knows', () => {
	// The datasets reach applications older than the parser that wrote
	// them: a status this one has never seen reads unread, activable, never
	// the inactive answer a mode matching no rung gave.
	const FIELDS = SUPAIP_FIELDS;
	const zone = {
		name: 'ZRT ESSAI',
		geometry: { type: 'polygon', ring: [[45.81, 6.05], [45.81, 6.11], [45.77, 6.11], [45.77, 6.04]] },
		bbox: [45.77, 6.04, 45.81, 6.11],
		lower: ['HEI', '0', 'FT'],
		upper: ['ALT', '6000', 'FT'],
		geometrySource: 'pdf-polygon',
		activations: [
			{ date: '2026-11-23', dateTo: '2026-11-27', from: '08:00', to: '17:00', mode: 'conditional' },
			{ date: '2026-11-30', from: '08:00', to: '17:00', mode: 'notam' },
		],
		standing: [{ from: '18:00', to: '06:00', mode: 'seasonal' }],
	};
	const row = [
		'ESSAI-999-26', '999/26', 'FRANCE', 'Essai', 'Test', '', '', '2026-11-01', '2026-12-31',
		false, true, false, ['LFMM'], [], [zone], [45.77, 6.04, 45.81, 6.11], 'pdf-polygon', 'high', [],
		'', [], null, '', null,
	];

	async function load(): Promise<SupAip[]> {
		vi.stubGlobal('fetch', () =>
			Promise.resolve(
				new Response(JSON.stringify({ fields: FIELDS, rows: [row] }), { headers: { 'content-type': 'application/json' } }),
			),
		);
		try {
			return await loadSupAip('/data/essai-supaip.json');
		} finally {
			vi.unstubAllGlobals();
		}
	}

	it('reads unread, the statuses it knows kept', async () => {
		const [s] = await load();
		expect(s.zones[0].activations.map((a) => a.mode)).toEqual(['unread', 'notam']);
		expect(s.zones[0].standing.map((a) => a.mode)).toEqual(['unread']);
	});

	it('shows a number under a role it does not know as a contact', async () => {
		const cells = row as unknown[];
		const at = FIELDS.indexOf('phones');
		const saved = cells[at];
		cells[at] = [{ role: 'radio', label: 'TOUR', numbers: ['+33 1 23 45 67 89'] }];
		try {
			const [s] = await load();
			expect(s.phones).toEqual([{ role: 'contact', label: 'TOUR', numbers: ['+33 1 23 45 67 89'] }]);
		} finally {
			cells[at] = saved;
		}
	});

	it('leaves the zone activable while the period holds', async () => {
		const [v] = supaipVolumes(await load());
		const answer = resolveActivity({ ...v.activity, briefed: false }, T, T);
		expect([answer.state, answer.reason]).toEqual(['activable', 'unread']);
	});

	it('draws a shape it does not know as the zone\'s box, and tags a rule kind it does not know as other', async () => {
		const cells = row as unknown[];
		const saved = { geometry: zone.geometry, rule: cells[21] };
		Object.assign(zone, {
			geometry: { type: 'ellipse', axes: [1, 2] },
			exclusions: [{ name: 'X', geometry: { type: 'arc' }, bbox: [45.78, 6.06, 45.79, 6.07] }],
		});
		cells[21] = { kind: 'escort', text: 'Escort required' };
		try {
			const [s] = await load();
			expect(s.zones[0].geometry).toEqual({
				type: 'polygon',
				ring: [
					[45.77, 6.04],
					[45.77, 6.11],
					[45.81, 6.11],
					[45.81, 6.04],
				],
			});
			expect(s.zones[0].exclusions).toEqual([]);
			expect(s.penetration).toEqual({ kind: 'other', text: 'Escort required' });
			const [v] = supaipVolumes([s]);
			expect(v.rings).toHaveLength(1);
		} finally {
			Object.assign(zone, { geometry: saved.geometry, exclusions: undefined });
			cells[21] = saved.rule;
		}
	});
});

describe('the shipped supplements', () => {
	let sups: SupAip[] = [];
	beforeAll(async () => {
		vi.stubGlobal('fetch', (url: string) =>
			Promise.resolve(
				new Response(readFileSync(new URL(`../public${url}`, import.meta.url), 'utf-8'), {
					headers: { 'content-type': 'application/json' },
				}),
			),
		);
		try {
			sups = await loadSupAip(SUPAIP_URL);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('read as their eager windows did, at every edge and between', () => {
		expect(answerAsEager(sups)).toBeGreaterThan(100_000);
	});

	it('read a stretch the sun closes and a switch night as their eager windows', async () => {
		// Hours in winter UTC over Ascension 2026 (Thursday 14 May) and over
		// the clocks going back on Sunday 25 October 2026.
		const edges = await loadSupplements([
			{
				id: 'ESSAI-990-26',
				validFrom: '2026-05-01',
				validTo: '2026-05-31',
				zones: {
					'ZRT SEMAINE': [
						{ from: '07:00', to: '24:00', days: [1], exceptHolidays: true, summerEarlier: true, cutClose: true, mode: 'activable' },
						{ days: [2, 3, 4], exceptHolidays: true, mode: 'activable' },
						{ from: '00:00', sunTo: 'SS+30', days: [5], exceptHolidays: true, summerEarlier: true, cutOpen: true, mode: 'activable' },
					],
				},
			},
			{
				id: 'ESSAI-991-26',
				validFrom: '2026-10-17',
				validTo: '2026-10-31',
				zones: {
					'ZRT NUIT': [
						{ sunFrom: 'SS+30', to: '23:59', days: [6], summerEarlier: true, mode: 'notam' },
						{ from: '00:00', sunTo: 'SR-30', days: [7], summerEarlier: true, mode: 'notam' },
					],
					'ZRT SOIR': [{ from: '20:00', to: '03:00', days: [6], summerEarlier: true }],
				},
			},
		]);
		expect(answerAsEager(edges)).toBeGreaterThan(500);
	});
});

/** How many questions the reading of `sups` answers as their eager windows
 *  do: the edges of every window and an hour either side, then 64 instants
 *  drawn across the zone's days (a fixed seed), each as an instant and as a
 *  two-hour traversal. */
function answerAsEager(sups: readonly SupAip[]): number {
	let asked = 0;
	let seed = 1;
	for (const s of sups) {
		const vols = supaipVolumes([s]);
		for (const v of vols) {
			const i = Number(v.key.slice(v.key.lastIndexOf('#') + 1));
			const old = eagerZone(s, i);
			const a = (from: number, to: number) => resolveActivity({ ...v.activity, briefed: false }, from, to);
			if (old === 'unknown') {
				expect(a(T, T).reason, v.key).toBe('unread');
				continue;
			}
			const instants = old.flatMap((w) => [w.startMs - H, w.startMs, w.endMs, w.endMs + H]).filter(Number.isFinite);
			const lo = Math.min(...instants, T);
			const hi = Math.min(Math.max(...instants, T), lo + 800 * DAY);
			for (let k = 0; k < 64; k++) {
				seed = (seed * 1103515245 + 12345) % 2147483648;
				instants.push(lo + Math.floor((seed / 2147483648) * (hi - lo + 1)));
			}
			for (const t of instants) {
				for (const span of [0, 2 * H]) {
					const hit = old
						.filter((w) => w.startMs <= t + span && w.endMs >= t)
						.sort((x, y) => RANK[x.mode] - RANK[y.mode])[0];
					const want = hit ? [hit.mode === 'firm' ? 'active' : 'activable', eagerRun(old, hit)] : ['inactive', null];
					const got = a(t, t + span);
					expect([v.key, t, got.state, got.state === 'inactive' ? null : got.period]).toEqual([
						v.key,
						t,
						...want,
					]);
					asked++;
				}
			}
		}
	}
	return asked;
}
