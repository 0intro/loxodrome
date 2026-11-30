/* The number row (NumberRow.svelte) the SOFIA options and the autorouter
 * route fetch set their figures through. A typed figure goes to the setter
 * as typed, and a box left on one the setter refused shows the value in
 * force. A row torn down under a focused box gets no blur in Firefox (the
 * fold closed, the loader gone with its briefing), so the row ends what the
 * focus started, the corridor's band on the map, and only a focus of its
 * own. Its code runs here over stand-ins (tests/helpers/componentCode.ts). */

import { describe, expect, it } from 'vitest';
import { componentCode, run } from './helpers/componentCode';

const row = componentCode('src/lib/components/NumberRow.svelte');

function focusScope(onFocusChange: ((on: boolean) => void) | undefined) {
	return run<{ focusChange: (on: boolean) => void; teardown: () => void }>(
		{ onFocusChange },
		`${row.declarations('focused', 'focusChange')};\nreturn { focusChange, teardown: ${row.callback('onDestroy', 'focused')} };`,
	);
}

describe('the number row', () => {
	it('hands on a typed figure, and nothing for an empty box or no number', () => {
		const got: number[] = [];
		const typed = run<(e: unknown) => void>(
			{ inputValue: (e: { target: { value: string } }) => e.target.value, onTyped: (v: number) => got.push(v) },
			`${row.declarations('typed')};\nreturn typed;`,
		);
		for (const raw of ['12', ' 7.5 ', '0', '', '  ', 'NM', '1e400']) {
			typed({ target: { value: raw } });
		}
		expect(got).toEqual([12, 7.5, 0]);
	});

	it('shows the value in force when the box is left on a refused figure', () => {
		const settle = run<(e: unknown) => void>({ value: 15 }, `${row.declarations('settle')};\nreturn settle;`);
		const boxes = ['0', '', '15', '15.0'].map((value) => ({ value }));
		for (const box of boxes) {
			settle({ currentTarget: box });
		}
		expect(boxes.map((b) => b.value)).toEqual(['15', '15', '15', '15.0']);
	});

	it('wires its box to them: the figure as typed, the settle on change, the focus both ways', () => {
		const on = (attr: string): string => row.attributeOf('input', attr);
		expect([on('oninput'), on('onchange')]).toEqual(['(typed)', '(settle)']);
		const seen: boolean[] = [];
		const handler = (attr: string) => run<() => void>({ focusChange: (f: boolean) => seen.push(f) }, `return ${on(attr)};`);
		handler('onfocus')();
		handler('onblur')();
		expect(seen).toEqual([true, false]);
	});

	it('ends what the focus started when torn down under a focused box', () => {
		const calls: boolean[] = [];
		const s = focusScope((on) => calls.push(on));
		s.focusChange(true);
		s.teardown();
		expect(calls).toEqual([true, false]);
	});

	it('calls nothing at its teardown once the focus has left, or with no handler', () => {
		const calls: boolean[] = [];
		const s = focusScope((on) => calls.push(on));
		s.focusChange(true);
		s.focusChange(false);
		s.teardown();
		expect(calls).toEqual([true, false]);
		const bare = focusScope(undefined);
		bare.focusChange(true);
		expect(() => bare.teardown()).not.toThrow();
	});
});
