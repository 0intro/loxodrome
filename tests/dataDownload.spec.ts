/* The data download (src/lib/offline/dataDownload.ts, docs/data-updates.md
 * "The download") over a fake site: what it asks and how, what it keeps,
 * how it waits out an edge serving the previous deploy, and how it fails. */

import { describe, expect, it, vi } from 'vitest';
import { DATA_FORMAT } from '$lib/data/dataContract';
import type { DataManifest } from '$lib/data/dataManifest';
import {
	DataDownloadError,
	DOWNLOAD_CONCURRENCY,
	FILE_TRIES,
	IDLE_MS,
	runDataDownload,
	SETTLE_WAIT_MS,
	sha256Hex,
	UNSETTLED_MS,
	type DownloadDeps,
} from '$lib/offline/dataDownload';

const SITE = 'https://site.test';
const enc = (s: string): ArrayBuffer => new TextEncoder().encode(s).buffer;

async function manifestOf(builtAt: string, files: Record<string, string>): Promise<DataManifest> {
	const m: DataManifest = { format: DATA_FORMAT, builtAt, files: {} };
	for (const [name, text] of Object.entries(files)) {
		m.files[name] = { sha256: await sha256Hex(enc(text)), size: text.length, wire: text.length };
	}
	return m;
}

interface Site {
	deps: DownloadDeps;
	asked: { url: string; init: RequestInit }[];
	kept: Map<string, string>;
	commits: DataManifest[];
	sleeps: number[];
	inFlight: { now: number; max: number };
}

/** A site serving `files` under `manifests[i]` at the i-th manifest read
 *  (the last one from then on), `serve` able to answer a file otherwise. */
function site(opts: {
	manifests: (DataManifest | Response)[];
	files: Record<string, string>;
	serve?: (name: string, attempt: number) => Response | null;
	held?: DataManifest | null;
	stored?: string[];
	quota?: boolean;
	/** The clock time each file's request takes. */
	fetchMs?: number;
}): Site {
	const asked: Site['asked'] = [];
	const kept = new Map<string, string>();
	// Hashed before the download first asks the store what it holds.
	const seeded = Promise.all(
		(opts.stored ?? []).map(async (text) => {
			kept.set(await sha256Hex(enc(text)), text);
		}),
	);
	const commits: DataManifest[] = [];
	const sleeps: number[] = [];
	const inFlight = { now: 0, max: 0 };
	const attempts = new Map<string, number>();
	let manifestReads = 0;
	let clock = 0;
	const deps: DownloadDeps = {
		site: SITE,
		fetch: async (url, init) => {
			asked.push({ url, init });
			const name = url.slice(`${SITE}/data/`.length);
			if (name === 'manifest.json') {
				const m = opts.manifests[Math.min(manifestReads++, opts.manifests.length - 1)];
				return m instanceof Response ? m : new Response(JSON.stringify(m), { headers: { 'content-type': 'application/json' } });
			}
			inFlight.now++;
			inFlight.max = Math.max(inFlight.max, inFlight.now);
			await new Promise((r) => setTimeout(r, 1));
			inFlight.now--;
			clock += opts.fetchMs ?? 0;
			const attempt = (attempts.get(name) ?? 0) + 1;
			attempts.set(name, attempt);
			const served = opts.serve?.(name, attempt);
			if (served) {
				return served;
			}
			const text = opts.files[name];
			return text === undefined ? new Response(null, { status: 404 }) : new Response(text, { headers: { 'content-type': 'application/json' } });
		},
		stored: async () => {
			await seeded;
			return new Set(kept.keys());
		},
		put: (sha, bytes) => {
			kept.set(sha, new TextDecoder().decode(bytes));
			return Promise.resolve();
		},
		commit: (m) => {
			commits.push(m);
			return Promise.resolve({ adopted: opts.held == null });
		},
		held: () => Promise.resolve(opts.held ?? null),
		quotaAllows: () => Promise.resolve(opts.quota ?? true),
		digest: sha256Hex,
		sleep: (ms) => {
			sleeps.push(ms);
			clock += ms;
			return Promise.resolve();
		},
		now: () => clock,
	};
	return { deps, asked, kept, commits, sleeps, inFlight };
}

const run = (s: Site, signal = new AbortController().signal) => runDataDownload(s.deps, signal, () => {});
const fileAsks = (s: Site): string[] => s.asked.map((a) => a.url.slice(`${SITE}/data/`.length)).filter((n) => n !== 'manifest.json');

describe('a download', () => {
	const files = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`f${i}.json`, `"${i}"`]));

	it('brings an empty store to the generation, a few files at a time, and commits it', async () => {
		const m = await manifestOf('2026-11-24T10:00:00Z', files);
		const s = site({ manifests: [m], files });
		await expect(run(s)).resolves.toEqual({ manifest: m, adopted: true });
		expect(s.commits).toEqual([m]);
		expect(s.kept.size).toBe(9);
		expect(s.inFlight.max).toBeLessThanOrEqual(DOWNLOAD_CONCURRENCY);
		expect(s.inFlight.max).toBeGreaterThan(1);
	});

	it('asks only for the content the store lacks, once for content two names share', async () => {
		const m = await manifestOf('2026-11-24T10:00:00Z', { 'a.json': '"a"', 'b.json': '"b"', 'b.next.json': '"b"' });
		const s = site({ manifests: [m], files: { 'a.json': '"a"', 'b.json': '"b"', 'b.next.json': '"b"' }, stored: ['"a"'] });
		await run(s);
		expect(fileAsks(s)).toEqual(['b.json']);
	});

	it('asks with simple requests, the manifest revalidated and the files left out of the HTTP cache', async () => {
		const m = await manifestOf('2026-11-24T10:00:00Z', { 'a.json': '"a"' });
		const s = site({ manifests: [m], files: { 'a.json': '"a"' } });
		await run(s);
		for (const a of s.asked) {
			expect(a.init.headers, a.url).toBeUndefined();
			expect(a.init.method ?? 'GET').toBe('GET');
		}
		expect(s.asked.map((a) => [a.url, a.init.cache])).toEqual([
			[`${SITE}/data/manifest.json`, 'no-cache'],
			[`${SITE}/data/a.json`, 'no-store'],
		]);
	});

	it("waits out an edge still serving the previous deploy's file, then lands it", async () => {
		const m = await manifestOf('2026-11-24T10:00:00Z', { 'a.json': '"new"', 'b.json': '"b"' });
		const s = site({
			manifests: [m],
			files: { 'a.json': '"new"', 'b.json': '"b"' },
			serve: (name, attempt) => (name === 'a.json' && attempt === 1 ? new Response('"old"') : null),
		});
		await expect(run(s)).resolves.toMatchObject({ manifest: m });
		expect(s.sleeps).toEqual([SETTLE_WAIT_MS]);
		expect(fileAsks(s).sort()).toEqual(['a.json', 'a.json', 'b.json']);
	});

	it('retargets on a newer manifest read after a file differed', async () => {
		const first = await manifestOf('2026-11-24T10:00:00Z', { 'a.json': '"1"' });
		const second = await manifestOf('2026-11-24T10:05:00Z', { 'a.json': '"2"' });
		const s = site({ manifests: [first, second], files: { 'a.json': '"2"' } });
		await expect(run(s)).resolves.toMatchObject({ manifest: second });
		expect(s.commits).toEqual([second]);
		expect(s.sleeps).toEqual([]);
	});

	it('fails naming the files the edge would not settle on, keeping the rest', async () => {
		const m = await manifestOf('2026-11-24T10:00:00Z', { 'a.json': '"new"', 'b.json': '"b"' });
		const s = site({ manifests: [m], files: { 'a.json': '"old"', 'b.json': '"b"' } });
		const e = await run(s).catch((x: unknown) => x);
		expect(e).toBeInstanceOf(DataDownloadError);
		expect([(e as DataDownloadError).failure, (e as DataDownloadError).names]).toEqual(['unsettled', ['a.json']]);
		expect(s.sleeps.reduce((a, b) => a + b, 0)).toBe(UNSETTLED_MS);
		expect(s.commits).toEqual([]);
		expect([...s.kept.values()]).toEqual(['"b"']);
	});

	it('asks a failing file again, then fails on the network with its words, the other workers stopping', async () => {
		const m = await manifestOf('2026-11-24T10:00:00Z', files);
		const s = site({ manifests: [m], files, serve: (name) => (name === 'f0.json' ? new Response('busy', { status: 503 }) : null) });
		const e = await run(s).catch((x: unknown) => x);
		const err = e as DataDownloadError;
		expect([err.failure, err.message, err.status]).toEqual(['network', `${SITE}/data/f0.json: HTTP 503`, 503]);
		expect(fileAsks(s).filter((n) => n === 'f0.json')).toHaveLength(3);
		const asks = s.asked.length;
		await new Promise((r) => setTimeout(r, 20));
		expect(s.asked.length).toBe(asks);
		expect(s.commits).toEqual([]);
	});

	it('refuses what the device has no space for, asking for no file', async () => {
		const m = await manifestOf('2026-11-24T10:00:00Z', { 'a.json': '"a"' });
		const s = site({ manifests: [m], files: { 'a.json': '"a"' }, quota: false });
		await expect(run(s)).rejects.toMatchObject({ failure: 'quota' });
		expect(fileAsks(s)).toEqual([]);
	});

	it('names the site a manifest of a larger format, a malformed one, a missing one, and the network a busy one', async () => {
		const m = await manifestOf('2026-11-24T10:00:00Z', {});
		for (const [served, failure] of [
			[new Response(JSON.stringify({ ...m, format: DATA_FORMAT + 1 })), 'too-new'],
			[new Response('{"format":'), 'site'],
			[new Response(null, { status: 404 }), 'site'],
			[new Response('busy', { status: 503 }), 'network'],
		] as const) {
			await expect(run(site({ manifests: [served], files: {} })), failure).rejects.toMatchObject({ failure });
		}
	});

	it('waits out an edge serving a build older than the one offered, then lands the offered one', async () => {
		const g1 = await manifestOf('2026-11-19T10:00:00Z', { 'a.json': '[1]' });
		const g2 = await manifestOf('2026-11-26T10:00:00Z', { 'a.json': '[2]' });
		const s = site({ manifests: [g1, g1, g2], files: { 'a.json': '[2]' }, held: g1, stored: ['[1]'] });
		const out = await runDataDownload(s.deps, new AbortController().signal, () => {}, g2.builtAt);
		expect([out?.manifest.builtAt, s.sleeps]).toEqual([g2.builtAt, [SETTLE_WAIT_MS, SETTLE_WAIT_MS]]);
		// One that never comes fails, after UNSETTLED_MS, as unsettled.
		const stuck = site({ manifests: [g1], files: {}, held: g1, stored: ['[1]'] });
		await expect(runDataDownload(stuck.deps, new AbortController().signal, () => {}, g2.builtAt)).rejects.toMatchObject({
			failure: 'unsettled',
		});
		expect(stuck.sleeps.length).toBe(UNSETTLED_MS / SETTLE_WAIT_MS);
	});

	it('asks the manifest again while the network fails, FILE_TRIES times', async () => {
		const m = await manifestOf('2026-11-24T10:00:00Z', { 'a.json': '"a"' });
		const busy = () => new Response('busy', { status: 503 });
		const s = site({ manifests: [busy(), busy(), m], files: { 'a.json': '"a"' } });
		await expect(run(s)).resolves.toMatchObject({ manifest: m });
		expect(s.sleeps).toEqual([2_000, 4_000]);
	});

	it('takes a web page where data was due for the network, as a captive portal serves one', async () => {
		const m = await manifestOf('2026-11-24T10:00:00Z', { 'a.json': '"a"' });
		const portal = () => new Response('<!doctype html><title>Sign in</title>', { headers: { 'content-type': 'text/html' } });
		const forManifest = site({ manifests: Array.from({ length: FILE_TRIES }, portal), files: {} });
		await expect(run(forManifest)).rejects.toMatchObject({ failure: 'network' });
		const forFile = site({ manifests: [m], files: {}, serve: () => portal() });
		await expect(run(forFile)).rejects.toMatchObject({ failure: 'network' });
		expect(fileAsks(forFile)).toEqual(Array.from({ length: FILE_TRIES }, () => 'a.json'));
	});

	it('lets the job go at its abort while a store call does not answer', async () => {
		const m = await manifestOf('2026-11-24T10:00:00Z', { 'a.json': '"a"' });
		const s = site({ manifests: [m], files: { 'a.json': '"a"' } });
		s.deps.stored = () => new Promise<Set<string>>(() => {});
		const ctrl = new AbortController();
		const job = runDataDownload(s.deps, ctrl.signal, () => {}).then(
			() => 'done',
			(e: unknown) => (e as Error).name,
		);
		await new Promise((r) => setTimeout(r, 5));
		ctrl.abort();
		const outcome = await Promise.race([job, new Promise((r) => setTimeout(() => r('still running'), 200))]);
		expect(outcome).toBe('AbortError');
	});

	it('reports the bytes as they arrive, a try that broke off taking its own back', async () => {
		const text = JSON.stringify('a'.repeat(998));
		const m = await manifestOf('2026-11-24T10:00:00Z', { 'a.json': text });
		// Half the body, then the connection reset at the next read: erroring
		// a stream drops the chunks still queued.
		const brokeOff = (): Response => {
			let pulls = 0;
			return new Response(
				new ReadableStream({
					pull(c) {
						if (pulls++ === 0) {
							c.enqueue(new Uint8Array(enc(text.slice(0, 500))));
						} else {
							c.error(new TypeError('connection reset'));
						}
					},
				}),
			);
		};
		const s = site({ manifests: [m], files: { 'a.json': text }, serve: (_name, attempt) => (attempt === 1 ? brokeOff() : null) });
		const seen: number[] = [];
		await runDataDownload(s.deps, new AbortController().signal, (p) => {
			if (p.phase === 'files') {
				seen.push(p.done);
			}
		});
		expect(seen).toEqual([0, 500, 0, 1000]);
	});

	it('stays on a newer generation than the manifest an edge serves, asking nothing', async () => {
		const older = await manifestOf('2026-11-24T10:00:00Z', { 'a.json': '"1"' });
		const held = await manifestOf('2026-11-24T11:00:00Z', { 'a.json': '"2"' });
		const s = site({ manifests: [older], files: { 'a.json': '"1"' }, held });
		await expect(run(s)).resolves.toBeNull();
		expect(fileAsks(s)).toEqual([]);
	});

	it('does nothing for the generation it holds whole, and fetches what it lost of it', async () => {
		const m = await manifestOf('2026-11-24T10:00:00Z', { 'a.json': '"a"', 'b.json': '"b"' });
		const whole = site({ manifests: [m], files: { 'a.json': '"a"', 'b.json': '"b"' }, held: m, stored: ['"a"', '"b"'] });
		await expect(run(whole)).resolves.toBeNull();
		const lost = site({ manifests: [m], files: { 'a.json': '"a"', 'b.json': '"b"' }, held: m, stored: ['"a"'] });
		await expect(run(lost)).resolves.toMatchObject({ manifest: m });
		expect(fileAsks(lost)).toEqual(['b.json']);
	});

	it('stops on an abort, keeping what it kept', async () => {
		const m = await manifestOf('2026-11-24T10:00:00Z', files);
		const ctrl = new AbortController();
		const s = site({ manifests: [m], files });
		const put = s.deps.put;
		s.deps.put = async (sha, bytes, type) => {
			await put(sha, bytes, type);
			ctrl.abort();
		};
		await expect(run(s, ctrl.signal)).rejects.toMatchObject({ name: 'AbortError' });
		expect(s.commits).toEqual([]);
		expect(s.kept.size).toBeGreaterThan(0);
		expect(s.kept.size).toBeLessThan(9);
	});

	it('counts the settle wait from the first pass that found a differing file', async () => {
		const m = await manifestOf('2026-11-24T10:00:00Z', files);
		// A first pass of eighteen minutes, f8's first answer the previous
		// deploy's.
		const s = site({
			manifests: [m],
			files,
			fetchMs: 2 * 60_000,
			serve: (name, attempt) => (name === 'f8.json' && attempt === 1 ? new Response('"old"') : null),
		});
		await expect(run(s)).resolves.toMatchObject({ manifest: m });
		expect(s.sleeps).toEqual([SETTLE_WAIT_MS]);
	});

	it('names the network for a manifest its body broke off, and the site for one that does not parse', async () => {
		const cut = new Response(
			new ReadableStream({
				start(c) {
					c.enqueue(new TextEncoder().encode('{"format":'));
					c.error(new TypeError('network error'));
				},
			}),
		);
		await expect(run(site({ manifests: [cut], files: {} }))).rejects.toMatchObject({ failure: 'network' });
		await expect(run(site({ manifests: [new Response('{"format":')], files: {} }))).rejects.toMatchObject({ failure: 'site' });
	});

	it('names the space for a store refusing for room, at a put and at the commit', async () => {
		const m = await manifestOf('2026-11-24T10:00:00Z', { 'a.json': '"a"' });
		const full = () => Promise.reject(new DOMException('full', 'QuotaExceededError'));
		const atPut = site({ manifests: [m], files: { 'a.json': '"a"' } });
		atPut.deps.put = full;
		await expect(run(atPut)).rejects.toMatchObject({ failure: 'quota' });
		const atCommit = site({ manifests: [m], files: { 'a.json': '"a"' } });
		atCommit.deps.commit = full;
		await expect(run(atCommit)).rejects.toMatchObject({ failure: 'quota' });
	});

	it('gives up a request or a body that receives nothing for IDLE_MS, as the network', async () => {
		vi.useFakeTimers();
		try {
			const m = await manifestOf('2026-11-24T10:00:00Z', { 'a.json': '"a"' });
			const silent = site({ manifests: [m], files: {} });
			// Neither answers nor heeds its signal.
			silent.deps.fetch = (url) =>
				url.endsWith('/manifest.json') ? Promise.resolve(new Response(JSON.stringify(m))) : new Promise<Response>(() => {});
			const one = run(silent).catch((x: unknown) => x);
			await vi.advanceTimersByTimeAsync(IDLE_MS * FILE_TRIES);
			expect(await one).toMatchObject({ failure: 'network', message: `${SITE}/data/a.json: no data for ${IDLE_MS / 1000} s` });

			const stalled = site({ manifests: [m], files: {} });
			stalled.deps.fetch = (url) =>
				Promise.resolve(
					url.endsWith('/manifest.json')
						? new Response(JSON.stringify(m))
						: new Response(
								new ReadableStream({
									start(c) {
										c.enqueue(new Uint8Array([0x22]));
									},
								}),
							),
				);
			const two = run(stalled).catch((x: unknown) => x);
			await vi.advanceTimersByTimeAsync(IDLE_MS * FILE_TRIES);
			expect(await two).toMatchObject({ failure: 'network' });
		} finally {
			vi.useRealTimers();
		}
	});
});
