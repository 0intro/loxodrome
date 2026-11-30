/* Pins the pilot-block extraction (docs/accounts-sync.md): the identity
 * fields live under their own `loxodrome:pilot` key (the sync layer's
 * `pilot` doc), the legacy in-blob copy migrates once at module init,
 * the stored key wins over a stale legacy copy, and the flight-prep blob
 * sheds the block at its next persist so the two stores can never
 * disagree. The module is re-imported per case (the flightsDb.spec
 * idiom), since the migration runs at evaluation. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const PILOT_KEY = 'loxodrome:pilot';
const PREP_KEY = 'loxodrome:flight-prep';

function workingStorage(): Storage {
	const store = new Map<string, string>();
	return {
		getItem: (k: string) => store.get(k) ?? null,
		setItem: (k: string, v: string) => void store.set(k, v),
		removeItem: (k: string) => void store.delete(k),
	} as unknown as Storage;
}

async function importPrep() {
	return import('$lib/state/flightPrep.svelte');
}

beforeEach(() => {
	vi.resetModules();
	vi.stubGlobal('localStorage', workingStorage());
});

afterEach(() => {
	vi.unstubAllGlobals();
});

function legacyBlob(pilot: { name: string; sepValidUntil: string | null; medicalValidUntil: string | null }) {
	return JSON.stringify({
		v: 1,
		fuel: { trips: [] },
		mb: { loads: {}, fuelMode: 'full', customLitres: null },
		perf: { byIcao: {}, manualIcaos: [] },
		dossier: {
			flightDate: null,
			departureTime: null,
			stopsMin: [],
			pilot,
			potentialMin: null,
			qnhHpa: null,
			checks: {},
		},
	});
}

describe('the pilot store', () => {
	it('migrates a legacy in-blob pilot to its own key, once', async () => {
		localStorage.setItem(
			PREP_KEY,
			legacyBlob({ name: 'A. Pilot', sepValidUntil: '2027-03-01', medicalValidUntil: null }),
		);
		const { flightPrep } = await importPrep();
		expect(flightPrep.dossier.pilot.name).toBe('A. Pilot');
		expect(JSON.parse(localStorage.getItem(PILOT_KEY)!)).toEqual({
			name: 'A. Pilot',
			sepValidUntil: '2027-03-01',
			medicalValidUntil: null,
		});
	});

	it('does not mint the key for an all-default pilot', async () => {
		await importPrep();
		expect(localStorage.getItem(PILOT_KEY)).toBeNull();
	});

	it('prefers the stored key over a stale legacy copy', async () => {
		localStorage.setItem(
			PREP_KEY,
			legacyBlob({ name: 'Old Name', sepValidUntil: null, medicalValidUntil: null }),
		);
		localStorage.setItem(
			PILOT_KEY,
			JSON.stringify({ name: 'New Name', sepValidUntil: null, medicalValidUntil: '2028-01-01' }),
		);
		const { flightPrep } = await importPrep();
		expect(flightPrep.dossier.pilot.name).toBe('New Name');
		expect(flightPrep.dossier.pilot.medicalValidUntil).toBe('2028-01-01');
	});

	it('writes pilot edits to the key and sheds the block from the blob', async () => {
		const { setDossierPilot, setTripFuel } = await importPrep();
		setDossierPilot({ name: 'B. Pilot' });
		const pilot = JSON.parse(localStorage.getItem(PILOT_KEY)!) as { name: string };
		expect(pilot.name).toBe('B. Pilot');
		// Any other prep write re-persists the blob WITHOUT a pilot block.
		setTripFuel(0, { taxiMin: 5 });
		const blob = JSON.parse(localStorage.getItem(PREP_KEY)!) as {
			dossier?: { pilot?: unknown };
		};
		expect(blob.dossier?.pilot).toBeUndefined();
	});

	it('edits the block as stored, not this tab\'s older copy of it', async () => {
		localStorage.setItem(PILOT_KEY, JSON.stringify({ name: 'CLUB PC', sepValidUntil: '2027-05-31', medicalValidUntil: null }));
		const { flightPrep, setDossierPilot } = await importPrep();
		expect(flightPrep.dossier.pilot.name).toBe('CLUB PC');
		// Another tab's shared sign-in sets that block aside meanwhile.
		localStorage.setItem(PILOT_KEY, JSON.stringify({ name: '', sepValidUntil: null, medicalValidUntil: null }));
		setDossierPilot({ name: 'BOB BAKER' });
		// The other pilot's SEP date does not come back with the edit.
		expect(JSON.parse(localStorage.getItem(PILOT_KEY)!)).toEqual({
			name: 'BOB BAKER',
			sepValidUntil: null,
			medicalValidUntil: null,
		});
		expect(flightPrep.dossier.pilot.sepValidUntil).toBeNull();
	});

	it('lets no file state the pilot block on a shared computer', async () => {
		const mine = JSON.stringify({ name: 'BOB BAKER', sepValidUntil: null, medicalValidUntil: '2027-01-31' });
		localStorage.setItem(PILOT_KEY, mine);
		localStorage.setItem('loxodrome:shared-session', '1');
		const { applyLoadedFlightPrep, flightPrep } = await importPrep();
		// A plan another pilot stored on the club PC, their details in it.
		applyLoadedFlightPrep(
			{
				dossier: {
					pilotName: 'ALICE ANDERSON',
					sepValidUntil: '2026-12-31',
					mepValidUntil: '2027-02-28',
					medicalValidUntil: '2028-03-31',
				},
			},
			[],
		);
		expect(localStorage.getItem(PILOT_KEY)).toBe(mine);
		expect(flightPrep.dossier.pilot).toEqual({ ...(JSON.parse(mine) as object), mepValidUntil: null });
		// Off a shared computer, a file still states what it carries.
		localStorage.removeItem('loxodrome:shared-session');
		applyLoadedFlightPrep({ dossier: { pilotName: 'ALICE ANDERSON', mepValidUntil: '2027-02-28' } }, []);
		expect(flightPrep.dossier.pilot.name).toBe('ALICE ANDERSON');
		expect(flightPrep.dossier.pilot.mepValidUntil).toBe('2027-02-28');
		expect((JSON.parse(localStorage.getItem(PILOT_KEY)!) as { name: string }).name).toBe('ALICE ANDERSON');
	});

	it('stores the MEP date only when set, a pilot without one byte for byte as before', async () => {
		const { setDossierPilot } = await importPrep();
		setDossierPilot({ name: 'B. Pilot' });
		expect(localStorage.getItem(PILOT_KEY)).toBe('{"name":"B. Pilot","sepValidUntil":null,"medicalValidUntil":null}');
		setDossierPilot({ mepValidUntil: '2027-04-30' });
		expect(JSON.parse(localStorage.getItem(PILOT_KEY)!)).toEqual({
			name: 'B. Pilot',
			sepValidUntil: null,
			medicalValidUntil: null,
			mepValidUntil: '2027-04-30',
		});
		// Read back at the next boot.
		vi.resetModules();
		const again = await importPrep();
		expect(again.flightPrep.dossier.pilot.mepValidUntil).toBe('2027-04-30');
		// Cleared, the blank block is the one sync/found.ts writes.
		again.clearPilot();
		expect(again.flightPrep.dossier.pilot.mepValidUntil).toBeNull();
		expect(localStorage.getItem(PILOT_KEY)).toBe('{"name":"","sepValidUntil":null,"medicalValidUntil":null}');
	});

	it('sheds the legacy block in the migration\'s own step, so a wipe stays wiped', async () => {
		localStorage.setItem(
			PREP_KEY,
			legacyBlob({ name: 'A. Pilot', sepValidUntil: '2027-03-01', medicalValidUntil: null }),
		);
		await importPrep();
		const blob = JSON.parse(localStorage.getItem(PREP_KEY)!) as { dossier?: { pilot?: unknown } };
		expect(blob.dossier?.pilot).toBeUndefined();
		// A wipe removes the pilot key and keeps the flight-prep blob.
		localStorage.removeItem(PILOT_KEY);
		vi.resetModules();
		const again = await importPrep();
		expect(again.flightPrep.dossier.pilot.name).toBe('');
		expect(localStorage.getItem(PILOT_KEY)).toBeNull();
	});

	it('follows another tab\'s write of the block, writing nothing itself', async () => {
		const mine = JSON.stringify({ name: 'ANN', sepValidUntil: '2027-01-31', medicalValidUntil: null });
		localStorage.setItem(PILOT_KEY, mine);
		const { flightPrep, followStoredPilot } = await importPrep();
		const theirs = JSON.stringify({ name: 'BOB', sepValidUntil: null, medicalValidUntil: '2028-01-31', mepValidUntil: '2027-04-30' });
		localStorage.setItem(PILOT_KEY, theirs);
		followStoredPilot(PILOT_KEY);
		expect(flightPrep.dossier.pilot).toEqual(JSON.parse(theirs));
		expect(localStorage.getItem(PILOT_KEY)).toBe(theirs);
		// A value that does not read leaves memory as it is.
		localStorage.setItem(PILOT_KEY, '{"name": ');
		followStoredPilot(PILOT_KEY);
		expect(flightPrep.dossier.pilot.name).toBe('BOB');
		expect(localStorage.getItem(PILOT_KEY)).toBe('{"name": ');
		// A removed key reads blank, never a legacy copy left in the blob.
		localStorage.removeItem(PILOT_KEY);
		localStorage.setItem(
			PREP_KEY,
			legacyBlob({ name: 'Old Name', sepValidUntil: null, medicalValidUntil: null }),
		);
		followStoredPilot(null);
		expect(flightPrep.dossier.pilot.name).toBe('');
		expect(localStorage.getItem(PILOT_KEY)).toBeNull();
		// Another key changes nothing.
		localStorage.setItem(PILOT_KEY, theirs);
		followStoredPilot('loxodrome:routes');
		expect(flightPrep.dossier.pilot.name).toBe('');
	});

	it('saves the stored pilot on a shared computer, not a tab\'s older copy', async () => {
		localStorage.setItem(
			PILOT_KEY,
			JSON.stringify({ name: 'OWNER', sepValidUntil: '2027-05-31', medicalValidUntil: null }),
		);
		const { buildFlightPrepForSave } = await importPrep();
		// Another tab's shared sign-in sets the owner's block aside.
		localStorage.setItem(PILOT_KEY, JSON.stringify({ name: '', sepValidUntil: null, medicalValidUntil: null }));
		localStorage.setItem('loxodrome:shared-session', '1');
		expect(buildFlightPrepForSave(1, [], [])?.dossier?.pilotName).toBeUndefined();
		// Off a shared computer the tab's block is saved as it stands.
		localStorage.removeItem('loxodrome:shared-session');
		expect(buildFlightPrepForSave(1, [], [])?.dossier?.pilotName).toBe('OWNER');
	});
});
