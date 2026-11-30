/* The delete confirms of a flight, a stored plan and a user aircraft, and
 * the Revert of a user aircraft to its library sheet, which drops the
 * user's own, end on "The deletion reaches your account and your other
 * devices." while the sync registry tracks the document, since the delete
 * records a tombstone the next pass pushes (components/deleteQuestion.ts).
 * Each confirm runs
 * here through its component's own code (tests/helpers/componentCode.ts),
 * signed out and synced, in both languages. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deleteQuestion } from '$lib/components/deleteQuestion';
import { i18n, t } from '$lib/state/i18n.svelte';
import { SYNC_REGISTRY_KEY } from '$lib/sync/keys';
import { componentCode, run } from './helpers/componentCode';

function storage(docs: string[]): Storage {
	const store = new Map<string, string>();
	if (docs.length > 0) {
		const reg = { v: 1, deviceId: 'd', lastSeq: 3, docs: Object.fromEntries(docs.map((k) => [k, { rev: 1, hash: 'h' }])), tombstones: [] };
		store.set(SYNC_REGISTRY_KEY, JSON.stringify(reg));
	}
	return {
		getItem: (k: string) => store.get(k) ?? null,
		setItem: (k: string, v: string) => void store.set(k, v),
		removeItem: (k: string) => void store.delete(k),
	} as unknown as Storage;
}

afterEach(() => {
	vi.unstubAllGlobals();
	i18n.locale = 'en';
});

const root = new URL('..', import.meta.url).pathname;

/** The Revert confirm's message, the second ConfirmDialog of the tab, the
 *  device holding `docs` in its registry. */
function revertAsked(docs: string[]): string {
	vi.stubGlobal('localStorage', storage(docs));
	const tab = readFileSync(join(root, 'src/lib/components/tabs/AircraftTab.svelte'), 'utf-8');
	const m = /\{#if pendingRevert !== null\}[\s\S]*?message=\{([\s\S]*?)\}\s*confirmLabel/.exec(tab);
	expect(m, 'the Revert dialog moved in AircraftTab.svelte').not.toBeNull();
	return run<string>(
		{ deleteQuestion, t, shadow: { identity: { registration: 'F-GIEQ' } }, pendingRevert: 'F-GIEQ' },
		`return ${m?.[1] ?? "''"};`,
	);
}

/** The message each confirm asks, the device holding `docs` in its registry. */
function asked(docs: string[]): { flight: string; plan: string; aircraft: string } {
	vi.stubGlobal('localStorage', storage(docs));
	let flight = '';
	let plan = '';
	run<(m: { id: number }) => void>(
		{
			ask: (message: string) => {
				flight = message;
			},
			deleteQuestion,
			t,
			removeOuting: () => Promise.resolve(),
		},
		`${componentCode('src/lib/components/FlightsModal.svelte').declarations('onDelete')};\nreturn onDelete;`,
	)({ id: 7 });
	run<(id: string) => void>(
		{
			ask: (message: string) => {
				plan = message;
			},
			deleteQuestion,
			t,
			detachFromPlan: () => undefined,
			removeStoredPlan: () => Promise.resolve(),
			ensureLinks: () => undefined,
		},
		`${componentCode('src/lib/components/flights/PlansView.svelte').declarations('onDelete')};\nreturn onDelete;`,
	)('p-1');
	const aircraft = run<string>(
		{ deleteQuestion, t, doomed: { identity: { registration: 'F-GIEQ' } }, pendingDelete: 'F-GIEQ' },
		`return ${componentCode('src/lib/components/tabs/AircraftTab.svelte').attributeOf('ConfirmDialog', 'message')};`,
	);
	return { flight, plan, aircraft };
}

describe('a delete confirm', () => {
	it('asks as before over a document the account does not hold', () => {
		expect(asked([])).toEqual({
			flight: t.flights.deleteConfirm,
			plan: t.flights.plansDeleteConfirm,
			aircraft: t.aircraft.confirmDelete('F-GIEQ'),
		});
	});

	it('says the deletion reaches the account over a document it holds', () => {
		const reach = 'The deletion reaches your account and your other devices.';
		expect(asked(['outings/7', 'plans/p-1', 'aircraft/F-GIEQ'])).toEqual({
			flight: `${t.flights.deleteConfirm} ${reach}`,
			plan: `${t.flights.plansDeleteConfirm} ${reach}`,
			aircraft: `${t.aircraft.confirmDelete('F-GIEQ')} ${reach}`,
		});
	});

	it('reads each document alone', () => {
		const { flight, plan, aircraft } = asked(['plans/p-1']);
		expect(flight).toBe(t.flights.deleteConfirm);
		expect(plan).toMatch(/reaches your account/);
		expect(aircraft).toBe(t.aircraft.confirmDelete('F-GIEQ'));
	});

	it('says it in French', () => {
		i18n.locale = 'fr';
		expect(asked(['aircraft/F-GIEQ']).aircraft).toBe(
			`${t.aircraft.confirmDelete('F-GIEQ')} La suppression vaut aussi pour votre compte et vos autres équipements.`,
		);
	});
});

describe('the Revert of a user aircraft', () => {
	it('promises no synced device anything signed out', () => {
		expect(revertAsked([])).toBe(t.aircraft.confirmRevert('F-GIEQ'));
		expect(t.aircraft.confirmRevert('F-GIEQ')).not.toMatch(/synced/);
	});

	it('says the deletion reaches the account over a sheet it holds, in both languages', () => {
		expect(revertAsked(['aircraft/F-GIEQ'])).toBe(`${t.aircraft.confirmRevert('F-GIEQ')} ${t.common.deleteReachesAccount}`);
		i18n.locale = 'fr';
		expect(revertAsked(['aircraft/F-GIEQ'])).toBe(
			`${t.aircraft.confirmRevert('F-GIEQ')} La suppression vaut aussi pour votre compte et vos autres équipements.`,
		);
		expect(t.aircraft.confirmRevert('F-GIEQ')).not.toMatch(/synchronis/);
	});
});
