/* French agreement in Offline data's words (i18n/fr/offline.ts): a size
 * under 2 takes the singular, as French counts it ("1,2 Go conservé",
 * "740 Mo conservés"), and what a discard drops is the part downloaded, so
 * its words agree whatever the size. */
import { describe, expect, it } from 'vitest';

import { fr } from '$lib/i18n/fr';

describe('the French sizes', () => {
	it('agree with the size kept and the size free', () => {
		const at = (done: string) => ({ pct: 27, done, total: '4,4 Go' });
		expect(fr.offline.paused(at('1,2 Go'))).toBe('Suspendu à 27 %, 1,2 Go sur 4,4 Go conservé');
		expect(fr.offline.paused(at('740 Mo'))).toBe('Suspendu à 27 %, 740 Mo sur 4,4 Go conservés');
		expect(fr.offline.waitingNetwork(at('1,2 Go'))).toMatch(/1,2 Go sur 4,4 Go conservé$/);
		expect(fr.offline.waitingWifi(at('1,2 Go'))).toMatch(/1,2 Go sur 4,4 Go conservé$/);
		expect(fr.offline.updatePaused(at('1,2 Go'))).toMatch(/1,2 Go sur 4,4 Go conservé$/);
		expect(fr.offline.queueOverflow('1,6 Go')).toBe('La file d’attente ne tient pas : 1,6 Go libre seulement sur cet appareil.');
		expect(fr.offline.queueOverflow('380 Mo')).toContain('380 Mo libres seulement');
	});

	it('name the part a discard drops, whatever its size', () => {
		expect(fr.offline.menuDiscardPart('1,2 Go')).toBe('Abandonner la partie téléchargée (1,2 Go)');
		expect(fr.offline.discardConfirm({ name: 'SIA OACI 1/500 000', size: '380 Mo' })).toBe(
			'Abandonner la partie déjà téléchargée de SIA OACI 1/500 000 (380 Mo) ? Le téléchargement reprendrait depuis le début.',
		);
	});
});
