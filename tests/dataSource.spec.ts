/* Where a /data/ read goes (src/lib/data/dataSource.ts): the network until
 * a source is installed, the source after, read by fetchData.ts and the
 * terrain manifest as they read the network, and no reader fetching
 * /data/ around it. */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setDataSource } from '$lib/data/dataSource';
import { DataReadError, readDataJson, readDataJsonSoft } from '$lib/data/fetchData';

afterEach(() => {
	setDataSource(null);
	vi.unstubAllGlobals();
});

const json = (body: unknown): Response => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

describe('a /data/ read', () => {
	it('goes to the network with the arguments it always had, no source installed', async () => {
		const net = vi.fn((_url: string, _init: RequestInit) => Promise.resolve(json({ ok: 1 })));
		vi.stubGlobal('fetch', net);
		await expect(readDataJson('/data/x.json', { cache: 'no-cache' })).resolves.toEqual({ ok: 1 });
		const [url, init] = net.mock.calls[0];
		expect([url, init.cache, init.signal instanceof AbortSignal]).toEqual(['/data/x.json', 'no-cache', true]);
	});

	it("goes to the source once installed, its answers read as the network's", async () => {
		const net = vi.fn(() => Promise.reject(new TypeError('the network was asked')));
		vi.stubGlobal('fetch', net);
		setDataSource((url) => (url === '/data/held.json' ? Promise.resolve(json({ held: true })) : Promise.resolve(new Response(null, { status: 404 }))));
		await expect(readDataJson('/data/held.json')).resolves.toEqual({ held: true });
		// A name the source does not hold is absent: no such file.
		await expect(readDataJsonSoft('/data/retired.next.json')).resolves.toBeNull();
		const absent = await readDataJson('/data/retired.next.json').catch((e: unknown) => e);
		expect(absent).toBeInstanceOf(DataReadError);
		expect((absent as DataReadError).absent).toBe(true);
		expect(net).not.toHaveBeenCalled();
	});

	it('fails as a read worth asking again when the source rejects', async () => {
		setDataSource(() => Promise.reject(new TypeError('no aeronautical data on this device')));
		const e = await readDataJson('/data/fr-airspaces.json').catch((x: unknown) => x);
		expect(e).toBeInstanceOf(DataReadError);
		expect([(e as DataReadError).transient, (e as DataReadError).status, (e as DataReadError).absent]).toEqual([true, null, false]);
		expect((e as DataReadError).message).toBe('/data/fr-airspaces.json: no aeronautical data on this device');
	});

	it('reaches the terrain manifest too', async () => {
		vi.resetModules();
		const { setDataSource: install } = await import('$lib/data/dataSource');
		const asked: string[] = [];
		install((url) => {
			asked.push(url);
			return Promise.resolve(json({ deepest: 12, coarsest: 6, regions: [] }));
		});
		const terrain = await import('$lib/map/terrain');
		await terrain.ensureTerrainRegions();
		expect(asked).toEqual(['/data/terrain.json']);
		install(null);
	});
});

describe('the shell boot', () => {
	it('installs the source before the App, whose modules read /data/ as they evaluate', () => {
		// The aircraft library reads at once with a plane stored: a read ahead
		// of the source would ask the release APK's own assets, which hold
		// the application alone.
		const main = readFileSync(join(process.cwd(), 'src/main.ts'), 'utf8');
		const body = main.slice(main.indexOf('async function boot('));
		const installed = body.indexOf('setDataSource(');
		const app = body.indexOf("import('./App.svelte')");
		expect(installed).toBeGreaterThan(0);
		expect(app).toBeGreaterThan(installed);
	});
});

describe('the readers of /data/', () => {
	it('all ask the source, the service worker hold for offline the web alone', () => {
		const files = (readdirSync(join(process.cwd(), 'src'), { recursive: true }) as string[]).filter((f) => /\.(ts|svelte)$/.test(f));
		const text = new Map(files.map((f) => [f, readFileSync(join(process.cwd(), 'src', f), 'utf8')]));
		// The constants naming a /data/ URL, wherever they are declared.
		const urls = [...text.values()].flatMap((t) => [...t.matchAll(/\bconst ([A-Z][A-Z0-9_]*)\s*=\s*['"`]\/data\//g)].map((m) => m[1]));
		expect(urls.length).toBeGreaterThan(20);
		const byName = new RegExp(`\\bfetch\\(\\s*(${urls.join('|')})\\b`);
		// The functions building one, as datasetUrl builds a publisher's.
		const builders = [...text.values()].flatMap((t) =>
			[...t.matchAll(/\bfunction (\w+)\([^)]*\)[^{]*\{[^}]*['"`]\/data\//g)].map((m) => m[1]),
		);
		expect(builders).toContain('datasetUrl');
		const byBuilder = new RegExp(`\\bfetch\\(\\s*(${builders.join('|')})\\(`);
		const raw = files.filter((f) => {
			const t = text.get(f) ?? '';
			const bare = /\bfetch\(/.test(t) && f !== join('lib', 'data', 'fetchData.ts');
			return byName.test(t) || byBuilder.test(t) || (bare && /['"`]\/data\//.test(t));
		});
		expect(raw).toEqual([]);
		const fetchData = readFileSync(join(process.cwd(), 'src/lib/data/fetchData.ts'), 'utf8');
		// read() asks the source, and the one bare fetch left is the hold.
		expect(fetchData.match(/\bfetch\(/g)?.length).toBe(1);
		expect(fetchData).toMatch(/void fetch\(url\)/);
	});
});
