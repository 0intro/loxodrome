/* The engine's holds on uploads refused for room (state/sync.svelte.ts,
 * docs/accounts-sync.md "When sync runs"). A pass skips a held doc, and the
 * refusal's code stays said while the hold stands. The hold lifts when the
 * doc changes, when the server accepts a deletion, when /account shows the
 * room the upload needs, and when the pilot presses Sync now. The real
 * engine runs over fake-indexeddb and a mocked wire that refuses, as an
 * account over its quota does, every push adding bytes. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { ACCOUNT_KEY, SYNC_REGISTRY_KEY } from '$lib/sync/keys';
import type { PushDoc } from '$lib/sync/model';
import { memoryStorage } from './helpers/storage';

const net = vi.hoisted(() => ({
	full: true,
	/** The doc keys of each push asked for. */
	pushes: [] as string[][],
}));

vi.mock('leaflet', () => ({ default: {} }));
vi.mock('$lib/sync/protocol', async (original) => {
	const real = await original<typeof import('$lib/sync/protocol')>();
	return {
		...real,
		fetchChanges: () => Promise.resolve({ seq: 0, more: false, docs: [] }),
		pushDocs: (_token: string, docs: PushDoc[]) => {
			net.pushes.push(docs.map((d) => `${d.col}/${d.id}`));
			if (net.full && docs.some((d) => !d.deleted)) {
				return Promise.reject(new real.ApiError('quota-exceeded', 413));
			}
			return Promise.resolve(docs.map((_, i) => ({ ok: true, rev: 1, seq: i + 1 })));
		},
		putBlob: () => Promise.resolve(),
	};
});

const plansPushed = (): number => net.pushes.filter((keys) => keys.includes('plans/p1')).length;

async function boot() {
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
			[SYNC_REGISTRY_KEY]: JSON.stringify({
				v: 1,
				deviceId: 'd',
				lastSeq: 0,
				docs: { 'plans/gone': { rev: 1, hash: 'h' } },
				tombstones: [],
			}),
		}),
	);
	const db = await import('$lib/state/flightsDb');
	await db.putStoredPlan({ id: 'p1', yaml: 'name: One\n', savedAtMs: 1 });
	return { s: await import('$lib/state/sync.svelte'), db, reg: await import('$lib/state/syncRegistry') };
}

beforeEach(() => {
	vi.resetModules();
	vi.stubGlobal('indexedDB', new IDBFactory());
	net.full = true;
	net.pushes.length = 0;
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('an upload refused for room', () => {
	it('is held, still said, and tried again once its doc changes', { timeout: 30_000 }, async () => {
		const { s, db } = await boot();
		await s.syncNow();
		expect(plansPushed()).toBe(1);
		expect(s.sync.errorCode).toBe('quota-exceeded');
		await s.syncNow();
		await s.syncNow();
		expect(plansPushed()).toBe(1);
		expect(s.sync.errorCode).toBe('quota-exceeded');
		await db.putStoredPlan({ id: 'p1', yaml: 'name: One, edited\n', savedAtMs: 2 });
		await s.syncNow();
		expect(plansPushed()).toBe(2);
	});

	it('is tried again when /account shows its room, and at Sync now', { timeout: 30_000 }, async () => {
		const { s } = await boot();
		await s.syncNow();
		s.liftHoldsWithin(10);
		await s.syncNow();
		expect(plansPushed()).toBe(1);
		s.liftHoldsWithin(1_000_000);
		await s.syncNow();
		expect(plansPushed()).toBe(2);
		await s.syncNowAsked();
		expect(plansPushed()).toBe(3);
		net.full = false;
		await s.syncNowAsked();
		expect(plansPushed()).toBe(4);
		expect(s.sync.errorCode).toBeNull();
	});

	it('is tried again after the server accepts a deletion', { timeout: 30_000 }, async () => {
		const { s, reg } = await boot();
		await s.syncNow();
		await reg.recordSyncTombstone('plans', 'gone');
		// The deletion goes, the held plan waits this pass out.
		await s.syncNow();
		expect(net.pushes.at(-1)).toEqual(['plans/gone']);
		expect(plansPushed()).toBe(1);
		await s.syncNow();
		expect(plansPushed()).toBe(2);
	});
});
