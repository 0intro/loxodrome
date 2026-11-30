/* The zones of major sensitivity (ZSM) of the large raptors' national action
 * plans, as the STAC publishes them (fr-zsm.json, cmd/zsm): AIP France ENR
 * 5.6-1 asks pilots to avoid an active one as far as possible, else to
 * overfly it at a height varying with the aircraft type, which the STAC
 * gives: 1,000 m above its highest point for powered flights and gliders,
 * the height each row carries.
 * docs/zsm-study.md holds the reading.
 *
 * A zone's activity is the file's flag, dated by its record: active, it
 * holds from that date to its species' last day of season, as the DREAL
 * Nouvelle-Aquitaine's principles of October 2025 set it, and the next
 * edition switches it off sooner where a pair settles elsewhere. */

import { rulePeriods, type ActivityRule } from './activity';
import { dayOpenMs, PARIS_DAYS } from './civilDays';
import { readDataJsonSoft } from './fetchData';
import { groupThousands } from '$lib/format/datetime';
import { ringAreaM2, ringBbox, type Bbox } from '$lib/notam/geometry';
import { fromTriple, type VLimit } from '$lib/vertical/limits';

export const ZSM_URL = '/data/fr-zsm.json';

export interface Zsm {
	/** "zsm:<id_zsm_tampon>". */
	id: string;
	name: string;
	/** The species as the STAC names it ("Gypaète barbu"). */
	species: string;
	/** Its TAXREF code. */
	taxon: string;
	active: boolean;
	/** The zone's highest point, metres above mean sea level. */
	topM: number;
	/** The height to overfly it at, metres above mean sea level: its highest
	 *  point plus 1,000 m for powered flights and gliders. */
	overflyM: number;
	/** The record's date, YYYY-MM-DD. */
	modified: string;
	ring: [number, number][];
	bbox: Bbox;
	areaM2: number;
}

type Row = readonly [string, string, string, string, boolean, number, number, string, [number, number][]];

/** The zones, or an empty list where the file is absent. A failure worth
 *  asking again rejects (readDataJsonSoft), for its retry. */
export async function loadZsm(url = ZSM_URL): Promise<Zsm[]> {
	const doc = await readDataJsonSoft<{ fields: string[]; rows: readonly Row[] }>(url);
	if (!doc) {
		return [];
	}
	return doc.rows.map(([id, name, species, taxon, active, topM, overflyM, modified, ring]) => ({
		id,
		name,
		species,
		taxon,
		active,
		topM,
		overflyM,
		modified,
		ring,
		bbox: ringBbox(ring),
		areaM2: ringAreaM2(ring),
	}));
}

/** Each species' last day of season, month and day: the date its zones
 *  are switched off whatever the year's breeding. The bearded vulture's is
 *  15 August, 31 August in the Alps, read here as the later. */
const SEASON_END: Readonly<Record<string, readonly [number, number]>> = {
	'Gypaète barbu': [8, 31],
	'Vautour percnoptère': [9, 15],
	'Vautour moine': [10, 15],
	'Aigle de Bonelli': [7, 15],
};

/** The last day a zone active on `from` (YYYY-MM-DD) holds, YYYY-MM-DD, or
 *  undefined for a species the principles leave out. A season runs over
 *  the new year (the bearded vulture's, 1 November to August). */
export function seasonEnd(species: string, from: string): string | undefined {
	const end = SEASON_END[species];
	if (!end) {
		return undefined;
	}
	const [y, m, d] = from.split('-').map(Number);
	const year = m > end[0] || (m === end[0] && d > end[1]) ? y + 1 : y;
	return `${year}-${String(end[0]).padStart(2, '0')}-${String(end[1]).padStart(2, '0')}`;
}

const SFC = fromTriple(['SFC', '', '']);

/** A zone's vertical limits: the surface to the height to overfly it at. */
export function zsmLimits(z: Pick<Zsm, 'overflyM'>): { vLower: VLimit | null; vUpper: VLimit | null } {
	return { vLower: SFC, vUpper: fromTriple(['ALT', String(z.overflyM), 'M']) };
}

/** A zone's rules for the activity model: firm from its record's date to
 *  its season's end when the file says it is active, from that date on for
 *  a species the principles leave out, none when the file says it is not.
 *  Its days are metropolitan France's as much as UTC's (data/civilDays.ts). */
export function zsmRules(z: Pick<Zsm, 'active' | 'species' | 'modified'>): ActivityRule[] {
	if (!z.active) {
		return [];
	}
	const end = seasonEnd(z.species, z.modified);
	return [
		end
			? { mode: 'firm', date: z.modified, dateTo: end, civil: PARIS_DAYS }
			: { mode: 'firm', startMs: dayOpenMs(Date.parse(`${z.modified}T00:00:00Z`), PARIS_DAYS) },
	];
}

/** Whether a zone is active over any part of [fromMs, toMs], its rule read
 *  as the alerts read it (rulePeriods). */
export function zsmActiveIn(z: Pick<Zsm, 'active' | 'species' | 'modified'>, fromMs: number, toMs: number): boolean {
	return zsmRules(z).some((r) => rulePeriods(r, fromMs, toMs, undefined, 1).length > 0);
}

const FT_PER_M = 1 / 0.3048;

/** A height in metres as feet, up to the next 10 ft: the height to
 *  overfly a zone at reads no lower than it is. The epsilon keeps an exact
 *  conversion exact (3 048 m is 10 000 ft). */
export function feetOf(m: number): number {
	return Math.ceil((m * FT_PER_M) / 10 - 1e-9) * 10;
}

/** The height in feet alone ("10 210 ft"), as the profile's strip and the
 *  nav log's schedule print it beside the published limits. */
export function zsmFeet(overflyM: number): string {
	return `${groupThousands(feetOf(overflyM))}\u202fft`;
}

/** The height label, feet then metres ("10 210 ft (3 110 m)"), each figure
 *  grouped by thousands, the units ICAO's in both languages. */
export function zsmLabel(overflyM: number): string {
	return `${zsmFeet(overflyM)} (${groupThousands(overflyM)}\u202fm)`;
}
