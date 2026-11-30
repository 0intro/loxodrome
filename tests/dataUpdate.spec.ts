/* The Android application's datasets (src/lib/state/dataUpdate.svelte.ts,
 * docs/data-updates.md "The check"): what a start finds in the store, what a
 * check finds on the site, what the download leaves the session reading, and
 * when nothing is asked. The store is a fake Cache Storage, the site a fake
 * fetch serving /data/ (a dev build asks the page's own origin). */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DATA_FORMAT } from '$lib/data/dataContract';
import type { DataManifest } from '$lib/data/dataManifest';
import { sha256Hex } from '$lib/offline/dataDownload';
import { fakeCaches } from './helpers/cacheStorageFake';

const enc = (s: string): ArrayBuffer => new TextEncoder().encode(s).buffer;

async function manifestOf(builtAt: string, files: Record<string, string>): Promise<DataManifest> {
	const m: DataManifest = { format: DATA_FORMAT, builtAt, files: {} };
	for (const [name, text] of Object.entries(files)) {
		const e = { sha256: await sha256Hex(enc(text)), size: text.length, wire: text.length };
		m.files[name] = name.endsWith('.meta.json') ? { ...e, ...(JSON.parse(text) as object) } : e;
	}
	return m;
}

const SIDE = (generatedAt: string, effective = '2026-10-29T00:00:00.000Z'): string => JSON.stringify({ generatedAt, effective });

/** The site: the manifest and files it serves now, or a failure. */
const site = { manifest: null as DataManifest | null | 'down', files: {} as Record<string, string> };
const asked: string[] = [];
let fake = fakeCaches();

beforeEach(() => {
	vi.resetModules();
	fake = fakeCaches();
	vi.stubGlobal('caches', fake.caches);
	asked.length = 0;
	vi.stubGlobal('fetch', (url: string) => {
		asked.push(url);
		if (site.manifest === 'down') {
			return Promise.reject(new TypeError('Failed to fetch'));
		}
		if (url === '/data/manifest.json') {
			return Promise.resolve(new Response(JSON.stringify(site.manifest), { headers: { 'content-type': 'application/json' } }));
		}
		const text = site.files[url.slice('/data/'.length)];
		return Promise.resolve(text === undefined ? new Response(null, { status: 404 }) : new Response(text, { headers: { 'content-type': 'application/json' } }));
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** The modules, fresh, and then the page's window and document, which
 *  receive the module's handlers: evaluated without them, the modules read
 *  as in Node. */
async function modules() {
	const retry = await import('$lib/state/dataRetry.svelte');
	const retried = vi.spyOn(retry, 'retryDataNow').mockResolvedValue();
	const m = {
		update: await import('$lib/state/dataUpdate.svelte'),
		data: await import('$lib/state/data.svelte'),
		queue: await import('$lib/state/offlineQueue.svelte'),
		nav: (await import('$lib/state/navRecording.svelte')).nav,
		store: await import('$lib/offline/dataStore'),
		retried,
	};
	vi.stubGlobal('window', new EventTarget());
	vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
	return m;
}

/** Put a generation in the store, as a download in an earlier session did. */
async function stored(files: Record<string, string>, builtAt: string): Promise<DataManifest> {
	const store = await import('$lib/offline/dataStore');
	const m = await manifestOf(builtAt, files);
	for (const [name, text] of Object.entries(files)) {
		await store.putContent(m.files[name].sha256, enc(text), 'application/json');
	}
	await store.commitGeneration(m);
	vi.resetModules();
	return m;
}

describe('a start', () => {
	it('with no data says so, and its check finds what the site serves and its size', async () => {
		site.files = { 'fr-supaip.json': '[1]', 'fr-supaip.meta.json': SIDE('2026-11-24T10:00:00Z') };
		site.manifest = await manifestOf('2026-11-24T11:00:00Z', site.files);
		const m = await modules();
		await m.update.startDataUpdates();
		expect(m.update.dataUpdate.phase).toBe('none');
		expect(m.data.dataState.noData).toBe(true);
		expect(m.update.dataUpdate.offer?.changes.names).toEqual(['fr-supaip.json', 'fr-supaip.meta.json']);
		expect(m.update.dataUpdate.offer?.asOf).toBe('2026-11-24T10:00:00Z');
		expect(m.update.dataUpdate.checkOutcome).toBe('found');
	});

	it('reads the stored generation at boot, asking nothing, the phase off until the gate', async () => {
		const g = await stored({ 'a.meta.json': SIDE('2026-11-18T05:00:00Z') }, '2026-11-20T00:00:00Z');
		site.manifest = g;
		const m = await modules();
		await m.update.holdDataSession();
		expect([m.update.dataUpdate.phase, m.update.dataUpdate.session?.builtAt, m.data.dataState.noData]).toEqual([
			'off',
			g.builtAt,
			false,
		]);
		expect(asked).toEqual([]);
		await m.update.startDataUpdates();
		expect(m.update.dataUpdate.phase).toBe('current');
	});

	it('with a generation reads it, and dates the data by it', async () => {
		const g = await stored({ 'fr-airspaces.meta.json': SIDE('2026-11-18T05:00:00Z') }, '2026-11-20T00:00:00Z');
		site.manifest = g;
		site.files = {};
		const m = await modules();
		await m.update.startDataUpdates();
		expect([m.update.dataUpdate.phase, m.data.dataState.noData]).toEqual(['current', false]);
		expect(m.data.dataState.validUntil).toBe('2026-11-26T00:00:00.000Z');
		expect(m.update.dataUpdate.checkOutcome).toBe('current');
	});
});

describe('a download', () => {
	it('adopts the first generation in a session that held none, and asks the waiting reads again', async () => {
		site.files = { 'fr-supaip.json': '[1]', 'fr-supaip.meta.json': SIDE('2026-11-24T10:00:00Z') };
		site.manifest = await manifestOf('2026-11-24T11:00:00Z', site.files);
		const m = await modules();
		await m.update.startDataUpdates();
		m.update.downloadData();
		await m.queue.whenDrained();
		expect(m.update.dataUpdate.phase).toBe('current');
		expect(m.data.dataState.noData).toBe(false);
		expect(m.retried).toHaveBeenCalled();
		await expect((await m.store.readStored('/data/fr-supaip.json')).json()).resolves.toEqual([1]);
	});

	it('is sized as its offer quotes it, by what crosses the network', async () => {
		site.files = { 'fr-supaip.json': '[1, 2, 3, 4, 5]', 'fr-supaip.meta.json': SIDE('2026-11-24T10:00:00Z') };
		site.manifest = await manifestOf('2026-11-24T11:00:00Z', site.files);
		// Compressed on the wire to about a third.
		for (const f of Object.values(site.manifest.files)) {
			f.wire = Math.ceil(f.size / 3);
		}
		const m = await modules();
		await m.update.startDataUpdates();
		const wire = m.update.dataUpdate.offer?.changes.wire;
		expect(wire).toBeLessThan(m.update.dataUpdate.offer?.changes.bytes ?? 0);
		// Behind a running pack, the job waits at the head with its size.
		m.queue.enqueueDownload(
			{ kind: 'chart', id: 'fr500' },
			{ sizeBytes: 1000, localBytes: 0, run: (signal) => new Promise((r) => signal.addEventListener('abort', () => r('stopped'))) },
		);
		m.update.downloadData();
		expect(m.queue.offlineQueue.queue[0]).toMatchObject({ kind: 'data', sizeBytes: wire });
		m.queue.stopOfflineQueue();
		await m.queue.whenDrained();
	});

	it('of a newer generation leaves the session on its own, a reload away', async () => {
		await stored({ 'fr-supaip.json': '[1]', 'fr-supaip.meta.json': SIDE('2026-11-19T10:00:00Z') }, '2026-11-19T11:00:00Z');
		site.files = { 'fr-supaip.json': '[2]', 'fr-supaip.meta.json': SIDE('2026-11-26T10:00:00Z') };
		site.manifest = await manifestOf('2026-11-26T11:00:00Z', site.files);
		const m = await modules();
		await m.update.startDataUpdates();
		expect(m.update.dataUpdate.phase).toBe('available');
		m.update.downloadData();
		await m.queue.whenDrained();
		expect([m.update.dataUpdate.phase, m.update.reloadPending()]).toEqual(['current', true]);
		expect(m.retried).not.toHaveBeenCalled();
		await expect((await m.store.readStored('/data/fr-supaip.json')).json()).resolves.toEqual([1]);
	});

	it('keeps the reload of a committed generation past a later download paused', async () => {
		await stored({ 'fr-supaip.json': '[1]', 'fr-supaip.meta.json': SIDE('2026-11-19T10:00:00Z') }, '2026-11-19T11:00:00Z');
		site.files = { 'fr-supaip.json': '[2]', 'fr-supaip.meta.json': SIDE('2026-11-26T10:00:00Z') };
		site.manifest = await manifestOf('2026-11-26T11:00:00Z', site.files);
		const m = await modules();
		await m.update.startDataUpdates();
		m.update.downloadData();
		await m.queue.whenDrained();
		// The site moves on, and the next download is paused at once.
		site.files = { 'fr-supaip.json': '[3]', 'fr-supaip.meta.json': SIDE('2026-12-03T10:00:00Z') };
		site.manifest = await manifestOf('2026-12-03T11:00:00Z', site.files);
		await m.update.checkForUpdate();
		m.update.downloadData();
		m.update.cancelDataDownload();
		await m.queue.whenDrained();
		expect(m.update.reloadPending()).toBe(true);
		expect(m.update.supaipCure()).toBe('reload');
	});

	it('leaves the queue to say whether it waits, and rests when it leaves the queue', async () => {
		site.files = { 'a.json': '[1]' };
		site.manifest = await manifestOf('2026-11-24T11:00:00Z', site.files);
		const m = await modules();
		await m.update.startDataUpdates();
		const blocker = m.queue.enqueueDownload;
		// A pack is downloading: the data waits behind it.
		blocker({ kind: 'chart', id: 'fr500' }, { sizeBytes: null, localBytes: 0, run: () => new Promise<void>(() => {}) });
		m.update.downloadData();
		expect([m.update.dataBusy(), m.update.dataUpdate.phase]).toEqual([true, 'none']);
		m.update.cancelDataDownload();
		expect([m.update.dataBusy(), m.update.dataUpdate.phase]).toEqual([false, 'none']);
		m.queue.stopOfflineQueue();
	});

	it('keeps a failed first download on its failure through a check, and never offers an update with no data', async () => {
		site.files = { 'a.json': '[1]' };
		site.manifest = await manifestOf('2026-11-24T11:00:00Z', site.files);
		const m = await modules();
		await m.update.startDataUpdates();
		const put = vi.spyOn(m.store, 'putContent').mockRejectedValue(new DOMException('full', 'QuotaExceededError'));
		m.update.downloadData();
		await m.queue.whenDrained();
		expect([m.update.dataUpdate.phase, m.update.dataUpdate.failure?.kind]).toEqual(['failed', 'quota']);
		put.mockRestore();
		await m.update.checkForUpdate();
		expect(m.update.dataUpdate.phase).toBe('none');
	});

	it('offers what a download cut short left to fetch', async () => {
		site.files = { 'a.json': '[1]', 'b.json': '[22]' };
		site.manifest = await manifestOf('2026-11-24T11:00:00Z', site.files);
		// An earlier download killed after keeping a.json.
		const store = await import('$lib/offline/dataStore');
		await store.putContent(site.manifest.files['a.json'].sha256, enc('[1]'), 'application/json');
		vi.resetModules();
		const m = await modules();
		await m.update.startDataUpdates();
		expect(m.update.dataUpdate.offer?.changes).toMatchObject({ names: ['a.json', 'b.json'], bytes: 4 });
	});

	it('weighs the offer again once a download stops, what it kept no longer to fetch', async () => {
		site.files = { 'a.json': '[1]', 'b.json': '[22]' };
		const served = await manifestOf('2026-11-24T11:00:00Z', site.files);
		site.manifest = served;
		const m = await modules();
		await m.update.startDataUpdates();
		expect(m.update.dataUpdate.offer?.changes.bytes).toBe(7);
		const keep = m.store.putContent;
		vi.spyOn(m.store, 'putContent').mockImplementation((sha, bytes, type) =>
			sha === served.files['b.json'].sha256 ? Promise.reject(new DOMException('refused', 'UnknownError')) : keep(sha, bytes, type),
		);
		m.update.downloadData();
		await m.queue.whenDrained();
		expect(m.update.dataUpdate.phase).toBe('failed');
		await vi.waitFor(() => expect(m.update.dataUpdate.offer?.changes.bytes).toBe(4));
	});

	it('lets a check that a download overtook date itself and nothing more', async () => {
		site.files = { 'a.json': '[1]' };
		site.manifest = await manifestOf('2026-11-24T11:00:00Z', site.files);
		const m = await modules();
		// The check's request answers late, the download's fails on the
		// network.
		let answerCheck: (r: Response) => void = () => {};
		let asks = 0;
		vi.stubGlobal('fetch', (url: string) => {
			if (url !== '/data/manifest.json') {
				return Promise.resolve(new Response(site.files[url.slice('/data/'.length)]));
			}
			return ++asks === 1 ? new Promise<Response>((r) => (answerCheck = r)) : Promise.reject(new TypeError('Failed to fetch'));
		});
		const start = m.update.startDataUpdates();
		await vi.waitFor(() => expect(m.update.dataUpdate.checking).toBe(true));
		// An earlier check went unanswered.
		m.update.dataUpdate.checkOutcome = 'unreachable';
		m.update.downloadData();
		await m.queue.whenDrained();
		expect([m.update.dataUpdate.phase, m.update.dataUpdate.failure?.kind]).toEqual(['failed', 'network']);
		answerCheck(new Response(JSON.stringify(site.manifest)));
		await start;
		expect([m.update.dataUpdate.phase, m.update.dataUpdate.failure?.kind]).toEqual(['failed', 'network']);
		// This one was answered, which the outcome says no longer otherwise.
		expect([m.update.dataUpdate.checkedAt !== null, m.update.dataUpdate.checkOutcome]).toEqual([true, null]);
	});

	it('gives the site CHECK_WAIT_MS to answer, then counts it unreached', async () => {
		vi.useFakeTimers();
		try {
			const m = await modules();
			vi.stubGlobal('fetch', () => new Promise<Response>(() => {}));
			const start = m.update.startDataUpdates();
			await vi.advanceTimersByTimeAsync(m.update.CHECK_WAIT_MS);
			await start;
			expect([m.update.dataUpdate.checking, m.update.dataUpdate.checkOutcome]).toEqual([false, 'unreachable']);
		} finally {
			vi.useRealTimers();
		}
	});

	it('names the AIRAC cycle an update brings by its calendar day, a late home pre-release included', async () => {
		vi.useFakeTimers({ now: Date.UTC(2026, 10, 20, 12), toFake: ['Date'] });
		try {
			const other = JSON.stringify({ generatedAt: '2026-11-15T10:00:00Z', effective: '2026-11-26T00:00:00.000+01:00' });
			await stored({ 'de-airspaces.next.meta.json': other }, '2026-11-15T11:00:00Z');
			site.files = {
				'de-airspaces.next.meta.json': other,
				'fr-airspaces.next.meta.json': JSON.stringify({ generatedAt: '2026-11-20T10:00:00Z', effective: '2026-11-26T00:00:00.000+01:00' }),
			};
			site.manifest = await manifestOf('2026-11-20T11:00:00Z', site.files);
			const m = await modules();
			await m.update.startDataUpdates();
			expect(m.update.dataUpdate.offer?.cycle).toBe('2026-11-26');
		} finally {
			vi.useRealTimers();
		}
	});

	it('holds the late answer of a slow store as the session generation, the start check standing down', async () => {
		await stored({ 'a.json': '[1]' }, '2026-11-19T11:00:00Z');
		const m = await modules();
		const release = fake.holdMatch('manifest');
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			const start = m.update.startDataUpdates();
			await vi.advanceTimersByTimeAsync(m.store.PIN_WAIT_MS);
			expect([m.update.dataUpdate.phase, m.data.dataState.noData]).toEqual(['none', true]);
			// A flight starts before the store answers: the start's check
			// stands down, and the answer is the session's all the same.
			m.nav.recording = true;
			release();
			await start;
			expect([m.update.dataUpdate.session?.builtAt, m.update.dataUpdate.phase, m.data.dataState.noData]).toEqual([
				'2026-11-19T11:00:00Z',
				'current',
				false,
			]);
		} finally {
			m.nav.recording = false;
			vi.useRealTimers();
		}
	});

	it('holds the retry banner aside until the reads a late store answer asked again have landed', async () => {
		await stored({ 'a.json': '[1]' }, '2026-11-19T11:00:00Z');
		const m = await modules();
		let landed: () => void = () => {};
		m.retried.mockImplementation(() => new Promise<void>((r) => (landed = r)));
		const release = fake.holdMatch('manifest');
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		try {
			const boot = m.update.holdDataSession();
			await vi.advanceTimersByTimeAsync(m.store.PIN_WAIT_MS);
			await boot;
			release();
			await vi.waitFor(() => expect(m.update.dataUpdate.session?.builtAt).toBe('2026-11-19T11:00:00Z'));
			expect(m.data.dataState.noData).toBe(true);
			landed();
			await vi.waitFor(() => expect(m.data.dataState.noData).toBe(false));
		} finally {
			vi.useRealTimers();
		}
	});

	it('fetches back what a read found missing of the generation in use, read again at once', async () => {
		const g = await stored({ 'a.json': '[1]', 'b.json': '[2]' }, '2026-11-19T11:00:00Z');
		site.manifest = g;
		site.files = { 'a.json': '[1]', 'b.json': '[2]' };
		fake.entries('loxodrome-data').delete(`https://localhost/__data/blob/${g.files['b.json'].sha256}`);
		const m = await modules();
		await expect(m.store.readStored('/data/b.json')).rejects.toThrow('its stored copy is missing');
		await m.update.startDataUpdates();
		expect([m.update.dataUpdate.phase, m.update.dataUpdate.offer?.changes.names]).toEqual(['available', ['b.json']]);
		m.update.downloadData();
		await m.queue.whenDrained();
		expect([m.update.dataUpdate.phase, m.update.dataUpdate.offer, m.update.reloadPending()]).toEqual(['current', null, false]);
		expect(m.retried).toHaveBeenCalled();
		await expect((await m.store.readStored('/data/b.json')).json()).resolves.toEqual([2]);
	});

	it('lifts the no-data flag once the reads of the first generation have landed', async () => {
		site.files = { 'a.json': '[1]' };
		site.manifest = await manifestOf('2026-11-24T11:00:00Z', site.files);
		const m = await modules();
		let landed: () => void = () => {};
		m.retried.mockImplementation(() => new Promise<void>((r) => (landed = r)));
		await m.update.startDataUpdates();
		m.update.downloadData();
		await m.queue.whenDrained();
		expect([m.update.dataUpdate.phase, m.data.dataState.noData]).toEqual(['current', true]);
		landed();
		await vi.waitFor(() => expect(m.data.dataState.noData).toBe(false));
	});
});

describe('a check', () => {
	it('finds nothing in sidecars rewritten with a new build time alone', async () => {
		const g = await stored({ 'a.json': '[1]', 'a.meta.json': SIDE('2026-11-19T10:00:00Z') }, '2026-11-19T11:00:00Z');
		site.files = { 'a.json': '[1]', 'a.meta.json': SIDE('2026-11-26T10:00:00Z') };
		site.manifest = await manifestOf('2026-11-26T11:00:00Z', site.files);
		expect(g.files['a.json'].sha256).toBe(site.manifest.files['a.json'].sha256);
		const m = await modules();
		await m.update.startDataUpdates();
		expect([m.update.dataUpdate.phase, m.update.dataUpdate.checkOutcome, m.update.dataUpdate.offer]).toEqual(['current', 'current', null]);
	});

	it('asks nothing while a flight is recorded', async () => {
		site.manifest = await manifestOf('2026-11-24T11:00:00Z', {});
		const m = await modules();
		m.nav.recording = true;
		try {
			await m.update.startDataUpdates();
			expect(asked).toEqual([]);
			expect(m.update.dataUpdate.phase).toBe('none');
		} finally {
			m.nav.recording = false;
		}
	});

	it('reads a site serving a format this application cannot read as an application too old', async () => {
		site.manifest = { ...(await manifestOf('2026-11-24T11:00:00Z', {})), format: DATA_FORMAT + 1 };
		const m = await modules();
		await m.update.startDataUpdates();
		expect(m.update.dataUpdate.phase).toBe('too-old');
	});

	it('runs again when the network returns after one it could not make', async () => {
		site.manifest = 'down';
		const m = await modules();
		await m.update.startDataUpdates();
		expect(m.update.dataUpdate.checkOutcome).toBe('unreachable');
		site.files = { 'a.json': '[1]' };
		site.manifest = await manifestOf('2026-11-24T11:00:00Z', site.files);
		window.dispatchEvent(new Event('online'));
		await vi.waitFor(() => expect(m.update.dataUpdate.checkOutcome).toBe('found'));
	});

	it('resumes a download the network stopped once it returns', async () => {
		site.files = { 'a.json': '[1]' };
		const served = await manifestOf('2026-11-24T11:00:00Z', site.files);
		site.manifest = served;
		const m = await modules();
		await m.update.startDataUpdates();
		site.manifest = 'down';
		m.update.downloadData();
		await m.queue.whenDrained();
		expect([m.update.dataUpdate.phase, m.update.dataUpdate.failure]).toEqual(['failed', { kind: 'network', status: null }]);
		site.manifest = served;
		window.dispatchEvent(new Event('online'));
		await vi.waitFor(() => expect(m.update.dataUpdate.phase).toBe('current'));
		expect(m.data.dataState.noData).toBe(false);
	});

	it('tells a site that answered with no manifest it reads from one it could not reach', async () => {
		const m = await modules();
		const answer = { res: new Response('missing', { status: 404 }) };
		vi.stubGlobal('fetch', () => Promise.resolve(answer.res));
		await m.update.startDataUpdates();
		expect([m.update.dataUpdate.checkOutcome, m.update.dataUpdate.checkStatus, m.update.dataUpdate.checkedAt !== null]).toEqual([
			'refused',
			404,
			true,
		]);
		// A captive portal's page is the network's, as the download reads it.
		answer.res = new Response('<!doctype html><title>Sign in</title>', { headers: { 'content-type': 'text/html' } });
		await m.update.checkForUpdate();
		expect(m.update.dataUpdate.checkOutcome).toBe('unreachable');
	});

	it('keeps an update already found when an edge answers with an older build', async () => {
		await stored({ 'a.json': '[1]' }, '2026-11-19T11:00:00Z');
		const g1 = await manifestOf('2026-11-19T11:00:00Z', { 'a.json': '[1]' });
		site.files = { 'a.json': '[2]' };
		const g2 = await manifestOf('2026-11-26T11:00:00Z', site.files);
		site.manifest = g2;
		const m = await modules();
		await m.update.startDataUpdates();
		site.manifest = g1;
		await m.update.checkForUpdate();
		expect([m.update.dataUpdate.phase, m.update.dataUpdate.offer?.builtAt, m.update.dataUpdate.checkOutcome]).toEqual([
			'available',
			g2.builtAt,
			'found',
		]);
	});

	it('resumes nothing when a flight starts while it asks', async () => {
		site.files = { 'a.json': '[1]' };
		site.manifest = await manifestOf('2026-11-24T11:00:00Z', site.files);
		const m = await modules();
		await m.update.startDataUpdates();
		Object.assign(m.update.dataUpdate, { phase: 'failed', failure: { kind: 'network', status: null }, asked: true });
		let answer: () => void = () => {};
		vi.stubGlobal('fetch', () => new Promise<Response>((r) => (answer = () => r(new Response(JSON.stringify(site.manifest))))));
		const check = m.update.checkForUpdate();
		m.nav.recording = true;
		try {
			answer();
			await check;
			expect([m.update.dataBusy(), m.update.dataUpdate.phase]).toEqual([false, 'failed']);
		} finally {
			m.nav.recording = false;
			m.queue.stopOfflineQueue();
		}
	});

	it('resumes a download the network stopped on a return to the screen', async () => {
		site.files = { 'a.json': '[1]' };
		site.manifest = await manifestOf('2026-11-24T11:00:00Z', site.files);
		const m = await modules();
		await m.update.startDataUpdates();
		Object.assign(m.update.dataUpdate, { phase: 'failed', failure: { kind: 'network', status: null }, asked: true });
		document.dispatchEvent(new Event('visibilitychange'));
		await vi.waitFor(() => expect(m.update.dataUpdate.phase).toBe('current'));
	});

	it('runs again on a return once the clock was set back past the last answer', async () => {
		site.manifest = await manifestOf('2026-11-24T11:00:00Z', {});
		const m = await modules();
		await m.update.startDataUpdates();
		m.update.dataUpdate.checkedAt = Date.now() + 3_600_000;
		document.dispatchEvent(new Event('visibilitychange'));
		await vi.waitFor(() => expect(asked).toHaveLength(2));
	});

	it('asks nothing while a flight the app went away in is under way', async () => {
		site.manifest = await manifestOf('2026-11-24T11:00:00Z', {});
		const m = await modules();
		m.nav.interrupted = true;
		m.nav.points = [{ lat: 48, lon: 2, altFt: 1500, timeMs: Date.now() - 60_000 }];
		try {
			await m.update.startDataUpdates();
			expect(asked).toEqual([]);
			// The same flight an outing old is over: the next return asks.
			m.nav.points = [{ lat: 48, lon: 2, altFt: 1500, timeMs: Date.now() - 7 * 3_600_000 }];
			document.dispatchEvent(new Event('visibilitychange'));
			await vi.waitFor(() => expect(asked).toEqual(['/data/manifest.json']));
		} finally {
			m.nav.interrupted = false;
			m.nav.points = [];
		}
	});

	it('runs again on a return to the foreground once the last answer is six hours old', async () => {
		site.manifest = await manifestOf('2026-11-24T11:00:00Z', {});
		const m = await modules();
		await m.update.startDataUpdates();
		expect(asked).toEqual(['/data/manifest.json']);
		document.dispatchEvent(new Event('visibilitychange'));
		await Promise.resolve();
		expect(asked).toHaveLength(1);
		m.update.dataUpdate.checkedAt = Date.now() - m.update.CHECK_EVERY_MS;
		document.dispatchEvent(new Event('visibilitychange'));
		await vi.waitFor(() => expect(asked).toHaveLength(2));
	});
});

describe('an offer behind a generation waiting for Reload', () => {
	it('waits too, out of the strip\'s and the Layers door\'s count, until the reload', async () => {
		const m = await modules();
		const gen = (builtAt: string): DataManifest => ({
			format: DATA_FORMAT,
			builtAt,
			files: { 'a.json': { sha256: builtAt, size: 1, wire: 1 } },
		});
		const offer = { changes: { names: ['a.json'], bytes: 1, wire: 1 }, builtAt: '2026-12-03T00:00:00Z', asOf: null, cycle: null };
		Object.assign(m.update.dataUpdate, { phase: 'available', session: gen('2026-11-19T00:00:00Z'), stored: gen('2026-11-26T00:00:00Z'), offer });
		expect(m.update.dataUpdateWaiting()).toBe(false);
		// The reload taken: the session reads the stored generation.
		m.update.dataUpdate.session = m.update.dataUpdate.stored;
		expect(m.update.dataUpdateWaiting()).toBe(true);
	});
});

describe('a SUP AIP list the briefing finds short', () => {
	const gen = (supaip: string, builtAt: string): DataManifest => ({
		format: DATA_FORMAT,
		builtAt,
		files: { 'fr-supaip.json': { sha256: supaip, size: 1, wire: 1 } },
	});
	const offer = (names: string[]) => ({ changes: { names, bytes: 1, wire: 1 }, builtAt: '2026-11-26T00:00:00Z', asOf: null, cycle: null });

	it('is cured by the waiting update when it carries a newer list, by no other', async () => {
		const m = await modules();
		const held = gen('a', '2026-11-19T00:00:00Z');
		Object.assign(m.update.dataUpdate, { phase: 'available', session: held, stored: held, offer: offer(['fr-supaip.json']) });
		expect(m.update.supaipCure()).toBe('update');
		m.update.dataUpdate.offer = offer(['ch-obstacles.json']);
		expect(m.update.supaipCure()).toBeNull();
	});

	it('is a reload away once a generation with a newer list is committed, and none in flight', async () => {
		const m = await modules();
		Object.assign(m.update.dataUpdate, {
			phase: 'current',
			session: gen('a', '2026-11-19T00:00:00Z'),
			stored: gen('b', '2026-11-26T00:00:00Z'),
			offer: null,
		});
		expect(m.update.supaipCure()).toBe('reload');
		m.nav.recording = true;
		expect(m.update.supaipCure()).toBeNull();
		m.nav.recording = false;
		// A download running: a Reload would end it.
		m.queue.enqueueDownload(m.update.DATA_JOB, { sizeBytes: null, localBytes: 0, run: () => new Promise<void>(() => {}) });
		expect(m.update.supaipCure()).toBeNull();
		m.queue.stopOfflineQueue();
		m.update.dataUpdate.stored = gen('a', '2026-11-26T00:00:00Z');
		expect(m.update.supaipCure()).toBeNull();
	});

	it('starts with the reload while a generation waits for it, an update carrying the list behind it', async () => {
		const m = await modules();
		Object.assign(m.update.dataUpdate, {
			phase: 'available',
			session: gen('a', '2026-11-19T00:00:00Z'),
			stored: gen('a', '2026-11-26T00:00:00Z'),
			offer: offer(['fr-supaip.json']),
		});
		expect(m.update.supaipCure()).toBe('reload');
		m.update.dataUpdate.offer = offer(['ch-obstacles.json']);
		expect(m.update.supaipCure()).toBeNull();
	});

	it('is none where the updates never started', async () => {
		const m = await modules();
		expect(m.update.supaipCure()).toBeNull();
	});
});
