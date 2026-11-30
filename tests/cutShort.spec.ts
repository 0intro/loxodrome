/* A pasted bulletin cut short ($lib/notam/cutShort): Gboard's clipboard
 * suggestion stops at 20,000 characters, and a last NOTAM with no E) item
 * stops before its text. Neither reads a whole bulletin as cut, which every
 * fixture is, the world dumps included. The box hands the text over with its
 * line breaks as LF, so the fixtures are read the same way. */

import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cutShort, KEYBOARD_PASTE_MAX } from '$lib/notam/cutShort';

const DIR = 'tests/fixtures';
const FIXTURES = readdirSync(DIR).filter((f) => f.endsWith('.txt'));
const read = (name: string): string => readFileSync(`${DIR}/${name}`, 'utf8').replace(/\r\n?/g, '\n');

// The measured case: Gboard cut this bulletin two characters before the E)
// of LIIA-E2891/25.
const EGPD = read('EGPD-LFKC-20260207.txt');
const LIIA_E = EGPD.indexOf('E)', EGPD.indexOf('LIIA-E2891/25'));

// The one NOTAM of the 2026-11-22 world dumps that writes its E item `E/`.
const SLASHED = `M5804/26 NOTAMN
Q/ LIMM/QOBCE/IV/M/AE/000/062/4633N01059E005
A/ LIMM
B/ 2610230915 C/ 2611272359
`;

describe('a bulletin cut short', () => {
	it('reads every whole fixture as whole', () => {
		expect(FIXTURES.length).toBeGreaterThan(10);
		for (const f of FIXTURES) {
			expect(cutShort(read(f)), f).toBeNull();
		}
	});

	it('takes a paste of exactly the keyboard limit as cut', () => {
		for (const f of FIXTURES) {
			expect(cutShort(read(f).slice(0, KEYBOARD_PASTE_MAX)), f).toEqual({ reason: 'keyboard' });
		}
		expect(cutShort(EGPD.slice(0, KEYBOARD_PASTE_MAX - 1))?.reason).not.toBe('keyboard');
		expect(cutShort(EGPD.slice(0, KEYBOARD_PASTE_MAX + 1))?.reason).not.toBe('keyboard');
	});

	it('names the last NOTAM when the bulletin stops before its E) item', () => {
		expect(LIIA_E).not.toBe(KEYBOARD_PASTE_MAX);
		expect(cutShort(EGPD.slice(0, LIIA_E))).toEqual({ reason: 'tail', id: 'LIIA-E2891/25' });
	});

	it('reads a cut inside the last E) text as whole, the length aside', () => {
		expect(cutShort(EGPD.slice(0, LIIA_E + 40))).toBeNull();
	});

	it('counts the E/ spelling as an E item', () => {
		expect(cutShort(SLASHED + 'E/ AIR NAVIGATION OBSTACLES ENROUTE.\n')).toBeNull();
		expect(cutShort(SLASHED)).toEqual({ reason: 'tail', id: 'M5804/26' });
	});

	it('reads empty text and text with no NOTAM in it as whole', () => {
		expect(cutShort('')).toBeNull();
		expect(cutShort('Aérodromes sélectionnés\nAérodrome de départ : EGPD ABERDEEN/DYCE\n')).toBeNull();
	});
});
