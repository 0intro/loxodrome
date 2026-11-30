/* A zone's state as a panel says it (components/zoneStateText.ts): the
 * state over the viewed time, the reason, the next change, in both
 * languages, times in UTC with the date on another day. */

import { afterEach, describe, expect, it } from 'vitest';
import type { ActivityAnswer } from '$lib/data/activity';
import {
	answerCutLine,
	cautionWord,
	crossingNoteLines,
	laterCaptions,
	noteLine,
	noteNamedLine,
	notedWord,
	noticeText,
	zoneStateLines,
	type ZoneState,
} from '$lib/components/zoneStateText';
import type { KnownUnit } from '$lib/data/knownFrom';
import { fmtDayMonth, i18n } from '$lib/state/i18n.svelte';
import type { ZoneNote } from '$lib/state/zoneNotes.svelte';
import { fromNotamLimit } from '$lib/vertical/limits';

const T = Date.UTC(2026, 10, 23, 10, 0); // Monday 23 November 2026, 10:00Z
const H = 3_600_000;
const NOW = { fromMs: T, toMs: T };

function z(answer: ActivityAnswer, over: Partial<ZoneState> = {}): ZoneState {
	return { answer, next: null, noticeMin: null, briefedAtMs: undefined, note: null, ...over };
}

describe('zoneStateLines', () => {
	afterEach(() => {
		i18n.locale = 'en';
	});

	it('says the state now, until the end of its period', () => {
		const a: ActivityAnswer = { state: 'activable', reason: 'activable', period: { startMs: T - H, endMs: Date.UTC(2026, 10, 23, 15, 16) } };
		expect(zoneStateLines(z(a), 'now', NOW)).toEqual({
			state: 'May be active now, until 15:16Z.',
			reason: 'Published as activable: the units it names know the real activity.',
			next: null,
		});
		const p: ActivityAnswer = { state: 'active', reason: 'permanent', period: null };
		expect(zoneStateLines(z(p), 'now', NOW)).toEqual({ state: 'Active, permanent.', reason: null, next: null });
	});

	it('says the period over a flight', () => {
		const a: ActivityAnswer = { state: 'active', reason: 'published', period: { startMs: T + H, endMs: T + 3 * H } };
		expect(zoneStateLines(z(a), 'flight', { fromMs: T, toMs: T + 5 * H }).state).toBe('Active from 11:00Z to 13:00Z.');
		const i: ActivityAnswer = { state: 'inactive', reason: 'outside', period: null };
		expect(zoneStateLines(z(i), 'flight', { fromMs: T, toMs: T + 5 * H })).toEqual({
			state: 'Inactive during the flight.',
			reason: 'Outside its published hours.',
			next: null,
		});
	});

	it('names the days of a period on others: one day once, two days at each end', () => {
		const at = { fromMs: Date.UTC(2026, 10, 24), toMs: Date.UTC(2026, 10, 25) };
		// ZRT VILLACOUBLAY (192/2025), activable 22:00 to 05:00, over a plan
		// dated 24 Nov without a time.
		const night: ActivityAnswer = { state: 'activable', reason: 'activable', period: { startMs: Date.UTC(2026, 10, 23, 22), endMs: Date.UTC(2026, 10, 24, 5) } };
		const later: ActivityAnswer = { state: 'active', reason: 'published', period: { startMs: Date.UTC(2026, 10, 25, 9), endMs: Date.UTC(2026, 10, 25, 11) } };
		const d23 = fmtDayMonth('2026-11-23');
		const d24 = fmtDayMonth('2026-11-24');
		const d25 = fmtDayMonth('2026-11-25');
		expect(zoneStateLines(z(night), 'flight', at).state).toBe(`May be active from ${d23} 22:00Z to ${d24} 05:00Z.`);
		expect(zoneStateLines(z(later), 'flight', at).state).toBe(`Active on ${d25} from 09:00Z to 11:00Z.`);
		const until: ActivityAnswer = { state: 'activable', reason: 'activable', period: { startMs: T - H, endMs: T + 22 * H } };
		expect(zoneStateLines(z(until), 'now', NOW).state).toBe(`May be active now, until ${d24} 08:00Z.`);
		i18n.locale = 'fr';
		const f23 = fmtDayMonth('2026-11-23');
		const f24 = fmtDayMonth('2026-11-24');
		const f25 = fmtDayMonth('2026-11-25');
		expect(zoneStateLines(z(night), 'flight', at).state).toBe(`Activable du ${f23} 22:00Z au ${f24} 05:00Z.`);
		expect(zoneStateLines(z(later), 'flight', at).state).toBe(`Active le ${f25} de 09:00Z à 11:00Z.`);
		expect(zoneStateLines(z(until), 'now', NOW).state).toBe(`Activable en ce moment, jusqu’au ${f24} 08:00Z.`);
	});

	// A briefing past a by-NOTAM zone's notice is as short of it as one
	// silent on it: a fetch settles both, where a unit settles the rest.
	it('words a crossing past its notice as activity unknown', () => {
		expect(['notam-unbriefed', 'rtba-unbriefed', 'notam-notice', 'activable', 'unread'].map((r) => cautionWord(r as Parameters<typeof cautionWord>[0]))).toEqual([
			'activity unknown',
			'activity unknown',
			'activity unknown',
			'may be active',
			'may be active',
		]);
	});

	// A briefing silent on a zone leaves its activity unknown, and the
	// reason says the briefing is silent.
	it('says the briefing is silent on a zone it leaves unknown', () => {
		const a: ActivityAnswer = { state: 'activable', reason: 'notam-unbriefed', period: { startMs: T - H, endMs: T + H } };
		expect(zoneStateLines(z(a), 'now', NOW).reason).toBe('Activation by NOTAM. The briefing is silent on this zone at this time.');
		i18n.locale = 'fr';
		expect(zoneStateLines(z(a), 'now', NOW).reason).toBe('Activation par NOTAM. Le briefing est muet sur cette zone à ce moment.');
	});

	it('names the briefing and the notice a silence rests on', () => {
		const none: ActivityAnswer = { state: 'inactive', reason: 'notam-none', period: null };
		const briefed = { briefedAtMs: Date.UTC(2026, 10, 23, 9, 50), noticeMin: 2880 };
		expect(zoneStateLines(z(none, briefed), 'now', NOW).reason).toBe(
			'Inactive on the briefing of 09:50Z. Activation is by NOTAM, at 48 h notice.',
		);
		// The silence carries the by-NOTAM period it was asked over, which
		// says nothing of how long the zone stays inactive.
		const held: ActivityAnswer = { ...none, period: { startMs: T - H, endMs: Date.UTC(2026, 11, 10) } };
		expect(zoneStateLines(z(held, briefed), 'now', NOW).state).toBe('Inactive now.');
		const rtba: ActivityAnswer = { state: 'inactive', reason: 'rtba-none', period: { startMs: T - H, endMs: T + H } };
		expect(zoneStateLines(z(rtba, briefed), 'now', NOW).state).toBe('Inactive now.');
		i18n.locale = 'fr';
		expect(zoneStateLines(z(held, briefed), 'now', NOW).state).toBe('Inactive en ce moment.');
		i18n.locale = 'en';
		const late: ActivityAnswer = { state: 'activable', reason: 'notam-notice', period: null };
		expect(zoneStateLines(z(late, { ...briefed, noticeMin: 30 }), 'now', NOW).reason).toBe(
			'Activation by NOTAM at 30 min notice. The briefing dates from 09:50Z.',
		);
		// An activation in force once published (a German LANTA's).
		expect(zoneStateLines(z(late, { ...briefed, noticeMin: 0 }), 'now', NOW).reason).toBe(
			'Activation by NOTAM at any time. The briefing dates from 09:50Z.',
		);
		expect(zoneStateLines(z(none, { ...briefed, noticeMin: 0 }), 'now', NOW).reason).toBe(
			'Inactive on the briefing of 09:50Z. Activation is by NOTAM.',
		);
		i18n.locale = 'fr';
		expect(zoneStateLines(z(late, { ...briefed, noticeMin: 0 }), 'now', NOW).reason).toBe(
			'Activation par NOTAM à tout moment. Le briefing date de 09:50Z.',
		);
		i18n.locale = 'en';
	});

	it('names the French zone NOTAMs where they alone speak for an RTBA zone', () => {
		const rtba: ActivityAnswer = { state: 'inactive', reason: 'rtba-none', period: null };
		const zones = { briefedAtMs: Date.UTC(2026, 10, 23, 9, 56), briefedBy: 'zones' as const };
		expect(zoneStateLines(z(rtba, zones), 'now', NOW).reason).toBe('Inactive in the RTBA programme of the French zone NOTAMs of 09:56Z.');
		const morning = { fromMs: Date.UTC(2026, 10, 24, 8), toMs: Date.UTC(2026, 10, 24, 8) };
		i18n.locale = 'fr';
		expect(zoneStateLines(z(rtba, zones), 'now', NOW).reason).toBe('Inactive dans le programme RTBA des NOTAM de zones en France de 09:56Z.');
		expect(zoneStateLines(z(rtba, zones), 'now', morning).reason).toBe(
			`Inactive dans le programme RTBA des NOTAM de zones en France du ${fmtDayMonth('2026-11-23')} 09:56Z.`,
		);
	});

	it("says the day's RTBA programme is still to be read, briefing or none", () => {
		const a: ActivityAnswer = { state: 'activable', reason: 'rtba-unbriefed', period: { startMs: T - H, endMs: T + H } };
		expect(zoneStateLines(z(a), 'now', NOW).reason).toBe('Activation by NOTAM in the RTBA programme. The day’s programme is still to be read.');
		i18n.locale = 'fr';
		expect(zoneStateLines(z(a), 'now', NOW).reason).toBe('Activation par NOTAM dans le programme RTBA. Le programme du jour reste à lire.');
	});

	// A briefing of another day carries its date, which French introduces
	// with "du": "du briefing du 23 nov. 18:00Z".
	it('introduces a dated briefing in French', () => {
		const morning = { fromMs: Date.UTC(2026, 10, 24, 8), toMs: Date.UTC(2026, 10, 24, 8) };
		const evening = { briefedAtMs: Date.UTC(2026, 10, 23, 18), noticeMin: null };
		i18n.locale = 'fr';
		const f23 = fmtDayMonth('2026-11-23');
		const none: ActivityAnswer = { state: 'inactive', reason: 'notam-none', period: null };
		const rtba: ActivityAnswer = { state: 'inactive', reason: 'rtba-none', period: null };
		const late: ActivityAnswer = { state: 'activable', reason: 'notam-notice', period: null };
		expect(zoneStateLines(z(none, evening), 'now', morning).reason).toBe(`Inactive d’après le briefing du ${f23} 18:00Z. Activation par NOTAM.`);
		expect(zoneStateLines(z(rtba, evening), 'now', morning).reason).toBe(`Inactive dans le programme RTBA du briefing du ${f23} 18:00Z.`);
		expect(zoneStateLines(z(late, { ...evening, noticeMin: 30 }), 'now', morning).reason).toBe(
			`Activation par NOTAM avec un préavis de 30 min. Le briefing date du ${f23} 18:00Z.`,
		);
		expect(zoneStateLines(z(none, { briefedAtMs: Date.UTC(2026, 10, 24, 7, 50), noticeMin: null }), 'now', morning).reason).toBe(
			'Inactive d’après le briefing de 07:50Z. Activation par NOTAM.',
		);
	});

	it("adds the levels an activation NOTAM's F) and G) state", () => {
		const period = { startMs: T - H, endMs: T + H };
		const both: ActivityAnswer = { state: 'active', reason: 'notam', period, levels: { lower: fromNotamLimit('SFC'), upper: fromNotamLimit('FL235') } };
		expect(zoneStateLines(z(both), 'now', NOW).reason).toBe('Activated by NOTAM. The NOTAM activates it from SFC to FL 235.');
		const top: ActivityAnswer = { ...both, levels: { lower: null, upper: fromNotamLimit('1700FT AMSL') } };
		expect(zoneStateLines(z(top), 'now', NOW).reason).toBe('Activated by NOTAM. The NOTAM activates it up to 1700 ft AMSL.');
		i18n.locale = 'fr';
		expect(zoneStateLines(z(both), 'now', NOW).reason).toBe('Activée par NOTAM. Le NOTAM l’active de SFC à FL 235.');
	});

	it('says the next change, its date on another day', () => {
		const i: ActivityAnswer = { state: 'inactive', reason: 'outside', period: null };
		const next = (atMs: number, state: ActivityAnswer['state']) => ({ atMs, answer: { state, reason: 'activable' as const, period: null } });
		expect(zoneStateLines(z(i, { next: next(T + 2 * H, 'activable') }), 'now', NOW).next).toBe('Next: may be active from 12:00Z.');
		expect(zoneStateLines(z(i, { next: next(T + 22 * H, 'active') }), 'now', NOW).next).toBe('Next: active from 24 Nov 08:00Z.');
	});

	it('says where the published hours end, and the activation that follows', () => {
		const a: ActivityAnswer = { state: 'activable', reason: 'rtba-unbriefed', period: { startMs: T - H, endMs: T + 2 * H - 1 } };
		const end = { atMs: T + 2 * H, answer: { state: 'inactive' as const, reason: 'outside' as const, period: null } };
		const then = { atMs: T + 22 * H, answer: { state: 'active' as const, reason: 'rtba' as const, period: null } };
		expect(zoneStateLines(z(a, { next: end }), 'now', NOW).next).toBe('Next: inactive from 12:00Z, the end of its published hours.');
		expect(zoneStateLines(z(a, { next: end, then }), 'now', NOW).next).toBe(
			'Next: inactive from 12:00Z, the end of its published hours, then active from 24 Nov 08:00Z.',
		);
		const lapse = { atMs: T + 2 * H, answer: { state: 'inactive' as const, reason: 'notam-none' as const, period: null } };
		expect(zoneStateLines(z(a, { next: lapse }), 'now', NOW).next).toBe('Next: inactive from 12:00Z.');
	});

	it('names the end of the published hours only where a published period ends there', () => {
		const end = { atMs: T + 2 * H, answer: { state: 'inactive' as const, reason: 'outside' as const, period: null } };
		const upTo = { startMs: T - H, endMs: T + 2 * H - 1 };
		const line = (a: ActivityAnswer) => zoneStateLines(z(a, { next: end }), 'now', NOW).next;
		// A NOTAM's end, an RTBA slot's and a note's, each outside the hours.
		const ends: ActivityAnswer[] = (['notam', 'rtba', 'noted'] as const).map((reason) => ({ state: 'active', reason, period: upTo }));
		// The firm hours ending at 11:00Z, a NOTAM running on to 12:00Z (LF-R 224
		// seen inside its hours).
		ends.push({ state: 'active', reason: 'published', period: { startMs: T - H, endMs: T + H - 1 } });
		const hours: ActivityAnswer = { state: 'active', reason: 'published', period: upTo };
		expect(ends.map(line)).toEqual(ends.map(() => 'Next: inactive from 12:00Z.'));
		expect(line(hours)).toBe('Next: inactive from 12:00Z, the end of its published hours.');
		i18n.locale = 'fr';
		expect(ends.map(line)).toEqual(ends.map(() => 'Ensuite : inactive à partir de 12:00Z.'));
		expect(line(hours)).toBe('Ensuite : inactive à partir de 12:00Z, fin de ses horaires publiés.');
	});

	it('reads the same in French', () => {
		i18n.locale = 'fr';
		const a: ActivityAnswer = { state: 'activable', reason: 'activable', period: { startMs: T - H, endMs: Date.UTC(2026, 10, 23, 15, 16) } };
		const next = { atMs: Date.UTC(2026, 10, 23, 15, 16) + 1, answer: { state: 'inactive' as const, reason: 'outside' as const, period: null } };
		expect(zoneStateLines(z(a, { next }), 'now', NOW)).toEqual({
			state: 'Activable en ce moment, jusqu’à 15:16Z.',
			reason: 'Publiée comme activable : les organismes qu’elle cite connaissent l’activité réelle.',
			next: 'Ensuite : inactive à partir de 15:16Z, fin de ses horaires publiés.',
		});
		// Its hours ending on another day.
		const b: ActivityAnswer = { ...a, period: { startMs: T - H, endMs: T + 22 * H - 1 } };
		const late = { atMs: T + 22 * H, answer: { state: 'inactive' as const, reason: 'outside' as const, period: null } };
		expect(zoneStateLines(z(b, { next: late }), 'now', NOW).next).toBe('Ensuite : inactive à partir du 24 nov. 08:00Z, fin de ses horaires publiés.');
		const then = { atMs: T + 24 * H, answer: { state: 'active' as const, reason: 'rtba' as const, period: null } };
		expect(zoneStateLines(z(b, { next: late, then }), 'now', NOW).next).toBe(
			'Ensuite : inactive à partir du 24 nov. 08:00Z, fin de ses horaires publiés, puis active à partir du 24 nov. 10:00Z.',
		);
		const lapse = { atMs: T + 2 * H, answer: { state: 'inactive' as const, reason: 'notam-none' as const, period: null } };
		const soon2 = { atMs: T + 3 * H, answer: { state: 'active' as const, reason: 'notam' as const, period: null } };
		expect(zoneStateLines(z(a, { next: lapse, then: soon2 }), 'now', NOW).next).toBe(
			'Ensuite : inactive à partir de 12:00Z, puis active à partir de 13:00Z.',
		);
		const soon = { atMs: T + 2 * H, answer: { state: 'active' as const, reason: 'published' as const, period: null } };
		expect(zoneStateLines(z(a, { next: soon }), 'now', NOW).next).toBe('Ensuite : active à partir de 12:00Z.');
	});
});

describe('crossingNoteLines', () => {
	afterEach(() => {
		i18n.locale = 'en';
	});

	const BLOIS: KnownUnit[] = [
		{ unit: 'BLOIS INFO', freq: '118.455', phone: null },
		{ unit: 'TOURS APP', freq: '120.375', phone: null },
	];
	// A crossing judged from 10:00Z to 11:20Z, its planned exit at 10:20Z.
	const AT = { fromMs: T, toMs: T + 80 * 60_000 };
	const EXIT = T + 20 * 60_000;

	it('says the period and who knows of a zone that may be active', () => {
		const a: ActivityAnswer = { state: 'activable', reason: 'activable', period: { startMs: T - H, endMs: Date.UTC(2026, 10, 23, 15, 11) } };
		expect(crossingNoteLines(a, BLOIS, null, EXIT, AT)).toEqual([
			'May be active from 09:00Z to 15:11Z.',
			'Activity known on BLOIS INFO 118.455.',
		]);
	});

	it('says how long after the crossing a zone may become active', () => {
		const i: ActivityAnswer = { state: 'inactive', reason: 'outside', period: null };
		const next = { atMs: T + 95 * 60_000, answer: { state: 'activable', reason: 'activable', period: null } as ActivityAnswer };
		expect(crossingNoteLines(i, BLOIS, next, EXIT, AT)).toEqual([
			'Activity known on BLOIS INFO 118.455.',
			'May be active from 11:35Z, 75 min after the crossing.',
		]);
		// Past midnight, the change carries its date.
		const late = { atMs: T + 14.5 * H, answer: { state: 'active', reason: 'notam', period: null } as ActivityAnswer };
		expect(crossingNoteLines(i, [], late, T + 13 * H + 50 * 60_000, AT)).toEqual([
			'Active from 24\u202fNov 00:30Z, 40 min after the crossing.',
		]);
	});

	it('says nothing of a zone inactive and staying so, or in force at all times', () => {
		expect(crossingNoteLines({ state: 'inactive', reason: 'outside', period: null }, BLOIS, null, EXIT, AT)).toEqual([]);
		expect(crossingNoteLines({ state: 'active', reason: 'permanent', period: null }, BLOIS, null, EXIT, AT)).toEqual([]);
	});

	it('names the telephone where the zone names nobody on the radio', () => {
		const a: ActivityAnswer = { state: 'activable', reason: 'activable', period: { startMs: T, endMs: T + H } };
		expect(crossingNoteLines(a, [{ unit: 'MANAGER', freq: null, phone: '+33 2 33 00 00 00' }], null, EXIT, AT)).toEqual([
			'May be active from 10:00Z to 11:00Z.',
			'Activity known by telephone.',
		]);
	});

	it('reads the same in French', () => {
		i18n.locale = 'fr';
		const i: ActivityAnswer = { state: 'inactive', reason: 'outside', period: null };
		const next = { atMs: T + 95 * 60_000, answer: { state: 'activable', reason: 'activable', period: null } as ActivityAnswer };
		expect(crossingNoteLines(i, BLOIS, next, EXIT, AT)).toEqual([
			'Activité réelle connue de BLOIS INFO 118.455.',
			'Activable à partir de 11:35Z, 75 min après la traversée.',
		]);
	});
});

describe("the pilot's note", () => {
	afterEach(() => {
		i18n.locale = 'en';
	});

	const NOTE: ZoneNote = {
		state: 'inactive',
		notedAtMs: Date.UTC(2026, 10, 23, 8, 40),
		untilMs: Date.UTC(2026, 10, 23, 16),
		unit: 'SEINE INFO',
		name: 'ZRT BLOIS',
	};
	const SETTLED: ActivityAnswer = { state: 'inactive', reason: 'noted', period: { startMs: NOTE.notedAtMs, endMs: NOTE.untilMs } };
	const LATE: ZoneNote = { ...NOTE, state: 'active', untilMs: Date.UTC(2026, 10, 24, 6), unit: '' };

	it("says a zone the note settles at its panel's head", () => {
		expect(zoneStateLines(z(SETTLED, { note: NOTE }), 'now', NOW)).toEqual({
			state: 'Inactive now, until 16:00Z.',
			reason: 'Noted from SEINE INFO at 08:40Z.',
			next: null,
		});
		i18n.locale = 'fr';
		expect(zoneStateLines(z(SETTLED, { note: NOTE }), 'now', NOW)).toEqual({
			state: 'Inactive en ce moment, jusqu’à 16:00Z.',
			reason: 'D’après SEINE INFO, noté à 08:40Z.',
			next: null,
		});
	});

	it('says the note in the lists, its end dated on another day', () => {
		expect(noteLine(NOTE, T)).toBe('Inactive until 16:00Z, SEINE INFO, noted 08:40Z.');
		expect(noteNamedLine(NOTE, T)).toBe('ZRT BLOIS inactive until 16:00Z, SEINE INFO, noted 08:40Z.');
		expect(noteLine(LATE, T)).toBe(`Active until ${fmtDayMonth('2026-11-24')} 06:00Z, noted 08:40Z.`);
		expect(notedWord({ startMs: NOTE.notedAtMs, endMs: NOTE.untilMs })).toBe('noted until 16:00Z');
		i18n.locale = 'fr';
		expect(noteLine(NOTE, T)).toBe('Inactive jusqu’à 16:00Z, SEINE INFO, noté à 08:40Z.');
		expect(noteNamedLine(NOTE, T)).toBe('ZRT BLOIS inactive jusqu’à 16:00Z, SEINE INFO, noté à 08:40Z.');
		expect(noteLine(LATE, T)).toBe(`Active jusqu’au ${fmtDayMonth('2026-11-24')} 06:00Z, noté à 08:40Z.`);
		expect(notedWord({ startMs: NOTE.notedAtMs, endMs: NOTE.untilMs })).toBe('notée jusqu’à 16:00Z');
	});

	// A note read the next morning dates its time, which would read as
	// tonight's, and French introduces the day with "le".
	it('dates the note on another day than the reading', () => {
		const morning = Date.UTC(2026, 10, 24, 8);
		const d23 = fmtDayMonth('2026-11-23');
		expect(noteLine(LATE, morning)).toBe(`Active until ${fmtDayMonth('2026-11-24')} 06:00Z, noted ${d23} 08:40Z.`);
		expect(zoneStateLines(z(SETTLED, { note: NOTE }), 'now', { fromMs: morning, toMs: morning }).reason).toBe(`Noted from SEINE INFO on ${d23} 08:40Z.`);
		i18n.locale = 'fr';
		const f23 = fmtDayMonth('2026-11-23');
		expect(noteNamedLine(NOTE, morning)).toBe(`ZRT BLOIS inactive jusqu’à 16:00Z, SEINE INFO, noté le ${f23} 08:40Z.`);
		expect(zoneStateLines(z(SETTLED, { note: NOTE }), 'now', { fromMs: morning, toMs: morning }).reason).toBe(`D’après SEINE INFO, noté le ${f23} 08:40Z.`);
	});

	it('says the note on a crossing, in place of its state or after it', () => {
		const known: KnownUnit[] = [{ unit: 'BLOIS INFO', freq: '118.455', phone: null }];
		const at = { fromMs: T, toMs: T + 80 * 60_000 };
		expect(crossingNoteLines(SETTLED, known, null, T + 20 * 60_000, at, NOTE)).toEqual([
			'Inactive until 16:00Z, SEINE INFO, noted 08:40Z.',
		]);
		// A note ending before the crossing does leaves it open, and says so.
		const open: ActivityAnswer = { state: 'activable', reason: 'activable', period: { startMs: T - H, endMs: T + 8 * H } };
		expect(crossingNoteLines(open, known, null, T + 20 * 60_000, at, { ...NOTE, untilMs: T + 30 * 60_000 })).toEqual([
			'May be active from 09:00Z to 18:00Z.',
			'Activity known on BLOIS INFO 118.455.',
			'Inactive until 10:30Z, SEINE INFO, noted 08:40Z.',
		]);
	});
});

describe('answerCutLine', () => {
	afterEach(() => {
		i18n.locale = 'en';
	});

	it('says the zone answer came cut short, by its time, in both languages', () => {
		const at = Date.UTC(2026, 10, 23, 9, 55);
		i18n.locale = 'en';
		expect(answerCutLine(at, T)).toBe('The French zone NOTAMs of 09:55Z came cut short: this list can miss zones only they activate.');
		i18n.locale = 'fr';
		expect(answerCutLine(at, T)).toBe(
			'Les NOTAM de zones en France de 09:55Z sont arrivés tronqués\u202f: cette liste peut omettre des zones qu’eux seuls activent.',
		);
		// An answer of the day before carries its date.
		const d22 = fmtDayMonth('2026-11-22');
		expect(answerCutLine(Date.UTC(2026, 10, 22, 23, 58), T)).toContain(`du ${d22} 23:58Z`);
	});
});

describe('laterCaptions', () => {
	afterEach(() => {
		i18n.locale = 'en';
	});

	it('captions a dashed zone with its activation start, dated on another UTC day', () => {
		const starts = new Map([
			['LFR45A', Date.UTC(2026, 10, 23, 16, 35)],
			['LFR174', Date.UTC(2026, 10, 24, 0, 0)],
		]);
		i18n.locale = 'en';
		expect([...laterCaptions(starts, T)]).toEqual([
			['LFR45A', '16:35Z'],
			['LFR174', `${fmtDayMonth('2026-11-24')} 00:00Z`],
		]);
		// The day in the French form.
		i18n.locale = 'fr';
		const d24 = fmtDayMonth('2026-11-24');
		expect(laterCaptions(starts, T).get('LFR174')).toBe(`${d24} 00:00Z`);
	});
});

describe('noticeText', () => {
	it('says a notice in its own unit', () => {
		expect([15, 30, 1440, 2880, 4320, 10080].map(noticeText)).toEqual(['15 min', '30 min', '24 h', '48 h', '72 h', '7 days']);
	});
});
