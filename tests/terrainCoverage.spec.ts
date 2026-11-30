/* What of the plan's corridors the terrain pins hold
 * (state/offlineTerrain.svelte.ts refreshPlanCoverage): read for the terrain
 * row and the readiness line whenever the plan or the pins move, a reading
 * an older call started landing only if no newer one began since. */
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
	vi.unstubAllGlobals();
});

/** The terrain module over two corridor tiles, the store's keys answered
 *  by the case, and the times the corridor was enumerated. */
async function fresh() {
	vi.resetModules();
	vi.stubGlobal('indexedDB', {});
	const keys: ((s: Set<string>) => void)[] = [];
	const enumerated = { n: 0 };
	vi.doMock('$lib/ui/wakeLock', () => ({ acquireWakeLock: () => undefined, releaseWakeLock: () => undefined }));
	vi.doMock('$lib/map/terrain', async (orig) => ({
		...(await orig<typeof import('../src/lib/map/terrain')>()),
		ensureTerrainRegions: () => Promise.resolve(),
		tileUrl: (z: number, x: number, y: number) => `${z}/${x}/${y}`,
	}));
	vi.doMock('$lib/offline/terrainPin', async (orig) => ({
		...(await orig<typeof import('../src/lib/offline/terrainPin')>()),
		corridorTerrainTiles: () => {
			enumerated.n++;
			return [
				{ z: 10, x: 1, y: 1 },
				{ z: 10, x: 1, y: 2 },
			];
		},
	}));
	vi.doMock('$lib/offline/passiveStore', async (orig) => ({
		...(await orig<typeof import('../src/lib/offline/passiveStore')>()),
		pinnedKeys: () => new Promise<Set<string>>((r) => keys.push(r)),
	}));
	const m = await import('../src/lib/state/offlineTerrain.svelte');
	const route = await import('../src/lib/state/route.svelte');
	return { m, route, keys, enumerated };
}

describe('the plan\'s coverage', () => {
	it('keeps the newest reading when an older one lands after it', async () => {
		const { m, keys } = await fresh();
		const older = m.refreshPlanCoverage();
		const newer = m.refreshPlanCoverage();
		await vi.waitFor(() => expect(keys.length).toBe(2));
		keys[1]?.(new Set(['10/1/1', '10/1/2']));
		await newer;
		keys[0]?.(new Set());
		await older;
		expect(m.planCoverage()).toEqual({ held: 2, total: 2, packed: 0 });
	});

	it('reads another plan\'s reading as unread', async () => {
		const { m, route, keys } = await fresh();
		expect(m.planCoverage()).toBe('unread');
		const reading = m.refreshPlanCoverage();
		await vi.waitFor(() => expect(keys.length).toBe(1));
		keys[0]?.(new Set(['10/1/1', '10/1/2']));
		await reading;
		expect(m.planCoverage()).toEqual({ held: 2, total: 2, packed: 0 });
		// A wider corridor is another plan, its tiles not yet read.
		route.routeSettings.corridorRadiusNM += 5;
		expect(m.planCoverage()).toBe('unread');
	});

	it('sizes a run by the tiles the pins lack, all of them until read', async () => {
		const { m, keys } = await fresh();
		const q = await import('../src/lib/state/offlineQueue.svelte');
		expect(m.terrainOwedBytes()).toBe(100_000);
		const reading = m.refreshPlanCoverage();
		await vi.waitFor(() => expect(keys.length).toBe(1));
		keys[0]?.(new Set(['10/1/1']));
		await reading;
		expect(m.terrainOwedBytes()).toBe(50_000);
		// Behind a running pack, the job waits in the queue with its size.
		const pack = { kind: 'chart', id: 'fr500' } as const;
		q.enqueueDownload(pack, {
			sizeBytes: 1000,
			localBytes: 0,
			run: (signal) => new Promise((r) => signal.addEventListener('abort', () => r('stopped'))),
		});
		m.downloadTerrainPins();
		expect(q.offlineQueue.queue.find((j) => j.kind === 'terrain')?.sizeBytes).toBe(50_000);
		q.stopOfflineQueue();
		await q.whenDrained();
	});

	it('enumerates the corridor once for each plan', async () => {
		const { m, route, enumerated } = await fresh();
		for (let i = 0; i < 50; i++) {
			m.plannedTileCount();
		}
		expect(enumerated.n).toBe(1);
		route.routeSettings.corridorRadiusNM += 5;
		m.plannedTileCount();
		expect(enumerated.n).toBe(2);
	});
});
