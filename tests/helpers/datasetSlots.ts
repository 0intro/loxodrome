/* A committed dataset's AIRAC slots as the specs read them: the current
 * file and, where the build left one, the next, each with whether the
 * application reads it today (data/meta.ts pickActiveDataset). A spec over
 * every slot reads the one in force, and holds on the day the next one
 * comes into force with no commit between. */

import { existsSync, readFileSync } from 'node:fs';
import { pickActiveDataset } from '$lib/data/meta';

export interface DatasetSlot {
	slot: 'current' | 'next';
	/** The file, from the repository root: "public/data/de-airspaces.json". */
	path: string;
	/** The application reads this slot today. */
	inForce: boolean;
	/** As a spec's title names it: "next slot, in force". */
	title: string;
}

/** The effective date a sidecar states, null where it states none. */
function effective(path: string): string | null {
	if (!existsSync(path)) {
		return null;
	}
	return (JSON.parse(readFileSync(path, 'utf8')) as { effective?: string }).effective ?? null;
}

/** The slots of `name` ("de-airspaces") present under public/data. */
export function datasetSlots(name: string, now = new Date()): DatasetSlot[] {
	const current = `public/data/${name}.json`;
	const next = `public/data/${name}.next.json`;
	const picked = pickActiveDataset(
		effective(`public/data/${name}.meta.json`),
		existsSync(next) ? effective(`public/data/${name}.next.meta.json`) : null,
		current,
		next,
		now,
	).url;
	const slot = (which: 'current' | 'next', path: string): DatasetSlot => ({
		slot: which,
		path,
		inForce: picked === path,
		title: `${which} slot${picked === path ? ', in force' : ''}`,
	});
	return existsSync(next) ? [slot('current', current), slot('next', next)] : [slot('current', current)];
}
