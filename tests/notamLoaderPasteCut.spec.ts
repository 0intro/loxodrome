/* Both NOTAM loaders send Display on map through displayPasteBox, and say a
 * refused paste under the box while the box still holds the text refused: an
 * edit, a re-paste, a file opened or a Clear takes the error away with that
 * text. Each loader's own code, run over stand-ins
 * (tests/helpers/componentCode.ts). */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { PasteCut } from '$lib/notam/cutShort';
import { componentCode, run } from './helpers/componentCode';

const LOADERS = ['src/lib/components/NotamLoader.svelte', 'src/notam/BriefingLoader.svelte'];
const CUT: PasteCut = { reason: 'tail', id: 'A1235/26' };

/** The error under the box once Display on map has answered `cut` over the
 *  box holding `text`, and `after` has run. */
function shown(file: string, text: string, cut: PasteCut | null, after = ''): PasteCut | null {
	const code = componentCode(file);
	return run<PasteCut | null>(
		{
			$state: (v: unknown) => v,
			$derived: (v: unknown) => v,
			notamState: { rawText: text },
			displayPasteBox: () => cut,
		},
		`${code.declarations('refused', 'onDisplay')};
		onDisplay();
		${after};
		${code.declarations('pasteCut')};
		return pasteCut;`,
	);
}

describe('Display on map in both loaders', () => {
	for (const file of LOADERS) {
		it(`says a refused paste while the box holds it: ${file}`, () => {
			expect(shown(file, 'cut text', CUT)).toEqual(CUT);
			expect(shown(file, 'cut text', CUT, "notamState.rawText = 'cut text, edited'")).toBeNull();
			expect(shown(file, 'whole text', null)).toBeNull();
		});

		it(`runs Display on map through displayPasteBox: ${file}`, () => {
			expect(readFileSync(file, 'utf8')).toMatch(
				/<button class="btn primary" onclick=\{\(\) => void run\(onDisplay\)\}>\s*\{t\.input\.displayOnMap\}/,
			);
		});
	}
});
