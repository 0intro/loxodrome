/* French agreement with a size and a count (i18n/fr/plural.ts, the offline
 * catalog): under 2 the word is singular, "1.6 GB restant", "1 tuile", and
 * the time left reads "il reste", "encore moins d'une minute" saying "even
 * less than a minute". The English counts agree too ("1 tile"). */
import { afterEach, describe, expect, it } from 'vitest';

const { i18n, t } = await import('$lib/state/i18n.svelte');

afterEach(() => {
	i18n.locale = 'en';
});

describe('the French offline words', () => {
	it('agree with a size under 2 and with a count of 1', () => {
		i18n.locale = 'fr';
		expect(t.offline.left('1.6 GB')).toBe('1.6 GB restant');
		expect(t.offline.left('826 MB')).toBe('826 MB restants');
		expect(t.offline.free('1.2 GB')).toBe('1.2 GB libre');
		expect(t.offline.cacheFacts({ tiles: 1, size: '1 MB' })).toBe('1 tuile, 1 MB');
		expect(t.offline.terrainPinned({ tiles: 1, size: '1 MB', date: '2026-11-25' })).toBe('1 tuile enregistrée, 1 MB, 2026-11-25');
		expect(t.offline.docsStored({ files: 1, size: '1 MB', date: '2026-11-25' })).toBe('1 document, 1 MB, 2026-11-25');
	});

	it('say the time left as what remains', () => {
		i18n.locale = 'fr';
		const line = t.offline.figuresLeft({ pct: 98, done: '1.5 GB', total: '1.6 GB', time: t.offline.timeLeft(30) });
		expect(line).toContain('il reste moins d’une minute');
		expect(line).not.toContain('encore');
	});

	it('agree in English with a count of 1', () => {
		expect(t.offline.cacheFacts({ tiles: 1, size: '1 MB' })).toBe('1 tile, 1 MB');
		expect(t.offline.terrainPinned({ tiles: 1, size: '1 MB', date: '2026-11-25' })).toBe('1 tile pinned, 1 MB, 2026-11-25');
	});
});
