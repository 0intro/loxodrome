/* The checklists (state/filter.svelte.ts showChecklists): the lists of the
 * NOTAMs in force each series publishes leave the list and the map unless
 * the Filters show them. Show all leaves them as they are, the NOTAMs tab
 * counts the hidden ones apart, and a FIR's panel lists its own whatever
 * the filters. */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseNotams } from '$lib/notam';
import { isChecklist } from '$lib/notam/ownership';
import { clearRestrictingFilters, filter } from '$lib/state/filter.svelte';
import { filteredNotams, firNotamIndex, hiddenChecklistCount, notamState } from '$lib/state/notam.svelte';

const BRIEFING = [
	`K0001/26
Q) LFFF/QKKKK/K/K/K/000/999/4700N00230E999
A) LFFF
B) 2611010000 C) 2612010000
E) CHECKLIST A SERIES`,
	`A0002/26
Q) LFFF/QMRLC/IV/NBO/A/000/999/4900N00233E005
A) LFPG
B) 2611010000 C) 2612312359
E) RWY 09L/27R CLSD.`,
	// A QKKKK with an empty A item has the unknown owner. The list keeps it.
	`K0003/26
Q) LFFF/QKKKK/K/K/K/000/999/4700N00230E999
B) 2611010000 C) 2612010000
E) CHECKLIST WITH NO A ITEM`,
].join('\n\n');

function listed(): string[] {
	return filteredNotams().map((it) => it.notam.id);
}

beforeEach(() => {
	filter.query = '';
	filter.trafficMode = 'all';
	filter.altitude.enabled = false;
	filter.obstacleShow = 'all';
	filter.showChecklists = false;
	notamState.fetchScope = null;
	notamState.notams = parseNotams(BRIEFING);
});

afterEach(() => {
	filter.showChecklists = false;
	notamState.notams = [];
});

describe('the checklists', () => {
	it('read a checklist by its scope or its code, filed under a location', () => {
		expect(notamState.notams.map((n) => isChecklist(n))).toEqual([true, false, false]);
	});

	it('leave the list by default, and are counted apart', () => {
		expect(listed()).toEqual(['A0002/26', 'K0003/26']);
		expect(hiddenChecklistCount()).toBe(1);
	});

	it('come back when the Filters show them', () => {
		filter.showChecklists = true;
		expect(listed()).toEqual(['K0001/26', 'A0002/26', 'K0003/26']);
		expect(hiddenChecklistCount()).toBe(0);
	});

	it('stay hidden under Show all', () => {
		clearRestrictingFilters();
		expect(filter.showChecklists).toBe(false);
		expect(listed()).not.toContain('K0001/26');
	});

	it("stay on their FIR's panel whatever the filters", () => {
		expect(firNotamIndex().checklists.get('LFFF')?.map((it) => it.notam.id)).toEqual(['K0001/26']);
		filter.showChecklists = true;
		expect(firNotamIndex().checklists.get('LFFF')?.map((it) => it.notam.id)).toEqual(['K0001/26']);
		// A search the checklist misses takes it off the list and leaves it
		// on its panel.
		filter.query = 'RWY';
		expect(listed()).toEqual(['A0002/26']);
		expect(firNotamIndex().checklists.get('LFFF')?.map((it) => it.notam.id)).toEqual(['K0001/26']);
	});
});
