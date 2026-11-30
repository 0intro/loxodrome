/* A row keeps each date and chart scale on one line
 * (components/offline/keepWhole.ts), its text exactly as written. */
import { describe, expect, it } from 'vitest';
import { keepWhole } from '$lib/components/offline/keepWhole';

const join = (s: string): string =>
	keepWhole(s)
		.map((p) => (p.whole ? `[${p.text}]` : p.text))
		.join('');

describe('keepWhole', () => {
	it('marks a chart scale, an ISO date, a size, a rate and a distance', () => {
		expect(join('SIA Itinéraires hélicoptères 1/100 000')).toBe('SIA Itinéraires hélicoptères [1/100 000]');
		expect(join('SIA Croisière espace inférieur 1/2 000 000')).toBe('SIA Croisière espace inférieur [1/2 000 000]');
		expect(join('Offline copy 2026-11-02, 1.6 GB')).toBe('Offline copy [2026-11-02], [1.6 GB]');
		expect(join('42 %, 480 MB of 1.1 GB, 6.7 MB/s')).toBe('42 %, [480 MB] of [1.1 GB], [6.7 MB/s]');
		expect(join('1 route, 15 NM corridor, 538 tiles, about 27 MB')).toBe('1 route, [15 NM] corridor, 538 tiles, about [27 MB]');
	});

	it('keeps the text as written, an empty one empty', () => {
		const s = 'ENAIRE VFR 1/500 000, 2026-10-29 and 2026-11-26';
		expect(keepWhole(s).map((p) => p.text).join('')).toBe(s);
		expect(keepWhole('')).toEqual([]);
	});
});
