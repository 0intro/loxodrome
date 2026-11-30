/* A briefing records what it was asked for (FetchProvenance.asked): the
 * route tracks, whether each landed, the half-width its answer covers
 * around them, and the time it aimed at. A SOFIA briefing kept only its
 * period and its lost routes, so a route edited after the fetch still read
 * as briefed. And a bulletin loaded by hand says so (notamState.byHand),
 * the one thing that can be judged of it being its age. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SofiaNotam } from '$lib/sofia/client';

vi.mock('$lib/state/data.svelte', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/state/data.svelte')>()),
	ensureAirports: () => Promise.resolve([]),
	ensureAirspaces: () => Promise.resolve([]),
	ensureNavaids: () => Promise.resolve([]),
	firRingsLoaded: () => true,
}));
vi.mock('$lib/autorouter/viewport', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/autorouter/viewport')>()),
	routeIcaos: () => ({ airports: ['LFPN'], firs: ['LFFF'], overCap: false }),
}));

const { aerodromeBriefed, amendBriefing, clearNotams, commitBriefing, notamState, parseInput } = await import(
	'$lib/state/notam.svelte'
);
const { fetchRouteNotamsFromSofia } = await import('$lib/state/routeNotamFetch');
const { aerodromesOwed } = await import('$lib/state/briefing.svelte');
const { fetchNotamsForRoute } = await import('$lib/autorouter/fetch');
const { autorouter } = await import('$lib/autorouter/state.svelte');
const { routes, routeSettings } = await import('$lib/state/route.svelte');
const { flightPrep } = await import('$lib/state/flightPrep.svelte');
const { filter, setWindowMode } = await import('$lib/state/filter.svelte');
import type { Route, Waypoint } from '$lib/state/route.svelte';

const PROXY = 'https://proxy.test';

const wp = (id: string, lat: number, lon: number, ident?: string): Waypoint =>
	({ id, lat, lon, kind: ident ? 'airport' : 'free', ident, alt: 2500, altAuto: true }) as unknown as Waypoint;
const route = (id: string, waypoints: Waypoint[]): Route => ({ id, name: null, waypoints, selectedWaypointId: null });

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
		itemE: 'PJE WI 3NM ETAMPES.',
	};
}

/** SOFIA answering every PIB with an empty bulletin, the bodies kept. */
function serveBodies(): string[] {
	const bodies: string[] = [];
	vi.stubGlobal(
		'fetch',
		vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
			if (url.endsWith('/sofia/session')) {
				return Promise.resolve(new Response(JSON.stringify({ session: 'S1' })));
			}
			bodies.push(typeof init?.body === 'string' ? init.body : '');
			return Promise.resolve(
				new Response(JSON.stringify({ 'status.message': JSON.stringify({ nbNotams: 0, listnotams: {} }) })),
			);
		}),
	);
	return bodies;
}

function serve(handler: (url: string) => Response): void {
	vi.stubGlobal(
		'fetch',
		vi.fn((input: RequestInfo | URL) =>
			Promise.resolve(handler(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)),
		),
	);
}

const proxyUrl = autorouter.proxyUrl;
const radius = routeSettings.corridorRadiusNM;

beforeEach(() => {
	clearNotams();
	autorouter.proxyUrl = PROXY;
	routeSettings.corridorRadiusNM = 15;
	setWindowMode('now');
});

afterEach(() => {
	vi.unstubAllGlobals();
	autorouter.proxyUrl = proxyUrl;
	routeSettings.corridorRadiusNM = radius;
	routes.list = [];
	filter.query = '';
});

describe('a SOFIA briefing records the tracks it asked', () => {
	it('each with its path and whether it landed, and the width it covers', async () => {
		routes.list = [
			route('r1', [wp('a', 48.75, 2.11, 'LFPN'), wp('b', 47.9, 2.16, 'LFOZ')]),
			// No aerodrome to anchor on: SOFIA is never asked, the route is lost.
			route('r2', [wp('c', 48.5, 2.5), wp('d', 48.2, 2.9)]),
		];
		serve((url) =>
			url.endsWith('/sofia/session')
				? new Response(JSON.stringify({ session: 'S1' }))
				: new Response(
						JSON.stringify({
							'status.message': JSON.stringify({ nbNotams: 1, listnotams: { Other: { g: [record(3001)] } } }),
						}),
					),
		);
		await fetchRouteNotamsFromSofia();
		const asked = notamState.lastFetch?.asked;
		expect(asked?.aim).toBe('flight');
		expect(asked?.region.kind).toBe('tracks');
		if (asked?.region.kind !== 'tracks') {
			throw new Error('no tracks recorded');
		}
		expect(asked.region.tracks.map((t) => [t.label, t.landed, t.path.length, t.ends])).toEqual([
			['LFPN-LFOZ', true, 2, ['LFPN', 'LFOZ']],
			['?', false, 2, []],
		]);
		// 16 NM asked (15 rounded up, plus the token's minute), 0.7 of it the
		// rounding of a coordinate token.
		expect(asked.region.halfWidthNM).toBeCloseTo(15.3, 6);
		expect(asked.region.radiusNM).toBe(30);
	});

	it('asks the radius the plan sets, and records it', async () => {
		routes.list = [route('r1', [wp('a', 48.75, 2.11, 'LFPN'), wp('b', 47.9, 2.16, 'LFOZ')])];
		routeSettings.aerodromeRadiusNM = 45;
		const bodies: string[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
				const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
				if (url.endsWith('/sofia/session')) {
					return Promise.resolve(new Response(JSON.stringify({ session: 'S1' })));
				}
				bodies.push(typeof init?.body === 'string' ? init.body : '');
				return Promise.resolve(
					new Response(
						JSON.stringify({
							'status.message': JSON.stringify({ nbNotams: 1, listnotams: { Other: { g: [record(3002)] } } }),
						}),
					),
				);
			}),
		);
		try {
			await fetchRouteNotamsFromSofia();
		} finally {
			routeSettings.aerodromeRadiusNM = 30;
		}
		expect(bodies.map((b) => new URLSearchParams(b).get('radiusAD'))).toEqual(['45']);
		const asked = notamState.lastFetch?.asked;
		expect(asked?.region.kind === 'tracks' && asked.region.radiusNM).toBe(45);
	});

	it('names the aerodromes a track briefs whole: its first and last, and those it passes', async () => {
		routes.list = [
			route('r1', [
				wp('x', 48.9, 2.0),
				wp('a', 48.75, 2.11, 'LFPN'),
				wp('m', 48.38, 2.08, 'LFOX'),
				wp('b', 47.9, 2.16, 'LFOZ'),
				wp('y', 47.7, 2.2),
			]),
		];
		const bodies = serveBodies();
		await fetchRouteNotamsFromSofia();
		expect(bodies.map((b) => new URLSearchParams(b).getAll('alt[]'))).toEqual([['LFOX']]);
		const region = notamState.lastFetch?.asked?.region;
		expect(region?.kind === 'tracks' ? region.tracks.map((t) => t.ends) : null).toEqual([['LFPN', 'LFOZ', 'LFOX']]);
		expect(aerodromeBriefed({ ident: 'LFOX', lat: 48.38, lon: 2.08 })).toBe('full');
		// The radius rings the first and last aerodrome, never a free end.
		expect(region?.kind === 'tracks' ? region.tracks.map((t) => t.ringCentres) : null).toEqual([
			[
				{ lat: 48.75, lon: 2.11 },
				{ lat: 47.9, lon: 2.16 },
			],
		]);
	});

	it('asks a route SOFIA refused again without its alternates, then owes them by name', async () => {
		routes.list = [route('r1', [wp('a', 48.75, 2.11, 'LFPN'), wp('m', 48.38, 2.08, 'LFOX'), wp('b', 47.9, 2.16, 'LFOZ')])];
		flightPrep.perf.manualIcaos = ['LFZZ'];
		const alts: string[][] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
				const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
				if (url.endsWith('/sofia/session')) {
					return Promise.resolve(new Response(JSON.stringify({ session: 'S1' })));
				}
				const alt = new URLSearchParams(typeof init?.body === 'string' ? init.body : '').getAll('alt[]');
				alts.push(alt);
				// SOFIA's answer to an alternate it cannot place (LFZZ, measured
				// 2026-11-26): the whole request refused.
				const refused = { 'status.code': '500', 'status.message': 'Votre requête n’a pas abouti.' };
				const empty = { 'status.message': JSON.stringify({ nbNotams: 0, listnotams: {} }) };
				return Promise.resolve(
					alt.length > 0
						? new Response(JSON.stringify(refused), { status: 500 })
						: new Response(JSON.stringify(empty)),
				);
			}),
		);
		try {
			expect(await fetchRouteNotamsFromSofia()).toBe('committed');
			expect(alts).toEqual([['LFOX', 'LFZZ'], []]);
			const region = notamState.lastFetch?.asked?.region;
			expect(region?.kind === 'tracks' ? region.tracks.map((t) => [t.landed, t.ends]) : null).toEqual([
				[true, ['LFPN', 'LFOZ']],
			]);
			// LFOX is held as any field inside the corridor, LFZZ asked alone.
			expect(aerodromeBriefed({ ident: 'LFOX', lat: 48.38, lon: 2.08 })).toBe('thin');
			expect(aerodromesOwed()).toEqual(['LFZZ']);
		} finally {
			flightPrep.perf.manualIcaos = [];
		}
	}, 20_000);

	it('owes the added aerodromes by name when the route carrying them is lost', async () => {
		routes.list = [
			route('r1', [wp('a', 48.75, 2.11, 'LFPN'), wp('b', 47.9, 2.16, 'LFOZ')]),
			route('r2', [wp('c', 47.9, 2.16, 'LFOZ'), wp('d', 47.5, 1.5, 'LFOT')]),
		];
		flightPrep.perf.manualIcaos = ['LFOP'];
		vi.stubGlobal(
			'fetch',
			vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
				const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
				if (url.endsWith('/sofia/session')) {
					return Promise.resolve(new Response(JSON.stringify({ session: 'S1' })));
				}
				const first = new URLSearchParams(typeof init?.body === 'string' ? init.body : '').getAll('route[]')[0];
				const empty = { 'status.message': JSON.stringify({ nbNotams: 0, listnotams: {} }) };
				// The proxy turns LFPN-LFOZ away, a refusal it never retries.
				return Promise.resolve(
					first === 'LFPN' ? new Response('busy', { status: 429 }) : new Response(JSON.stringify(empty)),
				);
			}),
		);
		try {
			expect(await fetchRouteNotamsFromSofia()).toBe('committed');
			const region = notamState.lastFetch?.asked?.region;
			expect(region?.kind === 'tracks' ? region.tracks.map((t) => [t.landed, t.ends]) : null).toEqual([
				[false, ['LFPN', 'LFOZ', 'LFOP']],
				[true, ['LFOZ', 'LFOT']],
			]);
			expect(aerodromesOwed()).toEqual(['LFOP']);
		} finally {
			flightPrep.perf.manualIcaos = [];
		}
	}, 20_000);

	it("asks the performance page's aerodromes on the first route SOFIA can brief", async () => {
		routes.list = [
			route('r0', [wp('c', 48.5, 2.5), wp('d', 48.2, 2.9)]),
			route('r1', [wp('a', 48.75, 2.11, 'LFPN'), wp('b', 47.9, 2.16, 'LFOZ')]),
			route('r2', [wp('e', 47.9, 2.16, 'LFOZ'), wp('f', 47.5, 1.5, 'LFOT')]),
		];
		flightPrep.perf.manualIcaos = ['LFOP', 'LFOZ'];
		const bodies = serveBodies();
		try {
			await fetchRouteNotamsFromSofia();
		} finally {
			flightPrep.perf.manualIcaos = [];
		}
		// r0 holds no aerodrome and is never asked. LFOZ ends r1, so LFOP
		// alone rides it, and r2 asks none.
		expect(bodies.map((b) => new URLSearchParams(b).getAll('alt[]'))).toEqual([['LFOP'], []]);
		const region = notamState.lastFetch?.asked?.region;
		expect(region?.kind === 'tracks' ? region.tracks.map((t) => t.ends) : null).toEqual([
			[],
			['LFPN', 'LFOZ', 'LFOP'],
			['LFOZ', 'LFOT'],
		]);
	});

	it('aims at the period a typed custom range names', async () => {
		routes.list = [route('r1', [wp('a', 48.75, 2.11, 'LFPN'), wp('b', 47.9, 2.16, 'LFOZ')])];
		filter.window.fromDate = '2099-01-01';
		filter.window.fromTime = '08:00';
		filter.window.toDate = '2099-01-01';
		filter.window.toTime = '18:00';
		setWindowMode('custom');
		serve((url) =>
			url.endsWith('/sofia/session')
				? new Response(JSON.stringify({ session: 'S1' }))
				: new Response(JSON.stringify({ 'status.message': JSON.stringify({ nbNotams: 0, listnotams: {} }) })),
		);
		await fetchRouteNotamsFromSofia();
		expect(notamState.lastFetch?.asked?.aim).toBe('period');
	});
});

describe('an autorouter route fetch records its corridor', () => {
	it('every route landed, at the corridor it selected from', async () => {
		routes.list = [route('r1', [wp('a', 48.75, 2.11, 'LFPN'), wp('b', 47.9, 2.16, 'LFOZ')])];
		serve(() => new Response(JSON.stringify({ total: 0, rows: [] })));
		await fetchNotamsForRoute();
		const asked = notamState.lastFetch?.asked;
		if (asked?.region.kind !== 'tracks') {
			throw new Error('no tracks recorded');
		}
		expect(asked.region.halfWidthNM).toBe(15);
		// Its corridor carries every aerodrome inside it.
		expect(asked.region.tracks.map((t) => [t.label, t.landed, t.ends])).toEqual([['LFPN-LFOZ', true, null]]);
	});
});

describe('a bulletin loaded by hand says so', () => {
	const TEXT = `W0001/26 NOTAMN
Q) LFFF/QWPLW/IV/BO/W/000/115/4826N00209E003
A) LFFF B) 2601010000 C) PERM
E) PJE WI 3NM ETAMPES.
`;

	it('from its parse, kept by a re-parse and an aerodrome fetch, gone with a fetch', () => {
		vi.useFakeTimers();
		vi.setSystemTime(Date.UTC(2026, 10, 24, 9, 30));
		try {
			notamState.rawText = TEXT;
			parseInput();
			expect(notamState.byHand).toEqual({ at: Date.UTC(2026, 10, 24, 9, 30) });
			parseInput({ reparse: true });
			expect(notamState.byHand).toEqual({ at: Date.UTC(2026, 10, 24, 9, 30) });
			amendBriefing('LFPN', [], { source: 'sofia', at: Date.now(), briefed: { from: 0, to: 1 } }, () => null);
			expect(notamState.byHand).not.toBeNull();
			commitBriefing(TEXT, { source: 'sofia', kind: 'route', briefed: null });
			expect(notamState.byHand).toBeNull();
		} finally {
			vi.useRealTimers();
		}
	});

	it('only when it holds NOTAMs, and never past a Clear', () => {
		notamState.rawText = 'not a notam';
		parseInput();
		expect(notamState.byHand).toBeNull();
		notamState.rawText = TEXT;
		parseInput();
		expect(notamState.byHand).not.toBeNull();
		clearNotams();
		expect(notamState.byHand).toBeNull();
	});
});

describe('aerodromes fetched by name alone', () => {
	it('hold their own fields, and no other', () => {
		clearNotams();
		amendBriefing('LFOZ', [], { source: 'sofia', at: Date.now(), briefed: { from: Date.now(), to: Date.now() + 86_340_000 } }, () => true);
		expect(notamState.lastFetch).toBeNull();
		expect(aerodromeBriefed({ ident: 'LFOZ', lat: 47.897, lon: 2.163 })).toBe('full');
		expect(aerodromeBriefed({ ident: 'LFPN', lat: 48.752, lon: 2.106 })).toBe('none');
		clearNotams();
		expect(aerodromeBriefed({ ident: 'LFPN', lat: 48.752, lon: 2.106 })).toBeNull();
	});
});
