/* A pack request or body that stops answering (offline/packTransfer.ts
 * openTransfer, readWithin): a dozing phone or a dead route held an
 * archive's fetch open with nothing coming, and the queue behind it waited
 * for good. The request gives up after the bound as a network loss, which
 * the queue resumes, and so does the read, never as the archive's end,
 * which a cancelled read would otherwise read as. */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { isNetworkLoss } from '$lib/offline/failureKind';
import { PackStallError, STALL_MS, openTransfer, parseSidecar, readWithin } from '$lib/offline/packTransfer';
import { PackTransferCore } from '$lib/offline/packTransferCore';
import type { FromWorker, StartJob } from '$lib/offline/packTransferProtocol';
import { archiveServer, patternArchive } from './helpers/archiveServer';
import { FakeRoot } from './helpers/opfsFake';

afterEach(() => {
	vi.useRealTimers();
});

/** A body that never sends, recording its cancel. A cancel settles its
 *  pending read as done, the real stream's rule. */
function silent(): { stream: ReadableStream<Uint8Array>; cancelled: () => boolean } {
	let cancelled = false;
	const stream = new ReadableStream<Uint8Array>({
		pull: () => new Promise<void>(() => undefined),
		cancel: () => {
			cancelled = true;
		},
	});
	return { stream, cancelled: () => cancelled };
}

describe('a read bounded by the stall time', () => {
	it('hands each chunk on as it comes, then the end', async () => {
		const stream = new ReadableStream<Uint8Array>({
			start(c) {
				c.enqueue(new Uint8Array([1, 2, 3]));
				c.close();
			},
		});
		const reader = stream.getReader();
		expect(await readWithin(reader, 1000)).toEqual({ done: false, value: new Uint8Array([1, 2, 3]) });
		expect((await readWithin(reader, 1000)).done).toBe(true);
	});

	it('gives up after the bound as a network loss, never as the end, and cancels the body', async () => {
		vi.useFakeTimers();
		const s = silent();
		let outcome: unknown = 'pending';
		void readWithin(s.stream.getReader(), STALL_MS).then(
			(r) => (outcome = r),
			(e: unknown) => (outcome = e),
		);
		await vi.advanceTimersByTimeAsync(STALL_MS - 1);
		expect(outcome).toBe('pending');
		await vi.advanceTimersByTimeAsync(1);
		expect(outcome).toBeInstanceOf(PackStallError);
		expect(isNetworkLoss(outcome)).toBe(true);
		expect(s.cancelled()).toBe(true);
	});
});

describe('an archive request whose answer never comes', () => {
	const URL_ = 'https://charts.example/fr500/archive';
	const PART = { bytes: 0, etag: null };

	/** A server that never answers, its request ended by its signal alone. */
	const never = ((_url: string | URL | Request, init: RequestInit = {}) =>
		new Promise<Response>((_, reject) => {
			init.signal?.addEventListener('abort', () => reject(init.signal?.reason as Error));
		})) as typeof fetch;

	it('gives up after the bound as a network loss', async () => {
		vi.useFakeTimers();
		let outcome: unknown = 'pending';
		void openTransfer(URL_, PART, null, never).then(
			(r) => (outcome = r),
			(e: unknown) => (outcome = e),
		);
		await vi.advanceTimersByTimeAsync(STALL_MS - 1);
		expect(outcome).toBe('pending');
		await vi.advanceTimersByTimeAsync(1);
		expect(outcome).toBeInstanceOf(PackStallError);
		expect(isNetworkLoss(outcome)).toBe(true);
	});

	it('ends at the caller\'s abort as a stop', async () => {
		const stop = new AbortController();
		const opened = openTransfer(URL_, PART, stop.signal, never);
		stop.abort();
		await expect(opened).rejects.toMatchObject({ name: 'AbortError' });
	});

	it('leaves the body to the caller\'s abort once the answer came', async () => {
		vi.useFakeTimers();
		const server = archiveServer(patternArchive(1000), { etag: '"e1"', holdAfter: 100, hold: new Promise<void>(() => undefined) });
		const stop = new AbortController();
		const t = await openTransfer(URL_, PART, stop.signal, server.fetch);
		if (t.kind !== 'body') {
			throw new Error('expected a body');
		}
		const reader = t.body.getReader();
		expect((await reader.read()).done).toBe(false);
		// Past the request's bound the body is still the caller's to end.
		await vi.advanceTimersByTimeAsync(STALL_MS * 2);
		stop.abort();
		await expect(reader.read()).rejects.toMatchObject({ name: 'AbortError' });
	});
});

describe('a worker transfer whose body stalls', () => {
	const ARCHIVE = patternArchive(1000);
	const JOB: StartJob = {
		type: 'start',
		dir: 'chart-packs',
		part: 'fr500.pmtiles.part',
		etagFile: 'fr500.pmtiles.etag',
		url: 'https://charts.example/fr500/archive',
	};

	it('fails as a network loss, every byte before the stall kept and stamped', async () => {
		const root = new FakeRoot();
		const packs = await root.getDirectoryHandle('chart-packs', { create: true });
		const server = archiveServer(ARCHIVE, { etag: '"e1"', holdAfter: 500, hold: new Promise<void>(() => undefined) });
		const posts: FromWorker[] = [];
		const core = new PackTransferCore(
			{
				post: (m) => posts.push(m),
				root: () => Promise.resolve(root as unknown as FileSystemDirectoryHandle),
				probe: () => null,
				now: () => 0,
				sleep: () => Promise.resolve(),
				fetch: server.fetch,
			},
			{ lockWaitMs: 0, stallMs: 20 },
		);
		core.handle(JOB);
		await vi.waitFor(() => expect(posts.some((m) => m.type === 'failed')).toBe(true));
		const failed = posts.find((m) => m.type === 'failed');
		expect(failed).toMatchObject({ type: 'failed', received: 500, total: 1000, failure: { kind: 'error', name: 'TimeoutError' } });
		expect(packs.file('fr500.pmtiles.part')?.data).toEqual(ARCHIVE.slice(0, 500));
		expect(parseSidecar(packs.text('fr500.pmtiles.etag') ?? '')).toEqual({ flushed: 500, etag: '"e1"' });
	});
});
