/* What a data update brings, in words (components/DataBanner.svelte,
 * docs/data-updates.md): its changed files folded into their families,
 * each followed by who published it in brackets, the data retry banner's
 * form and order. And what a stored generation holds, for Offline data.
 * Locale-free: the words come in as a vocabulary pack, the catalog's own
 * (docs/i18n.md). */

import { airacYYNN, parseEffectiveMs } from '$lib/data/airac';
import { generationDate, groupOf, type DataGroup, type DataManifest } from '$lib/data/dataManifest';
import { pickActiveDataset } from '$lib/data/meta';

export interface DataChangeWords {
	/** Each family's name, as the data retry banner names it, and the
	 *  terrain manifest's. */
	groups: Readonly<Record<DataGroup, string>>;
	/** The publishers' names (t.layers.publisherNames). */
	publishers: Readonly<Record<string, string>>;
	/** A source that is no publisher (a held State's chart index) named by
	 *  its region in the reading language, undefined when it is none. */
	regionName?: ((code: string) => string | undefined) | undefined;
	/** The families past the ones named. */
	more: (n: number) => string;
}

/** The families in the order the data retry banner lists them. */
const ORDER: readonly DataGroup[] = [
	'airports',
	'airspaces',
	'obstacles',
	'navaids',
	'nature',
	'zsm',
	'supaip',
	'charts',
	'facilities',
	'fuel',
	'vacgeo',
	'phones',
	'metarStations',
	'designators',
	'aircraft',
	'places',
	'terrain',
];

/** "SUP AIP (France), obstacles (Switzerland) and 2 more": `max` families
 *  at most, each with its sources, a source without a name read as its
 *  region's, else as its code. */
export function describeChanges(names: readonly string[], words: DataChangeWords, max = 3): string {
	const by = new Map<DataGroup, string[]>();
	for (const name of names) {
		const g = groupOf(name);
		if (!g) {
			continue;
		}
		const sources = by.get(g.group) ?? [];
		if (g.source !== null) {
			const label = words.publishers[g.source] ?? words.regionName?.(g.source) ?? g.source.toUpperCase();
			if (!sources.includes(label)) {
				sources.push(label);
			}
		}
		by.set(g.group, sources);
	}
	const parts = ORDER.filter((g) => by.has(g)).map((g) => {
		const sources = by.get(g) ?? [];
		return sources.length > 0 ? `${words.groups[g]} (${sources.join(', ')})` : words.groups[g];
	});
	const shown = parts.slice(0, max).join(', ');
	return parts.length > max ? `${shown} ${words.more(parts.length - max)}` : shown;
}

/** An AIRAC cycle a generation holds: its name ("2612") and its effective
 *  date as the sidecar states it. */
export interface HeldCycle {
	cycle: string;
	effective: string;
}

/** What a stored generation holds, read off its manifest: its date and its
 *  bytes on the device, France's AIRAC cycle in force at `nowMs` and the
 *  next one it holds, the build dates of the SUP AIP list and the raptor
 *  zones, and the effective date of the aerodrome charts in force. Null
 *  where the generation dates none. */
export interface DataStatus {
	asOf: string | null;
	bytes: number;
	airac: HeldCycle | null;
	next: HeldCycle | null;
	supaip: string | null;
	zsm: string | null;
	charts: string | null;
}

/** The slot of a dual-slot dataset in force at `now`, by the app's one
 *  picker, and the next one held when it is still to come. */
function slots(m: DataManifest, base: string, now: Date): { inForce: string | null; next: string | null } {
	const current = m.files[`${base}.meta.json`]?.effective ?? null;
	const next = m.files[`${base}.next.meta.json`]?.effective ?? null;
	const active = pickActiveDataset(current, next, 'current', 'next', now);
	const nextMs = next === null ? null : parseEffectiveMs(next);
	return {
		inForce: active.effective,
		next: active.slot === 'current' && nextMs !== null && nextMs > now.getTime() ? next : null,
	};
}

function heldCycle(effective: string | null): HeldCycle | null {
	const ms = effective === null ? null : parseEffectiveMs(effective);
	return effective === null || ms === null ? null : { cycle: airacYYNN(ms), effective };
}

export function dataStatus(m: DataManifest, nowMs: number): DataStatus {
	const now = new Date(nowMs);
	const airspaces = slots(m, 'fr-airspaces', now);
	return {
		asOf: generationDate(m),
		// Each content once: names sharing one share its place on the device.
		bytes: [...new Map(Object.values(m.files).map((e) => [e.sha256, e.size])).values()].reduce((n, b) => n + b, 0),
		airac: heldCycle(airspaces.inForce),
		next: heldCycle(airspaces.next),
		supaip: m.files['fr-supaip.meta.json']?.generatedAt ?? null,
		zsm: m.files['fr-zsm.meta.json']?.generatedAt ?? null,
		charts: slots(m, 'fr-adcharts', now).inForce,
	};
}
