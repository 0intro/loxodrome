/* A pasted bulletin cut short, told from its text alone.
 *
 * A cut paste still parses, and Display on map would then draw the NOTAMs
 * before the cut as the whole briefing. Two cuts are known:
 *
 *  - Gboard's clipboard suggestion, the chip over the keyboard, pastes at
 *    most KEYBOARD_PASTE_MAX characters. Measured on 2026-11-27 with Gboard
 *    on Android 14, in Chrome 158 and Firefox 160 alike: a 252,210-character
 *    SOFIA bulletin arrived as its first 20,000, 28 of its 675 NOTAMs. A text
 *    of exactly that length is taken as cut.
 *  - A last NOTAM with no E) item stops before its text. Every NOTAM of
 *    every briefing in tests/fixtures carries one, written `E/` once, so a
 *    whole bulletin always ends on one.
 *
 * A cut inside the last NOTAM's E) text reads whole to both, unless the
 * length gives it away.
 */

import { notamBlocks } from './parser';

/** The most characters Gboard's clipboard suggestion pastes at once. */
export const KEYBOARD_PASTE_MAX = 20_000;

/** How a bulletin was cut: at the keyboard's limit, or inside its last
 *  NOTAM, `id`, before its E) item. */
export type PasteCut = { reason: 'keyboard' } | { reason: 'tail'; id: string };

/** An E) item, or the `E/` some States write for it. */
const E_ITEM = /(?:^|\s)E[)/]/;

/** How `text` was cut short, or null when it reads whole. */
export function cutShort(text: string): PasteCut | null {
	if (text.length === KEYBOARD_PASTE_MAX) {
		return { reason: 'keyboard' };
	}
	const last = notamBlocks(text).at(-1);
	if (last && !E_ITEM.test(last.content)) {
		return { reason: 'tail', id: last.id };
	}
	return null;
}
