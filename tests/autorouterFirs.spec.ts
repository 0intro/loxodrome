/* The FIRs an autorouter fetch asks are read off the FIR-family rows by
 * their ICAO indicator (firIdent), the identity the merge dedupes them by.
 * NATS files the London and Scottish FIRs as EGTT001 and EGPX001, which
 * shadow pruatlas's EGTT and EGPX in the merge, and the selection tested
 * the raw id against four letters: a briefing over the UK asked neither
 * FIR, and held no NOTAM filed under them. Read here over the shipped uk
 * and pruatlas rows, merged as the app merges them. */

import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { rowToAirspace, type Airspace } from '$lib/data/airspaces';
import type { Publisher } from '$lib/data/publishers';
import { mergeAirspaces } from '$lib/data/airspaceMerge';

const { state, AIRPORTS } = vi.hoisted(() => ({
	state: { airspaces: [] as Airspace[] },
	AIRPORTS: [
		{ ident: 'EGLL', type: 'large_airport', lat: 51.4706, lon: -0.4619 },
		{ ident: 'EGCC', type: 'large_airport', lat: 53.3537, lon: -2.275 },
		{ ident: 'EGPH', type: 'large_airport', lat: 55.95, lon: -3.3725 },
	],
}));
vi.mock('$lib/state/data.svelte', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/state/data.svelte')>()),
	ensureAirports: () => Promise.resolve(AIRPORTS),
	ensureAirspaces: () => Promise.resolve(state.airspaces),
	ensureNavaids: () => Promise.resolve([]),
	firRingsLoaded: () => true,
	getAirports: () => AIRPORTS,
	getAirspaces: () => state.airspaces,
	airportByIdent: (ident: string) => AIRPORTS.find((a) => a.ident === ident.toUpperCase()) ?? null,
}));

const { routeIcaos, viewportCoverage, viewportIcaos } = await import('$lib/autorouter/viewport');
const { fetchNotamsForIdents } = await import('$lib/autorouter/fetch');
const { autorouter } = await import('$lib/autorouter/state.svelte');
const { mapState } = await import('$lib/state/map.svelte');

function shipped(file: string, source: Publisher): Airspace[] {
	const rows = (JSON.parse(readFileSync(`public/data/${file}`, 'utf8')) as { rows: unknown[][] }).rows;
	return rows.map((r) => rowToAirspace(r, source)).filter((a): a is Airspace => a !== null);
}

beforeAll(() => {
	// The national AIP first, then the worldwide rings: publishAirspaces's order.
	state.airspaces = mergeAirspaces([shipped('uk-airspaces.json', 'uk'), shipped('pruatlas-firs.json', 'pruatlas')]);
});

afterEach(() => {
	vi.unstubAllGlobals();
	mapState.map = null;
	autorouter.error = null;
	autorouter.lastKind = null;
});

const at = (ident: string) => {
	const a = AIRPORTS.find((x) => x.ident === ident)!;
	return { lat: a.lat, lon: a.lon };
};

describe('the FIRs an autorouter fetch asks over the UK', () => {
	it('keep NATS rows in the merge, shadowing pruatlas’s', () => {
		const firs = state.airspaces.filter((a) => a.category === 'fir' && /^EG(TT|PX)/.test(a.id)).map((a) => a.id);
		expect(firs.sort()).toEqual(['EGPX001', 'EGTT001']);
	});

	it('name the London FIR along a route inside it, and the Scottish one past it', () => {
		expect(routeIcaos([at('EGLL'), at('EGCC')], 15).firs).toEqual(['EGTT']);
		expect(routeIcaos([at('EGCC'), at('EGPH')], 15).firs.sort()).toEqual(['EGPX', 'EGTT']);
	});

	it('name the London FIR for a view over London, and count it on the line', () => {
		const bounds = { getSouth: () => 51.2, getNorth: () => 51.8, getWest: () => -0.8, getEast: () => 0.2 };
		mapState.map = { getBounds: () => bounds } as unknown as typeof mapState.map;
		expect(viewportIcaos().firs).toEqual(['EGTT']);
		expect(viewportCoverage().firs).toBe(1);
	});

	it('name the FIR an aerodrome asked alone sits in', async () => {
		const asked: string[] = [];
		vi.stubGlobal(
			'fetch',
			vi.fn((input: RequestInfo | URL) => {
				const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
				asked.push(...(JSON.parse(u.searchParams.get('itemas') ?? '[]') as string[]));
				return Promise.resolve(
					new Response(JSON.stringify({ total: 0, rows: [] }), {
						status: 200,
						headers: { 'content-type': 'application/json' },
					}),
				);
			}),
		);
		await fetchNotamsForIdents(['EGLL']);
		expect(autorouter.error).toBeNull();
		expect(asked).toContain('EGTT');
	});
});
