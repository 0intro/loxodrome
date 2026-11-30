/* The datasets the Android application holds (src/lib/offline/dataStore.ts,
 * docs/data-updates.md "The store"): one generation in Cache Storage, read by
 * the session that booted on it, a commit landing for the next boot, the
 * first one adopted by a session that held none, and nothing deleted but
 * what no generation in use names. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DATA_FORMAT } from '$lib/data/dataContract';
import type { DataManifest } from '$lib/data/dataManifest';
import { fakeCaches, type FakeCaches } from './helpers/cacheStorageFake';

let fake: FakeCaches;

beforeEach(() => {
	vi.resetModules();
	fake = fakeCaches();
	vi.stubGlobal('caches', fake.caches);
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

async function store(): Promise<typeof import('$lib/offline/dataStore')> {
	return import('$lib/offline/dataStore');
}

async function sha(text: string): Promise<string> {
	const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
	return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** A generation of the given files, each held in the store. */
async function generation(s: Awaited<ReturnType<typeof store>>, builtAt: string, files: Record<string, string>): Promise<DataManifest> {
	const m: DataManifest = { format: DATA_FORMAT, builtAt, files: {} };
	for (const [name, text] of Object.entries(files)) {
		const h = await sha(text);
		m.files[name] = { sha256: h, size: text.length, wire: text.length };
		await s.putContent(h, new TextEncoder().encode(text).buffer, 'application/json');
	}
	return m;
}

describe('a store', () => {
	it('holds none until a commit, and a read waits on it as one worth asking again', async () => {
		const s = await store();
		expect(await s.sessionPin()).toEqual({ state: 'none' });
		await expect(s.readStored('/data/fr-airspaces.json')).rejects.toThrow('no aeronautical data on this device');
	});

	it('answers a listed file and a 404 for any other, from the generation the session booted on', async () => {
		const first = await store();
		await first.commitGeneration(await generation(first, '2026-11-24T10:00:00Z', { 'a.json': '{"v":1}', 'aircraft/f-x.yaml': 'x: 1' }));
		vi.resetModules();
		const s = await store();
		expect((await s.sessionPin()).state).toBe('ready');
		await expect((await s.readStored('/data/a.json')).json()).resolves.toEqual({ v: 1 });
		await expect((await s.readStored('/data/aircraft/f-x.yaml')).text()).resolves.toBe('x: 1');
		expect((await s.readStored('/data/b.next.json')).status).toBe(404);
	});

	it('refuses a commit whose content it lacks, writing nothing', async () => {
		const s = await store();
		const m = await generation(s, '2026-11-24T10:00:00Z', { 'a.json': '{}' });
		m.files['b.json'] = { sha256: 'f'.repeat(64), size: 2, wire: 2 };
		const before = fake.log.length;
		await expect(s.commitGeneration(m)).rejects.toThrow(/lacks 1 of the generation's files \(b\.json\)/);
		expect(fake.log.slice(before)).toEqual([]);
		expect(await s.committedGeneration()).toBeNull();
	});

	it('writes the content, then the manifest, then deletes what neither generation in use names', async () => {
		const first = await store();
		await first.commitGeneration(await generation(first, '2026-11-24T10:00:00Z', { 'a.json': '"a1"', 'b.json': '"b"' }));
		vi.resetModules();
		const s = await store();
		await s.sessionPin();
		await s.putContent(await sha('"stray"'), new TextEncoder().encode('"stray"').buffer, 'application/json');
		const next = await generation(s, '2026-11-25T10:00:00Z', { 'a.json': '"a2"', 'b.json': '"b"' });
		const before = fake.log.length;
		await s.commitGeneration(next);
		const writes = fake.log.slice(before);
		expect(writes[0]).toBe('put https://localhost/__data/manifest');
		expect(writes.slice(1)).toEqual([`delete https://localhost/__data/blob/${await sha('"stray"')}`]);
		// The session's own generation stays readable whole.
		expect(await (await s.readStored('/data/a.json')).json()).toBe('a1');
		const held = await s.storedContent();
		expect([held.has(await sha('"a1"')), held.has(await sha('"a2"')), held.has(await sha('"b"'))]).toEqual([true, true, true]);
	});

	it("keeps the session on its generation, the commit the next boot's", async () => {
		const first = await store();
		await first.commitGeneration(await generation(first, '2026-11-24T10:00:00Z', { 'a.json': '"a1"' }));
		vi.resetModules();
		const s = await store();
		await s.sessionPin();
		const { adopted } = await s.commitGeneration(await generation(s, '2026-11-25T10:00:00Z', { 'a.json': '"a2"' }));
		expect(adopted).toBe(false);
		expect(await (await s.readStored('/data/a.json')).json()).toBe('a1');
		expect((await s.committedGeneration())?.builtAt).toBe('2026-11-25T10:00:00Z');
		vi.resetModules();
		const next = await store();
		expect(await (await next.readStored('/data/a.json')).json()).toBe('a2');
	});

	it('adopts the first commit in a session that held none, which then reads it', async () => {
		const s = await store();
		await expect(s.readStored('/data/a.json')).rejects.toThrow();
		const { adopted } = await s.commitGeneration(await generation(s, '2026-11-24T10:00:00Z', { 'a.json': '"a"' }));
		expect(adopted).toBe(true);
		expect(await (await s.readStored('/data/a.json')).json()).toBe('a');
	});

	it('reads a manifest of a larger format as an application too old for it, and never reads it', async () => {
		fake.entries('loxodrome-data').set('https://localhost/__data/manifest', {
			body: new TextEncoder().encode(JSON.stringify({ format: DATA_FORMAT + 1, builtAt: '2027-01-01T00:00:00Z', files: {} })).buffer,
			status: 200,
			headers: [],
		});
		const s = await store();
		expect(await s.sessionPin()).toEqual({ state: 'too-old' });
		await expect(s.readStored('/data/a.json')).rejects.toThrow('of a format this application does not read');
	});

	it('reads a manifest that does not parse as none', async () => {
		fake.entries('loxodrome-data').set('https://localhost/__data/manifest', {
			body: new TextEncoder().encode('{"format": 1, "files"').buffer,
			status: 200,
			headers: [],
		});
		expect(await (await store()).sessionPin()).toEqual({ state: 'none' });
	});

	it('is unavailable on an engine without Cache Storage', async () => {
		vi.stubGlobal('caches', undefined);
		const s = await store();
		expect(await s.sessionPin()).toEqual({ state: 'unavailable' });
		await expect(s.readStored('/data/a.json')).rejects.toThrow('this device keeps no aeronautical data');
	});

	it('fails a read whose content went missing as one worth asking again, and notes it', async () => {
		const first = await store();
		const m = await generation(first, '2026-11-24T10:00:00Z', { 'a.json': '"a"' });
		await first.commitGeneration(m);
		fake.entries('loxodrome-data').delete(`https://localhost/__data/blob/${m.files['a.json'].sha256}`);
		vi.resetModules();
		const s = await store();
		await expect(s.readStored('/data/a.json')).rejects.toThrow('its stored copy is missing');
		expect([...s.missingContent()]).toEqual([m.files['a.json'].sha256]);
	});

	it('fails a read after PIN_WAIT_MS of an engine that does not answer, and the next waits on the same answer', async () => {
		vi.useFakeTimers();
		const release = fake.hold();
		const s = await store();
		const waiting = s.readStored('/data/a.json');
		const settled = expect(waiting).rejects.toThrow('the data store did not answer');
		await vi.advanceTimersByTimeAsync(s.PIN_WAIT_MS);
		await settled;
		release();
		expect(await s.sessionPin()).toEqual({ state: 'none' });
	});

	it('pins an engine slower than PIN_WAIT_MS on every read, at the second', async () => {
		vi.useFakeTimers();
		const s = await store();
		fake.delay(s.PIN_WAIT_MS + 500);
		const first = expect(s.sessionPin()).rejects.toThrow('the data store did not answer');
		await vi.advanceTimersByTimeAsync(s.PIN_WAIT_MS);
		await first;
		const second = s.sessionPin().then(
			(p) => p.state,
			() => 'rejected',
		);
		await vi.advanceTimersByTimeAsync(s.PIN_WAIT_MS + 1000);
		expect(await second).toBe('none');
		expect(s.pinned()).toEqual({ state: 'none' });
	});

	it('adopts before it sweeps, so a first read landing in the sweep spares the session', async () => {
		const g1 = await generation(await store(), '2026-11-19T10:00:00Z', { 'a.json': '[1]', 'b.json': '[b]' });
		await (await store()).commitGeneration(g1);
		vi.resetModules();
		const s = await store();
		// The boot's read finds G1, and lands as the commit starts deleting.
		const release = fake.holdMatch('/__data/manifest');
		const boot = s.sessionPin(Infinity);
		const g2 = await generation(s, '2026-11-26T10:00:00Z', { 'a.json': '[2]', 'b.json': '[b]' });
		fake.beforeDelete(async () => {
			release();
			await new Promise((r) => setTimeout(r, 0));
		});
		await expect(s.commitGeneration(g2)).resolves.toEqual({ adopted: true });
		await expect(boot).resolves.toEqual({ state: 'ready', manifest: g2 });
		await expect((await s.readStored('/data/a.json')).json()).resolves.toEqual([2]);
	});

	it('adopts a commit whose sweep fails, the content left behind for the next', async () => {
		const s = await store();
		await s.putContent(await sha('[old]'), new TextEncoder().encode('[old]').buffer, 'application/json');
		const g = await generation(s, '2026-11-26T10:00:00Z', { 'a.json': '[2]' });
		fake.refuseDelete();
		await expect(s.commitGeneration(g)).resolves.toEqual({ adopted: true });
		await expect((await s.readStored('/data/a.json')).json()).resolves.toEqual([2]);
	});

	it('asks the store again once a read has been out PIN_WAIT_MS, the first answer settling the session', async () => {
		const g1 = await generation(await store(), '2026-11-19T10:00:00Z', { 'a.json': '[1]' });
		await (await store()).commitGeneration(g1);
		vi.resetModules();
		vi.useFakeTimers();
		const s = await store();
		fake.dropMatch('/__data/manifest');
		const first = s.readStored('/data/a.json').then(
			() => 'read',
			() => 'rejected',
		);
		await vi.advanceTimersByTimeAsync(s.PIN_WAIT_MS);
		expect(await first).toBe('rejected');
		await expect((await s.readStored('/data/a.json')).json()).resolves.toEqual([1]);
		expect(s.pinned()).toEqual({ state: 'ready', manifest: g1 });
	});

	it('keeps a generation a commit adopted over the late answer of a read still out', async () => {
		const g1 = await generation(await store(), '2026-11-19T10:00:00Z', { 'a.json': '[1]' });
		await (await store()).commitGeneration(g1);
		vi.resetModules();
		vi.useFakeTimers();
		const s = await store();
		// The read finds G1's manifest, and answers late.
		const release = fake.holdMatch('/__data/manifest');
		const pending = s.sessionPin().catch(() => null);
		await vi.advanceTimersByTimeAsync(s.PIN_WAIT_MS);
		expect(await pending).toBeNull();
		// A later read waits again, and meanwhile the first download of this
		// session commits G2, sweeping the content G1 alone named.
		const late = s.sessionPin();
		const g2 = await generation(s, '2026-11-26T10:00:00Z', { 'a.json': '[2]' });
		await expect(s.commitGeneration(g2)).resolves.toEqual({ adopted: true });
		release();
		await vi.advanceTimersByTimeAsync(0);
		await expect(late).resolves.toEqual({ state: 'ready', manifest: g2 });
		expect(s.pinned()).toEqual({ state: 'ready', manifest: g2 });
		await expect((await s.readStored('/data/a.json')).json()).resolves.toEqual([2]);
	});
});
