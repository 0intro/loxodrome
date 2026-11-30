/* The raptor zones (ZSM) as the app holds them: the sidecar first, then the
 * zones while the areas the app is asked about meet the sidecar's envelope
 * (the coverage gate, datasets.md), lazily loaded and fail-soft. The rows
 * never change once they arrive: a plain index behind a reactive `loaded`
 * flag, the house idiom. */

import { loadZsm, zsmActiveIn, zsmLimits, type Zsm } from '$lib/data/zsm';
import { loadZsmMeta, type ZsmMeta } from '$lib/data/meta';
import { pointInRing } from '$lib/data/airspaces';
import { bandIntersects } from '$lib/vertical/limits';
import { coverageReaches, coverageStamp } from './coverage.svelte';
import { retryAfterFailure, retryCleared, retryRefusal, retryWhenDue } from './dataRetry.svelte';
import { activeAltitudeBand } from './filter.svelte';
import { activeEvalWindow } from './notam.svelte';

export const zsmState = $state<{
	meta: ZsmMeta | null;
	loaded: boolean;
	loading: boolean;
	error: string | null;
	/** The sidecar's read has settled, whatever it answered. */
	metaRead: boolean;
}>({ meta: null, loaded: false, loading: false, error: null, metaRead: false });

let rows: Zsm[] | null = null;
let index: Map<string, Zsm> | null = null;
let promise: Promise<Zsm[]> | null = null;
let metaAsked = false;
let metaFailed = false;

/** The sidecar's own key in the retry schedule. */
const META_RETRY = 'zsm-meta';

function message(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}

/** Read the sidecar once. A sidecar that fails reads as none, and is read
 *  again by the retry schedule: every map pass asks here, and a failed read
 *  asked again at each would be a request per pan for as long as it fails.
 *  Before the zones are in, their load paces it (start). */
export function ensureZsmMeta(): void {
	if (metaAsked) {
		return;
	}
	void readMeta();
}

/** Read the sidecar. One that fails once the zones are in is the schedule's
 *  to ask again, quietly, the zones being there: nothing else would, and
 *  the panel would name `modified` as the edition for the session. */
function readMeta(): Promise<void> {
	metaAsked = true;
	metaFailed = false;
	return loadZsmMeta()
		.then((m) => {
			retryCleared(META_RETRY);
			zsmState.meta = m;
		})
		.catch((e: unknown) => {
			metaFailed = true;
			if (rows) {
				const error = e instanceof Error ? e : new Error(String(e));
				retryWhenDue(META_RETRY, { group: 'zsm', parts: [], error, quiet: true }, readMeta);
			}
			zsmState.meta = null;
		})
		.finally(() => {
			zsmState.metaRead = true;
		});
}

/** Whether the areas the app is asked about reach the zones' envelope, once
 *  the sidecar's read has settled: a sidecar that failed or states none
 *  leaves the envelope unknown, and the zones load wherever the map is.
 *  Tracked: it reads the coverage's stamp and the sidecar. */
export function zsmWanted(): boolean {
	void coverageStamp();
	if (!zsmState.metaRead) {
		return false;
	}
	return coverageReaches(zsmState.meta?.bbox);
}

/** Load the zones once. A read that failed for a reason that may pass is
 *  read again by the retry schedule, and until then answered with its
 *  failure whoever asks. */
export function ensureZsm(): Promise<Zsm[]> {
	if (rows) {
		return Promise.resolve(rows);
	}
	if (promise) {
		return promise;
	}
	const refused = retryRefusal('zsm');
	if (refused) {
		return Promise.reject(refused);
	}
	return start(false);
}

function retryZsm(): Promise<unknown> {
	if (rows) {
		retryCleared('zsm');
		return Promise.resolve();
	}
	return promise ?? start(true);
}

function start(retrying: boolean): Promise<Zsm[]> {
	if (!retrying) {
		zsmState.loading = true;
		zsmState.error = null;
	}
	promise = (async () => {
		const list = await loadZsm();
		retryCleared('zsm');
		rows = list;
		index = new Map(list.map((z) => [z.id, z]));
		zsmState.loaded = true;
		zsmState.loading = false;
		zsmState.error = null;
		if (metaFailed) {
			metaAsked = false;
			ensureZsmMeta();
		}
		return list;
	})().catch((e: unknown) => {
		retryAfterFailure('zsm', 'zsm', e, retryZsm);
		zsmState.error = message(e);
		zsmState.loading = false;
		promise = null;
		throw e;
	});
	return promise;
}

/** Every zone, or null before they load. Tracked on `loaded`. */
export function zsmZones(): readonly Zsm[] | null {
	void zsmState.loaded;
	return rows;
}

export function zsmById(id: string): Zsm | null {
	void zsmState.loaded;
	return index?.get(id) ?? null;
}

/** The zones over a point active in the period and reaching into the
 *  level band, whatever the layer shows: the right-click menu's "what's
 *  here" list, read as its other areas are (links-and-toggles.md). */
export function zsmZonesAt(lat: number, lon: number): Zsm[] {
	void zsmState.loaded;
	const win = activeEvalWindow();
	const band = activeAltitudeBand();
	return (rows ?? []).filter((z) => {
		const over = lat >= z.bbox.minLat && lat <= z.bbox.maxLat && lon >= z.bbox.minLon && lon <= z.bbox.maxLon && pointInRing(lat, lon, z.ring);
		if (!over || !zsmActiveIn(z, win.from, win.to)) {
			return false;
		}
		const { vLower, vUpper } = zsmLimits(z);
		return band === null || bandIntersects(vLower, vUpper, band);
	});
}

/** The zones active over a range: what the map draws. */
export function zsmActiveZones(fromMs: number, toMs: number): Zsm[] {
	void zsmState.loaded;
	return (rows ?? []).filter((z) => zsmActiveIn(z, fromMs, toMs));
}
