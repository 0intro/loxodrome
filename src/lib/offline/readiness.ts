/* What the planned flight keeps offline (docs/offline-maps.md, "The
 * readiness line"): each thing the flight reads, held, partly held,
 * missing, or live by nature, folded from facts the state module reads
 * (state/offlineReadiness.svelte.ts). Pure and locale-free.
 *
 * It promises only packs, pins and stored data. A base layer's passive
 * cache keeps the tiles viewed, whichever they happened to be, so such a
 * layer reads live, as does a chart that publishes no pack: the verdict
 * lists what a download can cure, and the briefing. */

export type ReadyStatus = 'ready' | 'partial' | 'missing' | 'live';

export type ReadyItem =
	| { kind: 'chart'; id: string; status: ReadyStatus }
	| { kind: 'basemap'; id: string; status: ReadyStatus; viewed: boolean }
	| { kind: 'terrain'; status: ReadyStatus; held: number; total: number }
	| { kind: 'vac'; status: ReadyStatus; held: number; total: number }
	| { kind: 'data'; status: ReadyStatus; cycle: string | null }
	| { kind: 'briefing'; status: ReadyStatus; at: number | null }
	| { kind: 'weather'; status: ReadyStatus };

export interface ReadinessFacts {
	/** The chart stack, in its order: whether each publishes a pack, and
	 *  whether this device holds it. */
	charts: readonly { id: string; packable: boolean; held: boolean }[];
	/** The base layer: whether it has a pack and this device holds it, and
	 *  whether the passive cache keeps the tiles viewed. */
	basemap: { id: string; pack: boolean; held: boolean; viewed: boolean };
	/** The plan's terrain tiles pinned, null with no route to pin. */
	terrain: { held: number; total: number } | null;
	/** The plan's French aerodromes whose VAC plate a held pack carries,
	 *  null with none in the atlas. */
	vac: { held: number; total: number } | null;
	/** The datasets this device holds, their AIRAC cycle, and whether they
	 *  are past it. */
	data: { held: boolean; cycle: string | null; expired: boolean };
	/** The NOTAM briefing kept: when, and whether it covers the flight. */
	briefing: { kept: boolean; at: number | null; covers: boolean };
}

/** All, some or none of a share held. */
export function shareStatus(held: number, total: number): ReadyStatus {
	if (held >= total) {
		return 'ready';
	}
	return held > 0 ? 'partial' : 'missing';
}

export function readinessItems(f: ReadinessFacts): ReadyItem[] {
	const items: ReadyItem[] = f.charts.map((c) => ({
		kind: 'chart' as const,
		id: c.id,
		status: c.held ? 'ready' : c.packable ? 'missing' : 'live',
	}));
	const b = f.basemap;
	items.push({
		kind: 'basemap',
		id: b.id,
		status: b.pack ? (b.held ? 'ready' : 'missing') : 'live',
		viewed: b.viewed,
	});
	if (f.terrain !== null) {
		items.push({ kind: 'terrain', status: shareStatus(f.terrain.held, f.terrain.total), ...f.terrain });
	}
	if (f.vac !== null) {
		items.push({ kind: 'vac', status: shareStatus(f.vac.held, f.vac.total), ...f.vac });
	}
	items.push({ kind: 'data', status: !f.data.held ? 'missing' : f.data.expired ? 'partial' : 'ready', cycle: f.data.cycle });
	items.push({
		kind: 'briefing',
		status: !f.briefing.kept ? 'missing' : f.briefing.covers ? 'ready' : 'partial',
		at: f.briefing.at,
	});
	items.push({ kind: 'weather', status: 'live' });
	return items;
}

/** What the verdict says: what still needs a connection, else, while a
 *  reading of the plan's terrain or plates is to land, that it checks,
 *  else ready. It claims nothing ready before the readings land. */
export function readinessVerdict(items: readonly ReadyItem[], reading: boolean): 'needs' | 'checking' | 'ready' {
	if (readinessNeeds(items).length > 0) {
		return 'needs';
	}
	return reading ? 'checking' : 'ready';
}

/** What the verdict names: the items missing or partly held. */
export function readinessNeeds(items: readonly ReadyItem[]): ReadyItem[] {
	return items.filter((i) => i.status === 'missing' || i.status === 'partial');
}

/** What the map shows offline: a layer held ('held'), the base layer's
 *  tiles viewed alone ('viewed'), or nothing but the network ('online').
 *  A verdict with nothing to name still says the latter two. */
export function mapOffline(items: readonly ReadyItem[]): 'held' | 'viewed' | 'online' {
	if (items.some((i) => (i.kind === 'chart' || i.kind === 'basemap') && i.status === 'ready')) {
		return 'held';
	}
	return items.some((i) => i.kind === 'basemap' && i.viewed) ? 'viewed' : 'online';
}
