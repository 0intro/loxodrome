/* The regional terrain packs as the reader meets them, on the fixture
 * cmd/terrainpack writes (TestFixtureIsCurrent): an L of three z10 cells
 * across a z9 boundary (531/365, 532/365, 532/366), levels 6 to 12, its
 * corner cell 532/366 held empty with everything under it (the sea), and
 * the z12 tile 2125/1462 under 531/365 empty (no finer tier there). Each
 * tile is one value, 100 z + 10 (x % 10) + y % 10 metres, so a read says
 * which tile answered. The network is down unless a test lends it one. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const net = vi.hoisted(() => ({
	answer: null as null | ((z: number, x: number, y: number) => Blob | null),
	asked: [] as string[],
}));

vi.mock('$lib/offline/passiveStore', () => ({
	passiveFetchBlob: (url: string): Promise<Blob | null> => {
		const [z, x, y] = url.split('/').slice(-3).map(Number) as [number, number, number];
		net.asked.push(`${z}/${x}/${y}`);
		return net.answer ? Promise.resolve(net.answer(z, x, y)) : Promise.reject(new TypeError('offline'));
	},
}));

import {
	clearTerrainTileCache,
	elevationAt,
	peekTile,
	retryFailedTerrainTiles,
	setTerrainPackSource,
	terrainTileFailed,
	visitTiles,
	type TerrainPackSource,
} from '$lib/map/terrain';
import { covers, packedTile, parseCoverage, type HeldTerrainPack } from '$lib/offline/terrainPacks';
import { openTerrainPack } from '$lib/offline/terrainPackRead';

const value = (z: number, x: number, y: number): number => 100 * z + (x % 10) * 10 + (y % 10);

/** A one-band tile of one value, LOXTERR1 row-delta encoded. */
function encode(z: number, x: number, y: number, v: number): Blob {
	const head = Buffer.alloc(20);
	head.write('LOXTERR1', 0, 'ascii');
	head.writeUInt8(z, 8);
	head.writeUInt8(1, 9);
	head.writeUInt32LE(x, 12);
	head.writeUInt32LE(y, 16);
	const plane = Buffer.alloc(256 * 256 * 2);
	for (let r = 0; r < 256; r++) {
		plane.writeInt16LE(v, r * 512);
	}
	return new Blob([gzipSync(Buffer.concat([head, plane]))]);
}

const raw = (): Buffer => readFileSync('tests/fixtures/terrain-pack-mini.pmtiles');

function open(buf: Buffer): Promise<HeldTerrainPack> {
	return openTerrainPack(new File([new Uint8Array(buf)], 'terrain-mini.pmtiles'), 'terrain:mini');
}

function fixture(): Promise<HeldTerrainPack> {
	return open(raw());
}

function sourceOf(packs: HeldTerrainPack[], ready: Promise<void> = Promise.resolve()): TerrainPackSource {
	return {
		ready,
		covers: (z, x, y) => packs.some((p) => covers(p.coverage, z, x, y)),
		read: (z, x, y) => packedTile(packs, z, x, y),
	};
}

/** The point at the centre of tile z/x/y. */
function centre(z: number, x: number, y: number): { lat: number; lon: number } {
	const n = 2 ** z;
	return {
		lon: ((x + 0.5) / n) * 360 - 180,
		lat: (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n))) * 180) / Math.PI,
	};
}

/** The ground at the centre of tile z/x/y, read at its level. */
async function at(z: number, x: number, y: number): Promise<number | null> {
	const c = centre(z, x, y);
	return elevationAt(c.lat, c.lon, z);
}

/** The same point down the ladder, the deepest level first. */
async function down(z: number, x: number, y: number): Promise<number | null> {
	const c = centre(z, x, y);
	return elevationAt(c.lat, c.lon);
}

beforeEach(() => {
	clearTerrainTileCache();
	net.answer = null;
	net.asked = [];
});

afterEach(() => setTerrainPackSource(null));

describe('a pack\'s coverage', () => {
	it('is read off its metadata', async () => {
		const p = await fixture();
		expect([...p.coverage.cells].sort()).toEqual([365 * 1024 + 531, 365 * 1024 + 532, 366 * 1024 + 532]);
		expect([p.coverage.cellZoom, p.coverage.minZoom, p.coverage.maxZoom]).toEqual([10, 6, 12]);
	});

	// cmd/terrainpack's TestCoverageRule, case for case: the two sides apply
	// one rule over the same integers.
	it.each([
		[10, 531, 365, true],
		[10, 531, 366, false],
		[10, 530, 365, false],
		[11, 1063, 731, true],
		[11, 1062, 732, false],
		[12, 2129, 1467, true],
		[12, 2124, 1460, true],
		[12, 2124, 1464, false],
		[12, 2123, 1460, false],
		[9, 265, 182, true],
		[9, 266, 182, true],
		[9, 266, 183, true],
		[9, 265, 183, false],
		[6, 33, 22, true],
		[6, 34, 22, false],
		[5, 16, 11, false],
		[13, 4248, 2920, false],
	])('covers %i/%i/%i: %s, as the builder does', async (z, x, y, want) => {
		const p = await fixture();
		expect(covers(p.coverage, z, x, y)).toBe(want);
	});

	it('holds a tile at every covered address but its empty ones', async () => {
		const p = await fixture();
		for (let z = 6; z <= 12; z++) {
			const k = Math.abs(z - 10);
			const lo = (v: number): number => (z >= 10 ? v * 2 ** k - 1 : Math.floor(v / 2 ** k) - 1);
			const hi = (v: number): number => (z >= 10 ? (v + 1) * 2 ** k : Math.floor(v / 2 ** k) + 1);
			for (let x = lo(531); x <= hi(532); x++) {
				for (let y = lo(365); y <= hi(366); y++) {
					const held = (await p.tile(z, x, y)) !== undefined;
					const empty =
						(z >= 10 && Math.floor(x / 2 ** k) === 532 && Math.floor(y / 2 ** k) === 366) ||
						(z === 12 && x === 2125 && y === 1462);
					expect(held, `${z}/${x}/${y}`).toBe(covers(p.coverage, z, x, y) && !empty);
				}
			}
		}
	});
});

describe('the reader, offline, with a pack held', () => {
	it('answers a held tile from the pack, asking the network nothing', async () => {
		setTerrainPackSource(sourceOf([await fixture()]));
		expect(await at(12, 2124, 1460)).toBe(value(12, 2124, 1460));
		expect(await at(10, 532, 365)).toBe(value(10, 532, 365));
		expect(net.asked).toEqual([]);
	});

	it('reads an empty address at the complete level as the sea, an answer', async () => {
		setTerrainPackSource(sourceOf([await fixture()]));
		expect(await at(10, 532, 366)).toBeNull();
		expect(peekTile(10, 532, 366)).toBeNull();
		expect(terrainTileFailed(10, 532, 366)).toBe(false);
		expect(net.asked).toEqual([]);
	});

	it('walks down past an empty z12 to the pack\'s z11', async () => {
		setTerrainPackSource(sourceOf([await fixture()]));
		expect(await down(12, 2125, 1462)).toBe(value(11, 1062, 731));
		expect(net.asked).toEqual([]);
	});

	it('takes a coarse tile straddling the coverage from the pack', async () => {
		setTerrainPackSource(sourceOf([await fixture()]));
		expect(await at(7, 66, 45)).toBe(value(7, 66, 45));
		expect(net.asked).toEqual([]);
	});

	it('leaves ground outside the pack to the network, a failure offline', async () => {
		setTerrainPackSource(sourceOf([await fixture()]));
		expect(await at(12, 2123, 1460)).toBeNull();
		expect(terrainTileFailed(12, 2123, 1460)).toBe(true);
		expect(net.asked).toContain('12/2123/1460');
	});
});

describe('the reader with packs that cannot answer', () => {
	it('hands a tile to the network when the pack fails to read', async () => {
		const p = await fixture();
		const broken: HeldTerrainPack = { coverage: p.coverage, tile: () => Promise.reject(new Error('gone')) };
		setTerrainPackSource(sourceOf([broken]));
		net.answer = (z, x, y) => encode(z, x, y, 4242);
		expect(await at(12, 2124, 1460)).toBe(4242);
		expect(net.asked).toEqual(['12/2124/1460']);
	});

	it('takes one pack\'s bytes over another\'s empty address', async () => {
		const p = await fixture();
		const empty: HeldTerrainPack = { coverage: p.coverage, tile: () => Promise.resolve(undefined) };
		const got = await packedTile([empty, p], 12, 2124, 1460);
		expect(got).toBeInstanceOf(Blob);
		expect(await packedTile([empty], 12, 2124, 1460)).toBeNull();
		expect(await packedTile([empty, p], 12, 2123, 1460)).toBeUndefined();
	});

	it('reads at most eight tiles of a pack at once', async () => {
		const p = await fixture();
		let active = 0;
		let most = 0;
		const slow: HeldTerrainPack = {
			coverage: p.coverage,
			tile: async (z, x, y) => {
				active++;
				most = Math.max(most, active);
				await new Promise((r) => setTimeout(r, 5));
				active--;
				return p.tile(z, x, y);
			},
		};
		setTerrainPackSource(sourceOf([slow]));
		// Under 531/365 and 532/365, the z12 tile held empty left out.
		const asks: Promise<number | null>[] = [];
		for (let x = 2124; x <= 2131; x++) {
			for (let y = 1460; y <= 1463; y++) {
				if (x !== 2125 || y !== 1462) {
					asks.push(at(12, x, y));
				}
			}
		}
		const got = await Promise.all(asks);
		expect(got.every((v) => v !== null)).toBe(true);
		expect(most).toBe(8);
	});

	it('waits for the packs to open before its first read', async () => {
		// The packs exist only once ready settles, as at a boot.
		const p = await fixture();
		const held: HeldTerrainPack[] = [];
		let open!: () => void;
		const ready = new Promise<void>((r) => (open = () => (held.push(p), r())));
		setTerrainPackSource({
			ready,
			covers: (z, x, y) => held.some((h) => covers(h.coverage, z, x, y)),
			read: (z, x, y) => packedTile(held, z, x, y),
		});
		const asked = at(12, 2124, 1460);
		await new Promise((r) => setTimeout(r, 20));
		expect(net.asked).toEqual([]);
		open();
		expect(await asked).toBe(value(12, 2124, 1460));
		expect(net.asked).toEqual([]);
	});

	it('reads past packs that never open once five seconds have gone', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout'] });
		try {
			setTerrainPackSource({ ready: new Promise(() => {}), covers: () => false, read: () => Promise.resolve(undefined) });
			net.answer = (z, x, y) => encode(z, x, y, 4242);
			const asked = at(12, 2124, 1460);
			await vi.advanceTimersByTimeAsync(4_900);
			expect(net.asked).toEqual([]);
			await vi.advanceTimersByTimeAsync(200);
			expect(await asked).toBe(4242);
		} finally {
			vi.useRealTimers();
		}
	});

	it('hands a tile to the network when the source itself throws, and never caches the throw', async () => {
		net.answer = (z, x, y) => encode(z, x, y, 4242);
		setTerrainPackSource({ ready: Promise.reject(new Error('boom')), covers: () => true, read: () => Promise.resolve(undefined) });
		expect(await at(12, 2124, 1460)).toBe(4242);
		clearTerrainTileCache();
		setTerrainPackSource({
			ready: Promise.resolve(),
			covers: () => {
				throw new Error('covers');
			},
			read: () => Promise.resolve(undefined),
		});
		expect(await at(12, 2124, 1460)).toBe(4242);
		expect(terrainTileFailed(12, 2124, 1460)).toBe(false);
	});

	it('hands undecodable bytes, or bytes naming another tile, to the network', async () => {
		const p = await fixture();
		const garbage: HeldTerrainPack = { coverage: p.coverage, tile: () => Promise.resolve(new Uint8Array([1, 2, 3]).buffer) };
		setTerrainPackSource(sourceOf([garbage]));
		// Offline: a failure, never the sea.
		expect(await at(10, 532, 365)).toBeNull();
		expect(terrainTileFailed(10, 532, 365)).toBe(true);
		const wrong: HeldTerrainPack = { coverage: p.coverage, tile: (z, x, y) => p.tile(z, x + 1, y) };
		setTerrainPackSource(sourceOf([wrong]));
		net.answer = (z, x, y) => encode(z, x, y, 4242);
		net.asked = [];
		expect(await at(10, 531, 365)).toBe(4242);
		expect(net.asked).toEqual(['10/531/365']);
	});

	it('reads past a pack that fails to the next one', async () => {
		const p = await fixture();
		const broken: HeldTerrainPack = { coverage: p.coverage, tile: () => Promise.reject(new Error('gone')) };
		const empty: HeldTerrainPack = { coverage: p.coverage, tile: () => Promise.resolve(undefined) };
		expect(await packedTile([broken, p], 12, 2124, 1460)).toBeInstanceOf(Blob);
		expect(await packedTile([broken, empty], 12, 2124, 1460)).toBeNull();
		expect(await packedTile([broken], 12, 2124, 1460)).toBeUndefined();
	});

	it('records nothing for a read nobody wants any more', async () => {
		const p = await fixture();
		let open!: () => void;
		setTerrainPackSource(sourceOf([p], new Promise<void>((r) => (open = r))));
		const ctrl = new AbortController();
		const visiting = visitTiles([{ z: 10, x: 532, y: 365 }], () => {}, ctrl.signal);
		ctrl.abort();
		open();
		await visiting;
		expect(peekTile(10, 532, 365)).toBeUndefined();
		expect(terrainTileFailed(10, 532, 365)).toBe(false);
		expect(net.asked).toEqual([]);
	});

	it('asks a tile that failed again at once when a pack arrives', async () => {
		expect(await at(12, 2124, 1460)).toBeNull();
		expect(terrainTileFailed(12, 2124, 1460)).toBe(true);
		setTerrainPackSource(sourceOf([await fixture()]));
		// The failure stands for TILE_RETRY_MS, unless the arrival clears it.
		expect(await at(12, 2124, 1460)).toBeNull();
		retryFailedTerrainTiles();
		expect(await at(12, 2124, 1460)).toBe(value(12, 2124, 1460));
	});
});

/** The fixture with its header's zoom range or compression changed, or cut
 *  short: the damage a single bit, or a file left short, does. */
function damaged(edit: (b: Buffer) => Buffer): Promise<HeldTerrainPack> {
	return open(edit(Buffer.from(raw())));
}

describe('a damaged pack', () => {
	it.each([
		['cut at its first z10 tile', (b: Buffer) => b.subarray(0, 9194)],
		['a header maxZoom of 8', (b: Buffer) => ((b[101] = 8), b)],
		['a header minZoom of 8', (b: Buffer) => ((b[100] = 8), b)],
		['raw directories in its header', (b: Buffer) => ((b[97] = 1), b)],
		['gzip tiles in its header', (b: Buffer) => ((b[98] = 2), b)],
	])('is refused when %s, its land never read as the sea', async (_what, edit) => {
		// pmtiles may refuse it first (raw directories do not parse).
		await expect(damaged(edit)).rejects.toThrow();
	});

	it('fails a tile that reads empty rather than hold it empty', async () => {
		// Cut at the first z10 tile, the header's tile data cut to match.
		const p = await damaged((b) => {
			b.writeBigUInt64LE(BigInt(9194 - 618), 64);
			return b.subarray(0, 9194);
		});
		await expect(p.tile(10, 532, 365)).rejects.toThrow(/reads empty/);
		setTerrainPackSource(sourceOf([p]));
		expect(await at(10, 532, 365)).toBeNull();
		expect(terrainTileFailed(10, 532, 365)).toBe(true);
		expect(net.asked).toEqual(['10/532/365']);
	});

	it('is refused when its cells are of another level, or its runs go past their bound', () => {
		const meta = { 'loxodrome:cellZoom': 10, 'loxodrome:levels': [6, 12], 'loxodrome:cells': [[365, 531, 532]] };
		expect(parseCoverage(meta)?.cells.size).toBe(2);
		expect(parseCoverage({ ...meta, 'loxodrome:cellZoom': 11, 'loxodrome:cells': [[730, 1062, 1064]] })).toBeNull();
		const rows = Array.from({ length: 1025 }, () => [0, 0, 1023]);
		expect(parseCoverage({ ...meta, 'loxodrome:cells': rows })).toBeNull();
	});
});
