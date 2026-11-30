/* Two ways another tab holds a pass back, over fake locks and the real
 * engine. A flight recording in ANY tab of the device stands the pass down
 * (docs/accounts-sync.md, "Sync never blocks or delays a flight"): syncNow's
 * gate reads this tab's recording alone, so a second tab passed through
 * another tab's flight, its pulls landing in the recording tab's stores and
 * its uploads competing with the flight's own fetches. And a tab frozen
 * while it held the writer lock keeps it, so a pass waits for the lock a
 * minute at most and ends as a failed one: it waited for as long as the
 * tab stayed frozen, `syncing` set, Sync now off and a sign-out's flush
 * hanging. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { ACCOUNT_KEY, RECORDING_LOCK, SYNC_REGISTRY_KEY, WRITER_LOCK } from '$lib/sync/keys';
import { fakeLocks } from './helpers/locks';
import { memoryStorage } from './helpers/storage';

const net = vi.hoisted(() => ({ changes: 0 }));

vi.mock('leaflet', () => ({ default: {} }));
vi.mock('$lib/sync/protocol', async (original) => ({
	...(await original<typeof import('$lib/sync/protocol')>()),
	fetchChanges: () => {
		net.changes++;
		return Promise.resolve({ seq: 0, more: false, docs: [] });
	},
	pushDocs: () => Promise.resolve([]),
	putBlob: () => Promise.resolve(),
}));

let locks: ReturnType<typeof fakeLocks>;

beforeEach(() => {
	vi.resetModules();
	net.changes = 0;
	locks = fakeLocks();
	vi.stubGlobal('navigator', { locks });
	vi.stubGlobal('indexedDB', new IDBFactory());
	vi.stubGlobal(
		'localStorage',
		memoryStorage({
			[ACCOUNT_KEY]: JSON.stringify({
				v: 1,
				token: 't',
				email: 'pilot@example.org',
				userId: 'u',
				mode: 'personal',
				status: 'active',
				signedInAtMs: Date.now(),
			}),
			[SYNC_REGISTRY_KEY]: JSON.stringify({ v: 1, deviceId: 'd', lastSeq: 0, docs: {}, tombstones: [] }),
		}),
	);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('a pass while a flight records', () => {
	it('stands down while another tab records, and runs once it stops', { timeout: 30_000 }, async () => {
		const s = await import('$lib/state/sync.svelte');
		let stop = (): void => {};
		void locks.request(RECORDING_LOCK, { mode: 'shared' }, () => new Promise<void>((r) => (stop = r)));
		await s.syncNow();
		expect(net.changes).toBe(0);
		stop();
		await vi.waitFor(() => expect(locks.isHeld(RECORDING_LOCK)).toBe(false));
		await s.syncNow();
		expect(net.changes).toBe(1);
	});
});

describe('a pass behind a frozen tab', () => {
	it('waits a minute for the writer lock, then ends as a failed pass', { timeout: 30_000 }, async () => {
		const s = await import('$lib/state/sync.svelte');
		// A tab frozen inside its pass: the writer lock is never released.
		void locks.request(WRITER_LOCK, { mode: 'exclusive' }, () => new Promise<void>(() => {}));
		const timeout = new AbortController();
		const waits: number[] = [];
		vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
			waits.push(ms);
			return timeout.signal;
		});
		const pass = s.syncNow();
		await vi.waitFor(() => expect(waits).toEqual([60_000]));
		expect(s.sync.syncing).toBe(true);
		timeout.abort(new DOMException('waited too long', 'TimeoutError'));
		await pass;
		expect(s.sync.syncing).toBe(false);
		expect(s.sync.errorCode).toBeNull();
		expect(net.changes).toBe(0);
	});
});
