/* A supplement publisher whose file failed draws its zones the moment its
 * retry lands, in any period: state/data.svelte.ts getSupaips reads the
 * dataset's revision, which every reader of the supplements' state calls
 * (supStates, visibleSupaipZones), while a typed period reads no minute
 * tick and the republish leaves supaipLoaded as the first load set it. The
 * effects are real here (tests/env/webnode.ts runs them). */

import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { failAlways, serve, serveCoverageSite, settle } from './helpers/coverageSite';

let retry: typeof import('$lib/state/dataRetry.svelte') | null = null;

beforeEach(() => {
	vi.resetModules();
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
	vi.setSystemTime(new Date('2026-11-27T10:00:00Z'));
	serveCoverageSite();
	serve('/data/es-supaip.json', JSON.parse(readFileSync('public/data/es-supaip.json', 'utf8')));
	vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
	retry?.resetDataRetryForTest();
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe('a supplement publisher read again after a failure', () => {
	it('draws its zones the moment its file lands, over a typed period', async () => {
		const { flushSync } = await import('svelte');
		retry = await import('$lib/state/dataRetry.svelte');
		const data = await import('$lib/state/data.svelte');
		const { filter } = await import('$lib/state/filter.svelte');
		const { supShownZones } = await import('$lib/state/supaip.svelte');
		const host = await import('./helpers/derivedHost.svelte');
		Object.assign(filter.window, { mode: 'custom', fromDate: '2026-11-27', fromTime: '09:00', toDate: '2026-11-27', toTime: '12:00' });
		const recover = failAlways('/data/es-supaip.json', 503);
		await data.ensureSupaip();
		const spanish = host.mountDerived(() => supShownZones().filter((z) => z.sup.region === 'es').length);
		flushSync();
		expect([data.dataState.supaipLoaded, spanish.value()]).toEqual([true, 0]);
		recover();
		await vi.advanceTimersByTimeAsync(5_000);
		await settle();
		flushSync();
		expect(data.dataState.revision.supaip).toBe(2);
		expect(spanish.value()).toBeGreaterThan(0);
		spanish.stop();
	});
});
