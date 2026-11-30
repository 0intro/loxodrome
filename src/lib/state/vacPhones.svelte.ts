/* The telephone numbers the VAC plates print: lazily loaded, slot-picked,
 * fail-soft, France only like the plates. `atsPhones` is an aerodrome's
 * numbers as every surface offering them reads them, the AIP's joined to
 * the plate's (data/atsPhones.ts joinPhones, docs/ats-phones.md).
 *
 * The file is read as soon as French airport rows are published
 * (state/data.svelte.ts publishAirports), so the service worker holds it
 * for a panel opened in flight with no network.
 *
 * The index is a plain non-reactive Map behind a reactive `loaded` flag, the
 * house idiom for a dataset whose rows never change after they arrive. */

import type { Airport, AirportPhone } from '$lib/data/airports';
import { joinPhones } from '$lib/data/atsPhones';
import { loadActiveSlot, loadFrVacPhonesMeta, loadFrVacPhonesNextMeta } from '$lib/data/meta';
import { FR_VACPHONES_NEXT_URL, FR_VACPHONES_URL, loadFrVacPhones, type PlatePhones } from '$lib/data/vacPhones';
import { retryAfterFailure, retryCleared, retryRefusal } from '$lib/state/dataRetry.svelte';

export const vacPhonesState = $state<{ loaded: boolean }>({ loaded: false });

let rows: PlatePhones[] | null = null;
let index: Map<string, readonly AirportPhone[]> | null = null;
let promise: Promise<PlatePhones[]> | null = null;

/** Whether this publisher's aerodromes have VAC plates: France's alone. */
function hasPlates(source: string | null | undefined): boolean {
	return source === 'fr';
}

/** Load the dataset once. Idempotent. A read that failed for a reason that
 *  may pass is read again by the retry schedule (state/dataRetry.svelte.ts)
 *  and, until then, answered with its failure whoever asks. An open panel
 *  fills in when the retry lands. */
export function ensureVacPhones(source: string | null | undefined): Promise<PlatePhones[]> {
	if (!hasPlates(source)) {
		return Promise.resolve([]);
	}
	if (rows) {
		return Promise.resolve(rows);
	}
	if (promise) {
		return promise;
	}
	const refused = retryRefusal('vacphones');
	if (refused) {
		return Promise.reject(refused);
	}
	return start();
}

function retry(): Promise<unknown> {
	// Loaded, the retry clears its key (the chart sets' rule).
	if (rows) {
		retryCleared('vacphones');
		return Promise.resolve();
	}
	return promise ?? start();
}

function start(): Promise<PlatePhones[]> {
	promise = (async () => {
		const list = await loadActiveSlot(
			loadFrVacPhonesMeta,
			loadFrVacPhonesNextMeta,
			FR_VACPHONES_URL,
			FR_VACPHONES_NEXT_URL,
			(url) => loadFrVacPhones(url),
		);
		const byIdent = new Map(list.map((r) => [r.ident, r.phones] as const));
		retryCleared('vacphones');
		rows = list;
		index = byIdent;
		vacPhonesState.loaded = true;
		return list;
	})().catch((e: unknown) => {
		retryAfterFailure('vacphones', 'phones', e, retry);
		promise = null;
		throw e;
	});
	return promise;
}

/** An aerodrome's telephone numbers: its AIP's, then the ones its VAC plate
 *  prints that the AIP does not. A field with no plate, or one asked before
 *  the plates arrive, answers its AIP's alone.
 *
 *  Reads `loaded` so a $derived re-runs when the rows arrive. */
export function atsPhones(airport: Airport): readonly AirportPhone[] {
	void vacPhonesState.loaded;
	const plate = hasPlates(airport.source) ? index?.get(airport.ident.toUpperCase()) : undefined;
	return plate ? joinPhones(airport.phones, plate) : airport.phones;
}
