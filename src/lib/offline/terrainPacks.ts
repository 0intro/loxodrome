/* The regional terrain packs (docs/offline-maps.md, "Terrain packs"): per
 * region, one PMTiles archive holding every tile of the elevation mosaic
 * over it, at every level the app reads, built by cmd/terrainpack from the
 * published tiles and served on the chart worker's archive route.
 *
 * A pack states its coverage: cells of the mosaic's complete level, z10,
 * as integer runs in its metadata. Inside them an address the archive holds
 * no tile for is an ANSWER, the worker's 204 (the open sea at z10 and
 * coarser, no finer tier deeper), and outside them the network answers. The
 * rule is cmd/terrainpack's own, over the same integers, so the builder and
 * this reader agree at every edge: a float test of its own here could call
 * a tile inside that the builder left out, and the pack's silence there
 * would read as the sea.
 *
 * Pure: no pmtiles (offline/terrainPackRead.ts opens an archive, lazily),
 * no locale (the names are the catalogs'). The ids mirror cmd/terrainpack's
 * region table (tests/terrainPacks.spec.ts). */

import { TERRAIN_BASE } from '$lib/net/endpoints';

export type TerrainPackId = 'fr' | 'fr-overseas';

export interface TerrainPackDef {
	id: TerrainPackId;
	archive: string;
}

export const TERRAIN_PACKS: readonly TerrainPackDef[] = [
	{ id: 'fr', archive: `${TERRAIN_BASE}/terrain-fr/archive` },
	{ id: 'fr-overseas', archive: `${TERRAIN_BASE}/terrain-fr-overseas/archive` },
] as const;

/** The level of a pack's cells, the mosaic's complete level:
 *  cmd/terrainpack's cellZoom (tests/terrainPacks.spec.ts). A pack's empty
 *  address at this level or coarser is the sea, as it was when the pack
 *  was built. */
export const PACK_CELL_ZOOM = 10;

/** What a pack covers, read off its metadata. */
export interface TerrainCoverage {
	cellZoom: number;
	minZoom: number;
	maxZoom: number;
	/** The cells, `y * 2^cellZoom + x` each. */
	cells: ReadonlySet<number>;
	/** Per level coarser than the cells, the tiles over them, keyed alike. */
	above: ReadonlyMap<number, ReadonlySet<number>>;
}

const isInt = (v: unknown, lo: number, hi: number): v is number =>
	typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;

/** The coverage a pack's metadata states, or null when it states none this
 *  reader can trust: a pack that cannot say where it ends serves nothing,
 *  and neither does one whose cells are of another level, its empty
 *  addresses meaning something else. At PACK_CELL_ZOOM a pack holds at most
 *  2^20 cells, which bounds the work a hostile file can ask. */
export function parseCoverage(meta: unknown): TerrainCoverage | null {
	if (typeof meta !== 'object' || meta === null) {
		return null;
	}
	const m = meta as Record<string, unknown>;
	const levels = m['loxodrome:levels'];
	const runs = m['loxodrome:cells'];
	if (
		m['loxodrome:cellZoom'] !== PACK_CELL_ZOOM ||
		!Array.isArray(levels) ||
		levels.length !== 2 ||
		!Array.isArray(runs) ||
		runs.length === 0
	) {
		return null;
	}
	const cellZoom = PACK_CELL_ZOOM;
	const [minZoom, maxZoom] = levels as unknown[];
	if (!isInt(minZoom, 0, cellZoom) || !isInt(maxZoom, cellZoom, 24)) {
		return null;
	}
	const n = 2 ** cellZoom;
	const cells = new Set<number>();
	// Runs that repeat count against the same bound as the cells.
	let budget = n * n;
	for (const r of runs as unknown[]) {
		if (!Array.isArray(r) || r.length !== 3) {
			return null;
		}
		const [y, x0, x1] = r as unknown[];
		if (!isInt(y, 0, n - 1) || !isInt(x0, 0, n - 1) || !isInt(x1, x0, n - 1)) {
			return null;
		}
		budget -= x1 - x0 + 1;
		if (budget < 0) {
			return null;
		}
		for (let x = x0; x <= x1; x++) {
			cells.add(y * n + x);
		}
	}
	const above = new Map<number, Set<number>>();
	for (let z = minZoom; z < cellZoom; z++) {
		const k = cellZoom - z;
		const row = 2 ** z;
		const keys = new Set<number>();
		for (const c of cells) {
			const y = Math.floor(c / n);
			const x = c % n;
			keys.add(Math.floor(y / 2 ** k) * row + Math.floor(x / 2 ** k));
		}
		above.set(z, keys);
	}
	return { cellZoom, minZoom, maxZoom, cells, above };
}

/** Whether a pack covers a tile: at the cell level and deeper, when its
 *  ancestor there is a cell, and coarser, when a cell lies under it. */
export function covers(c: TerrainCoverage, z: number, x: number, y: number): boolean {
	if (z < c.minZoom || z > c.maxZoom) {
		return false;
	}
	if (z >= c.cellZoom) {
		const k = 2 ** (z - c.cellZoom);
		return c.cells.has(Math.floor(y / k) * 2 ** c.cellZoom + Math.floor(x / k));
	}
	return c.above.get(z)?.has(y * 2 ** z + x) ?? false;
}

/** A held pack, as the terrain reader sees it. */
export interface HeldTerrainPack {
	coverage: TerrainCoverage;
	/** The tile's bytes as stored, or undefined for an address the archive
	 *  holds no tile for. Rejects when the file cannot be read. */
	tile(z: number, x: number, y: number): Promise<ArrayBuffer | undefined>;
}

/** What the held packs say of a tile: its bytes, null when the packs
 *  covering it hold none (the worker's 204), undefined when no pack covers
 *  it or every covering pack failed to read, the network's to answer then.
 *  One pack's bytes win over another's empty address. */
export async function packedTile(
	packs: readonly HeldTerrainPack[],
	z: number,
	x: number,
	y: number,
): Promise<Blob | null | undefined> {
	let empty = false;
	for (const p of packs) {
		if (!covers(p.coverage, z, x, y)) {
			continue;
		}
		try {
			const b = await p.tile(z, x, y);
			if (b !== undefined) {
				return new Blob([b]);
			}
			empty = true;
		} catch {
			// A file that fails to read leaves the ground to the next pack, else
			// the network.
		}
	}
	return empty ? null : undefined;
}
