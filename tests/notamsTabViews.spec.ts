/* The NOTAMs tab's views (components/tabs/NotamsTab.svelte): the fetch view
 * the briefing line's "Why?" opens takes the place of the Zones view, which
 * would otherwise keep the panel while the button vanishes. */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('the NOTAMs tab', () => {
	it('leaves the Zones view for the fetch view', () => {
		const src = readFileSync('src/lib/components/tabs/NotamsTab.svelte', 'utf8');
		const body = /function openFetch\(\): void \{([\s\S]*?)\n\t\}/.exec(src)?.[1] ?? '';
		expect(body).toContain('showLoader = true');
		expect(body).toContain('view.zones = false');
	});
});
