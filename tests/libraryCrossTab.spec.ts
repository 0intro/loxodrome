/* Two tabs of one device, one IndexedDB (state/libraryFollow.ts,
 * state/flightsDb.ts's library channel): a tab lists again what it listed
 * when another tab writes the outings or the plans, so a flight the other
 * tab pulled, landed or filed shows without reopening anything, and a plan
 * the other tab deleted lets go of this tab's workspace, which stored again
 * would come back as a conflict copy. A listing that finds what it holds
 * leaves the rows as they are, and a row written while a listing reads
 * survives it. Each tab is a module graph of its own (vi.resetModules), the
 * notices crossing on Node's BroadcastChannel as between tabs. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import type { OutingMeta } from '$lib/state/flightsDb';
import { memoryStorage } from './helpers/storage';

vi.mock('leaflet', () => ({ default: {} }));

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function meta(id: number, remarks = ''): OutingMeta {
	return {
		id,
		savedAtMs: id,
		datum: 'msl',
		aircraftKey: null,
		remarks,
		source: 'logbook',
		derivedV: 0,
		flights: [],
	};
}

/** One tab: its own module graph over the shared stores. */
async function tab() {
	vi.resetModules();
	return {
		lib: await import('$lib/state/flightLibrary.svelte'),
		follow: await import('$lib/state/libraryFollow'),
		db: await import('$lib/state/flightsDb'),
		plan: await import('$lib/state/activePlan.svelte'),
	};
}

const stops: (() => void)[] = [];

beforeEach(() => {
	vi.stubGlobal('indexedDB', new IDBFactory());
	vi.stubGlobal('localStorage', memoryStorage());
});

afterEach(() => {
	for (const stop of stops.splice(0)) {
		stop();
	}
	vi.unstubAllGlobals();
});

describe('a tab following another', () => {
	it('lists the outings the other tab writes', { timeout: 30_000 }, async () => {
		const b = await tab();
		await b.lib.refreshList();
		stops.push(b.follow.followLibrary());
		const a = await tab();
		await a.db.putMeta(meta(1000, 'filed elsewhere'));
		await vi.waitFor(() => expect(b.lib.flightLibrary.rows.map((r) => r.id)).toEqual([1000]));
		await a.db.putMeta(meta(1000, 'edited elsewhere'));
		await vi.waitFor(() => expect(b.lib.flightLibrary.rows[0]?.remarks).toBe('edited elsewhere'));
		await a.db.deleteOuting(1000);
		await vi.waitFor(() => expect(b.lib.flightLibrary.rows).toEqual([]));
	});

	it('lists nothing it never listed', { timeout: 30_000 }, async () => {
		const b = await tab();
		stops.push(b.follow.followLibrary());
		const a = await tab();
		await a.db.putMeta(meta(2000));
		await sleep(600);
		expect(b.lib.flightLibrary.loaded).toBe(false);
		expect(b.lib.flightLibrary.rows).toEqual([]);
	});

	it('lets go of a workspace whose plan the other tab deleted', { timeout: 30_000 }, async () => {
		const b = await tab();
		await b.db.putStoredPlan({ id: 'p1', yaml: 'name: One\n', savedAtMs: 1 });
		b.plan.setActivePlanSource({ id: 'p1', savedAtMs: 1, sig: 's', lossy: false });
		stops.push(b.follow.followLibrary());
		const a = await tab();
		await a.db.putStoredPlan({ id: 'p2', yaml: 'name: Two\n', savedAtMs: 2 });
		await sleep(600);
		expect(b.plan.activePlan.source?.id).toBe('p1');
		await a.db.deleteStoredPlan('p1');
		await vi.waitFor(() => expect(b.plan.activePlan.source).toBeNull());
	});
});

describe('a listing', () => {
	it('leaves the rows as they are when it finds what they hold', { timeout: 30_000 }, async () => {
		const b = await tab();
		await b.db.putMeta(meta(3000));
		await b.lib.refreshList();
		const rows = b.lib.flightLibrary.rows;
		await b.lib.refreshList();
		expect(b.lib.flightLibrary.rows).toBe(rows);
	});

	/* IndexedDB orders a write after a read already running on its store, so
	 * an apply's row lands after the listing's assignment, never under it. */
	it('keeps a row written while it reads', { timeout: 30_000 }, async () => {
		const b = await tab();
		await b.db.putMeta(meta(4000));
		await b.lib.refreshList();
		const listing = b.lib.refreshList();
		await b.lib.applyRemoteOuting({
			id: 5000,
			savedAtMs: 5000,
			datum: 'msl',
			aircraftKey: null,
			remarks: '',
			source: 'logbook',
			flights: [],
		});
		await listing;
		expect(b.lib.flightLibrary.rows.map((r) => r.id)).toEqual([5000, 4000]);
	});
});
