/* The radar canary (.github/workflows/radar-canary.yml) judges each
 * product's newest frame by the age at which the app withdraws its echoes:
 * its figures are the registry's, for every product the app reads. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { OPERA_PRODUCTS, OPERA_PRODUCT_INFO } from '$lib/weather/opera';

describe('the radar canary', () => {
	it('judges every product by the registry\'s expiry', () => {
		const yml = readFileSync('.github/workflows/radar-canary.yml', 'utf8');
		const m = /^\s*expiries='([^']*)'$/m.exec(yml);
		expect(m, 'the expiries line').not.toBeNull();
		const canary = Object.fromEntries(m![1].split(' ').map((pair) => pair.split(':') as [string, string]));
		const registry = Object.fromEntries(OPERA_PRODUCTS.map((p) => [p, String(OPERA_PRODUCT_INFO[p].staleness.expired)] as const));
		expect(canary).toEqual(registry);
	});
});
