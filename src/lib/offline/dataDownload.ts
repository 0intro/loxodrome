/* The data download (docs/data-updates.md, "The download"): bring the store
 * to the generation the site serves. The manifest first, then each file
 * whose content the store lacks, DOWNLOAD_CONCURRENCY at a time, each checked
 * against its SHA-256 before the store keeps it, then the commit. Every
 * request is a simple one (the site answers a preflight 405): a GET with no
 * header of its own, `no-store` for the files so the WebView's HTTP cache
 * neither answers nor keeps a hundred megabytes, `no-cache` for the
 * manifest so it is revalidated. The site, the HTTP, the store, the digest
 * and the clock are passed in, so a spec drives it over a fake site.
 *
 * A file whose content is not the manifest's is the edge still serving the
 * previous deploy (GitHub Pages' max-age is ten minutes). The pass
 * finishes, the manifest is read again, a newer one retargets the download,
 * and the same one has the differing files asked again every
 * SETTLE_WAIT_MS, for UNSETTLED_MS at most from the first pass that found
 * one, before the download fails naming them. A manifest older than the
 * build the pilot was offered is the same edge, and is waited out the same
 * way. A request that receives nothing for IDLE_MS, and a web page where
 * data was due (a captive portal), are the network's failure, the manifest
 * asked FILE_TRIES times as each file is. A store call that does not answer
 * lets the job go at its abort. What it kept stays in the store for the
 * next one. */

import { isNewer, MANIFEST_NAME, parseManifest, type DataManifest } from '$lib/data/dataManifest';

export const DOWNLOAD_CONCURRENCY = 4;
/** Tries per file for a failure worth asking again. */
export const FILE_TRIES = 3;
export const SETTLE_WAIT_MS = 60_000;
export const UNSETTLED_MS = 12 * 60_000;
/** How long a request may receive nothing, headers or body, the data
 *  reads' own bound (data/fetchData.ts DATA_IDLE_MS). */
export const IDLE_MS = 30_000;

/** Why a download stopped: the network (no answer, a server's "not now"),
 *  the site (a manifest missing or malformed), a format this application
 *  cannot read, the device's space, the store, or files the edge would not
 *  settle on. */
export type DownloadFailure = 'network' | 'site' | 'too-new' | 'quota' | 'store' | 'unsettled';

export class DataDownloadError extends Error {
	readonly failure: DownloadFailure;
	/** The files a failure names: the unsettled ones. */
	readonly names: readonly string[];
	/** The HTTP status the site answered with, null for no answer. */
	readonly status: number | null;

	constructor(failure: DownloadFailure, message: string, names: readonly string[] = [], status: number | null = null) {
		super(message);
		this.name = 'DataDownloadError';
		this.failure = failure;
		this.names = names;
		this.status = status;
	}
}

export interface DownloadProgress {
	phase: 'manifest' | 'files' | 'waiting' | 'committing';
	/** Bytes received so far of the pass's total, as they arrive: a file
	 *  asked again, or whose content differed, takes its bytes back. */
	done: number;
	total: number;
}

export interface DownloadDeps {
	/** The site's origin, "https://loxodrome.fr". */
	site: string;
	fetch: (url: string, init: RequestInit) => Promise<Response>;
	/** The content the store holds, by SHA-256. */
	stored: () => Promise<Set<string>>;
	put: (sha256: string, bytes: ArrayBuffer, type: string) => Promise<void>;
	commit: (m: DataManifest) => Promise<{ adopted: boolean }>;
	/** The generation the store holds, which the download only moves past. */
	held: () => Promise<DataManifest | null>;
	quotaAllows: (bytes: number) => Promise<boolean>;
	/** A body's SHA-256 in lower-case hex. */
	digest: (bytes: ArrayBuffer) => Promise<string>;
	sleep: (ms: number, signal: AbortSignal) => Promise<void>;
	now: () => number;
}

export interface DownloadResult {
	manifest: DataManifest;
	/** The session held no generation and reads this one at once. */
	adopted: boolean;
}

/** A body's SHA-256, by the platform's digest. */
export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
	const d = await crypto.subtle.digest('SHA-256', bytes);
	return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function abortReason(signal: AbortSignal): Error {
	return signal.reason instanceof Error ? signal.reason : new DOMException('aborted', 'AbortError');
}

function aborted(signal: AbortSignal): void {
	if (signal.aborted) {
		throw abortReason(signal);
	}
}

/** A store call raced against the job's abort, so a store that stops
 *  answering keeps neither the job nor the queue behind it. */
function untilAborted<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
	aborted(signal);
	return new Promise<T>((resolve, reject) => {
		const onAbort = (): void => reject(abortReason(signal));
		signal.addEventListener('abort', onAbort, { once: true });
		p.then(
			(v) => {
				signal.removeEventListener('abort', onAbort);
				resolve(v);
			},
			(e: unknown) => {
				signal.removeEventListener('abort', onAbort);
				reject(e instanceof Error ? e : new Error(String(e)));
			},
		);
	});
}

/** A web page where data was due: a captive portal's or a proxy's. A
 *  document of ours never opens on a tag (data/fetchData.ts). */
function looksLikeHtml(bytes: ArrayBuffer): boolean {
	return /^\uFEFF?\s*</.test(new TextDecoder().decode(bytes.slice(0, 64)));
}

function message(e: unknown): string {
	return e instanceof Error ? e.message : String(e);
}

/** A store refusing for room says so by the exception's name. */
function failureOfStore(e: unknown): DownloadFailure {
	return (e as { name?: unknown } | null)?.name === 'QuotaExceededError' ? 'quota' : 'store';
}

/** A request's answer and, for a success, its whole body: the job's abort
 *  passed on, and a TypeError, which the callers take for the network's
 *  failure, once nothing has arrived, headers or body, for IDLE_MS.
 *  `arrived` hears each chunk's size as it lands. */
async function fetchBody(
	deps: DownloadDeps,
	url: string,
	cache: RequestCache,
	signal: AbortSignal,
	arrived: (bytes: number) => void = () => {},
): Promise<{ res: Response; bytes: ArrayBuffer | null }> {
	aborted(signal);
	const ctrl = new AbortController();
	let fail: (e: unknown) => void = () => {};
	// The race every await runs against, so a fetch or a body that ignores
	// its signal still lets go.
	const failed = new Promise<never>((_, reject) => {
		fail = reject;
	});
	failed.catch(() => {});
	const stop = (e: unknown): void => {
		ctrl.abort(e);
		fail(e);
	};
	const onAbort = (): void => stop(abortReason(signal));
	signal.addEventListener('abort', onAbort, { once: true });
	let timer: ReturnType<typeof setTimeout> | undefined;
	const poke = (): void => {
		clearTimeout(timer);
		// i18n-ignore: wire diagnostic, stays EN (docs/i18n.md rule 7)
		timer = setTimeout(() => stop(new TypeError(`no data for ${IDLE_MS / 1000} s`)), IDLE_MS);
	};
	try {
		poke();
		const res = await Promise.race([deps.fetch(url, { cache, signal: ctrl.signal }), failed]);
		if (!res.ok || !res.body) {
			return { res, bytes: res.ok ? new ArrayBuffer(0) : null };
		}
		poke();
		const reader = res.body.getReader();
		const chunks: Uint8Array[] = [];
		let size = 0;
		for (;;) {
			const { done, value } = await Promise.race([reader.read(), failed]);
			if (done) {
				break;
			}
			poke();
			chunks.push(value);
			size += value.byteLength;
			arrived(value.byteLength);
		}
		const out = new Uint8Array(size);
		let at = 0;
		for (const c of chunks) {
			out.set(c, at);
			at += c.byteLength;
		}
		return { res, bytes: out.buffer };
	} finally {
		clearTimeout(timer);
		signal.removeEventListener('abort', onAbort);
	}
}

// i18n-ignore-start: wire diagnostics, stay EN (docs/i18n.md rule 7)

/** The site's manifest, asked FILE_TRIES times while the network fails. */
async function readManifest(deps: DownloadDeps, signal: AbortSignal): Promise<DataManifest> {
	for (let attempt = 1; ; attempt++) {
		try {
			return await readManifestOnce(deps, signal);
		} catch (e) {
			aborted(signal);
			if (!(e instanceof DataDownloadError) || e.failure !== 'network' || attempt >= FILE_TRIES) {
				throw e;
			}
		}
		await deps.sleep(attempt * 2_000, signal);
	}
}

async function readManifestOnce(deps: DownloadDeps, signal: AbortSignal): Promise<DataManifest> {
	const url = `${deps.site}/data/${MANIFEST_NAME}`;
	let got: { res: Response; bytes: ArrayBuffer | null };
	try {
		got = await fetchBody(deps, url, 'no-cache', signal);
	} catch (e) {
		aborted(signal);
		throw new DataDownloadError('network', `${url}: ${message(e)}`);
	}
	const { res, bytes } = got;
	if (!res.ok || bytes === null) {
		throw new DataDownloadError(res.status >= 500 || res.status === 429 ? 'network' : 'site', `${url}: HTTP ${res.status}`, [], res.status);
	}
	if (looksLikeHtml(bytes)) {
		throw new DataDownloadError('network', `${url}: a web page where the manifest was due`);
	}
	let doc: unknown;
	try {
		doc = JSON.parse(new TextDecoder().decode(bytes));
	} catch (e) {
		throw new DataDownloadError('site', `${url}: ${message(e)}`);
	}
	const m = parseManifest(doc);
	if (m === 'too-new') {
		throw new DataDownloadError('too-new', `${url}: a format this application does not read`);
	}
	if (!m) {
		throw new DataDownloadError('site', `${url}: not a manifest`);
	}
	return m;
}

/** A file's content as the site serves it: its bytes and type, null when
 *  it answered for another file (a 404 included, a deploy the edge has not
 *  reached), a failure worth asking again thrown. `moved` hears the bytes
 *  as they arrive, and an attempt that failed taken back. */
async function readFile(
	deps: DownloadDeps,
	name: string,
	signal: AbortSignal,
	moved: (bytes: number) => void,
): Promise<{ bytes: ArrayBuffer; type: string } | null> {
	const url = `${deps.site}/data/${name}`;
	let last = '';
	let status: number | null = null;
	for (let attempt = 1; attempt <= FILE_TRIES; attempt++) {
		aborted(signal);
		let got = 0;
		const arrived = (n: number): void => {
			got += n;
			moved(n);
		};
		try {
			const { res, bytes } = await fetchBody(deps, url, 'no-store', signal, arrived);
			if (res.status === 404) {
				return null;
			}
			if (res.ok && bytes !== null && !(name.endsWith('.json') && looksLikeHtml(bytes))) {
				const type = res.headers.get('content-type') ?? (name.endsWith('.json') ? 'application/json' : 'text/plain');
				return { bytes, type };
			}
			last = res.ok ? `${url}: a web page where data was due` : `${url}: HTTP ${res.status}`;
			status = res.ok ? null : res.status;
		} catch (e) {
			moved(-got);
			aborted(signal);
			last = `${url}: ${message(e)}`;
			status = null;
			got = 0;
		}
		moved(-got);
		if (attempt < FILE_TRIES) {
			await deps.sleep(attempt * 2_000, signal);
		}
	}
	throw new DataDownloadError('network', last, [], status);
}

// i18n-ignore-end

/** Fetch and keep each wanted file, DOWNLOAD_CONCURRENCY at a time; the
 *  names whose content was not the manifest's. `moved` hears the bytes as
 *  they arrive, a file kept landing on its size, one that differed or
 *  failed taking its bytes back. */
async function fetchAll(
	deps: DownloadDeps,
	wanted: readonly { name: string; sha256: string; size: number }[],
	signal: AbortSignal,
	moved: (bytes: number) => void,
): Promise<string[]> {
	const differing: string[] = [];
	let next = 0;
	// A failure stops every worker after its current file, never one more.
	let stop = false;
	const one = async (w: { name: string; sha256: string; size: number }): Promise<void> => {
		let arrived = 0;
		const count = (n: number): void => {
			arrived += n;
			moved(n);
		};
		try {
			const got = await readFile(deps, w.name, signal, count);
			if (got === null || (await deps.digest(got.bytes)) !== w.sha256) {
				differing.push(w.name);
				moved(-arrived);
				return;
			}
			aborted(signal);
			try {
				await untilAborted(deps.put(w.sha256, got.bytes, got.type), signal);
			} catch (e) {
				aborted(signal);
				// i18n-ignore: wire diagnostic, stays EN (docs/i18n.md rule 7)
				throw new DataDownloadError(failureOfStore(e), `${w.name}: ${message(e)}`);
			}
			moved(w.size - arrived);
		} catch (e) {
			moved(-arrived);
			throw e;
		}
	};
	const worker = async (): Promise<void> => {
		while (!stop && next < wanted.length) {
			try {
				await one(wanted[next++]);
			} catch (e) {
				stop = true;
				throw e;
			}
		}
	};
	const settled = await Promise.allSettled(Array.from({ length: Math.min(DOWNLOAD_CONCURRENCY, wanted.length) }, worker));
	const failed = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected');
	if (failed) {
		throw failed.reason;
	}
	return differing.sort();
}

/** Bring the store to the generation the site serves, null when it holds
 *  that generation whole or one newer (an edge serving an older manifest).
 *  `want` is the build a check offered: a manifest older than it is the
 *  edge still serving the previous deploy, waited out as a file is. */
export async function runDataDownload(
	deps: DownloadDeps,
	signal: AbortSignal,
	onProgress: (p: DownloadProgress) => void,
	want: string | null = null,
): Promise<DownloadResult | null> {
	// When the edge was first found serving an older manifest, or other
	// content for a file of this target.
	let unsettledSince: number | null = null;
	const settle = async (what: string, names: readonly string[], done: number, total: number): Promise<void> => {
		unsettledSince ??= deps.now();
		if (deps.now() - unsettledSince >= UNSETTLED_MS) {
			// i18n-ignore: wire diagnostic, stays EN (docs/i18n.md rule 7)
			throw new DataDownloadError('unsettled', `the site serves ${what}`, names);
		}
		onProgress({ phase: 'waiting', done, total });
		await deps.sleep(SETTLE_WAIT_MS, signal);
	};
	onProgress({ phase: 'manifest', done: 0, total: 0 });
	let target = await readManifest(deps, signal);
	while (want !== null && Date.parse(target.builtAt) < Date.parse(want)) {
		// i18n-ignore: wire diagnostic, stays EN (docs/i18n.md rule 7)
		await settle(`the build of ${target.builtAt}, older than ${want}`, [], 0, 0);
		target = await readManifest(deps, signal);
	}
	const held = await untilAborted(deps.held(), signal);
	if (held && isNewer(target, held)) {
		return null;
	}
	for (;;) {
		const present = await untilAborted(deps.stored(), signal);
		const shas = new Set<string>();
		const wanted: { name: string; sha256: string; size: number }[] = [];
		for (const [name, e] of Object.entries(target.files)) {
			if (!present.has(e.sha256) && !shas.has(e.sha256)) {
				shas.add(e.sha256);
				wanted.push({ name, sha256: e.sha256, size: e.size });
			}
		}
		if (wanted.length === 0 && held?.builtAt === target.builtAt) {
			return null;
		}
		const total = wanted.reduce((n, w) => n + w.size, 0);
		if (total > 0 && !(await untilAborted(deps.quotaAllows(total), signal))) {
			// i18n-ignore: wire diagnostic, stays EN (docs/i18n.md rule 7)
			throw new DataDownloadError('quota', `${total} bytes to keep, more than the device has free`);
		}
		let done = 0;
		let shown = 0;
		onProgress({ phase: 'files', done, total });
		const differing = await fetchAll(deps, wanted, signal, (bytes) => {
			done += bytes;
			// Each whole percent once: a chunk lands every few kilobytes.
			const pct = Math.floor((done * 100) / total);
			if (pct !== shown) {
				shown = pct;
				onProgress({ phase: 'files', done, total });
			}
		});
		if (differing.length === 0) {
			break;
		}
		const again = await readManifest(deps, signal);
		if (isNewer(target, again)) {
			target = again;
			unsettledSince = null;
			continue;
		}
		// i18n-ignore: wire diagnostic, stays EN (docs/i18n.md rule 7)
		await settle(`other content for ${differing.join(', ')}`, differing, done, total);
	}
	onProgress({ phase: 'committing', done: 0, total: 0 });
	aborted(signal);
	try {
		const { adopted } = await deps.commit(target);
		return { manifest: target, adopted };
	} catch (e) {
		// i18n-ignore: wire diagnostic, stays EN (docs/i18n.md rule 7)
		throw new DataDownloadError(failureOfStore(e), `commit: ${message(e)}`);
	}
}
