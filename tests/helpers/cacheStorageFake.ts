/* An in-memory Cache Storage with the semantics the data store relies on,
 * probed in the Android WebView 157 on 2026-11-24: a put is whole, a match
 * answers a fresh response with the status and headers put, keys lists the
 * requests, delete removes one entry. `log` records every write in order,
 * so a spec can check what came before what. `hold()` makes open() wait
 * until the returned release is called, an engine slow to answer.
 * `holdMatch(part)` makes a match of a key holding `part` answer what it
 * found when it was asked, once the returned release is called.
 * `dropMatch(part)` makes the next such match never answer, as an engine
 * that lost the request. `beforeDelete(fn)` runs `fn` as the next delete
 * starts, the delete waiting for what it returns, and `refuseDelete()`
 * makes the next delete reject.
 * `delay(ms)` makes every open() take that long, on the timers in force. */

interface Entry {
	body: ArrayBuffer;
	status: number;
	headers: [string, string][];
}

export interface FakeCaches {
	caches: CacheStorage;
	log: string[];
	entries: (name: string) => Map<string, Entry>;
	hold: () => () => void;
	holdMatch: (part: string) => () => void;
	dropMatch: (part: string) => void;
	beforeDelete: (fn: () => unknown) => void;
	refuseDelete: () => void;
	delay: (ms: number) => void;
}

export function fakeCaches(): FakeCaches {
	const stores = new Map<string, Map<string, Entry>>();
	const log: string[] = [];
	let gate: Promise<void> | null = null;
	let matchGate: { part: string; open: Promise<void> } | null = null;
	let dropped: string | null = null;
	let onDelete: (() => unknown) | null = null;
	let refusing = false;
	let openMs = 0;
	const keyOf = (r: RequestInfo | URL): string => (typeof r === 'string' ? r : r instanceof URL ? r.href : r.url);
	const entries = (name: string): Map<string, Entry> => {
		let m = stores.get(name);
		if (!m) {
			m = new Map();
			stores.set(name, m);
		}
		return m;
	};
	const cache = (map: Map<string, Entry>) =>
		({
			match: async (r: RequestInfo | URL) => {
				const e = map.get(keyOf(r));
				if (dropped !== null && keyOf(r).includes(dropped)) {
					dropped = null;
					return new Promise<never>(() => {});
				}
				if (matchGate && keyOf(r).includes(matchGate.part)) {
					await matchGate.open;
				}
				return e ? new Response(e.body.slice(0), { status: e.status, headers: e.headers }) : undefined;
			},
			put: async (r: RequestInfo | URL, res: Response) => {
				const body = await res.arrayBuffer();
				map.set(keyOf(r), { body, status: res.status, headers: [...res.headers] });
				log.push(`put ${keyOf(r)}`);
			},
			delete: async (r: RequestInfo | URL) => {
				const fn = onDelete;
				onDelete = null;
				await fn?.();
				if (refusing) {
					refusing = false;
					throw new DOMException('refused', 'UnknownError');
				}
				log.push(`delete ${keyOf(r)}`);
				return map.delete(keyOf(r));
			},
			keys: () => Promise.resolve([...map.keys()].map((k) => new Request(k))),
		}) as unknown as Cache;
	const caches = {
		open: async (name: string) => {
			await gate;
			if (openMs > 0) {
				await new Promise((resolve) => setTimeout(resolve, openMs));
			}
			return cache(entries(name));
		},
		has: (name: string) => Promise.resolve(stores.has(name)),
		delete: (name: string) => Promise.resolve(stores.delete(name)),
		keys: () => Promise.resolve([...stores.keys()]),
		match: () => Promise.resolve(undefined),
	} as unknown as CacheStorage;
	const hold = (): (() => void) => {
		let release = (): void => {};
		gate = new Promise<void>((resolve) => (release = resolve));
		return () => {
			gate = null;
			release();
		};
	};
	const holdMatch = (part: string): (() => void) => {
		let release = (): void => {};
		matchGate = { part, open: new Promise<void>((resolve) => (release = resolve)) };
		return () => {
			matchGate = null;
			release();
		};
	};
	const dropMatch = (part: string): void => {
		dropped = part;
	};
	const beforeDelete = (fn: () => unknown): void => {
		onDelete = fn;
	};
	const refuseDelete = (): void => {
		refusing = true;
	};
	const delay = (ms: number): void => {
		openMs = ms;
	};
	return { caches, log, entries, hold, holdMatch, dropMatch, beforeDelete, refuseDelete, delay };
}
