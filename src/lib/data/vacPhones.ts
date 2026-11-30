/* The telephone numbers the VAC plates print (public/data/fr-vacphones.json,
 * cmd/vacphones), beside the ones France's airport rows carry from the AIP
 * (docs/ats-phones.md). */

import type { AirportPhone } from '$lib/data/airports';
import { readDataJsonSoft } from '$lib/data/fetchData';

export const FR_VACPHONES_URL = '/data/fr-vacphones.json';
export const FR_VACPHONES_NEXT_URL = '/data/fr-vacphones.next.json';

/** One aerodrome's numbers, as its plate prints them. */
export interface PlatePhones {
	ident: string;
	phones: AirportPhone[];
}

interface VacPhonesDoc {
	fields: string[];
	phoneFields: string[];
	rows: unknown[][];
}

/** Load and decode the dataset, its columns and its numbers' fields
 *  resolved by name. Fail-soft for what the deployment does not hold (an
 *  absent file, Vite dev's SPA shell for a missing one, a document of
 *  another shape): 'no rows'. A failure worth asking again REJECTS
 *  (readDataJsonSoft), for its retry. */
export async function loadFrVacPhones(url: string): Promise<PlatePhones[]> {
	const doc = await readDataJsonSoft<VacPhonesDoc>(url);
	if (!Array.isArray(doc?.rows) || !Array.isArray(doc?.fields) || !Array.isArray(doc?.phoneFields)) {
		return [];
	}
	const ident = doc.fields.indexOf('ident');
	const phones = doc.fields.indexOf('phones');
	const [unit, number, dial, label] = ['unit', 'number', 'dial', 'label'].map((f) => doc.phoneFields.indexOf(f));
	if (ident < 0 || phones < 0 || unit < 0 || number < 0 || dial < 0 || label < 0) {
		return [];
	}
	const out: PlatePhones[] = [];
	for (const row of doc.rows) {
		const id = row[ident];
		const list = row[phones];
		if (typeof id !== 'string' || !Array.isArray(list)) {
			continue;
		}
		const ps: AirportPhone[] = [];
		for (const p of list as unknown[]) {
			if (!Array.isArray(p)) {
				continue;
			}
			const e = p as unknown[];
			const [u, n, d, l] = [e[unit], e[number], e[dial], e[label]];
			if (typeof u === 'string' && typeof n === 'string' && typeof d === 'string') {
				ps.push({ unit: u, number: n, dial: d, label: typeof l === 'string' ? l : '' });
			}
		}
		if (ps.length > 0) {
			out.push({ ident: id.toUpperCase(), phones: ps });
		}
	}
	return out;
}
