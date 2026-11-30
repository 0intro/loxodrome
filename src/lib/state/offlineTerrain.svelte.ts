/* Route-corridor terrain pins: the reactive face over the pure enumeration
 * (offline/terrainPin.ts) and the pinned tile store (offline/passiveStore.ts);
 * contract in docs/offline-maps.md. One action pins every terrain tile
 * inside the PLAN's corridors (all routes, the NOTAM-corridor union grammar)
 * so the vertical profile, min-alt, MSA, AGL limits and the alerts' terrain
 * clamp keep answering offline. A tile a held terrain pack covers
 * (state/offlineTerrainPacks.svelte.ts) is the pack's: the pins fetch the
 * rest. Replace semantics: a completed download leaves the pin set exactly
 * equal to the current plan's corridor (old pins outside it are dropped
 * ONLY on success, a cancel keeping everything pinned so far), its pins
 * under a pack kept for the day the pack goes. The sweep is a job on the
 * one offline queue (state/offlineQueue.svelte.ts), so it no longer runs
 * six tile fetches alongside a gigabyte archive stream the way it used to.
 * Errors are CODES for the catalogs. */

import { routes, routeSettings } from '$lib/state/route.svelte';
import { completeLevel, ensureTerrainRegions, terrainLevels, tileUrl } from '$lib/map/terrain';
import { corridorTerrainLevels } from '$lib/route/minAltitude';
import {
	computePinOps,
	corridorTerrainTiles,
	estimateBytes,
	type LatLonPoint,
	type TileCoord,
} from '$lib/offline/terrainPin';
import { TERRAIN_JOB_ID, jobKey, type JobRef } from '$lib/offline/downloadQueue';
import { isNetworkLoss } from '$lib/offline/failureKind';
import { clearMisses, missedRun } from '$lib/offline/networkMisses';
import {
	cancelDownload,
	enqueueDownload,
	isQueued,
	isRunning,
	queuedAt,
	type JobOutcome,
} from '$lib/state/offlineQueue.svelte';
import {
	fetchWithin,
	lruPeek,
	pinnedDrop,
	pinnedEtags,
	pinnedKeys,
	pinnedPut,
	pinnedStats,
} from '$lib/offline/passiveStore';
import { ensureOfflineTerrainPacks, offlineTerrainPacks, terrainPackCovers } from '$lib/state/offlineTerrainPacks.svelte';

export type TerrainPinError = 'download' | 'unsupported';

/** What of a plan's tiles the device holds: `held` pinned or in a held
 *  terrain pack, `packed` in a pack, of `total`. */
export interface TerrainShare {
	held: number;
	total: number;
	packed: number;
}

export const offlineTerrain = $state<{
	status: 'idle' | 'downloading' | 'ready' | 'error';
	/** 0..1 while downloading. */
	progress: number;
	count: number;
	bytes: number;
	/** Newest pin write, ms epoch; 0 when none. */
	newestTs: number;
	error: TerrainPinError | null;
	/** What of a plan's tiles the device holds, as last read
	 *  (refreshPlanCoverage), null until then: `key` names the plan it was
	 *  read for (planTiles), and `share` is null with no route. Read it
	 *  through planCoverage(), the pins being perhaps another plan's. */
	coverage: { key: string; share: TerrainShare | null } | null;
}>({
	status: 'idle',
	progress: 0,
	count: 0,
	bytes: 0,
	newestTs: 0,
	error: null,
	coverage: null,
});

const FETCH_CONCURRENCY = 6;

/** The terrain pin's job on the offline queue. One plan, one pin set, so one
 *  id: a second tap while it waits folds into the job already queued. */
const JOB: JobRef = { kind: 'terrain', id: TERRAIN_JOB_ID };

function supported(): boolean {
	return typeof indexedDB !== 'undefined';
}

/** The plan's routes as bare point lists (legs need two waypoints). */
export function planRoutePoints(): LatLonPoint[][] {
	return routes.list
		.map((r) => r.waypoints.map((w) => ({ lat: w.lat, lon: w.lon })))
		.filter((pts) => pts.length >= 2);
}

/** The pin radius: the wider of the user's two corridor knobs, so the pin
 *  set covers both the NOTAM-relevance corridor and the min-alt swath. */
export function pinRadiusNM(): number {
	return Math.max(routeSettings.corridorRadiusNM, routeSettings.minAltCorridorRadiusNM);
}

/** The terrain LEVELS this plan will be read at, which is what the pin must
 *  hold: the deepest, for every point query (the ground under the aircraft,
 *  the profile's own line, an airspace floor); every level from there down
 *  to the complete one, which the terrain alert's corridor reads (its
 *  preferred level is z11 north of about 49 N, and a corridor falls back as
 *  far as the complete level, where the sea is answered); plus whatever
 *  coarser level each route's corridor reduction picks for its bins, derived
 *  from `corridorPlan`, the same description the reduction runs on. Pinned
 *  without them, a plan flown offline read "terrain not read" all the way. */
export function pinLevels(): number[] {
	const l = terrainLevels();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- transient level set, not state
	const zs = new Set<number>([l.deepest]);
	for (let z = completeLevel(l); z < l.deepest; z++) {
		zs.add(z);
	}
	for (const pts of planRoutePoints()) {
		for (const z of corridorTerrainLevels(pts, {
			halfWidthNM: routeSettings.minAltCorridorRadiusNM,
		})) {
			zs.add(z);
		}
	}
	return [...zs].sort((a, b) => a - b);
}

async function refreshStats(): Promise<void> {
	const s = await pinnedStats();
	offlineTerrain.count = s.count;
	offlineTerrain.bytes = s.bytes;
	offlineTerrain.newestTs = s.newestTs;
	if (offlineTerrain.status !== 'downloading') {
		offlineTerrain.status = s.count > 0 ? 'ready' : 'idle';
	}
}

let statsPromise: Promise<void> | null = null;

/** Boot reconcile: the status line is derived from the store itself (no
 *  localStorage; pins survive "Reset application" like the other offline
 *  stores). */
export function ensureTerrainPinStats(): Promise<void> {
	if (!supported()) {
		return Promise.resolve();
	}
	statsPromise ??= refreshStats();
	return statsPromise;
}

/** INTERNAL: the pin sweep itself, run by the offline queue's drain.
 *
 *  The payload is enumerated HERE, when the job runs, and deliberately not
 *  captured when it was queued. The mechanism's contract is that a completed
 *  run leaves the pin set exactly equal to the CURRENT plan's corridors,
 *  stale pins dropped; a job that had snapshotted its tiles behind a 25 GB
 *  chart would pin a route the pilot has since abandoned and then drop the
 *  pins of the one they are actually flying. That is not a stale download,
 *  it is an active deletion of the right data. */
async function runTerrainPins(
	signal: AbortSignal,
	onProgress: (fraction: number) => void,
): Promise<JobOutcome> {
	// The pin must name the urls the reader will ask for, so the source has
	// to be resolved before they are built.
	await ensureTerrainRegions();
	// And the packs read, so the tiles one covers are left to it.
	await ensureOfflineTerrainPacks().catch(() => undefined);
	const { tiles, unpacked } = planTiles();
	if (tiles.length === 0) {
		// The route was cleared while the job waited its turn. Nothing to
		// pin, and nothing to drop: the correct answer, not a failure.
		return 'done';
	}
	const target = unpacked.map((t) => tileUrl(t.z, t.x, t.y));
	const pins = await pinnedEtags();
	const { toFetch, toRefresh, toDrop } = computePinOps(new Set(pins.keys()), target);
	// A pin of the plan under a held pack stays, for the day the pack goes.
	const plan = new Set(tiles.map((t) => tileUrl(t.z, t.x, t.y)));
	const drop = toDrop.filter((url) => !plan.has(url));

	offlineTerrain.status = 'downloading';
	offlineTerrain.error = null;
	offlineTerrain.progress = 0;

	let done = 0;
	let failed = 0;
	let landed = 0;
	// Requests the server answered, HEADs included: once one has, the link
	// works, and a tile it holds open is that tile's failure.
	let answered = 0;
	// The network went: the sweep stops asking, keeps what landed, and the
	// queue runs it again when the network is back, the missing first.
	let lost = false;
	// The missing first: a diversion edited in flight pins its new leg
	// before the old tiles are asked about over a link that may be fading.
	const queue = [...toFetch, ...toRefresh];
	const worker = async (): Promise<void> => {
		for (;;) {
			const url = queue.shift();
			if (url === undefined || signal.aborted || lost) {
				return;
			}
			try {
				const pinned = pins.has(url);
				const etag = pins.get(url) ?? null;
				// A pin whose ETag the server still sends holds the server's
				// tile, which a HEAD says from the headers alone.
				if (etag !== null) {
					const head = await fetchWithin(url, signal, { method: 'HEAD', cache: 'no-store' });
					answered++;
					if (head.etag === etag) {
						continue;
					}
				}
				// A tile not yet pinned may be in the passive LRU: promote it
				// without a refetch. A pinned one is read from the server
				// itself, in 'reload', since the LRU, the service worker's
				// cache and the HTTP cache all hold copies no newer than the
				// pin.
				let blob = pinned ? null : await lruPeek(url);
				let tag: string | null = null;
				if (!blob) {
					// Bounded like every tile read: a tile a fading link holds
					// open fails, rather than hold the queue.
					const res = await fetchWithin(url, signal, { cache: pinned ? 'reload' : 'default' });
					answered++;
					if (!res.blob) {
						failed++;
						continue;
					}
					blob = res.blob;
					tag = res.etag;
				}
				await pinnedPut(url, blob, tag);
				landed++;
			} catch (e) {
				// fetchWithin's own bound aborts its read: an AbortError this
				// job's signal did not raise is a tile the link held open. One
				// such tile among answers is that tile's failure. With the
				// browser offline, or nothing answered yet, it is the network's.
				const heldOpen = (e as DOMException | null)?.name === 'AbortError' && !signal.aborted;
				if (isNetworkLoss(e) || (heldOpen && (navigator.onLine === false || answered === 0))) {
					lost = true;
				} else if (!signal.aborted) {
					failed++;
				}
			} finally {
				done++;
				offlineTerrain.progress = done / target.length;
				onProgress(offlineTerrain.progress);
			}
		}
	};
	// The queue serialises JOBS, not the fetches within one: six tile
	// requests are not the harm the sequencing rule exists to prevent, which
	// is two multi-gigabyte streams competing for one link.
	await Promise.all(Array.from({ length: FETCH_CONCURRENCY }, worker));

	const completed = !signal.aborted && !lost && failed === 0;
	if (completed) {
		// Replace semantics only on full success: a cancelled, interrupted or
		// degraded run never drops the previous plan's pins.
		await pinnedDrop(drop);
	}
	offlineTerrain.status = 'idle';
	await refreshStats();
	if (lost && !signal.aborted && !missedRun(jobKey(JOB), landed > 0)) {
		return 'offline';
	}
	clearMisses(jobKey(JOB));
	if (signal.aborted) {
		return 'stopped';
	}
	if (lost || !completed) {
		// Online, and run after run with no tile: the server answers nothing
		// the browser can read, which no wait cures.
		offlineTerrain.status = 'error';
		offlineTerrain.error = 'download';
		return 'failed';
	}
	return 'done';
}

/** Ask for this plan's terrain. Enqueues and returns at once, so it can be
 *  asked for beside a chart pack rather than racing one, which is what it
 *  did before the queue existed. */
export function downloadTerrainPins(): void {
	if (!supported()) {
		offlineTerrain.status = 'error';
		offlineTerrain.error = 'unsupported';
		return;
	}
	offlineTerrain.error = null;
	enqueueDownload(JOB, {
		// Provisional, and re-derived live by the rows: the plan may be
		// edited while the job waits, and the enumeration above is what
		// finally decides. estimateBytes is a 50 kB/tile figure, so it feeds
		// the queue's total and nothing that could refuse.
		sizeBytes: terrainOwedBytes(),
		localBytes: 0,
		run: runTerrainPins,
	});
}

interface PlanTiles {
	key: string;
	/** Every tile of the plan's corridors. */
	tiles: readonly TileCoord[];
	/** Those no held terrain pack covers: what the pins hold. */
	unpacked: readonly TileCoord[];
}

/** The plan's corridor tiles, kept until the plan or the packs change: the
 *  rows read them at every tile a sweep lands. */
let planMemo: PlanTiles | null = null;

/** The tiles of this plan, and the key naming the plan (its routes, its
 *  corridor and its levels) and the terrain packs held. */
export function planTiles(): PlanTiles {
	const points = planRoutePoints();
	const radius = pinRadiusNM();
	const levels = pinLevels();
	const key = JSON.stringify([points, radius, levels, offlineTerrainPacks.gen]);
	if (planMemo?.key !== key) {
		const tiles = corridorTerrainTiles(points, radius, levels);
		planMemo = { key, tiles, unpacked: tiles.filter((t) => !terrainPackCovers(t.z, t.x, t.y)) };
	}
	return planMemo;
}

/** Tiles a run would pin right now, those no held terrain pack covers, for
 *  the button's own estimate. */
export function plannedTileCount(): number {
	return planTiles().unpacked.length;
}

/** What of THIS plan the device holds: its share, null with no route, or
 *  'unread' until a reading of this plan lands. */
export function planCoverage(): TerrainShare | null | 'unread' {
	const c = offlineTerrain.coverage;
	return c !== null && c.key === planTiles().key ? c.share : 'unread';
}

/** What a run is to fetch, as the estimate counts it: the tiles of this
 *  plan neither a pin nor a pack holds, or every one no pack covers until
 *  a reading of the plan lands. A run asks about the pinned ones too, a
 *  HEAD each. */
export function terrainOwedBytes(): number {
	const c = planCoverage();
	return estimateBytes(c !== null && c !== 'unread' ? c.total - c.held : plannedTileCount());
}

/** How many of this plan's tiles the device holds, in a held terrain pack
 *  or pinned (the pin's own urls read against the store), for the plan
 *  `key` names: null with no route. A browser with no store pins none. */
export async function planPinCoverage(): Promise<{ key: string; share: TerrainShare | null }> {
	await ensureTerrainRegions();
	await ensureOfflineTerrainPacks().catch(() => undefined);
	const { key, tiles, unpacked } = planTiles();
	if (tiles.length === 0) {
		return { key, share: null };
	}
	const packed = tiles.length - unpacked.length;
	if (!supported()) {
		return { key, share: { held: packed, total: tiles.length, packed } };
	}
	const pinned = await pinnedKeys();
	const held = packed + unpacked.filter((t) => pinned.has(tileUrl(t.z, t.x, t.y))).length;
	return { key, share: { held, total: tiles.length, packed } };
}

let coverageSeq = 0;

/** Read again how many of the plan's tiles the pins hold, for the rows and
 *  the readiness line, whenever the plan or the pins move. A reading an
 *  older call started lands only if no newer one began since, and a read
 *  that failed leaves the last one standing. */
export async function refreshPlanCoverage(): Promise<void> {
	const seq = ++coverageSeq;
	const reading = await planPinCoverage().catch(() => null);
	if (seq === coverageSeq && reading !== null) {
		offlineTerrain.coverage = reading;
	}
}

export function terrainPinQueued(): boolean {
	return isQueued(JOB);
}

export function terrainPinRunning(): boolean {
	return isRunning(JOB);
}

export function terrainPinQueuePosition(): number {
	return queuedAt(JOB);
}

/** Stop the pin sweep: an abort while it runs, a plain removal while it
 *  waits. */
export function cancelTerrainPins(): void {
	cancelDownload(JOB);
}

export async function removeTerrainPins(): Promise<void> {
	cancelTerrainPins();
	const keys = await pinnedKeys();
	await pinnedDrop([...keys]);
	offlineTerrain.error = null;
	await refreshStats();
}
