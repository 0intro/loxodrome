/* The sync registry (docs/accounts-sync.md, "The protocol"): the
 * device's sync bookkeeping in `loxodrome:sync`, a LEAF module beside
 * persist.ts so the delete chokepoints across the state tree can record
 * tombstones without an import cycle. localStorage on purpose, the
 * tombstones especially: an IndexedDB eviction must not take the record
 * of a real deletion with it, and an eviction itself records nothing.
 *
 * DELETE versus DEVICE-WIPE is the invariant this module's API shape
 * carries: only user-intent deletions call recordSyncTombstone (a row's
 * Delete, a plan's Delete, dropping a user plane, a supersede). The
 * device-wipe paths (sign-out wipe, the shared boot sweep, Reset) remove
 * local data through the store-level deletes and NEVER this API: wiping
 * a club PC must not delete the account's data on the server.
 *
 * Every mutation runs under the exclusive WRITER Web Lock: localStorage
 * has no transactions and two tabs are ordinary in this PWA, so an
 * unserialized read-modify-write could clobber revs or erase a freshly
 * recorded tombstone, resurrecting a deleted record. Where the Web Locks
 * API is absent (node specs shim it; no supported platform lacks it) the
 * wrapper degrades to an in-module queue, the single-tab truth. */

import { PENDING_DELETES_KEY, WRITER_LOCK, SYNC_REGISTRY_KEY } from '$lib/sync/keys';
import { newUuid } from '$lib/sync/fingerprint';
import { SYNC_COLLECTIONS, type BlobRef, type SyncCollection } from '$lib/sync/model';
import { readJson, removeItem, writeJson } from './persist';

/** One synced doc's bookkeeping: the server rev adopted, the content
 *  hash last synced, the cheap outing fingerprint, the blob refs already
 *  uploaded, and the fetch-retry counter that stops a wrongly-addressed
 *  blob's discard-and-refetch loop. */
export interface RegistryDocEntry {
	rev: number;
	hash: string;
	fp?: string;
	blobs?: BlobRef[];
	/** The wire doc meta for blob-carrying docs (which ref is the points
	 *  and which the pristine source): what the on-demand fetch decodes
	 *  by. */
	meta?: Record<string, unknown>;
	tries?: number;
	/** The build that pulled this doc and could keep nothing of it (a
	 *  later build's content): no local doc stands for it, which reads as
	 *  no eviction until another build pulls it again. */
	skipped?: string;
}

/** A recorded local deletion awaiting its push; dropped once the server
 *  acknowledges it. Carries the server rev the entry held when the
 *  delete happened, since the entry itself is gone by push time (the
 *  tombstone's baseRev). */
export interface RegistryTombstone {
	col: SyncCollection;
	id: string;
	updatedAt: number;
	rev: number;
}

export interface SyncRegistry {
	v: 1;
	deviceId: string;
	lastSeq: number;
	docs: Record<string, RegistryDocEntry>;
	tombstones: RegistryTombstone[];
	/** The doc keys held back from adoption: stamped at a sign-in that
	 *  found pre-existing local data (every one of them in shared mode,
	 *  the not-yet-confirmed set in personal), cleared by the merge
	 *  confirm's "add". A doc key in here never pushes
	 *  (docs/accounts-sync.md, the provenance rule). */
	preexisting?: string[];
	/** The pre-existing stamp above is OWED: a sign-in could not take it
	 *  (a blocked store), or took the device over from another pilot's
	 *  session into a personal one, or could not read the stores to stamp a
	 *  shared one there, and reloads first so that it is taken from a clean
	 *  document rather than from the previous pilot's memory. Persisted,
	 *  unlike a module flag, because a reload must not forget it: the next
	 *  pass stamps before anything else, and none pushes until it has. */
	stampPending?: boolean;
	/** Doc keys a per-item Store let go while that stamp was still owed,
	 *  when nothing was held back yet to let go: the stamp, landing later,
	 *  holds none of them back and drops the list (state/sync.svelte.ts
	 *  settleStamp). A Store is the pilot's word for that one document
	 *  (docs/accounts-sync.md, "Work done at the club PC still syncs"), and
	 *  a stamp that came late must not take it back. */
	released?: string[];
}

/** The registry's per-doc key. */
export function docKey(col: SyncCollection, id: string): string {
	return `${col}/${id}`;
}

/** What the account holds as this device knows it, by collection: the
 *  registry's entries, a deletion counted out as it is made, before the
 *  next pass pushes it. The grades (acstate) ride their aircraft and are
 *  named only when the account holds nothing else. An entry a build kept
 *  nothing of (`skipped`) counts: the account holds it. */
export interface Holdings {
	plans: number;
	outings: number;
	aircraft: number;
	pilot: boolean;
	grades: boolean;
}

export function holdingsOf(reg: SyncRegistry): Holdings {
	const out: Holdings = { plans: 0, outings: 0, aircraft: 0, pilot: false, grades: false };
	for (const key of Object.keys(reg.docs)) {
		const col = key.slice(0, key.indexOf('/'));
		if (col === 'plans') {
			out.plans++;
		} else if (col === 'outings') {
			out.outings++;
		} else if (col === 'aircraft') {
			out.aircraft++;
		} else if (col === 'pilot') {
			out.pilot = true;
		} else if (col === 'acstate') {
			out.grades = true;
		}
	}
	return out;
}

function freshRegistry(): SyncRegistry {
	return { v: 1, deviceId: '', lastSeq: 0, docs: {}, tombstones: [] };
}

/** The registry as stored, validated field-by-field; a missing or
 *  malformed doc reads as fresh (convergence is by content, so a lost
 *  registry heals through the reconcile, never through guesswork). */
export function readSyncRegistry(): SyncRegistry {
	const stored = readJson<Partial<SyncRegistry>>(SYNC_REGISTRY_KEY);
	if (!stored || stored.v !== 1) {
		return freshRegistry();
	}
	const out = freshRegistry();
	if (typeof stored.deviceId === 'string') {
		out.deviceId = stored.deviceId;
	}
	if (typeof stored.lastSeq === 'number' && Number.isFinite(stored.lastSeq)) {
		out.lastSeq = stored.lastSeq;
	}
	if (stored.docs && typeof stored.docs === 'object') {
		for (const [key, e] of Object.entries(stored.docs)) {
			if (
				e &&
				typeof e === 'object' &&
				typeof e.rev === 'number' &&
				typeof e.hash === 'string'
			) {
				out.docs[key] = e;
			}
		}
	}
	if (Array.isArray(stored.tombstones)) {
		for (const t of stored.tombstones) {
			if (
				t &&
				(SYNC_COLLECTIONS as readonly string[]).includes(t.col) &&
				typeof t.id === 'string'
			) {
				out.tombstones.push({
					col: t.col,
					id: t.id,
					updatedAt: typeof t.updatedAt === 'number' ? t.updatedAt : 0,
					rev: typeof t.rev === 'number' ? t.rev : 0,
				});
			}
		}
	}
	if (Array.isArray(stored.preexisting)) {
		out.preexisting = stored.preexisting.filter((k) => typeof k === 'string');
	}
	if (stored.stampPending === true) {
		out.stampPending = true;
	}
	if (Array.isArray(stored.released)) {
		const released = stored.released.filter((k) => typeof k === 'string');
		if (released.length > 0) {
			out.released = released;
		}
	}
	return out;
}

/** Write the registry back. CALLER MUST HOLD the writer lock (or be a
 *  spec): the engine's sync pass takes withSyncWriter ONCE and uses
 *  read + write directly inside it, since the exclusive lock is not
 *  reentrant and a nested request would deadlock. Everything outside a
 *  held pass goes through mutateSyncRegistry instead. */
export function writeSyncRegistry(reg: SyncRegistry): void {
	writeJson(SYNC_REGISTRY_KEY, reg);
}

// Serialize registry mutations when the Web Locks API is missing (node
// specs, nothing shipped): a promise chain is the single-tab degradation.
let fallbackTail: Promise<unknown> = Promise.resolve();

/** Run `fn` holding the exclusive writer lock. Every sync pass and every
 *  registry mutation goes through here. `waitMs` bounds the wait for the
 *  lock: a frozen tab keeps the lock it held, and a pass behind it would
 *  wait for as long as the tab stays frozen. The wait then rejects with
 *  the signal's TimeoutError, and `fn` never runs. A wipe or a registry
 *  write waits as long as it takes. */
export async function withSyncWriter<T>(
	fn: () => T | Promise<T>,
	opts: { waitMs?: number } = {},
): Promise<T> {
	const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
	if (!locks) {
		const run = fallbackTail.then(fn, fn);
		fallbackTail = run.catch(() => {
			/* the queue survives a failed task */
		});
		return run;
	}
	const signal = opts.waitMs !== undefined ? AbortSignal.timeout(opts.waitMs) : undefined;
	return locks.request(WRITER_LOCK, { mode: 'exclusive', ...(signal ? { signal } : {}) }, async () => fn());
}

/** Mutate the registry atomically under the writer lock. Never call
 *  from code already inside withSyncWriter (see writeSyncRegistry). */
export async function mutateSyncRegistry(fn: (reg: SyncRegistry) => void): Promise<void> {
	await withSyncWriter(() => {
		const reg = readSyncRegistry();
		fn(reg);
		writeSyncRegistry(reg);
	});
}

/** Let one held-back doc go, so that the next pass pushes it: on a SHARED
 *  computer, Store is how a plan its sign-in found becomes the signed-in
 *  pilot's (state/activePlan.svelte.ts; docs/accounts-sync.md, "Work done
 *  at the club PC still syncs"). While the stamp is still OWED nothing is
 *  held back yet, so the release is noted for the stamp to honour when it
 *  lands (`released`) rather than lost to it. A no-op, and no lock taken,
 *  unless the key is held back or the stamp owed. */
export async function releaseHeldBack(key: string): Promise<void> {
	const now = readSyncRegistry();
	if (!(now.preexisting ?? []).includes(key) && now.stampPending !== true) {
		return;
	}
	await mutateSyncRegistry((reg) => {
		const held = (reg.preexisting ?? []).filter((k) => k !== key);
		if (held.length > 0) {
			reg.preexisting = held;
		} else {
			delete reg.preexisting;
		}
		if (reg.stampPending === true && !(reg.released ?? []).includes(key)) {
			reg.released = [...(reg.released ?? []), key];
		}
	});
}

/** The device id, minted lazily on first need (a device that never signs
 *  in never stores one). */
export async function ensureDeviceId(): Promise<string> {
	let id = readSyncRegistry().deviceId;
	if (id !== '') {
		return id;
	}
	await mutateSyncRegistry((reg) => {
		if (reg.deviceId === '') {
			reg.deviceId = newUuid();
		}
		id = reg.deviceId;
	});
	return id;
}

/** A deletion noted ahead of the writer lock (PENDING_DELETES_KEY). */
export interface PendingDelete {
	col: SyncCollection;
	id: string;
	at: number;
}

function readPendingDeletes(): PendingDelete[] {
	const stored = readJson<unknown>(PENDING_DELETES_KEY);
	if (!Array.isArray(stored)) {
		return [];
	}
	return stored.filter(
		(d): d is PendingDelete =>
			d !== null &&
			typeof d === 'object' &&
			(SYNC_COLLECTIONS as readonly string[]).includes((d as PendingDelete).col) &&
			typeof (d as PendingDelete).id === 'string' &&
			typeof (d as PendingDelete).at === 'number',
	);
}

/** Turn a tracked doc's entry into a tombstone at its rev. */
function tombstoneEntry(reg: SyncRegistry, col: SyncCollection, id: string, at: number): void {
	const key = docKey(col, id);
	const entry = reg.docs[key];
	if (!entry) {
		return;
	}
	delete reg.docs[key];
	if (!reg.tombstones.some((t) => t.col === col && t.id === id)) {
		reg.tombstones.push({ col, id, updatedAt: at, rev: entry.rev });
	}
}

/** Fold the deletions noted ahead of the lock into `reg`, each doc it
 *  still tracks becoming a tombstone. CALLER MUST HOLD the writer lock,
 *  and drops the notes it answers (dropPendingDeletes) once `reg` is
 *  written. */
export function foldPendingDeletes(reg: SyncRegistry): PendingDelete[] {
	const pending = readPendingDeletes();
	for (const d of pending) {
		tombstoneEntry(reg, d.col, d.id, d.at);
	}
	return pending;
}

/** Drop the notes a fold took; a note made since stays for the next. */
export function dropPendingDeletes(folded: readonly PendingDelete[]): void {
	if (folded.length === 0) {
		return;
	}
	const left = readPendingDeletes().filter(
		(d) => !folded.some((f) => f.col === d.col && f.id === d.id && f.at === d.at),
	);
	if (left.length > 0) {
		writeJson(PENDING_DELETES_KEY, left);
	} else {
		removeItem(PENDING_DELETES_KEY);
	}
}

/** Record a USER-INTENT deletion of a synced doc. A doc with no registry
 *  entry is not the account's (never adopted, or the device is signed
 *  out): deleting it is purely local and records nothing, which is what
 *  keeps this call free to sit on every delete chokepoint today, ahead
 *  of the engine existing. Fire-and-forget from synchronous callers;
 *  the writer lock orders concurrent records. A tracked doc's deletion is
 *  noted at once, ahead of the lock: a pass holds the lock across its
 *  uploads, and a page closed meanwhile would leave the registry tracking
 *  the doc, which the next pass reads as evicted and pulls back. */
export async function recordSyncTombstone(col: SyncCollection, id: string): Promise<void> {
	const at = Date.now();
	if (readSyncRegistry().docs[docKey(col, id)] !== undefined) {
		writeJson(PENDING_DELETES_KEY, [...readPendingDeletes(), { col, id, at }]);
	}
	let folded: PendingDelete[] = [];
	await mutateSyncRegistry((reg) => {
		folded = foldPendingDeletes(reg);
		tombstoneEntry(reg, col, id, at);
	});
	dropPendingDeletes(folded);
}
