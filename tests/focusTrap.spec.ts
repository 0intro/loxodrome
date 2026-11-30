/* The focus trap keeps Tab inside a dialog by wrapping past its last stop
 * to its first, and back (ui/focusTrap.ts cycleTab). It counted every
 * enabled button and input, a tabindex of -1 included, though Tab never
 * stops on one: in the search palette, whose rows and ✕ are such buttons,
 * Tab from the box with no row to scroll went to the page behind the
 * dialog, the last stop counted being a row Tab skips. The trap now counts
 * the stops Tab makes: rendered, visible, and in the sequential order. */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cycleTab } from '$lib/ui/focusTrap';

interface Stop {
	name: string;
	tabIndex: number;
	getClientRects: () => { length: number };
	focus: () => void;
	hidden: boolean;
}

let focused: string[] = [];

function stop(name: string, tabIndex: number, { rendered = true, hidden = false } = {}): Stop {
	return {
		name,
		tabIndex,
		hidden,
		getClientRects: () => ({ length: rendered ? 1 : 0 }),
		focus: () => {
			focused.push(name);
		},
	};
}

/** Tab, or Shift+Tab, at `at` in a dialog holding `stops`: whether the trap
 *  took the key, and where it put the focus. */
function tab(stops: Stop[], at: Stop, shiftKey = false): { taken: boolean; focused: string[] } {
	focused = [];
	vi.stubGlobal('document', { activeElement: at });
	vi.stubGlobal('getComputedStyle', (el: Stop) => ({ visibility: el.hidden ? 'hidden' : 'visible' }));
	let taken = false;
	const node = { querySelectorAll: () => stops } as unknown as HTMLElement;
	cycleTab(node, { key: 'Tab', shiftKey, preventDefault: () => (taken = true) } as unknown as KeyboardEvent);
	return { taken, focused };
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('the focus trap', () => {
	it('keeps Tab in the palette box when its rows and ✕ are out of the order', () => {
		const box = stop('box', 0);
		const stops = [box, stop('clear', -1), stop('search all countries', -1)];
		expect(tab(stops, box)).toEqual({ taken: true, focused: ['box'] });
		expect(tab(stops, box, true)).toEqual({ taken: true, focused: ['box'] });
	});

	it('wraps from the last stop Tab makes, a hidden file picker after it', () => {
		const first = stop('import', 0);
		const last = stop('close', 0);
		const stops = [first, last, stop('file picker', -1)];
		expect(tab(stops, last)).toEqual({ taken: true, focused: ['import'] });
		expect(tab(stops, first, true)).toEqual({ taken: true, focused: ['close'] });
	});

	it('skips a control drawn nowhere or hidden', () => {
		const first = stop('first', 0);
		const last = stop('last', 0);
		const stops = [first, last, stop('collapsed', 0, { rendered: false }), stop('invisible', 0, { hidden: true })];
		expect(tab(stops, last)).toEqual({ taken: true, focused: ['first'] });
	});

	it('leaves Tab between two stops to the browser', () => {
		const first = stop('first', 0);
		const stops = [first, stop('middle', 0), stop('last', 0)];
		expect(tab(stops, first)).toEqual({ taken: false, focused: [] });
	});
});
