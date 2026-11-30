/* The datasets the Android application holds (docs/data-updates.md, "The
 * store"): one generation in Cache Storage, the API the web's service worker
 * keeps /data/ in. Probed in the shell's WebView 157 on the Redmi on
 * 2026-11-24: put, match with the type put, keys and delete all answer. Its
 * entries are each file's content under its SHA-256 and the manifest of the
 * generation in force at the next boot. A put is atomic, so a download a kill
 * cuts short leaves whole entries, which the next one reuses.
 *
 * A session reads the generation it booted on (sessionPin): a commit takes
 * effect at the next boot, Reload or rebuilt page, so one session never
 * reads two. A session that booted with none adopts the first commit, so the
 * first download needs no reload. Only a commit deletes an entry, and only
 * one that neither the committed generation nor the session's names. */

import { parseManifest, type DataManifest } from '$lib/data/dataManifest';

const CACHE = 'loxodrome-data';
/** The entries' keys: URLs the store alone names, under the shell's origin. */
const BASE = 'https://localhost/__data/';
const MANIFEST_KEY = `${BASE}manifest`;
const BLOB = `${BASE}blob/`;

/** How long a read waits for the store to say what it holds. */
export const PIN_WAIT_MS = 5_000;

/** What a session reads: a generation, none yet, one of a format newer
 *  than this application reads (a build older than the one that stored
 *  it), or no store at all. */
export type Pin =
	| { state: 'ready'; manifest: DataManifest }
	| { state: 'none' }
	| { state: 'too-old' }
	| { state: 'unavailable' };

/** Why a read finds no generation, as its rejection words it: a wire
 *  diagnostic (docs/i18n.md rule 7). */
// i18n-ignore-start: wire diagnostics, stay EN (docs/i18n.md rule 7)
const NO_DATA: Readonly<Record<Exclude<Pin['state'], 'ready'>, string>> = {
	none: 'no aeronautical data on this device',
	'too-old': 'the stored data is of a format this application does not read',
	unavailable: 'this device keeps no aeronautical data',
};
const MISSING = 'its stored copy is missing';
const UNANSWERED = 'the data store did not answer';
// i18n-ignore-end

async function openCache(): Promise<Cache | null> {
	return typeof caches === 'undefined' ? null : caches.open(CACHE);
}

/** What the store holds now, read off its manifest entry. A manifest that
 *  is absent or does not parse holds none. */
export async function readPin(): Promise<Pin> {
	let cache: Cache | null;
	try {
		cache = await openCache();
	} catch {
		return { state: 'unavailable' };
	}
	if (!cache) {
		return { state: 'unavailable' };
	}
	let doc: unknown;
	try {
		const res = await cache.match(MANIFEST_KEY);
		doc = res ? ((await res.json()) as unknown) : null;
	} catch {
		doc = null;
	}
	const m = doc === null ? null : parseManifest(doc);
	if (m === 'too-new') {
		return { state: 'too-old' };
	}
	return m ? { state: 'ready', manifest: m } : { state: 'none' };
}

let session: Pin | null = null;
/** The session's read of the store while it is out, and when it was
 *  asked: a later read waits on it, and asks anew once it has been out a
 *  whole PIN_WAIT_MS. */
let reading: Promise<Pin> | null = null;
let readingAt = 0;
let settle: (p: Pin) => void = () => {};
/** The session's generation once a read answered or a commit adopted one,
 *  whichever came first. */
const settled = new Promise<Pin>((resolve) => (settle = resolve));

/** Settle the session on what a read found, unless a read or a commit
 *  already settled it. */
function take(p: Pin): Pin {
	if (session === null) {
		session = p;
		settle(p);
	}
	return session;
}

/** The generation this session reads, read once. A store that does not
 *  answer within `waitMs` fails the read waiting on it, as one worth
 *  asking again. The next read waits on the same answer, and asks the
 *  store again once that one has been out PIN_WAIT_MS: an engine can drop
 *  a request. The first answer settles the session, and a generation a
 *  commit adopted meanwhile wins over every answer. An infinite wait
 *  waits for that, however late. */
export function sessionPin(waitMs = PIN_WAIT_MS): Promise<Pin> {
	if (session) {
		return Promise.resolve(session);
	}
	if (reading === null || Date.now() - readingAt >= PIN_WAIT_MS) {
		reading = readPin().then(take);
		readingAt = Date.now();
	}
	if (!Number.isFinite(waitMs)) {
		return settled;
	}
	return new Promise<Pin>((resolve, reject) => {
		const timer = setTimeout(() => reject(new TypeError(UNANSWERED)), waitMs);
		void settled.then((p) => {
			clearTimeout(timer);
			resolve(p);
		});
	});
}

/** The session's generation once read, null before. */
export function pinned(): Pin | null {
	return session;
}

/** The content a read of this session found missing, for the next check
 *  to count as an update to fetch. */
const missing = new Set<string>();

export function missingContent(): ReadonlySet<string> {
	return missing;
}

/** The name under /data/ a read asks for, null for a URL outside it. */
function nameOf(url: string): string | null {
	const path = url.split(/[?#]/, 1)[0];
	const at = path.indexOf('/data/');
	return at < 0 ? null : decodeURIComponent(path.slice(at + '/data/'.length));
}

/** A /data/ read answered from the session's generation (data/dataSource.ts):
 *  a listed file's content, a 404 for any other name (a retired pre-release
 *  pair reads as absent), and with no generation a rejection, which a read
 *  takes for a failure worth asking again. A 404 there would be kept as no
 *  such file by the optional sidecars and stored as empty rows by the
 *  fail-soft loaders. */
export async function readStored(url: string): Promise<Response> {
	const pin = await sessionPin();
	if (pin.state !== 'ready') {
		throw new TypeError(NO_DATA[pin.state]);
	}
	const name = nameOf(url);
	const entry = name === null ? undefined : pin.manifest.files[name];
	if (!entry) {
		return new Response(null, { status: 404 });
	}
	const cache = await openCache();
	const res = cache ? await cache.match(BLOB + entry.sha256) : undefined;
	if (!res) {
		missing.add(entry.sha256);
		throw new TypeError(MISSING);
	}
	return res;
}

/** The content the store holds, by SHA-256. */
export async function storedContent(): Promise<Set<string>> {
	const cache = await openCache();
	if (!cache) {
		return new Set();
	}
	const keys = await cache.keys();
	return new Set(keys.map((r) => r.url).filter((u) => u.startsWith(BLOB)).map((u) => u.slice(BLOB.length)));
}

/** Keep one file's content under its SHA-256, which the caller checked. */
export async function putContent(sha256: string, bytes: ArrayBuffer, type: string): Promise<void> {
	const cache = await openCache();
	if (!cache) {
		throw new TypeError(NO_DATA.unavailable);
	}
	await cache.put(BLOB + sha256, new Response(bytes, { headers: { 'content-type': type } }));
}

/** The generation the next boot reads, read fresh: newer than the
 *  session's once a commit has landed. */
export async function committedGeneration(): Promise<DataManifest | null> {
	const p = await readPin();
	return p.state === 'ready' ? p.manifest : null;
}

/** Make `m` the generation the next boot reads: every file's content
 *  present, then its manifest, then the content neither it nor the
 *  session's generation names deleted. A session that held none reads it
 *  at once (`adopted`), which the caller answers with retryDataNow.
 *  Rejects, the store as it was, while a file's content is missing. The
 *  sweep only costs room: content it could not delete stays for the next
 *  commit to sweep. */
export async function commitGeneration(m: DataManifest): Promise<{ adopted: boolean }> {
	const cache = await openCache();
	if (!cache) {
		throw new TypeError(NO_DATA.unavailable);
	}
	const present = await storedContent();
	const lacking = Object.keys(m.files).filter((n) => !present.has(m.files[n].sha256));
	if (lacking.length > 0) {
		// i18n-ignore: wire diagnostic, stays EN (docs/i18n.md rule 7)
		throw new TypeError(`the store lacks ${lacking.length} of the generation's files (${lacking.slice(0, 3).join(', ')})`);
	}
	await cache.put(MANIFEST_KEY, new Response(JSON.stringify(m), { headers: { 'content-type': 'application/json' } }));
	// Adopted before the sweep, with no await between: a first read
	// landing during it finds the session taken, and the sweep spares the
	// generation the session reads.
	const adopted = session?.state !== 'ready';
	if (adopted) {
		session = { state: 'ready', manifest: m };
		settle(session);
	}
	const keep = new Set(Object.values(m.files).map((e) => e.sha256));
	if (session?.state === 'ready') {
		for (const e of Object.values(session.manifest.files)) {
			keep.add(e.sha256);
		}
	}
	for (const sha of present) {
		if (!keep.has(sha)) {
			await cache.delete(BLOB + sha).catch(() => false);
		}
	}
	for (const sha of keep) {
		missing.delete(sha);
	}
	return { adopted };
}
