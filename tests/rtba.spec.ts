/* Pure RTBA parser/anchoring specs ($lib/notam/rtba). RTBA activation NOTAMs
 * (French air-force low-altitude restricted areas) list several zones, each with
 * its own HHMM-HHMM window, under a "ZONES AIRFORCE RTBA ACT" header. The bare
 * token (R45C, R45S6.1, R45NS, R69) maps to the airspace id by prefixing LF.
 * Covers detection, the line-pair parse (incl. the S6.1 decimal / NS suffix the
 * generic regex can't represent), date anchoring off startDate from BOTH the
 * ICAO B)/C) and the SIA DU:/AU: forms (the "French vs English" requirement), the
 * overnight roll-forward, and the per-zone "active now" boundary. No map/state. */

import { describe, it, expect } from 'vitest';
import { parseNotams } from '$lib/notam';
import {
	isRtbaActivationNotam,
	parseRtbaZones,
	rtbaZoneActivations,
	rtbaActiveAt,
	rtbaActiveDuring,
	rtbaReadWhole,
	rtbaUnreadDays,
} from '$lib/notam/rtba';
import { formatActivationWindow } from '$lib/format/datetime';
import { rowToIcaoText, type AutorouterRow } from '$lib/autorouter/client';
import { knowsRtbaOver } from '$lib/notam/briefingVerdict';
import { Z0634_ROW } from './helpers/azbaProgramme';

// The user's NOTAM, ICAO form (B)/C), YYMMDDHHMM): R45C runs 1130-1230 while
// every other zone runs 1130-1330.
const Z0289_ICAO = `LFFA-Z0289/26
Q) LFXX/QRRCA/IV/BO/W/000/085/4721N00505E062
A) LFEE LFFF LFMM
B) 2606011130 C) 2606011330
E) ZONES AIRFORCE RTBA ACT
ZONE R45C ARBOIS
1130-1230:ACTIVE
ZONE R45S2 LANGRES
1130-1330:ACTIVE
ZONE R45S3 YONNE
1130-1330:ACTIVE
ZONE R45S4 MACONNAIS OUEST
1130-1330:ACTIVE
ZONE R45S5 MACONNAIS CENTRE
1130-1330:ACTIVE
ZONE R45S6.1 MACONNAIS NORD EST
1130-1330:ACTIVE
ZONE R45S6.2 MACONNAIS SUD EST
1130-1330:ACTIVE
ZONE R45S7 JURA
1130-1330:ACTIVE
ZONE R45NS DAMBLAIN
1130-1330:ACTIVE
F) SFC
G) FL085
`;

// The SAME NOTAM, SIA French form (DU:/AU:, DD MM YYYY HH:MM). Must anchor to the
// identical instants as the ICAO form.
const Z0289_FRENCH = `LFFA-Z0289/26
DU: 01 06 2026 11:30 AU: 01 06 2026 13:30
A) LFEE LFFF LFMM
Q) LFXX/QRRCA/IV/BO/W/000/085/4721N00505E062
E) ZONES AIRFORCE RTBA ACT
ZONE R45C ARBOIS
1130-1230:ACTIVE
ZONE R45S2 LANGRES
1130-1330:ACTIVE
ZONE R45S6.1 MACONNAIS NORD EST
1130-1330:ACTIVE
ZONE R45NS DAMBLAIN
1130-1330:ACTIVE
F) SFC
G) FL085
`;

// A real overnight RTBA NOTAM (from Europe-20260203.txt): windows that cross
// midnight (R69 1728-0059 ends 00:59 the next day).
const Z0078_OVERNIGHT = `LFFA-Z0078/26
Q) LFXX/QRRCA/IV/BO/W/000/045/4854N00529E052
A) LFEE LFFF
B) 2602051600 C) 2602060638
E) ZONES AIRFORCE RTBA ACT
ZONE R45N2 ARDENNES
1600-0638:ACTIVE
ZONE R69 CHAMPAGNE
1728-0059:ACTIVE
F) 800FT AGL
G) 2700FT AGL
`;

// LFFA-Z0303/26 (SIA DU:/AU: form): each zone is active in a morning AND an
// evening slot, printed as two consecutive ":ACTIVE" lines under one ZONE line.
// The parser must emit BOTH windows; it used to keep only the first, so the
// evening slot never hatched even when the date filter covered it.
const Z0303_TWO_WINDOWS = `LFFA-Z0303/26
DU: 09 06 2026 07:30 AU: 09 06 2026 23:59
A) LFEE LFFF
Q) LFXX / QRRCA / IV / BO / W / 000/065 / 4735N00449E057
E) ZONES AIRFORCE RTBA ACT
ZONE R45A BOURGOGNE
0800-1000:ACTIVE
2013-2259:ACTIVE
ZONE R45NS DAMBLAIN
0730-1000:ACTIVE
2013-2359:ACTIVE
F) SFC
G) FL065
`;

// A plain (non-RTBA) restricted-area activation: by-code, no zone block.
// R46's programme prints its zone lines with the token alone: Z0080/26
// (Europe-20260203.txt) one zone, Z0427/26 (18 Aug 2026) twelve, ten of
// them nameless.
const Z0080_NAMELESS = `LFFA-Z0080/26 NOTAM
Q) LFBB / QRRCA / IV / BO / W / 000/021 / 4419N00006E018
A) LFBB
B) 2026-02-05 17:28 C) 2026-02-05 23:59
E) ZONES AIRFORCE RTBA ACT
ZONE R46A
1728-2359:ACTIVE
F) 800FT AGL
G) 2100FT AMSL
`;

const Z0427_MIXED = `Z0427/26 NOTAMN
Q) LFXX/QRRCA/IV/BO/W/000/054/4348N00131E087
A) LFBB LFMM
B) 2608190800 C) 2608191000
E) ZONES AIRFORCE RTBA ACT
ZONE R46A
0800-1000:ACTIVE
ZONE R46B
0800-1000:ACTIVE
ZONE R46C
0800-1000:ACTIVE
ZONE R46D
0800-1000:ACTIVE
ZONE R46E1
0800-1000:ACTIVE
ZONE R46E2
0800-1000:ACTIVE
ZONE R46F1
0800-1000:ACTIVE
ZONE R46F2
0800-1000:ACTIVE
ZONE R46F3
0800-1000:ACTIVE
ZONE R46G
0800-1000:ACTIVE
ZONE R46N1 CORBIERES
0800-1000:ACTIVE
ZONE R46N2 LACAUNE
0800-1000:ACTIVE
F) SFC
G) 5400FT AMSL
`;

const ENGHIEN = `LFFA-R2112/25
DU: 13 09 2025 00:00 AU: 15 04 2026 23:59
A) LFFE
Q) LFFF / QRRCA / IV / BO / AW / 000/015 / 4904N00220E003
E) ZONE REGLEMENTEE LF-R262 'ENGHIEN' MODIFIEE : HORAIRES MODIFIES : H24
F) SFC
G) 1500FT AMSL
`;

// A non-activation NOTAM that merely mentions RTBA in prose.
const NON_ACTIVATION = `LFFA-Z9999/26
Q) LFFF / QOBCE / IV / M / A / 000/005 / 4900N00210E001
A) LFPG
B) 2606010000 C) 2606012359
E) CRANE ERECTED NEAR THE RTBA.
F) SFC
G) 150FT AGL
`;

const z0289 = parseNotams(Z0289_ICAO)[0];
const z0289fr = parseNotams(Z0289_FRENCH)[0];
const z0078 = parseNotams(Z0078_OVERNIGHT)[0];
const z0303 = parseNotams(Z0303_TWO_WINDOWS)[0];
const enghien = parseNotams(ENGHIEN)[0];
const nonAct = parseNotams(NON_ACTIVATION)[0];

const iso = (d: Date) => d.toISOString();
const findZone = (n: typeof z0289, id: string) =>
	rtbaZoneActivations(n).find((z) => z.airspaceId === id)!;

describe('isRtbaActivationNotam', () => {
	it('flags a QRRCA RTBA block', () => {
		expect(isRtbaActivationNotam(z0289)).toBe(true);
		expect(isRtbaActivationNotam(z0289fr)).toBe(true);
		expect(isRtbaActivationNotam(z0078)).toBe(true);
	});
	it('rejects a plain by-code activation and a non-activation', () => {
		expect(z0289.qCode).toBe('QRRCA');
		expect(isRtbaActivationNotam(enghien)).toBe(false);
		expect(isRtbaActivationNotam(nonAct)).toBe(false);
	});
});

describe('parseRtbaZones', () => {
	it('parses every zone of the user NOTAM, LF-prefixed, in body order', () => {
		const zones = parseRtbaZones(z0289);
		expect(zones.map((z) => z.airspaceId)).toEqual([
			'LFR45C', 'LFR45S2', 'LFR45S3', 'LFR45S4', 'LFR45S5',
			'LFR45S6.1', 'LFR45S6.2', 'LFR45S7', 'LFR45NS',
		]);
		expect(zones[0]).toMatchObject({
			token: 'R45C', name: 'ARBOIS', startHHMM: '1130', endHHMM: '1230',
		});
		// The decimal sub-zone and its name, which the generic regex can't reach.
		expect(zones[5]).toMatchObject({
			airspaceId: 'LFR45S6.1', name: 'MACONNAIS NORD EST', endHHMM: '1330',
		});
	});
	it('returns [] for non-RTBA NOTAMs', () => {
		expect(parseRtbaZones(enghien)).toEqual([]);
		expect(parseRtbaZones(nonAct)).toEqual([]);
	});
	it('reads a zone line printing its token alone', () => {
		const [r46a] = rtbaZoneActivations(parseNotams(Z0080_NAMELESS)[0]);
		expect(r46a).toMatchObject({ airspaceId: 'LFR46A', name: '' });
		// "1728-2359": to the day's end, as a timetable's 2359 reads.
		expect([iso(r46a.start), iso(r46a.end)]).toEqual(['2026-02-05T17:28:00.000Z', '2026-02-06T00:00:00.000Z']);
		const zones = parseRtbaZones(parseNotams(Z0427_MIXED)[0]);
		expect(zones.map((z) => z.airspaceId)).toEqual([
			'LFR46A', 'LFR46B', 'LFR46C', 'LFR46D', 'LFR46E1', 'LFR46E2',
			'LFR46F1', 'LFR46F2', 'LFR46F3', 'LFR46G', 'LFR46N1', 'LFR46N2',
		]);
		expect(zones.map((z) => z.name).slice(9)).toEqual(['', 'CORBIERES', 'LACAUNE']);
	});
});

describe('the days an RTBA programme read in part reaches', () => {
	// A Wednesday programme, a night slot of it past midnight as the AIP
	// prints "THU : 0000-0059".
	const programme = (lines: string) => `Z0700/26 NOTAMN
Q) LFXX/QRRCA/IV/BO/W/000/065/4735N00508E062
A) LFEE LFFF B) 2611250900 C) 2611260059
E) ZONES AIRFORCE RTBA ACT
${lines}
F) SFC G) FL065`;

	it('reaches no day from a programme read whole, spaces around its marks read', () => {
		const whole = parseNotams(programme('ZONE R45A BOURGOGNE\n0900-1100:ACTIVE\nZONE R45S1 FRANCHE COMTE\n0000-0059:ACTIVE'));
		expect(rtbaUnreadDays(whole)).toEqual(new Set());
		const spaced = parseNotams(programme('ZONE R45A BOURGOGNE\n1230 - 1330 : ACTIVE'));
		expect([rtbaReadWhole(spaced[0]), rtbaZoneActivations(spaced[0]).length]).toEqual([true, 1]);
	});

	it('reads every window a line holds as a slot', () => {
		const [twice] = parseNotams(programme('ZONE R45A BOURGOGNE\n0900-1000:ACTIVE 1400-1500:ACTIVE'));
		expect(rtbaReadWhole(twice)).toBe(true);
		expect(rtbaZoneActivations(twice).map((z) => [iso(z.start), iso(z.end)])).toEqual([
			['2026-11-25T09:00:00.000Z', '2026-11-25T10:00:00.000Z'],
			['2026-11-25T14:00:00.000Z', '2026-11-25T15:00:00.000Z'],
		]);
		expect(rtbaActiveAt(twice, Date.parse('2026-11-25T14:30:00Z')).map((z) => z.airspaceId)).toEqual(['LFR45A']);
		// Other text beside them reads in part, its windows still slots.
		const [comma] = parseNotams(programme('ZONE R45A BOURGOGNE\n0900-1000:ACTIVE, 1400-1500:ACTIVE'));
		expect([rtbaReadWhole(comma), rtbaZoneActivations(comma).length]).toEqual([false, 2]);
	});

	it('reaches every day from B) to C) of a programme read in part', () => {
		// A zone with no window, a window under no zone, a line of another
		// kind, a window line holding more, a zone line whose name holds a
		// clock window, a header line holding more, no zone at all.
		for (const lines of [
			'ZONE R45A BOURGOGNE\nZONE R45C ARBOIS\n0900-1100:ACTIVE',
			'0900-1100:ACTIVE\nZONE R45C ARBOIS\n0900-1100:ACTIVE',
			'ZONE R45A BOURGOGNE\n0900-1100 ACTIVE',
			'ZONE R45A BOURGOGNE\n0900-1100:ACTIVE\nZONE R45C ARBOIS',
			'ZONE R45A BOURGOGNE\n0900-1100:ACTIVE EXC 1000-1030',
			'ZONE R45A BOURGOGNE 0900-1100:ACTIVE\n1400-1500:ACTIVE',
			'ZONES AIRFORCE RTBA ACT ZONE R45A BOURGOGNE 0900-1100:ACTIVE',
			'',
		]) {
			expect(rtbaUnreadDays(parseNotams(programme(lines))), lines).toEqual(new Set(['2026-11-25', '2026-11-26']));
		}
	});
});

describe('the days a NOTAM shaped as a programme reaches', () => {
	const notam = (q: string, e: string, bc = 'B) 2611250900 C) 2611260059') => `Z0701/26 NOTAMN
Q) LFXX/${q}/IV/BO/W/000/065/4735N00508E062
A) LFEE LFFF ${bc}
E) ${e}
F) SFC G) FL065`;
	// A fetch after Wednesday's and Thursday's releases.
	const knows = (unread: ReadonlySet<string>) =>
		knowsRtbaOver(
			{ fetch: { at: Date.parse('2026-11-25T18:00:00Z'), briefed: null, asked: null }, rtbaUnread: unread },
			{ from: Date.parse('2026-11-25T10:00:00Z'), to: Date.parse('2026-11-26T10:00:00Z') },
		);

	it('reaches every day from B) to C) of one the reader takes as no programme', () => {
		// The header spaced otherwise, another Q-code, zone lines under no header.
		for (const text of [
			notam('QRRCA', 'ZONES AIR FORCE RTBA ACT\nZONE R45A BOURGOGNE\n0900-1100:ACTIVE'),
			notam('QRRXX', 'ZONES AIRFORCE RTBA ACT\nZONE R45A BOURGOGNE\n0900-1100:ACTIVE'),
			notam('QRRCA', 'ZONE R45A BOURGOGNE\n0900-1100:ACTIVE'),
		]) {
			expect(rtbaUnreadDays(parseNotams(text)), text).toEqual(new Set(['2026-11-25', '2026-11-26']));
		}
	});

	it('reaches every day from a programme stating no start', () => {
		const days = rtbaUnreadDays(parseNotams(notam('QRRCA', 'ZONES AIRFORCE RTBA ACT\nZONE R45A BOURGOGNE\n0900-1100:ACTIVE', '')));
		expect(knows(days)).toBe(false);
		expect(knows(new Set())).toBe(true);
	});

	it('reads the programmes among the NOTAMs the parse leaves with no position', () => {
		// autorouter's row with no position becomes a NOTAM with no Q-line.
		const row: AutorouterRow = { ...Z0634_ROW };
		delete row.lat;
		delete row.lon;
		const unplaced: string[] = [];
		expect(parseNotams(rowToIcaoText(row), { onUnplaced: (text) => unplaced.push(text) })).toEqual([]);
		expect(rtbaUnreadDays([], unplaced)).toEqual(new Set(['2026-11-26', '2026-11-27']));
	});

	it('leaves the days of a NOTAM about the network in prose known', () => {
		const prose = notam('QRRXX', 'RTBA NETWORK: LOW LEVEL FLIGHTS ACTIVE BY DAY, SEE THE AZBA PROGRAMME', 'B) 2601010000 C) PERM');
		expect(rtbaUnreadDays([...parseNotams(prose), nonAct])).toEqual(new Set());
	});
});

describe('rtbaZoneActivations (anchoring)', () => {
	it('anchors each window to startDate, per-zone end times distinct', () => {
		const c = findZone(z0289, 'LFR45C');
		const s2 = findZone(z0289, 'LFR45S2');
		expect(iso(c.start)).toBe('2026-06-01T11:30:00.000Z');
		expect(iso(c.end)).toBe('2026-06-01T12:30:00.000Z');
		expect(iso(s2.end)).toBe('2026-06-01T13:30:00.000Z');
	});
	it('anchors identically from the French DU:/AU: form', () => {
		const en = findZone(z0289, 'LFR45C');
		const fr = findZone(z0289fr, 'LFR45C');
		expect(fr.start.getTime()).toBe(en.start.getTime());
		expect(fr.end.getTime()).toBe(en.end.getTime());
		expect(iso(findZone(z0289fr, 'LFR45S2').end)).toBe('2026-06-01T13:30:00.000Z');
	});
	it('rolls a midnight-crossing window onto the next UTC day', () => {
		const n2 = findZone(z0078, 'LFR45N2');
		const r69 = findZone(z0078, 'LFR69');
		expect(iso(n2.start)).toBe('2026-02-05T16:00:00.000Z');
		expect(iso(n2.end)).toBe('2026-02-06T06:38:00.000Z');
		expect(iso(r69.start)).toBe('2026-02-05T17:28:00.000Z');
		expect(iso(r69.end)).toBe('2026-02-06T00:59:00.000Z');
	});
});

describe('rtbaActiveAt (per-zone boundary)', () => {
	it('at 12:45Z includes the 1130-1330 zones, excludes the 1130-1230 zone', () => {
		const now = Date.parse('2026-06-01T12:45:00Z');
		const ids = rtbaActiveAt(z0289, now).map((z) => z.airspaceId);
		expect(ids).toContain('LFR45S2');
		expect(ids).not.toContain('LFR45C');
		expect(ids).toHaveLength(8);
	});
	it('is empty before the window opens and after it closes', () => {
		expect(rtbaActiveAt(z0289, Date.parse('2026-06-01T11:00:00Z'))).toHaveLength(0);
		expect(rtbaActiveAt(z0289, Date.parse('2026-06-01T14:00:00Z'))).toHaveLength(0);
	});
});

describe('rtbaActiveDuring (range overlap)', () => {
	it('a range spanning 1130-1330 includes every zone', () => {
		const ids = rtbaActiveDuring(
			z0289,
			Date.parse('2026-06-01T11:00:00Z'),
			Date.parse('2026-06-01T14:00:00Z'),
		).map((z) => z.airspaceId);
		expect(ids).toHaveLength(9);
		expect(ids).toContain('LFR45C');
		expect(ids).toContain('LFR45S2');
	});

	it('a range entirely before the windows is empty', () => {
		expect(
			rtbaActiveDuring(
				z0289,
				Date.parse('2026-06-01T09:00:00Z'),
				Date.parse('2026-06-01T11:00:00Z'),
			),
		).toHaveLength(0);
	});

	it('a range opening after 12:30 excludes the 1130-1230 zone', () => {
		const ids = rtbaActiveDuring(
			z0289,
			Date.parse('2026-06-01T12:45:00Z'),
			Date.parse('2026-06-01T13:00:00Z'),
		).map((z) => z.airspaceId);
		expect(ids).not.toContain('LFR45C');
		expect(ids).toHaveLength(8);
	});

	it('matches rtbaActiveAt for the degenerate instant (from === to)', () => {
		const now = Date.parse('2026-06-01T12:45:00Z');
		expect(rtbaActiveDuring(z0289, now, now).map((z) => z.airspaceId)).toEqual(
			rtbaActiveAt(z0289, now).map((z) => z.airspaceId),
		);
	});
});

describe('formatActivationWindow', () => {
	it('formats a same-day window', () => {
		const c = findZone(z0289, 'LFR45C');
		expect(formatActivationWindow(c.start, c.end)).toBe('11:30–12:30Z');
	});
	it('marks an overnight window with (+1)', () => {
		const r69 = findZone(z0078, 'LFR69');
		expect(formatActivationWindow(r69.start, r69.end)).toBe('17:28–00:59Z (+1)');
	});
	it('returns the dash placeholder when an endpoint is missing', () => {
		expect(formatActivationWindow(null, null)).toBe('–');
	});
});

describe('several windows per zone (LFFA-Z0303/26)', () => {
	it('parseRtbaZones emits one entry per window, in body order', () => {
		expect(
			parseRtbaZones(z0303).map(
				(z) => `${z.airspaceId} ${z.startHHMM}-${z.endHHMM}`,
			),
		).toEqual([
			'LFR45A 0800-1000',
			'LFR45A 2013-2259',
			'LFR45NS 0730-1000',
			'LFR45NS 2013-2359',
		]);
	});

	it('anchors both windows of a zone to the start day', () => {
		const a = rtbaZoneActivations(z0303).filter((z) => z.airspaceId === 'LFR45A');
		expect(a.map((z) => iso(z.start))).toEqual([
			'2026-06-09T08:00:00.000Z',
			'2026-06-09T20:13:00.000Z',
		]);
		expect(a.map((z) => iso(z.end))).toEqual([
			'2026-06-09T10:00:00.000Z',
			'2026-06-09T22:59:00.000Z',
		]);
	});

	it('is active during the EVENING window, not only the morning', () => {
		const ids = rtbaActiveAt(z0303, Date.parse('2026-06-09T21:00:00Z')).map(
			(z) => z.airspaceId,
		);
		expect(ids).toContain('LFR45A');
		expect(ids).toContain('LFR45NS');
	});

	it('is inactive in the gap between the morning and evening windows', () => {
		expect(rtbaActiveAt(z0303, Date.parse('2026-06-09T12:00:00Z'))).toHaveLength(0);
	});
});
