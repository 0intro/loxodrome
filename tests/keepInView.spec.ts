/* The controls under a box stay in view while the box takes typing
 * ($lib/ui/keepInView): on a phone the soft keyboard shrinks the page under
 * the focused NOTAM paste box, and Display on map went under the bottom bar.
 * Each resize while the box has the focus scrolls the row back into its
 * scroller, only as far as it needs. Driven through stand-ins for the window,
 * the document and the elements, the node project having no DOM. */

import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { keepInView } from '$lib/ui/keepInView';

type Listeners = Record<string, () => void>;

function listening(listeners: Listeners) {
	return {
		addEventListener: (type: string, fn: () => void) => (listeners[type] = fn),
		removeEventListener: (type: string) => delete listeners[type],
	};
}

function setup(row: { scrollIntoView: () => void } | undefined) {
	const onWindow: Listeners = {};
	const onBox: Listeners = {};
	const doc = { activeElement: null as unknown };
	vi.stubGlobal('window', listening(onWindow));
	vi.stubGlobal('document', doc);
	const box = listening(onBox);
	const action = keepInView(box as unknown as HTMLElement, () => row as unknown as HTMLElement | undefined);
	return { action, box, doc, onWindow, onBox };
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('the controls under a box being typed in', () => {
	it('come into view when the box takes the focus, only as far as they need', () => {
		const row = { scrollIntoView: vi.fn() };
		const { onBox } = setup(row);
		onBox.focus();
		expect(row.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
	});

	it('come back into view each time the keyboard resizes the page', () => {
		const row = { scrollIntoView: vi.fn() };
		const { box, doc, onWindow } = setup(row);
		doc.activeElement = box;
		onWindow.resize();
		onWindow.resize();
		expect(row.scrollIntoView).toHaveBeenCalledTimes(2);
	});

	it('stay where they are on a resize once the box has let the focus go', () => {
		const row = { scrollIntoView: vi.fn() };
		const { onWindow } = setup(row);
		onWindow.resize();
		expect(row.scrollIntoView).not.toHaveBeenCalled();
	});

	it('wait for a row bound after the box', () => {
		const { onBox } = setup(undefined);
		expect(() => onBox.focus()).not.toThrow();
	});

	it('let go of the window and the box when the box goes', () => {
		const { action, onWindow, onBox } = setup({ scrollIntoView: vi.fn() });
		action.destroy();
		expect(onWindow).toEqual({});
		expect(onBox).toEqual({});
	});

	it('keep both NOTAM loaders’ paste actions in view', () => {
		for (const file of ['src/lib/components/NotamLoader.svelte', 'src/notam/BriefingLoader.svelte']) {
			const src = readFileSync(file, 'utf8');
			expect(src, file).toMatch(/<textarea\s+class="notam-input"[^>]*use:keepInView=\{\(\) => actions\}/);
			expect(src, file).toMatch(/<div class="actions" bind:this=\{actions\}>/);
		}
	});
});
