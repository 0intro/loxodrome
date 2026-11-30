/* One SOFIA PIB per route (sofia/fetch.ts), running whole SOFIA days of
 * 23 h 59 from its departure to the window's end, 96 h at most
 * (sofia/client.ts sofiaDurationMs): SOFIA honours a duration up to 9600,
 * and one long PIB held what the PIBs once chained over it held. So a
 * window rolling with the clock stays briefed for hours. The briefing is
 * stamped with the span every landed route got, and a route that failed
 * reads as lost. SOFIA is stubbed at the network. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SofiaNotam } from '$lib/sofia/client';

vi.mock('$lib/state/data.svelte', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/state/data.svelte')>()),
	ensureAirports: () => Promise.resolve([]),
	ensureAirspaces: () => Promise.resolve([]),
}));

const { SOFIA_DURATION_MS, SOFIA_MAX_DURATION_MS, sofiaDurationMs } = await import('$lib/sofia/client');
const { briefFromSofia, fetchAerodromeFromSofia } = await import('$lib/sofia/fetch');
const { coversWindow } = await import('$lib/notam/briefingVerdict');
const { clearNotams, notamState } = await import('$lib/state/notam.svelte');
const { autorouter } = await import('$lib/autorouter/state.svelte');
const { sofia } = await import('$lib/sofia/state.svelte');

const H = 3_600_000;
const T = Date.UTC(2026, 10, 24, 9, 0);
const DEP = Date.UTC(2026, 10, 25, 6, 30);
/** One SOFIA day: 23 h 59. */
const DAY = (23 * 60 + 59) * 60_000;

function record(number: number): SofiaNotam {
	return {
		id: `S${number}`,
		series: 'W',
		number,
		year: 26,
		type: 'N',
		qLine: { fir: 'LFFF', code23: 'WP', code45: 'LW', traffic: 'IV', purpose: 'BO', scope: 'W', lower: 0, upper: 115 },
		coordinates: '4826N00209E',
		radius: 3,
		itemA: 'LFFF',
		startValidity: '2026-01-01T00:00:00Z',
		endValidity: 'PERM',
		itemE: `PJE ${number}.`,
	};
}

/** Every PIB asked: its first token, departure and duration (HHMM).
 *  `answer` gives each its NOTAMs, a 429 for null. */
let asked: { token: string; departure: number; duration: string }[] = [];
let answer: (token: string) => SofiaNotam[] | null = () => [];
function departureOf(body: URLSearchParams): number {
	const d = /^(\d\d)-(\d\d)-(\d{4})$/.exec(body.get('departure_date') ?? '');
	const t = /^(\d\d)(\d\d)$/.exec(body.get('departure_time') ?? '');
	return d && t ? Date.UTC(+d[3], +d[2] - 1, +d[1], +t[1], +t[2]) : NaN;
}
beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(T);
	clearNotams();
	asked = [];
	answer = () => [];
	autorouter.proxyUrl = 'https://proxy.test';
	vi.stubGlobal(
		'fetch',
		vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.endsWith('/sofia/session')) {
				return Promise.resolve(new Response(JSON.stringify({ session: 'S1' })));
			}
			const body = new URLSearchParams(typeof init?.body === 'string' ? init.body : '');
			const token = body.getAll('route[]')[0] ?? '';
			asked.push({ token, departure: departureOf(body), duration: body.get('duration') ?? '' });
			const list = answer(token);
			if (list === null) {
				return Promise.resolve(new Response('busy', { status: 429 }));
			}
			const status = JSON.stringify({ nbNotams: list.length, listnotams: { Other: { g: list } } });
			return Promise.resolve(new Response(JSON.stringify({ 'status.message': status })));
		}),
	);
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const track = (from: string, to: string) => ({
	label: `${from}-${to}`,
	points: [
		{ token: from, aerodrome: true },
		{ token: to, aerodrome: true },
	],
	path: [
		{ lat: 48.75, lon: 2.1 },
		{ lat: 47.9, lon: 2.16 },
	],
});
const brief = (tracks: ReturnType<typeof track>[], to: number, from = DEP) =>
	briefFromSofia(tracks, { widthNM: 15, radiusNM: 30, window: { from, to }, kind: 'route', aim: 'flight' });

describe('how long a PIB runs', () => {
	it('whole SOFIA days to the window’s end, 96 h at most, a day for an open window', () => {
		expect(SOFIA_DURATION_MS).toBe(DAY);
		expect(sofiaDurationMs(DEP, DEP + 30_000)).toBe(DAY);
		expect(sofiaDurationMs(DEP, DEP + 5 * H)).toBe(DAY);
		// A whole day ends a millisecond short of midnight: one SOFIA day
		// covers it, short by the minute the verdict allows.
		expect(sofiaDurationMs(DEP, DEP + 24 * H - 1)).toBe(DAY);
		expect(sofiaDurationMs(DEP, DEP + 24 * H + 60_000)).toBe(2 * DAY);
		expect(sofiaDurationMs(DEP, DEP + 40 * H)).toBe(2 * DAY);
		expect(sofiaDurationMs(DEP, DEP + 72 * H)).toBe(4 * DAY);
		expect(sofiaDurationMs(DEP, DEP + 6 * 24 * H)).toBe(SOFIA_MAX_DURATION_MS);
		expect(SOFIA_MAX_DURATION_MS).toBe(96 * H);
		expect(sofiaDurationMs(DEP, Infinity)).toBe(DAY);
	});
});

describe('a window within a day', () => {
	it('takes one SOFIA day, which a window rolling with the clock stays inside', async () => {
		answer = () => [record(1)];
		expect(await brief([track('LFPN', 'LFOZ')], DEP + 5 * H)).toBe('committed');
		expect(asked).toEqual([{ token: 'LFPN', departure: DEP, duration: '2359' }]);
		const briefed = notamState.lastFetch?.briefed;
		expect(briefed).toEqual({ from: DEP, to: DEP + DAY });
		// During the flight the window starts at the current minute and keeps
		// its length (briefingWindow): two minutes on, and twelve hours on, the
		// briefing still covers it.
		for (const later of [2 * 60_000, 12 * H]) {
			const span = { from: DEP + later, to: DEP + later + 5 * H };
			expect(briefed && coversWindow(briefed, span, T, DEP + later)).toBe(true);
		}
	});

	it('refuses a window ending before the earliest departure SOFIA reads', async () => {
		expect(await brief([track('LFPN', 'LFOZ')], T + 30_000, T - 10 * 60_000)).toBe('skipped');
		expect(asked).toEqual([]);
		expect(sofia.error).not.toBeNull();
	});
});

describe('a window longer than a day', () => {
	it('takes one PIB a route, the whole days reaching its end, and stamps that span', async () => {
		answer = () => [record(1), record(2)];
		expect(await brief([track('LFPN', 'LFOZ')], DEP + 40 * H)).toBe('committed');
		expect(asked).toEqual([{ token: 'LFPN', departure: DEP, duration: '4758' }]);
		expect(notamState.notams.map((n) => n.id).sort()).toEqual(['W0001/26', 'W0002/26']);
		expect(notamState.lastFetch?.briefed).toEqual({ from: DEP, to: DEP + 2 * DAY });
	});

	it('is briefed for its first 96 h past that, which the period then says', async () => {
		answer = () => [record(1)];
		expect(await brief([track('LFPN', 'LFOZ')], DEP + 6 * 24 * H)).toBe('committed');
		expect(asked.map((a) => a.duration)).toEqual(['9600']);
		expect(notamState.lastFetch?.briefed).toEqual({ from: DEP, to: DEP + 96 * H });
	});

	it('counts a route that failed as lost, keeping what the others brought', async () => {
		answer = (token) => (token === 'LFOZ' ? null : [record(10)]);
		expect(await brief([track('LFPN', 'LFOZ'), track('LFOZ', 'LFOQ')], DEP + 40 * H)).toBe('committed');
		const asks = notamState.lastFetch?.asked;
		expect(asks?.region.kind === 'tracks' && asks.region.tracks.map((tr) => tr.landed)).toEqual([true, false]);
		expect(notamState.gaps?.routes.map((g) => g.label)).toEqual(['LFOZ-LFOQ']);
		expect(notamState.lastFetch?.briefed).toEqual({ from: DEP, to: DEP + 2 * DAY });
		expect(notamState.notams.map((n) => n.id)).toEqual(['W0010/26']);
	}, 20_000);

	it('commits nothing when no route landed', async () => {
		answer = () => null;
		expect(await brief([track('LFPN', 'LFOZ')], DEP + 40 * H)).toBe('failed');
		expect(notamState.notams).toEqual([]);
		expect(notamState.lastFetch).toBeNull();
		expect(sofia.error).not.toBeNull();
	});

});

describe('an aerodrome fetched by name', () => {
	it('is asked one PIB of whole days too, its span the one asked', async () => {
		answer = () => [{ ...record(1), itemA: 'LFOQ' }];
		const got = await fetchAerodromeFromSofia('LFOQ', DEP, new AbortController().signal, undefined, DEP + 40 * H);
		expect(asked).toEqual([{ token: 'LFOQ', departure: DEP, duration: '4758' }]);
		expect(got.answer.length).toBe(1);
		expect(got.briefed).toEqual({ from: DEP, to: DEP + 2 * DAY });
	});
});
