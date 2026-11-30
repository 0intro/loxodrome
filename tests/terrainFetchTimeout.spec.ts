/* A terrain tile read is bounded (offline/passiveStore.ts TILE_FETCH_TIMEOUT_MS,
 * headers and body). It was a bare fetch(url): a request a fading mobile link
 * left open held its load for good, and six of them held every one of the six
 * connections the terrain reads share (map/terrain.ts), so no read anywhere in
 * the app completed: the shading, the alert's corridor, the ground under the
 * aircraft, the route's MSA and profile. The store's network is stubbed: a
 * stalled request answers nothing until its signal aborts it. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { IDBFactory } from 'fake-indexeddb';

const stall = new Set<string>();
/** How many of the next tile requests to stall, whatever their tile. */
let stallNext = 0;

function tileBytes(url: string): Uint8Array {
	const parts = url.split('/');
	const raw = gunzipSync(readFileSync('tests/fixtures/terrain-12-2125-1464.tile'));
	const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
	view.setUint8(8, Number(parts.at(-3)));
	view.setUint32(12, Number(parts.at(-2)), true);
	view.setUint32(16, Number(parts.at(-1)), true);
	return new Uint8Array(gzipSync(raw));
}

beforeEach(() => {
	vi.useFakeTimers();
	vi.stubGlobal('fetch', (url: string, init?: RequestInit): Promise<Response> => {
		const tail = url.split('/terrain/')[1] ?? url;
		if (stallNext > 0 && url.includes('/terrain/')) {
			stallNext--;
			stall.add(tail);
		}
		if (stall.has(tail)) {
			return new Promise((_, reject) => {
				init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
			});
		}
		return Promise.resolve(new Response(new Uint8Array(tileBytes(url))));
	});
});

afterEach(() => {
	stall.clear();
	stallNext = 0;
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('a terrain tile read', () => {
	it('fails once its budget runs out, rather than waiting for good', async () => {
		const { passiveFetchBlob, TILE_FETCH_TIMEOUT_MS } = await import('$lib/offline/passiveStore');
		stall.add('12/2000/1400');
		const read = passiveFetchBlob('https://charts.example/terrain/12/2000/1400');
		const settled = read.then(
			() => 'answered',
			() => 'failed',
		);
		await vi.advanceTimersByTimeAsync(TILE_FETCH_TIMEOUT_MS - 1_000);
		let state = 'pending';
		void settled.then((s) => (state = s));
		await vi.advanceTimersByTimeAsync(0);
		expect(state).toBe('pending');
		await vi.advanceTimersByTimeAsync(2_000);
		expect(await settled).toBe('failed');
	});

	it('leaves the next read of the ground able to complete behind six stalled ones', async () => {
		// Only the timers are faked here: the tile's decode is real I/O.
		vi.useRealTimers();
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const { TILE_FETCH_TIMEOUT_MS } = await import('$lib/offline/passiveStore');
		const { elevationAt, visitTiles } = await import('$lib/map/terrain');
		for (let x = 0; x < 6; x++) {
			stall.add(`12/${2000 + x}/1400`);
			void visitTiles([{ z: 12, x: 2000 + x, y: 1400 }], () => {});
		}
		let ground: number | null | 'pending' = 'pending';
		const read = elevationAt(45.63, 6.79).then((m) => (ground = m));
		await vi.advanceTimersByTimeAsync(1_000);
		expect(ground).toBe('pending'); // queued behind the six
		await vi.advanceTimersByTimeAsync(TILE_FETCH_TIMEOUT_MS + 1_000);
		vi.useRealTimers();
		await Promise.race([read, new Promise((r) => setTimeout(r, 5_000))]);
		expect(typeof ground).toBe('number');
	});

	it('ends a terrain pin job whose tile stalls as a failure, rather than holding the queue', async () => {
		// The pin job fetched with the job's signal alone: a tile a fading
		// link left open held the sequential download queue until the pilot
		// cancelled. IndexedDB and the decode are real I/O, the timers fake.
		vi.useRealTimers();
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		vi.doMock('$lib/ui/wakeLock', () => ({ acquireWakeLock: () => undefined, releaseWakeLock: () => undefined }));
		vi.stubGlobal('indexedDB', new IDBFactory());
		const { TILE_FETCH_TIMEOUT_MS } = await import('$lib/offline/passiveStore');
		const { routes } = await import('$lib/state/route.svelte');
		const terrain = await import('$lib/state/offlineTerrain.svelte');
		const wp = (id: string, lat: number, lon: number) => ({ id, lat, lon, kind: 'free' as const, alt: 3000, altAuto: true });
		routes.list = [{ id: 'r', name: null, waypoints: [wp('a', 45.63, 6.79), wp('b', 45.66, 6.83)], selectedWaypointId: null }];
		/** Let the real I/O run, which the fake clock leaves alone, while
		 *  `cond` holds, a bounded number of turns. */
		const turnsWhile = async (cond: () => boolean, n = 2_000) => {
			for (let i = 0; i < n && cond(); i++) {
				await new Promise<void>((r) => setImmediate(r));
			}
		};
		stallNext = 1;
		terrain.downloadTerrainPins();
		await turnsWhile(() => terrain.offlineTerrain.status !== 'downloading');
		// Every tile lands but the one the link holds open.
		await turnsWhile(() => true, 500);
		expect(terrain.offlineTerrain.status).toBe('downloading');
		await vi.advanceTimersByTimeAsync(TILE_FETCH_TIMEOUT_MS);
		await turnsWhile(() => terrain.offlineTerrain.status !== 'error');
		expect(terrain.offlineTerrain.status).toBe('error');
		expect(terrain.offlineTerrain.error).toBe('download');
		vi.doUnmock('$lib/ui/wakeLock');
	});
});

/* The network going away mid-sweep is no failure: the sweep stops asking,
 * keeps what landed and says no error, and the queue waits to run it again
 * (docs/offline-maps.md, "The download queue"). */
describe('a terrain pin job whose network goes', () => {
	it('stops asking, keeps what landed, says no error, and the queue waits', async () => {
		vi.useRealTimers();
		// Fresh modules, so the store opens THIS case's empty database: the
		// count below is then what this sweep pinned alone.
		vi.resetModules();
		vi.doMock('$lib/ui/wakeLock', () => ({ acquireWakeLock: () => undefined, releaseWakeLock: () => undefined }));
		vi.stubGlobal('indexedDB', new IDBFactory());
		let asked = 0;
		vi.stubGlobal('fetch', (url: string): Promise<Response> => {
			if (!url.includes('/terrain/')) {
				return Promise.resolve(new Response(null, { status: 404 }));
			}
			asked++;
			return asked <= 3 ? Promise.resolve(new Response(new Uint8Array(tileBytes(url)))) : Promise.reject(new TypeError('Failed to fetch'));
		});
		const { routes } = await import('$lib/state/route.svelte');
		const terrain = await import('$lib/state/offlineTerrain.svelte');
		const q = await import('$lib/state/offlineQueue.svelte');
		const wp = (id: string, lat: number, lon: number) => ({ id, lat, lon, kind: 'free' as const, alt: 3000, altAuto: true });
		routes.list = [{ id: 'r', name: null, waypoints: [wp('a', 45.63, 6.79), wp('b', 45.66, 6.83)], selectedWaypointId: null }];
		terrain.downloadTerrainPins();
		await vi.waitFor(() => expect(q.offlineQueue.wait).toBe('network'), { timeout: 10_000 });
		expect(terrain.offlineTerrain.status).not.toBe('error');
		expect(terrain.offlineTerrain.error).toBeNull();
		// The three tiles the server answered before the network went.
		expect(terrain.offlineTerrain.count).toBe(3);
		expect(asked).toBeLessThan(terrain.plannedTileCount());
		expect(terrain.terrainPinQueuePosition()).toBe(0);
		q.stopOfflineQueue();
		vi.doUnmock('$lib/ui/wakeLock');
	});

	it('reads a route that answers nothing, every tile held open, as the network gone', async () => {
		vi.useRealTimers();
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		vi.resetModules();
		vi.doMock('$lib/ui/wakeLock', () => ({ acquireWakeLock: () => undefined, releaseWakeLock: () => undefined }));
		vi.stubGlobal('indexedDB', new IDBFactory());
		const { TILE_FETCH_TIMEOUT_MS } = await import('$lib/offline/passiveStore');
		const { routes } = await import('$lib/state/route.svelte');
		const terrain = await import('$lib/state/offlineTerrain.svelte');
		const q = await import('$lib/state/offlineQueue.svelte');
		const wp = (id: string, lat: number, lon: number) => ({ id, lat, lon, kind: 'free' as const, alt: 3000, altAuto: true });
		routes.list = [{ id: 'r', name: null, waypoints: [wp('a', 45.63, 6.79), wp('b', 45.66, 6.83)], selectedWaypointId: null }];
		const turnsWhile = async (cond: () => boolean, n = 2_000) => {
			for (let i = 0; i < n && cond(); i++) {
				await new Promise<void>((r) => setImmediate(r));
			}
		};
		// A dead route, the browser still online: every tile is held open.
		stallNext = 100_000;
		terrain.downloadTerrainPins();
		await turnsWhile(() => terrain.offlineTerrain.status !== 'downloading');
		await vi.advanceTimersByTimeAsync(TILE_FETCH_TIMEOUT_MS);
		await turnsWhile(() => q.offlineQueue.wait !== 'network');
		expect(q.offlineQueue.wait).toBe('network');
		expect(terrain.offlineTerrain.error).toBeNull();
		q.stopOfflineQueue();
		vi.doUnmock('$lib/ui/wakeLock');
	});
});
