/* An aerodrome's numbers fill in where a panel reads them the moment the
 * VAC plates land (state/vacPhones.svelte.ts atsPhones reads `loaded`), on
 * the first read and on the retry after a failure. Albi's AFIS line is
 * the plate's alone, the AIP filing it as the operator's. The effects are
 * real here (tests/env/webnode.ts runs them). */

import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Airport } from '$lib/data/airports';
import { failAlways, serve, serveCoverageSite, settle } from './helpers/coverageSite';

let retry: typeof import('$lib/state/dataRetry.svelte') | null = null;

const albi: Airport = {
	ident: 'LFCI', type: 'small_airport', name: 'ALBI LE SEQUESTRE', lat: 43.91, lon: 2.11, elevFt: 564,
	transitionAltFt: null, country: 'FR', city: '', iata: '', runways: [], access: null, military: false,
	joint: false, vfr: true, ifr: true, radios: [], charts: [], pads: [], source: 'fr',
	phones: [{ unit: 'AD', number: '05 63 49 15 25', dial: '+33563491525', label: '' }],
};

beforeEach(() => {
	vi.resetModules();
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
	vi.setSystemTime(new Date('2026-11-30T10:00:00Z'));
	serveCoverageSite();
	serve('/data/fr-vacphones.json', JSON.parse(readFileSync('public/data/fr-vacphones.json', 'utf8')));
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
	retry?.resetDataRetryForTest();
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('an aerodrome\'s numbers in a panel', () => {
	it('take the plate\'s once it lands', async () => {
		const { flushSync } = await import('svelte');
		retry = await import('$lib/state/dataRetry.svelte');
		const s = await import('$lib/state/vacPhones.svelte');
		const host = await import('./helpers/derivedHost.svelte');
		const units = host.mountDerived(() => s.atsPhones(albi).map((p) => p.unit));
		flushSync();
		expect(units.value()).toEqual(['AD']);
		await s.ensureVacPhones('fr');
		await settle();
		flushSync();
		expect(units.value()).toEqual(['AD', 'AFIS']);
		units.stop();
	});

	it('take the plate\'s when its retry lands after a failure', async () => {
		const { flushSync } = await import('svelte');
		retry = await import('$lib/state/dataRetry.svelte');
		const s = await import('$lib/state/vacPhones.svelte');
		const host = await import('./helpers/derivedHost.svelte');
		const recover = failAlways('/data/fr-vacphones.json', 503);
		await expect(s.ensureVacPhones('fr')).rejects.toThrow();
		const units = host.mountDerived(() => s.atsPhones(albi).map((p) => p.unit));
		flushSync();
		expect(units.value()).toEqual(['AD']);
		recover();
		await vi.advanceTimersByTimeAsync(5_000);
		await settle();
		flushSync();
		expect(units.value()).toEqual(['AD', 'AFIS']);
		units.stop();
	});
});
