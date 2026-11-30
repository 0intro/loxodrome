/* Two tabs of one device (docs/accounts-sync.md, "What syncs"): one storage,
 * one IndexedDB, one registry. The planes, the tanked grades and the pilot
 * block a pass lists come from STORAGE, so a tab whose memory has not taken
 * up another tab's pull pushes nothing over it. Listed from the tab's
 * memory, they made the tabs revert each other on the server, a rev each
 * pass. Memory then follows the write (followStoredAircraft,
 * followStoredPilot), writing nothing itself. A key a wipe or a Reset
 * removed lists the doc absent, and the account's copy comes back. Each
 * tab is a module graph of its own (vi.resetModules), the account the
 * simulation harness's server. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { parseAircraftYaml, stringifyAircraftYaml } from '$lib/aircraft/schema';
import { sha256HexOfText } from '$lib/sync/fingerprint';
import { ACCOUNT_KEY, SYNC_REGISTRY_KEY } from '$lib/sync/keys';
import { acstatePayload, contentHashInput, pilotPayload, wrapInline } from '$lib/sync/model';
import type { PushDoc, SyncCollection } from '$lib/sync/model';
import { fakeLocks } from './helpers/locks';
import { memoryStorage, type MemoryStorage } from './helpers/storage';
import { SimServer } from './helpers/syncSimServer';

const PLANES_KEY = 'loxodrome:aircraft-user';
const GRADES_KEY = 'loxodrome:aircraft-fuel';
const PILOT_KEY = 'loxodrome:pilot';

const net = vi.hoisted(() => ({ server: null as unknown as SimServer }));

vi.mock('leaflet', () => ({ default: {} }));
vi.mock('$lib/sync/protocol', async (original) => ({
	...(await original<typeof import('$lib/sync/protocol')>()),
	fetchChanges: (_token: string, since: number, full = false) =>
		Promise.resolve(net.server.changes(since, full)),
	pushDocs: (_token: string, docs: PushDoc[]) => Promise.resolve(net.server.push(docs)),
	putBlob: () => Promise.resolve(),
}));

/** A user plane under its own registration, as the fleet stores it: read
 *  and written back out once, the text a tab's own listing gives. */
function plane(registration: string, cruiseKt: number): string {
	const a = parseAircraftYaml(readFileSync(join(process.cwd(), 'public/data/aircraft/f-gorq.yaml'), 'utf8'));
	a.identity.registration = registration;
	a.cruise!.speedKt = cruiseKt;
	return stringifyAircraftYaml(parseAircraftYaml(stringifyAircraftYaml(a)));
}

const hashOf = (payload: string): Promise<string> => sha256HexOfText(contentHashInput(payload));

let storage: MemoryStorage;

/** The account holding `docs` at rev 1, the device signed in and in step. */
async function seed(local: Record<string, string>, docs: [SyncCollection, string, string][]): Promise<void> {
	net.server = new SimServer();
	const tracked: Record<string, { rev: number; hash: string }> = {};
	for (const [col, id, payload] of docs) {
		const hash = await hashOf(payload);
		net.server.push([doc(col, id, payload, hash, 0, 'this-device')]);
		tracked[`${col}/${id}`] = { rev: 1, hash };
	}
	storage = memoryStorage({
		...local,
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
			deviceId: 'this-device',
			lastSeq: docs.length,
			docs: tracked,
			tombstones: [],
		}),
	});
	vi.stubGlobal('localStorage', storage);
}

function doc(col: SyncCollection, id: string, payload: string, hash: string, baseRev: number, device: string): PushDoc {
	return {
		col,
		id,
		baseRev,
		deleted: false,
		updatedAt: Date.now(),
		device,
		hash,
		meta: {},
		payload: wrapInline(payload),
	};
}

/** Another device's edit, already on the server. */
async function remoteEdit(col: SyncCollection, id: string, payload: string): Promise<void> {
	const cur = net.server.doc(`${col}/${id}`)!;
	const [res] = net.server.push([doc(col, id, payload, await hashOf(payload), cur.rev, 'phone')]);
	expect(res.ok).toBe(true);
}

/** One tab: its own module graph over the shared storage and database. */
async function tab() {
	vi.resetModules();
	return {
		sync: await import('$lib/state/sync.svelte'),
		aircraft: await import('$lib/state/aircraft.svelte'),
		prep: await import('$lib/state/flightPrep.svelte'),
	};
}

beforeEach(() => {
	vi.stubGlobal('indexedDB', new IDBFactory());
	vi.stubGlobal('navigator', { locks: fakeLocks() });
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('two tabs of one device', () => {
	it('leave a plane another tab pulled as the account holds it', { timeout: 30_000 }, async () => {
		const v1 = plane('F-TEST', 98);
		await seed({ [PLANES_KEY]: JSON.stringify({ v: 1, planes: { 'F-TEST': v1 } }) }, [['aircraft', 'F-TEST', v1]]);
		const b = await tab();
		const a = await tab();
		const v2 = plane('F-TEST', 105);
		await remoteEdit('aircraft', 'F-TEST', v2);

		await a.sync.syncNow();
		expect(a.aircraft.userPlaneYamls()['F-TEST']).toBe(v2);
		// B still holds the old sheet in memory: its pass must not push it.
		expect(b.aircraft.userPlaneYamls()['F-TEST']).toBe(v1);
		await b.sync.syncNow();
		const held = net.server.doc('aircraft/F-TEST')!;
		expect(held.rev).toBe(2);
		expect(held.hash).toBe(await hashOf(v2));

		b.aircraft.followStoredAircraft(PLANES_KEY);
		expect(b.aircraft.userPlaneYamls()['F-TEST']).toBe(v2);
	});

	it('leave the grades another tab pulled, a foreign grade included', { timeout: 30_000 }, async () => {
		const g1 = { 'F-TEST': 'UL91', 'F-OTHER': 'a-later-grade' };
		await seed({ [GRADES_KEY]: JSON.stringify({ v: 1, types: g1 }) }, [['acstate', 'tanked-fuel', acstatePayload(g1)]]);
		const b = await tab();
		const a = await tab();
		const g2 = { 'F-TEST': '100LL', 'F-OTHER': 'a-later-grade' };
		await remoteEdit('acstate', 'tanked-fuel', acstatePayload(g2));

		await a.sync.syncNow();
		await b.sync.syncNow();
		const held = net.server.doc('acstate/tanked-fuel')!;
		expect(held.rev).toBe(2);
		expect(held.hash).toBe(await hashOf(acstatePayload(g2)));

		b.aircraft.followStoredAircraft(GRADES_KEY);
		expect(b.aircraft.tankedFuelSnapshot()).toEqual(g2);
	});

	it('leave the pilot block another tab pulled, with or without its MEP date', { timeout: 30_000 }, async () => {
		for (const mep of [null, '2027-09-30']) {
			const p1 = { name: 'ANN', sepValidUntil: '2027-01-31', medicalValidUntil: '2027-06-30' };
			await seed({ [PILOT_KEY]: JSON.stringify(p1) }, [['pilot', 'pilot', pilotPayload(p1)]]);
			const b = await tab();
			const a = await tab();
			const p2 = { name: 'BOB', sepValidUntil: '2028-01-31', medicalValidUntil: '2028-06-30', mepValidUntil: mep };
			await remoteEdit('pilot', 'pilot', pilotPayload(p2));

			await a.sync.syncNow();
			await b.sync.syncNow();
			const held = net.server.doc('pilot/pilot')!;
			expect(held.rev).toBe(2);
			expect(held.hash).toBe(await hashOf(pilotPayload(p2)));

			b.prep.followStoredPilot(PILOT_KEY);
			expect(b.prep.pilotSnapshot()).toEqual(p2);
		}
	});

	it('take a removed key back from the account and push nothing', { timeout: 30_000 }, async () => {
		const v1 = plane('F-TEST', 98);
		const g1 = { 'F-TEST': 'UL91' };
		const p1 = { name: 'ANN', sepValidUntil: '2027-01-31', medicalValidUntil: '2027-06-30' };
		await seed(
			{
				[PLANES_KEY]: JSON.stringify({ v: 1, planes: { 'F-TEST': v1 } }),
				[GRADES_KEY]: JSON.stringify({ v: 1, types: g1 }),
				[PILOT_KEY]: JSON.stringify(p1),
			},
			[
				['aircraft', 'F-TEST', v1],
				['acstate', 'tanked-fuel', acstatePayload(g1)],
				['pilot', 'pilot', pilotPayload(p1)],
			],
		);
		// A Reset of the aircraft group: the keys go, the registry stays.
		for (const key of [PLANES_KEY, GRADES_KEY, PILOT_KEY]) {
			storage.removeItem(key);
		}
		const a = await tab();
		await a.sync.syncNow();
		for (const key of ['aircraft/F-TEST', 'acstate/tanked-fuel', 'pilot/pilot']) {
			expect(net.server.doc(key)!.rev).toBe(1);
		}
		expect(a.aircraft.userPlaneYamls()['F-TEST']).toBe(v1);
		expect(a.aircraft.tankedFuelSnapshot()).toEqual(g1);
		expect(a.prep.pilotSnapshot()).toEqual({ ...p1, mepValidUntil: null });
		expect(JSON.parse(storage.getItem(PILOT_KEY)!)).toEqual(p1);
	});
});

describe('a tab following storage', () => {
	it('empties a removed map, keeps memory over one that does not read, and writes nothing', async () => {
		const v1 = plane('F-TEST', 98);
		await seed(
			{
				[PLANES_KEY]: JSON.stringify({ v: 1, planes: { 'F-TEST': v1 } }),
				[GRADES_KEY]: JSON.stringify({ v: 1, types: { 'F-TEST': 'UL91', 'F-OTHER': 'a-later-grade' } }),
			},
			[],
		);
		const b = await tab();
		storage.setItem(PLANES_KEY, '{"v": 1, "planes": ');
		storage.setItem(GRADES_KEY, 'not json');
		let before = storage.dump();
		b.aircraft.followStoredAircraft(null);
		expect(storage.dump()).toEqual(before);
		expect(Object.keys(b.aircraft.userPlaneYamls())).toEqual(['F-TEST']);
		expect(b.aircraft.tankedFuelSnapshot()).toEqual({ 'F-TEST': 'UL91', 'F-OTHER': 'a-later-grade' });

		storage.removeItem(PLANES_KEY);
		storage.setItem(GRADES_KEY, JSON.stringify({ v: 1, types: { 'F-TEST': '100LL' } }));
		before = storage.dump();
		b.aircraft.followStoredAircraft(null);
		expect(storage.dump()).toEqual(before);
		expect(b.aircraft.userPlaneYamls()).toEqual({});
		// The foreign grade another tab dropped is dropped here too.
		expect(b.aircraft.tankedFuelSnapshot()).toEqual({ 'F-TEST': '100LL' });
	});

	it('changes no plane that did not change', async () => {
		const v1 = plane('F-TEST', 98);
		const w1 = plane('F-WIDE', 120);
		await seed({ [PLANES_KEY]: JSON.stringify({ v: 1, planes: { 'F-TEST': v1, 'F-WIDE': w1 } }) }, []);
		const b = await tab();
		const kept = b.aircraft.aircraftState.user['F-WIDE'];
		storage.setItem(PLANES_KEY, JSON.stringify({ v: 1, planes: { 'F-TEST': plane('F-TEST', 105), 'F-WIDE': w1 } }));
		b.aircraft.followStoredAircraft(PLANES_KEY);
		expect(b.aircraft.aircraftState.user['F-WIDE']).toBe(kept);
		expect(b.aircraft.aircraftState.user['F-TEST']?.cruise?.speedKt).toBe(105);
	});

	it('does nothing once its page has sealed storage', async () => {
		const v1 = plane('F-TEST', 98);
		await seed({ [PLANES_KEY]: JSON.stringify({ v: 1, planes: { 'F-TEST': v1 } }) }, []);
		const b = await tab();
		const { sealStorage } = await import('$lib/state/persist');
		sealStorage();
		storage.removeItem(PLANES_KEY);
		b.aircraft.followStoredAircraft(null);
		expect(Object.keys(b.aircraft.userPlaneYamls())).toEqual(['F-TEST']);
	});
});
