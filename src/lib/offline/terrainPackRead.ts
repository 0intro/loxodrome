/* A held terrain pack opened for reading (offline/terrainPacks.ts): its
 * coverage read off the metadata, its tiles off the OPFS File by slices.
 * Imported lazily, so pmtiles stays out of the entry chunk and the NOTAM
 * Viewer ships none of it (tests/lazyChunks.spec.ts). */

import { Compression } from 'pmtiles';
import { pmtilesFromFile } from './filePmtiles';
import { parseCoverage, type HeldTerrainPack } from './terrainPacks';

/** Open a held pack. Rejects when its metadata states no coverage this
 *  reader trusts, or when its header disagrees with the metadata or the
 *  file's size: such a pack serves nothing. */
export async function openTerrainPack(file: File, key: string): Promise<HeldTerrainPack> {
	const pm = pmtilesFromFile(file, key);
	const h = await pm.getHeader();
	const coverage = parseCoverage(await pm.getMetadata());
	if (!coverage) {
		// i18n-ignore: wire/internal diagnostic, stays EN (docs/i18n.md rule 7)
		throw new Error(`terrain pack ${key}: no coverage in its metadata`);
	}
	// The header is the one part of the archive no gzip checksum guards, and
	// it decides every read: a zoom range narrower than the levels, raw
	// directories, or sections running past the end of a cut file would
	// answer an address the pack holds as empty, which at z10 is the sea.
	const end = Math.max(
		h.rootDirectoryOffset + h.rootDirectoryLength,
		h.jsonMetadataOffset + h.jsonMetadataLength,
		h.leafDirectoryOffset + (h.leafDirectoryLength ?? 0),
		h.tileDataOffset + (h.tileDataLength ?? 0),
	);
	if (
		h.specVersion !== 3 ||
		h.internalCompression !== Compression.Gzip ||
		h.tileCompression !== Compression.None ||
		h.minZoom !== coverage.minZoom ||
		h.maxZoom !== coverage.maxZoom ||
		end > file.size
	) {
		// i18n-ignore: wire/internal diagnostic, stays EN (docs/i18n.md rule 7)
		throw new Error(`terrain pack ${key}: its header disagrees with its metadata or its size`);
	}
	return {
		coverage,
		tile: async (z, x, y) => {
			const r = await pm.getZxy(z, x, y);
			if (!r) {
				return undefined;
			}
			if (r.data.byteLength === 0) {
				// The builder writes no empty tile: zero bytes are a read past
				// the end of the file.
				// i18n-ignore: wire/internal diagnostic, stays EN (docs/i18n.md rule 7)
				throw new Error(`terrain pack ${key}: tile ${z}/${x}/${y} reads empty`);
			}
			return r.data;
		},
	};
}
