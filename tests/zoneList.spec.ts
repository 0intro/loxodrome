/* The name the zones list gives a zone a NOTAM creates
 * (state/zoneList.svelte.ts notamZoneName): the name its text quotes,
 * a French elision's apostrophe no quote. */

import { describe, expect, it } from 'vitest';
import { notamZoneName } from '$lib/state/zoneList.svelte';

describe('a zone a NOTAM creates', () => {
	it('is named by the name its text quotes', () => {
		expect(notamZoneName("ZONE REGLEMENTEE TEMPORAIRE (ZRT) 'ZRT SOMME 2' :", 'R0564/26')).toBe('ZRT SOMME 2');
	});

	it('takes no elision for a quote', () => {
		expect(notamZoneName("ZRT D'ENTRAINEMENT 'ALPHA' ACTIVE", 'R0001/26')).toBe('ALPHA');
		expect(notamZoneName("ZONE D'ACTIVITE PARTICULIERE AU NORD DE L'AERODROME", 'R0002/26')).toBe('R0002/26');
	});
});
