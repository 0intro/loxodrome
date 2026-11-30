/* What the account page says the account holds: the registry's documents
 * by collection (state/syncRegistry.ts holdingsOf), the grades named only
 * when the account holds nothing else and an entry a build kept nothing of
 * counting, then the line in both languages, its counts grouped. */

import { describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import { fr } from '$lib/i18n/fr';
import { holdingsOf, type Holdings, type SyncRegistry } from '$lib/state/syncRegistry';

function registry(keys: string[], skipped: string[] = []): SyncRegistry {
	const docs: SyncRegistry['docs'] = {};
	for (const k of keys) {
		docs[k] = { rev: 1, hash: 'h' };
	}
	for (const k of skipped) {
		docs[k] = { rev: 1, hash: 'h', skipped: 'later-build' };
	}
	return { v: 1, deviceId: 'd', lastSeq: 9, docs, tombstones: [] };
}

describe('holdingsOf', () => {
	it('counts each collection, the pilot block as one', () => {
		const reg = registry(['plans/a', 'plans/b', 'outings/1', 'outings/2', 'outings/3', 'aircraft/F-GIEQ', 'pilot/pilot']);
		expect(holdingsOf(reg)).toEqual({ plans: 2, outings: 3, aircraft: 1, pilot: true, grades: false });
	});

	it('counts no grades, and notes that the account holds them', () => {
		expect(holdingsOf(registry(['acstate/tanked-fuel', 'aircraft/F-GIEQ']))).toEqual({ plans: 0, outings: 0, aircraft: 1, pilot: false, grades: true });
	});

	it('counts an entry a build kept nothing of', () => {
		expect(holdingsOf(registry(['plans/a'], ['plans/b', 'outings/7']))).toEqual({ plans: 2, outings: 1, aircraft: 0, pilot: false, grades: false });
	});

	it('reads an empty registry as nothing held', () => {
		expect(holdingsOf(registry([]))).toEqual({ plans: 0, outings: 0, aircraft: 0, pilot: false, grades: false });
	});
});

describe('the holdings line', () => {
	const none: Holdings = { plans: 0, outings: 0, aircraft: 0, pilot: false, grades: false };
	const one: Holdings = { plans: 1, outings: 1, aircraft: 1, pilot: true, grades: true };
	const many: Holdings = { plans: 12, outings: 84, aircraft: 3, pilot: true, grades: true };

	it('says an empty account holds nothing yet', () => {
		expect(en.account.holdings(none)).toBe('Your account holds nothing yet.');
		expect(fr.account.holdings(none)).toBe('Votre compte ne contient encore rien.');
	});

	it('names one of each in the singular', () => {
		expect(en.account.holdings(one)).toBe('Your account holds 1 saved plan, 1 flight, 1 aircraft and your pilot details.');
		expect(fr.account.holdings(one)).toBe('Votre compte contient 1 plan enregistré, 1 vol, 1 avion et vos informations de pilote.');
	});

	it('names many in the plural', () => {
		expect(en.account.holdings(many)).toBe('Your account holds 12 saved plans, 84 flights, 3 aircraft and your pilot details.');
		expect(fr.account.holdings(many)).toBe('Votre compte contient 12 plans enregistrés, 84 vols, 3 avions et vos informations de pilote.');
	});

	it('leaves out what the account lacks', () => {
		const flights: Holdings = { ...none, outings: 2 };
		expect(en.account.holdings(flights)).toBe('Your account holds 2 flights.');
		expect(fr.account.holdings(flights)).toBe('Votre compte contient 2 vols.');
		const pilot: Holdings = { ...none, plans: 3, pilot: true };
		expect(en.account.holdings(pilot)).toBe('Your account holds 3 saved plans and your pilot details.');
		expect(fr.account.holdings(pilot)).toBe('Votre compte contient 3 plans enregistrés et vos informations de pilote.');
	});

	it('names the grades when they are all the account holds', () => {
		const grades: Holdings = { ...none, grades: true };
		expect(en.account.holdings(grades)).toBe('Your account holds your fuel grades.');
		expect(fr.account.holdings(grades)).toBe('Votre compte contient vos grades de carburant.');
	});

	it('groups a count past a thousand, each language its own way', () => {
		const logbook: Holdings = { ...none, outings: 1234 };
		expect(en.account.holdings(logbook)).toBe('Your account holds 1,234 flights.');
		expect(fr.account.holdings(logbook)).toBe('Votre compte contient 1\u202f234 vols.');
	});
});
