/* The France-wide zone NOTAMs (state/zoneNotams.svelte.ts, the proxy's
 * /notam/fr-zones): the answer's rows read as the NOTAMs they are and join
 * the loaded briefing's for the activation joins, each once. A zone the
 * answer leaves silent keeps its reading (tests/zoneActivity.spec.ts). A
 * NOTAM of the answer creating a zone of its own is drawn beside the
 * briefing's, addressed by a negative index, and an open panel follows it
 * across a refresh. The map loads the airspaces for the zones it activates,
 * every category off and no briefing loaded. */

import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	applyZoneAnswer,
	refreshZoneNotams,
	scheduleZoneRefresh,
	ZONE_FETCH_TIMEOUT_MS,
	ZONE_MAX_AGE_MS,
	ZONE_REFRESH_MS,
	zoneAnswerCutAt,
	zoneNotamState,
} from '$lib/state/zoneNotams.svelte';
import { rowToIcaoText, type AutorouterRow } from '$lib/autorouter/client';
import {
	answerAreaNotams,
	answerKnowsRtba,
	answerRtbaUntil,
	briefingRtbaUnread,
	clearNotams,
	commitBriefing,
	drawnNotams,
	joinNotams,
	notamAt,
	notamIndexById,
	notamState,
	selectedNotam,
} from '$lib/state/notam.svelte';
import { ui } from '$lib/state/ui.svelte';
import { parseNotams } from '$lib/notam/parser';
import { R2724_ROW, Z0634_ROW } from './helpers/azbaProgramme';

const T = Date.UTC(2026, 10, 23, 10);

// R2724/26, LF-R 174 activated Monday to Friday, as autorouter rows it.
const ROW = {
	series: 'R',
	number: 2724,
	year: 26,
	code23: 'RT',
	code45: 'CA',
	itema: 'LFRR',
	itemd: 'MON-FRI H24',
	iteme: 'LF-R 174 ACTIVE.',
	startvalidity: T / 1000 - 86_400,
	endvalidity: T / 1000 + 30 * 86_400,
	fir: 'LFRR',
	traffic: 'IV',
	purpose: 'BO',
	scope: 'W',
	lower: 0,
	upper: 30,
	lat: 47.9,
	lon: -2.1,
	radius: 5,
};

// R3338/26 (LFFF, 2026-11-22), ZRT 'EXTEL 14', a zone its own text draws.
const ZRT = {
	series: 'R',
	number: 3338,
	year: 26,
	code23: 'RT',
	code45: 'CA',
	itema: 'LFFF',
	iteme: "TEMPORARY RESTRICTED AREA (ZRT) 'EXTEL 14' FOR MICRODRONE ACT :\n1/ LATERAL LIMITS :\n483527N 0041354E\n483819N 0042619E\n483207N 0043448E\n482512N 0041658E\n483527N 0041354E",
	startvalidity: T / 1000 - 3600,
	endvalidity: T / 1000 + 86_400,
	fir: 'LFFF',
	traffic: 'IV',
	purpose: 'BO',
	scope: 'W',
	lower: 0,
	upper: 15,
	lat: 48.5,
	lon: 4.4,
	radius: 9,
};

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(T);
});

afterEach(() => {
	vi.useRealTimers();
	ui.detail = null;
	zoneNotamState.at = null;
	zoneNotamState.notams = [];
	zoneNotamState.positionless = [];
	zoneNotamState.complete = true;
	notamState.notams = [];
});

describe('the zone answer', () => {
	it('reads its rows as NOTAMs and joins the briefing, each once', () => {
		applyZoneAnswer(T, [ROW]);
		expect(zoneNotamState.notams.map((n) => n.id)).toContain('R2724/26');
		expect(joinNotams().map((n) => n.id)).toEqual(zoneNotamState.notams.map((n) => n.id));
		notamState.notams = [...zoneNotamState.notams];
		expect(joinNotams().filter((n) => n.id === 'R2724/26')).toHaveLength(zoneNotamState.notams.filter((n) => n.id === 'R2724/26').length);
	});

	it('draws the zones it creates apart from the briefing, and finds each NOTAM by id', () => {
		applyZoneAnswer(T, [ROW, ZRT]);
		// R2724/26 activates LF-R 174 and draws through it, R3338/26 draws.
		expect(answerAreaNotams().map((e) => [e.notam.id, e.index])).toEqual([['R3338/26', -2]]);
		expect(notamAt(-2)?.id).toBe('R3338/26');
		expect([notamIndexById('R2724/26'), notamIndexById('R3338/26'), notamIndexById('A0001/26')]).toEqual([-1, -2, null]);
		expect(drawnNotams()).toBe(drawnNotams());
		expect(drawnNotams().map((e) => e.index)).toEqual([-2]);
		// The briefing's own copy is the one drawn.
		notamState.notams = [zoneNotamState.notams[1]];
		expect(answerAreaNotams()).toEqual([]);
		expect(notamIndexById('R3338/26')).toBe(0);
	});

	it("knows a NOTAM by its location and number, apart from another State's of the same number", () => {
		// Spain's R3486/26 in the briefing beside France's in the answer
		// (2026-11-22): two parses, neither labelling the collision.
		notamState.notams = parseNotams(`R3486/26 NOTAMN
Q) LECM/QWULW/IV/BO/W/000/030/4321N00255W005
A) LESO B) 2611230800 C) 2611231600
E) UAS ACTIVITY.`);
		applyZoneAnswer(T, [{ ...ROW, number: 3486, iteme: 'LF-R13C GAVRES QUIBERON ACTIVATED.' }]);
		expect(joinNotams().map((n) => n.id)).toEqual(['R3486/26', 'LFRR-R3486/26']);
		expect([notamAt(-1)?.id, notamIndexById('LFRR-R3486/26')]).toEqual(['LFRR-R3486/26', -1]);
		// A pasted bulletin writes its office before the number: one NOTAM.
		notamState.notams = parseNotams(`LFFA-R2724/26
Q) LFRR/QRTCA/IV/BO/W/000/030/4754N00206W005
A) LFRR
B) 2611220800 C) 2612230800
D) MON-FRI H24
E) LF-R 174 ACTIVE.`);
		applyZoneAnswer(T, [ROW]);
		expect(joinNotams().map((n) => n.id)).toEqual(['LFFA-R2724/26']);
	});

	it('keeps an open panel on its NOTAM across a refresh, and closes it once the NOTAM is gone', () => {
		applyZoneAnswer(T, [ROW, ZRT]);
		ui.detail = { kind: 'notam', index: -2 };
		applyZoneAnswer(T + 300_000, [{ ...ROW, number: 9999 }, ROW, ZRT]);
		expect([ui.detail?.kind === 'notam' && ui.detail.index, selectedNotam()?.id]).toEqual([-3, 'R3338/26']);
		applyZoneAnswer(T + 600_000, [ROW]);
		expect(ui.detail).toBeNull();
	});

	// A view change asks again at once, throttled, and restarts no period:
	// the next fetch comes ZONE_REFRESH_MS after the last, where a fresh
	// interval from the view change would put it nearly twice that later.
	it('keeps its period across a view change', async () => {
		vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
		vi.setSystemTime(T);
		const fetchMock = vi.fn(() => Promise.resolve(new Response(JSON.stringify({ at: Date.now(), rows: [] }), { status: 200 })));
		vi.stubGlobal('fetch', fetchMock);
		try {
			const ask = () => void refreshZoneNotams();
			ask();
			let cancel = scheduleZoneRefresh(ask);
			expect(fetchMock).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(ZONE_REFRESH_MS - 1000);
			cancel();
			ask();
			cancel = scheduleZoneRefresh(ask);
			expect(fetchMock).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(1000);
			expect(fetchMock).toHaveBeenCalledTimes(2);
			cancel();
		} finally {
			vi.unstubAllGlobals();
		}
	});

	// The stacked-NOTAM menu selects by index: a new answer closes it, as a
	// new briefing does.
	it('closes the stacked-NOTAM menu at a new answer', async () => {
		const { notamMenu, openNotamMenu } = await import('$lib/state/notamMenu.svelte');
		applyZoneAnswer(T, [ROW, ZRT]);
		openNotamMenu([{ notam: zoneNotamState.notams[1], index: -2 }], 10, 10);
		applyZoneAnswer(T + 300_000, [{ ...ROW, number: 9999 }, ROW, ZRT]);
		expect([notamMenu.open, notamMenu.items]).toEqual([false, []]);
	});

	// The panel's way back and the Q-radius circle follow their NOTAMs too.
	it('moves the way back and the Q-radius circle with their NOTAMs across a refresh', () => {
		applyZoneAnswer(T, [ROW, ZRT]);
		ui.detail = { kind: 'airport', id: 'LFPO' };
		ui.detailBack = { kind: 'notam', index: -2 };
		ui.qRadiusIndex = -1;
		applyZoneAnswer(T + 300_000, [{ ...ROW, number: 9999 }, ROW, ZRT]);
		expect([ui.detailBack, ui.qRadiusIndex]).toEqual([{ kind: 'notam', index: -3 }, -2]);
		applyZoneAnswer(T + 600_000, [ROW]);
		expect([ui.detailBack, ui.qRadiusIndex]).toEqual([null, -1]);
		ui.qRadiusIndex = null;
	});

	// A briefing committed under an answer's open panel leaves it on its
	// NOTAM, and moves it to the briefing's copy once the briefing holds it.
	it('keeps an open panel on an answer NOTAM across a briefing commit', () => {
		applyZoneAnswer(T, [ROW, ZRT]);
		ui.detail = { kind: 'notam', index: -2 };
		ui.qRadiusIndex = -2;
		const other = 'A0001/26 NOTAMN\nQ) LFFF/QMRLC/IV/NBO/A/000/999/4843N00222E005\nA) LFPO B) 2611230000 C) 2611302359\nE) RWY 06/24 CLOSED.';
		commitBriefing(other, { source: 'autorouter', kind: 'route', briefed: null });
		expect([ui.detail?.kind === 'notam' && ui.detail.index, ui.qRadiusIndex, selectedNotam()?.id]).toEqual([-2, -2, 'R3338/26']);
		commitBriefing(`${other}\n\n${rowToIcaoText(ZRT)}`, { source: 'autorouter', kind: 'route', briefed: null });
		const d = ui.detail;
		expect([d?.kind === 'notam' && d.index >= 0, selectedNotam()?.id]).toEqual([true, 'R3338/26']);
		clearNotams();
		ui.qRadiusIndex = null;
	});

	// Live data holds while the map keeps it fresh: an answer the map stopped
	// asking for would hold its activations for the session.
	it('lets an answer go once no newer one follows within ZONE_MAX_AGE_MS', () => {
		vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
		vi.setSystemTime(T);
		applyZoneAnswer(T, [ROW, ZRT]);
		vi.advanceTimersByTime(10 * 60_000);
		applyZoneAnswer(T + 10 * 60_000, [ROW, ZRT]);
		ui.detail = { kind: 'notam', index: -2 };
		vi.advanceTimersByTime(ZONE_MAX_AGE_MS - 60_000);
		expect(zoneNotamState.notams.length).toBe(2);
		vi.advanceTimersByTime(60_000);
		expect([zoneNotamState.notams, zoneNotamState.at, ui.detail]).toEqual([[], null, null]);
		// An answer cut short with no row lapses too, and its notice with it.
		applyZoneAnswer(T, [], false);
		expect(zoneAnswerCutAt()).toBe(T);
		vi.advanceTimersByTime(ZONE_MAX_AGE_MS);
		expect([zoneAnswerCutAt(), zoneNotamState.at, zoneNotamState.complete]).toEqual([null, null, true]);
	});

	it('leaves the held answer to its own lapse when the rows of a newer one throw', () => {
		vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
		vi.setSystemTime(T);
		applyZoneAnswer(T, [ROW, ZRT]);
		vi.advanceTimersByTime(10 * 60_000);
		expect(() => applyZoneAnswer(T + 10 * 60_000, [null as unknown as AutorouterRow])).toThrow();
		expect([zoneNotamState.at, zoneNotamState.notams.length]).toEqual([T, 2]);
		vi.advanceTimersByTime(ZONE_MAX_AGE_MS - 10 * 60_000);
		expect([zoneNotamState.notams, zoneNotamState.at]).toEqual([[], null]);
	});
});

describe('the map under the zone answer', () => {
	it('loads the airspaces for the zones the answer activates and those always shown, every category off and no briefing', () => {
		const src = readFileSync('src/lib/components/MapView.svelte', 'utf8');
		const at = src.indexOf('const needed =');
		expect(at).toBeGreaterThan(0);
		const needed = src.slice(at, src.indexOf(';', at)).replace(/\s+/g, ' ');
		expect(needed).toBe(
			"const needed = anyOn || routeOnlyActive || filter.zoneShow !== 'none' || notamState.notams.length > 0 || zoneNotamState.notams.length > 0 || dataState.airspacesLoaded",
		);
	});

	it('loads the airspaces and the supplements for the zones always shown, in both apps', () => {
		const viewer = readFileSync('src/lib/components/NotamMapView.svelte', 'utf8');
		const at = viewer.indexOf('const needed =');
		expect(viewer.slice(at, viewer.indexOf(';', at))).toContain("filter.zoneShow !== 'none'");
		// The viewer asks for the answer too, and loads the airspaces it
		// activates with every category off and no briefing, as MapView does.
		expect(viewer.slice(at, viewer.indexOf(';', at))).toContain('zoneNotamState.notams.length > 0');
		for (const file of ['src/lib/components/MapView.svelte', 'src/lib/components/NotamMapView.svelte']) {
			expect(readFileSync(file, 'utf8'), file).toContain("if ((layers.supaip || filter.zoneShow !== 'none') && !dataState.supaipLoaded) {");
		}
	});
});

describe('the RTBA programme in the answer', () => {
	const ms = (iso: string): number => Date.parse(iso);

	it('knows the days a briefing would, from its own time on', () => {
		// Thursday's answer of 12:06Z holds Thursday's programme, and came
		// after Thursday's release (Wednesday 17:30Z).
		applyZoneAnswer(ms('2026-11-26T12:06:00Z'), [Z0634_ROW]);
		expect(answerKnowsRtba(ms('2026-11-26T12:10:00Z'), ms('2026-11-26T23:00:00Z'))).toBe(true);
		// A programme leaves the answer as its slots end: the morning before
		// the answer is left to the briefing.
		expect(answerKnowsRtba(ms('2026-11-26T09:00:00Z'), ms('2026-11-26T09:00:00Z'))).toBe(false);
		// Friday's comes out Thursday at 17:30Z, after the answer.
		expect(answerKnowsRtba(ms('2026-11-26T23:00:00Z'), ms('2026-11-27T09:00:00Z'))).toBe(false);
		expect(answerRtbaUntil(ms('2026-11-26T12:10:00Z'))).toBe(ms('2026-11-27T00:00:00Z') - 1);
	});

	it('knows a day by its release alone, whatever programme it holds before it', () => {
		// A programme out early speaks for its own slots alone: the network's
		// other sections may still be to come.
		applyZoneAnswer(ms('2026-11-25T16:00:00Z'), [Z0634_ROW]);
		expect(answerKnowsRtba(ms('2026-11-26T10:00:00Z'), ms('2026-11-26T10:00:00Z'))).toBe(false);
		applyZoneAnswer(ms('2026-11-25T16:00:00Z'), [R2724_ROW]);
		expect(answerKnowsRtba(ms('2026-11-26T10:00:00Z'), ms('2026-11-26T10:00:00Z'))).toBe(false);
		applyZoneAnswer(ms('2026-11-25T18:00:00Z'), [R2724_ROW]);
		expect(answerKnowsRtba(ms('2026-11-26T10:00:00Z'), ms('2026-11-26T10:00:00Z'))).toBe(true);
	});

	it('reads an answer the proxy cut short for its activations alone', async () => {
		applyZoneAnswer(ms('2026-11-26T12:06:00Z'), [Z0634_ROW], false);
		expect(answerKnowsRtba(ms('2026-11-26T12:10:00Z'), ms('2026-11-26T12:10:00Z'))).toBe(false);
		expect(joinNotams().map((n) => n.id)).toContain('Z0634/26');
		// The zones list says so, by the answer's time.
		expect(zoneAnswerCutAt()).toBe(ms('2026-11-26T12:06:00Z'));
		// The proxy's word, true or false, and an answer stating none, read
		// as cut.
		const answer = (body: object) => vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status: 200 })));
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(ms('2026-11-26T12:08:00Z'));
		vi.stubGlobal('fetch', answer({ at: ms('2026-11-26T12:06:00Z'), rows: [Z0634_ROW], complete: false }));
		try {
			await refreshZoneNotams(T + 10 * ZONE_REFRESH_MS);
			expect([zoneNotamState.complete, zoneNotamState.notams.length]).toEqual([false, 1]);
			vi.stubGlobal('fetch', answer({ at: ms('2026-11-26T12:06:00Z'), rows: [Z0634_ROW], complete: true }));
			await refreshZoneNotams(T + 20 * ZONE_REFRESH_MS);
			expect([zoneNotamState.complete, zoneAnswerCutAt()]).toEqual([true, null]);
			expect(answerKnowsRtba(ms('2026-11-26T12:10:00Z'), ms('2026-11-26T12:10:00Z'))).toBe(true);
			vi.stubGlobal('fetch', answer({ at: ms('2026-11-26T12:06:00Z'), rows: [Z0634_ROW] }));
			await refreshZoneNotams(T + 30 * ZONE_REFRESH_MS);
			expect([zoneNotamState.complete, zoneAnswerCutAt()]).toEqual([false, ms('2026-11-26T12:06:00Z')]);
			// A body of another shape is a failure: the answer held stays.
			vi.stubGlobal('fetch', answer({ error: 'busy' }));
			await refreshZoneNotams(T + 40 * ZONE_REFRESH_MS);
			expect([zoneNotamState.error, zoneNotamState.notams.length]).toEqual(['malformed answer', 1]);
		} finally {
			vi.unstubAllGlobals();
			vi.useRealTimers();
		}
	});

	it('reads a programme it holds with no position as unread, as a briefing does', () => {
		// autorouter's row with no position parses to no NOTAM: the
		// programme is read from its text.
		const row: AutorouterRow = { ...Z0634_ROW };
		delete row.lat;
		delete row.lon;
		applyZoneAnswer(ms('2026-11-26T12:06:00Z'), [R2724_ROW, row]);
		expect(answerKnowsRtba(ms('2026-11-26T12:10:00Z'), ms('2026-11-26T12:10:00Z'))).toBe(false);
		applyZoneAnswer(ms('2026-11-26T12:06:00Z'), [R2724_ROW]);
		commitBriefing(rowToIcaoText(row), { source: 'autorouter', kind: 'viewport', briefed: null, asked: null });
		expect(briefingRtbaUnread()).toEqual(new Set(['2026-11-26', '2026-11-27']));
		expect(answerKnowsRtba(ms('2026-11-26T12:10:00Z'), ms('2026-11-26T12:10:00Z'))).toBe(false);
		clearNotams();
	});

	it('ends an ask at ZONE_FETCH_TIMEOUT_MS, and asks again at the next refresh', async () => {
		const stop = new AbortController();
		const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(stop.signal);
		let calls = 0;
		vi.stubGlobal('fetch', (_url: string, init?: RequestInit) => {
			calls++;
			const signal = init?.signal;
			if (calls > 1) {
				return Promise.resolve(new Response(JSON.stringify({ at: T, rows: [ROW], complete: true })));
			}
			return new Promise<Response>((_resolve, reject) => signal?.addEventListener('abort', () => reject(signal.reason as Error)));
		});
		try {
			const stalled = refreshZoneNotams(T + 60 * ZONE_REFRESH_MS);
			expect(timeout).toHaveBeenCalledWith(ZONE_FETCH_TIMEOUT_MS);
			stop.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
			await stalled;
			expect(zoneNotamState.error).toBe('The operation was aborted due to timeout');
			await refreshZoneNotams(T + 61 * ZONE_REFRESH_MS);
			expect([calls, zoneNotamState.notams.length, zoneNotamState.error]).toEqual([2, 1, null]);
		} finally {
			timeout.mockRestore();
			vi.unstubAllGlobals();
		}
	});

	it('says nothing while it holds no NOTAM, its time kept', () => {
		applyZoneAnswer(ms('2026-11-26T12:06:00Z'), []);
		expect([
			zoneNotamState.at,
			answerKnowsRtba(ms('2026-11-26T12:10:00Z'), ms('2026-11-26T12:10:00Z')),
			answerRtbaUntil(ms('2026-11-26T12:10:00Z')),
		]).toEqual([ms('2026-11-26T12:06:00Z'), false, null]);
	});
});
