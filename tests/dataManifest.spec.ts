/* One generation of the datasets (src/lib/data/dataManifest.ts,
 * vite.data.ts, docs/data-updates.md "The manifest"): what a manifest may
 * state, what a newer one brings the pilot, the family each file belongs to,
 * and the manifest the build writes, from the files it serves. */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DATA_FORMAT } from '$lib/data/dataContract';
import { groupOf, isNewer, manifestChanges, parseManifest, type DataManifest } from '$lib/data/dataManifest';
import { en } from '$lib/i18n/en';
import { buildDataManifest, DATA_DIR, devManifest } from '../vite.data';

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const SHA_C = 'c'.repeat(64);

function manifest(builtAt: string, files: DataManifest['files']): DataManifest {
	return { format: DATA_FORMAT, builtAt, files };
}

describe('a manifest', () => {
	const good = { format: DATA_FORMAT, builtAt: '2026-11-24T10:00:00.000Z', files: { 'fr-supaip.json': { sha256: SHA_A, size: 10, wire: 4 } } };

	it('reads as it states itself, a sidecar keeping its dates', () => {
		const files = { ...good.files, 'fr-supaip.meta.json': { sha256: SHA_B, size: 2, wire: 2, generatedAt: '2026-11-24T09:00:00Z', effective: '' } };
		expect(parseManifest({ ...good, files })).toEqual({ ...good, files });
	});

	it('is refused whole for a name climbing out of /data/, a bad hash or a bad size', () => {
		for (const files of [
			{ '../etc/passwd': good.files['fr-supaip.json'] },
			{ '/fr-supaip.json': good.files['fr-supaip.json'] },
			{ 'aircraft/../x.yaml': good.files['fr-supaip.json'] },
			{ 'fr-supaip.json': { sha256: 'A'.repeat(64), size: 10, wire: 4 } },
			{ 'fr-supaip.json': { sha256: SHA_A, size: -1, wire: 4 } },
			{ 'fr-supaip.json': { sha256: SHA_A, size: 10 } },
		]) {
			expect(parseManifest({ ...good, files }), JSON.stringify(files)).toBeNull();
		}
		expect(parseManifest({ ...good, builtAt: 'yesterday' })).toBeNull();
		expect(parseManifest(null)).toBeNull();
	});

	it('keeps a name an object would take for its own as a plain key', () => {
		const doc = JSON.parse(
			'{"format":1,"builtAt":"2026-11-24T00:00:00Z","files":{"__proto__":{"sha256":"' +
				'a'.repeat(64) +
				'","size":1,"wire":1},"constructor":{"sha256":"' +
				'b'.repeat(64) +
				'","size":1,"wire":1}}}',
		) as unknown;
		const m = parseManifest(doc);
		if (m === null || m === 'too-new') {
			throw new Error('not a manifest');
		}
		expect(Object.keys(m.files).sort()).toEqual(['__proto__', 'constructor']);
		const own = 'constructor' as string;
		expect(m.files[own]?.sha256).toBe('b'.repeat(64));
	});

	it('of a larger format is one this application cannot read', () => {
		expect(parseManifest({ ...good, format: DATA_FORMAT + 1 })).toBe('too-new');
	});
});

describe('what a newer generation brings', () => {
	const held = manifest('2026-11-19T18:00:00.000Z', {
		'fr-supaip.json': { sha256: SHA_A, size: 900, wire: 150 },
		'fr-supaip.meta.json': { sha256: SHA_B, size: 600, wire: 300, generatedAt: '2026-11-19T10:00:00Z' },
		'uk-airspaces.meta.json': { sha256: SHA_C, size: 600, wire: 300, effective: '2026-10-29', generatedAt: '2026-11-18T05:00:00Z' },
	});

	it('is nothing from a build no later than the one held', () => {
		const same = manifest(held.builtAt, { 'fr-supaip.json': { sha256: SHA_C, size: 1, wire: 1 } });
		expect(isNewer(held, same)).toBe(false);
		expect(manifestChanges(held, same)).toBeNull();
		expect(manifestChanges(held, { ...same, builtAt: '2026-11-18T00:00:00.000Z' })).toBeNull();
	});

	it('is nothing when only the sidecars took a new build time', () => {
		const rewritten = manifest('2026-11-26T12:00:00.000Z', {
			...held.files,
			'fr-supaip.meta.json': { sha256: 'd'.repeat(64), size: 601, wire: 301, generatedAt: '2026-11-26T10:00:00Z' },
		});
		expect(manifestChanges(held, rewritten)).toBeNull();
	});

	it('names a changed dataset, a sidecar whose cycle moved, and what downloading them costs', () => {
		const next = manifest('2026-11-26T12:00:00.000Z', {
			...held.files,
			'fr-supaip.json': { sha256: 'e'.repeat(64), size: 950, wire: 160 },
			'uk-airspaces.meta.json': { sha256: 'f'.repeat(64), size: 600, wire: 300, effective: '2026-11-26', generatedAt: '2026-11-26T05:00:00Z' },
		});
		expect(manifestChanges(held, next)).toEqual({ names: ['fr-supaip.json', 'uk-airspaces.meta.json'], bytes: 1550, wire: 460 });
	});

	it("names a pre-release's pair appearing and retiring", () => {
		const next = manifest('2026-11-26T12:00:00.000Z', {
			...held.files,
			'uk-airspaces.next.json': { sha256: '1'.repeat(64), size: 5, wire: 5 },
		});
		expect(manifestChanges(held, next)?.names).toEqual(['uk-airspaces.next.json']);
		const retired = manifest('2026-12-24T12:00:00.000Z', held.files);
		expect(manifestChanges(next, retired)?.names).toEqual(['uk-airspaces.next.json']);
	});

	it('counts no byte for content the held generation has under another name', () => {
		const moved = manifest('2026-11-26T12:00:00.000Z', { ...held.files, 'fr-supaip.next.json': { sha256: SHA_A, size: 900, wire: 150 } });
		expect(manifestChanges(held, moved)).toEqual({ names: ['fr-supaip.next.json'], bytes: 0, wire: 0 });
	});

	it('is the whole of it for a device holding none', () => {
		expect(manifestChanges(null, held)).toEqual({ names: Object.keys(held.files).sort(), bytes: 2100, wire: 750 });
	});

	it('counts content two names share once, and none the store already holds', () => {
		const next = manifest('2026-11-26T12:00:00.000Z', {
			...held.files,
			'fr-supaip.json': { sha256: 'e'.repeat(64), size: 950, wire: 160 },
			'fr-supaip.next.json': { sha256: 'e'.repeat(64), size: 950, wire: 160 },
			'uk-airspaces.json': { sha256: 'f'.repeat(64), size: 600, wire: 300 },
		});
		expect(manifestChanges(held, next)).toMatchObject({ bytes: 1550, wire: 460 });
		// What a download cut short kept.
		expect(manifestChanges(held, next, new Set(['e'.repeat(64)]))).toMatchObject({ bytes: 600, wire: 300 });
	});
});

describe('the family of a file', () => {
	it('is the retry banner\'s, and who published it', () => {
		expect(groupOf('fr-airspaces.next.meta.json')).toEqual({ group: 'airspaces', source: 'fr' });
		expect(groupOf('pruatlas-firs.json')).toEqual({ group: 'airspaces', source: 'pruatlas' });
		expect(groupOf('fr-aerodrome-facilities.json')).toEqual({ group: 'facilities', source: 'fr' });
		expect(groupOf('aircraft/generic/c152.yaml')).toEqual({ group: 'aircraft', source: null });
		expect(groupOf('metar-stations.json')).toEqual({ group: 'metarStations', source: null });
		expect(groupOf('places-fr.json')).toEqual({ group: 'places', source: null });
		expect(groupOf('fr-zsm.meta.json')).toEqual({ group: 'zsm', source: 'fr' });
		expect(groupOf('fr-vacphones.json')).toEqual({ group: 'phones', source: 'fr' });
	});

	it('names one for every committed file, each a family the retry banner names', () => {
		const names = (readdirSync(DATA_DIR, { recursive: true }) as string[]).filter((n) => n.includes('.'));
		const groups = names.map((n) => [n, groupOf(n)?.group ?? null] as const);
		expect(groups.filter(([, g]) => g === null)).toEqual([]);
		const known = new Set<string>([...Object.keys(en.common.dataRetryGroups), 'terrain']);
		expect(groups.filter(([, g]) => !known.has(g ?? ''))).toEqual([]);
	});
});

describe('the manifest the build writes', () => {
	const sha = (s: string): string => createHash('sha256').update(s).digest('hex');

	it('is served by the dev server no older than the last it served, its newest file deleted included', () => {
		const dir = mkdtempSync(join(tmpdir(), 'loxodrome-data-'));
		try {
			writeFileSync(join(dir, 'a.json'), '[1]');
			writeFileSync(join(dir, 'b.json'), '[2]');
			utimesSync(join(dir, 'a.json'), new Date('2026-11-24T10:00:00Z'), new Date('2026-11-24T10:00:00Z'));
			utimesSync(join(dir, 'b.json'), new Date('2026-11-24T11:00:00Z'), new Date('2026-11-24T11:00:00Z'));
			const first = devManifest(dir, null);
			rmSync(join(dir, 'b.json'));
			const second = devManifest(dir, first);
			const at = (m: { body: string }): string => (JSON.parse(m.body) as DataManifest).builtAt;
			expect(Date.parse(at(second))).toBeGreaterThan(Date.parse(at(first)));
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("states each file's content, size and dates, in order, whatever the build's instant", () => {
		const dir = mkdtempSync(join(tmpdir(), 'loxodrome-data-'));
		try {
			mkdirSync(join(dir, 'aircraft'));
			const airspaces = JSON.stringify({ fields: ['id', 'type'], rows: [['LFR1', 'R']] });
			const meta = JSON.stringify({ generatedAt: '2026-11-24T05:00:00.000Z', effective: '2026-10-29T00:00:00.000+01:00' });
			writeFileSync(join(dir, 'fr-airspaces.json'), airspaces);
			writeFileSync(join(dir, 'fr-airspaces.meta.json'), meta);
			writeFileSync(join(dir, 'aircraft', 'f-test.yaml'), 'registration: F-TEST\n');
			const a = buildDataManifest(dir, new Date('2026-11-24T10:00:00Z'));
			const b = buildDataManifest(dir, new Date('2026-11-24T11:00:00Z'));
			expect(Object.keys(a.manifest.files)).toEqual(['aircraft/f-test.yaml', 'fr-airspaces.json', 'fr-airspaces.meta.json']);
			expect(a.manifest.files['fr-airspaces.json']).toMatchObject({ sha256: sha(airspaces), size: airspaces.length });
			expect(a.manifest.files['fr-airspaces.meta.json']).toMatchObject({
				effective: '2026-10-29T00:00:00.000+01:00',
				generatedAt: '2026-11-24T05:00:00.000Z',
			});
			expect(a.manifest.files['fr-airspaces.json'].wire).toBeGreaterThan(0);
			expect({ ...a.manifest, builtAt: '' }).toEqual({ ...b.manifest, builtAt: '' });
			expect(parseManifest(JSON.parse(JSON.stringify(a.manifest)))).toEqual(a.manifest);
			// The tree lacks the files the application requires.
			expect(a.problems).toContain('airports.json: required, and absent');
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('names a dataset breaking the contract, and one that does not parse', () => {
		const dir = mkdtempSync(join(tmpdir(), 'loxodrome-data-'));
		try {
			writeFileSync(join(dir, 'xx-airspaces.json'), JSON.stringify({ fields: ['id', 'colour'], rows: [] }));
			writeFileSync(join(dir, 'xx-navaids.json'), '{"fields": [');
			const { problems } = buildDataManifest(dir, new Date());
			expect(problems.filter((p) => p.startsWith('xx-'))).toHaveLength(2);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('of the committed datasets has nothing to refuse', () => {
		const { manifest, problems } = buildDataManifest(DATA_DIR, new Date());
		expect(problems).toEqual([]);
		expect(Object.keys(manifest.files).length).toBe(
			(readdirSync(DATA_DIR, { recursive: true }) as string[]).filter((n) => n.includes('.')).length,
		);
	});

	const DIST = join(process.cwd(), 'dist', 'data');
	it.skipIf(!existsSync(join(DIST, 'manifest.json')))('names exactly what the build serves', () => {
		const m = parseManifest(JSON.parse(readFileSync(join(DIST, 'manifest.json'), 'utf8')));
		expect(m).not.toBeNull();
		expect(m).not.toBe('too-new');
		const files = (m as DataManifest).files;
		const served = (readdirSync(DIST, { recursive: true }) as string[]).filter((n) => n.includes('.') && n !== 'manifest.json').sort();
		expect(Object.keys(files)).toEqual(served);
		for (const name of served) {
			expect(files[name].sha256, name).toBe(createHash('sha256').update(readFileSync(join(DIST, name))).digest('hex'));
		}
	});
});
