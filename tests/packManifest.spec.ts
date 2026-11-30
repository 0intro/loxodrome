/* The pack manifest's read (offline/packStore.ts): a read that fails is read
 * again, then thrown, and never taken for an empty manifest. Taken for one,
 * listPacks would write back every archive with a null etag, and each held
 * pack would read as a new edition to download again. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BASEMAP_PACK_FAMILY, deletePack, listPacks } from '$lib/offline/packStore';
import { FakeDir, FakeFile, FakeRoot, fakeStorage } from './helpers/opfsFake';

const E1 = '"edition-1"';
const HELD = { planign: { etag: E1, bytes: 4, downloadedAt: '2026-11-25T08:00:00.000Z' } };

let root: FakeRoot;
let packs: FakeDir;
let manifest: FakeFile;

beforeEach(async () => {
	root = new FakeRoot();
	packs = await root.getDirectoryHandle(BASEMAP_PACK_FAMILY.dir, { create: true });
	const archive = await packs.getFileHandle('planign' + BASEMAP_PACK_FAMILY.ext, { create: true });
	archive.data = new Uint8Array([1, 2, 3, 4]);
	manifest = await packs.getFileHandle('manifest.json', { create: true });
	manifest.data = new TextEncoder().encode(JSON.stringify(HELD));
	vi.stubGlobal('navigator', fakeStorage(root));
});

afterEach(() => {
	vi.unstubAllGlobals();
});

/** Make the manifest's next `n` reads fail as Chromium's do when the bytes a
 *  File names were replaced under it. */
function failReads(n: number): void {
	const real = manifest.getFile.bind(manifest);
	let left = n;
	manifest.getFile = () => {
		if (left > 0) {
			left--;
			return Promise.reject(new DOMException('manifest.json changed', 'NotReadableError'));
		}
		return real();
	};
}

describe('the pack manifest', () => {
	it('reads again a read that failed once, and keeps the etags', async () => {
		failReads(1);
		expect(await listPacks(BASEMAP_PACK_FAMILY)).toEqual(HELD);
		expect(JSON.parse(packs.text('manifest.json') ?? '')).toEqual(HELD);
	});

	it('throws a read that keeps failing, and never writes it back empty', async () => {
		failReads(10);
		await expect(listPacks(BASEMAP_PACK_FAMILY)).rejects.toThrow(/changed/);
		expect(JSON.parse(packs.text('manifest.json') ?? '')).toEqual(HELD);
	});

	it('adopts the archives of a manifest whose text is not JSON', async () => {
		manifest.data = new TextEncoder().encode('{"planign": {"etag"');
		const listed = await listPacks(BASEMAP_PACK_FAMILY);
		expect(listed.planign).toMatchObject({ etag: null, bytes: 4 });
	});

	it('runs one family call at a time, so two deletes in flight both hold', async () => {
		const other = await packs.getFileHandle('other' + BASEMAP_PACK_FAMILY.ext, { create: true });
		other.data = new Uint8Array([5, 6]);
		manifest.data = new TextEncoder().encode(
			JSON.stringify({ ...HELD, other: { etag: '"edition-2"', bytes: 2, downloadedAt: '2026-11-25T08:00:00.000Z' } }),
		);
		// Each reads the manifest, drops its entry and writes it back: run
		// side by side, the second write would bring the first entry back.
		await Promise.all([
			deletePack({ family: BASEMAP_PACK_FAMILY, id: 'planign' }),
			deletePack({ family: BASEMAP_PACK_FAMILY, id: 'other' }),
		]);
		expect(JSON.parse(packs.text('manifest.json') ?? '')).toEqual({});
	});
});
