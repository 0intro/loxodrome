/* An open listing follows the data (components/FlightsModal.svelte, its
 * two effects): it folds the links on open and again each time the
 * aerodromes or the navaids land (state/flightLinks.svelte.ts
 * followLinks), and names the places of the summaries derived without the
 * aerodromes once they land (state/flightLibrary.svelte.ts
 * followSummaries). A verdict reached without them stands under what it
 * resolved (tests/flightArchive.spec.ts), and an Android application whose
 * data store is still empty reaches every one of them so. The effects run
 * as the component wrote them, over the real state. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import type { TrackPoint } from '$lib/nav/trace';
import { componentCode, run } from './helpers/componentCode';
import { memoryStorage } from './helpers/storage';

const T0 = Date.UTC(2026, 6, 7, 9, 30);
const MODAL = componentCode('src/lib/components/FlightsModal.svelte');

let stops: (() => void)[] = [];

beforeEach(() => {
	vi.resetModules();
	globalThis.indexedDB = new IDBFactory();
	vi.stubGlobal('localStorage', memoryStorage());
	// Every read fails as an empty data store's do: nothing lands until the
	// case moves a revision or lets a read through.
	vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
});

afterEach(() => {
	for (const stop of stops) {
		stop();
	}
	stops = [];
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** The listing's effect holding `marker`, run as FlightsModal runs it over
 *  an open listing, counting its runs. */
async function openEffect(marker: string, scope: Record<string, unknown>): Promise<{ runs: () => number }> {
	const { mountEffect } = await import('./helpers/derivedHost.svelte');
	const body = run<() => void>({ open: true, ...scope }, `return ${MODAL.callback('$effect', marker)};`);
	const host = mountEffect(body);
	stops.push(host.stop);
	return host;
}

/** A trace that taxis at AAAA, flies east and lands at BBBB. */
function flightTrace(): TrackPoint[] {
	const pts: TrackPoint[] = [];
	const push = (i: number, lon: number, speedKt: number): void => {
		pts.push({ lat: 48, lon, timeMs: T0 + i * 1000, altFt: 1500, speedKt });
	};
	for (let i = 0; i < 30; i++) {
		push(i, 2, 5);
	}
	for (let i = 30; i < 400; i++) {
		push(i, 2 + (i - 30) * 0.0004, 90);
	}
	for (let i = 400; i < 500; i++) {
		push(i, 2 + 370 * 0.0004, 0);
	}
	return pts;
}

describe('an open listing', () => {
	it('folds its links again when the aerodromes or the navaids land, and only then', async () => {
		const { flushSync } = await import('svelte');
		const db = await import('$lib/state/flightsDb');
		const plans = vi.spyOn(db, 'getStoredPlans');
		const links = await import('$lib/state/flightLinks.svelte');
		const { dataState } = await import('$lib/state/data.svelte');
		const settled = async (): Promise<void> => {
			await vi.waitFor(() => expect(links.flightLinks.computing).toBe(false));
		};
		const host = await openEffect('followLinks', { followLinks: links.followLinks });
		flushSync();
		await settled();
		expect([host.runs(), plans.mock.calls.length]).toEqual([1, 1]);
		dataState.revision.airports++;
		flushSync();
		await settled();
		expect([host.runs(), plans.mock.calls.length]).toEqual([2, 2]);
		dataState.revision.navaids++;
		flushSync();
		await settled();
		expect([host.runs(), plans.mock.calls.length]).toEqual([3, 3]);
		dataState.revision.airspaces++;
		flushSync();
		await settled();
		expect([host.runs(), plans.mock.calls.length]).toEqual([3, 3]);
	});

	it('links an outing and names its places once the aerodromes land', async () => {
		const { flushSync } = await import('svelte');
		const site = await import('./helpers/coverageSite');
		site.serveCoverageSite();
		site.serve('/data/airports.json', {
			...site.AIRPORT_HEADER,
			rows: [site.airport('AAAA', 48, 2, [site.runway('09', '27')]), site.airport('BBBB', 48, 2.148, [site.runway('09', '27')])],
		});
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const recover = site.failAlways('/data/airports.json', 503);
		const db = await import('$lib/state/flightsDb');
		const library = await import('$lib/state/flightLibrary.svelte');
		const links = await import('$lib/state/flightLinks.svelte');
		const retry = await import('$lib/state/dataRetry.svelte');
		try {
			await db.putStoredPlan({
				id: 'p1',
				yaml: ['version: 1', 'routes:', '  - waypoints:', '      - ident: AAAA', '      - ident: BBBB', ''].join('\n'),
				savedAtMs: 1,
			});
			await library.archiveOuting(flightTrace(), { datum: 'msl', aircraftKey: null });
			await library.refreshList();
			await openEffect('followLinks', { followLinks: links.followLinks });
			await openEffect('followSummaries', { followSummaries: library.followSummaries });
			flushSync();
			await vi.waitFor(() => expect(links.flightLinks.byOuting[T0]).toEqual({ planId: null, labels: [] }));
			expect(library.flightLibrary.rows[0]?.flights[0]?.depPlace).toBe('');
			recover();
			await retry.retryDataNow();
			flushSync();
			await vi.waitFor(() => expect(links.flightLinks.byOuting[T0]?.planId).toBe('p1'));
			await vi.waitFor(() => expect(library.flightLibrary.rows[0]?.flights[0]?.depPlace).toBe('AAAA'));
		} finally {
			retry.resetDataRetryForTest();
		}
	});
});
