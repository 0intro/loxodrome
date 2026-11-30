/* The datasets' manifest (docs/data-updates.md, "The manifest"): every file
 * the site serves under /data/, with its SHA-256, its size and about what it
 * costs on the wire, and each sidecar's effective date and build time. The
 * build writes it to dist/data/manifest.json, refusing datasets that break
 * the contract released applications read them by
 * (src/lib/data/dataContract.ts), so a deploy whose data breaks it fails and
 * the site keeps its last generation. The dev server serves the same
 * document at the same path.
 *
 * Used by vite.config.ts alone: the NOTAM Viewer's build carries no
 * /data/. In tsconfig's include beside the configs. */

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import type { Plugin } from 'vite';
import { contractProblems, DATA_FORMAT, envelopeProblems, missingFiles } from './src/lib/data/dataContract.ts';
import { isDataName, MANIFEST_NAME, type DataFileEntry, type DataManifest } from './src/lib/data/dataManifest.ts';

/** The committed datasets. */
export const DATA_DIR = fileURLToPath(new URL('./public/data/', import.meta.url));

/** The files under `dir`, by their names under /data/, sorted. */
function dataNames(dir: string): string[] {
	return (readdirSync(dir, { recursive: true }) as string[])
		.map((n) => n.split(sep).join('/'))
		.filter((n) => n !== MANIFEST_NAME && statSync(join(dir, n)).isFile())
		.sort();
}

/** The manifest of the files under `dir`, built at `builtAt`, and every way
 *  they break the contract, one line each. */
export function buildDataManifest(dir: string, builtAt: Date): { manifest: DataManifest; problems: string[] } {
	// A name is a plain key, "__proto__" and "constructor" included.
	const files = Object.create(null) as Record<string, DataFileEntry>;
	const problems: string[] = [];
	const names = dataNames(dir);
	let aircraftIndex: unknown = null;
	for (const name of names) {
		if (!isDataName(name)) {
			problems.push(`${name}: a name the manifest cannot state`);
			continue;
		}
		const bytes = readFileSync(join(dir, name));
		const entry: DataFileEntry = {
			sha256: createHash('sha256').update(bytes).digest('hex'),
			size: bytes.length,
			wire: gzipSync(bytes, { level: 6 }).length,
		};
		if (name.endsWith('.json')) {
			let doc: unknown;
			try {
				doc = JSON.parse(bytes.toString('utf8'));
			} catch (e) {
				problems.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
				continue;
			}
			if (name.endsWith('.meta.json')) {
				const meta = typeof doc === 'object' && doc !== null ? (doc as Record<string, unknown>) : {};
				if (typeof meta.effective === 'string') {
					entry.effective = meta.effective;
				}
				if (typeof meta.generatedAt === 'string') {
					entry.generatedAt = meta.generatedAt;
				}
				if (name === 'aircraft.meta.json') {
					aircraftIndex = doc;
				}
			} else {
				problems.push(...contractProblems(name, doc));
				// Its sidecar's envelope must hold its rows: the coverage gate
				// reads the envelope alone.
				const sidecar = name.replace(/\.json$/, '.meta.json');
				if (names.includes(sidecar)) {
					let meta: unknown = null;
					try {
						meta = JSON.parse(readFileSync(join(dir, sidecar), 'utf8'));
					} catch {
						// Named as unparseable in its own turn.
					}
					problems.push(...envelopeProblems(name, doc, meta));
				}
			}
		}
		files[name] = entry;
	}
	for (const missing of missingFiles(new Set(names), aircraftIndex)) {
		problems.push(`${missing}: required, and absent`);
	}
	return { manifest: { format: DATA_FORMAT, builtAt: builtAt.toISOString(), files }, problems };
}

interface DevManifest {
	sig: string;
	body: string;
	builtMs: number;
}

/** The manifest as the dev server serves it: built at the newest file's
 *  time, so it moves when a file does, and computed again only then. Never
 *  older than the one served before: the newest file deleted moves the
 *  newest time back, and the shell takes forward moves alone. */
export function devManifest(dir: string, cache: DevManifest | null): DevManifest & { problems: string[] } {
	const names = dataNames(dir);
	const stats = names.map((n) => statSync(join(dir, n)));
	const sig = names.map((n, i) => `${n}:${stats[i].size}:${stats[i].mtimeMs}`).join('|');
	if (cache?.sig === sig) {
		return { ...cache, problems: [] };
	}
	const newest = Math.max(0, ...stats.map((s) => s.mtimeMs), cache === null ? 0 : cache.builtMs + 1);
	const { manifest, problems } = buildDataManifest(dir, new Date(newest));
	return { sig, body: JSON.stringify(manifest), builtMs: newest, problems };
}

/** Write the manifest into the build, and serve it from the dev server. */
export function dataManifestPlugin(dir: string = DATA_DIR): Plugin {
	let cache: DevManifest | null = null;
	return {
		name: 'loxodrome:data-manifest',
		generateBundle() {
			const { manifest, problems } = buildDataManifest(dir, new Date());
			if (problems.length > 0) {
				this.error(
					`the datasets break the contract released applications read them by (docs/data-updates.md):\n${problems.join('\n')}`,
				);
			}
			this.emitFile({ type: 'asset', fileName: `data/${MANIFEST_NAME}`, source: JSON.stringify(manifest) });
		},
		configureServer(server) {
			server.middlewares.use(`/data/${MANIFEST_NAME}`, (_req, res) => {
				const built = devManifest(dir, cache);
				cache = { sig: built.sig, body: built.body, builtMs: built.builtMs };
				for (const p of built.problems) {
					server.config.logger.warn(`data manifest: ${p}`);
				}
				res.setHeader('content-type', 'application/json');
				res.setHeader('cache-control', 'no-cache');
				res.end(built.body);
			});
		},
	};
}
