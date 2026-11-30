/* Display on map over the paste box ($lib/state/notam.svelte
 * displayPasteBox): a paste cut short never reads as a whole briefing. It
 * leaves the briefing loaded before it and the box as they were, and says how
 * it was cut. A whole paste parses, and a fetch's own text shows again
 * whatever it holds. */

import { beforeEach, describe, expect, it } from 'vitest';
import { KEYBOARD_PASTE_MAX } from '$lib/notam/cutShort';

const { clearNotams, commitBriefing, displayPasteBox, notamState, parseInput } = await import(
	'$lib/state/notam.svelte'
);

const WHOLE = `A1234/26 NOTAMN
Q) LFFF/QOBCE/IV/M/A/000/005/4849N00237E005
A) LFPL B) 2609010000 C) 2612312359
E) CRANE ERECTED. HGT 150FT.

A1235/26 NOTAMN
Q) LFFF/QMRLC/IV/NBO/A/000/999/4849N00237E005
A) LFPL B) 2609010000 C) 2612312359
E) RWY 08/26 CLSD.
`;

// The same bulletin cut before its last NOTAM's E) item: on the old path it
// parsed as two NOTAMs, the second placed from its Q) line alone.
const CUT = WHOLE.slice(0, WHOLE.lastIndexOf('E)'));

// A briefing already on the map, which a refused paste must leave standing.
const LOADED = `B0001/26 NOTAMN
Q) LFFF/QFALC/IV/NBO/A/000/999/4843N00222E005
A) LFPN B) 2609010000 C) 2612312359
E) AD CLSD.
`;

beforeEach(() => {
	clearNotams();
});

describe('Display on map over the paste box', () => {
	it('parses a whole paste', () => {
		notamState.rawText = WHOLE;
		expect(displayPasteBox()).toBeNull();
		expect(notamState.notams.map((n) => n.id)).toEqual(['A1234/26', 'A1235/26']);
		expect(notamState.byHand).not.toBeNull();
	});

	it('refuses a paste stopping before its last E) item, the loaded briefing standing', () => {
		notamState.rawText = LOADED;
		parseInput();
		const parsedAt = notamState.parsedAt;
		notamState.rawText = CUT;
		expect(displayPasteBox()).toEqual({ reason: 'tail', id: 'A1235/26' });
		expect(notamState.notams.map((n) => n.id)).toEqual(['B0001/26']);
		expect(notamState.parsedAt).toBe(parsedAt);
		expect(notamState.rawText).toBe(CUT);
	});

	it('refuses a paste of exactly the keyboard limit', () => {
		const padded = WHOLE + ' '.repeat(KEYBOARD_PASTE_MAX - WHOLE.length);
		notamState.rawText = padded;
		expect(displayPasteBox()).toEqual({ reason: 'keyboard' });
		expect(notamState.notams).toEqual([]);
		expect(notamState.rawText).toBe(padded);
	});

	it("shows a fetch's own text again, whatever it holds", () => {
		commitBriefing(CUT, { source: 'sofia', kind: 'route', briefed: null });
		expect(notamState.rawText).toBe(CUT);
		const at = notamState.lastFetch?.at;
		const parsedAt = notamState.parsedAt;
		expect(displayPasteBox()).toBeNull();
		expect(notamState.parsedAt).toBeGreaterThanOrEqual(parsedAt);
		expect(notamState.lastFetch?.at).toBe(at);
		expect(notamState.notams.map((n) => n.id)).toEqual(['A1234/26', 'A1235/26']);
	});
});
