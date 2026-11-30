/* The rows of the tab chrome share app.css rules at .check's padding, 4 px
 * above and below: a label and its Segmented (.seg-row) and the night-dim
 * slider (.dim-row). So the sections of both settings panels and the
 * Navigation tab keep one rhythm (8 px between rows), and their pills one
 * column at the right edge, on one line or two. The view-conditions popover
 * keeps a form row of its own, one label column for every control under a
 * section's picker. The spec pins what only a reading of the styles shows:
 * the shared rules, a component's own copy of one, and a row built outside
 * them. */

import { globSync, readFileSync } from 'node:fs';
import { parse } from 'svelte/compiler';
import { describe, expect, it } from 'vitest';

import { cssRulesOf } from './helpers/cssRules';

const APP = cssRulesOf('src/app.css');
const PANELS = ['src/lib/components/tabs/SettingsTab.svelte', 'src/notam/SettingsPopover.svelte'];

type Node = {
	type: string;
	name?: string;
	attributes?: { type: string; name?: string; value?: unknown }[];
	fragment?: { nodes: Node[] } | null;
	body?: { nodes: Node[] } | null;
	consequent?: { nodes: Node[] } | null;
	alternate?: { nodes: Node[] } | null;
};

function textOf(n: Node, name: string): string {
	const attr = n.attributes?.find((a) => a.type === 'Attribute' && a.name === name);
	const value = attr?.value;
	if (!Array.isArray(value)) return '';
	return value
		.filter((v: { type: string }) => v.type === 'Text')
		.map((v: { data: string }) => v.data)
		.join(' ');
}

const classOf = (n: Node): string[] => textOf(n, 'class').split(/\s+/).filter(Boolean);
const isSegmented = (n: Node): boolean => n.type === 'Component' && n.name === 'Segmented';
const isSlider = (n: Node): boolean => n.type === 'RegularElement' && n.name === 'input' && textOf(n, 'type') === 'range';

/** The classes of the element around each node `match` accepts, snippets and
 *  {#if} branches included. */
function parentsOf(file: string, match: (n: Node) => boolean): string[][] {
	const found: string[][] = [];
	const walk = (nodes: Node[], parent: string[]): void => {
		for (const n of nodes) {
			if (match(n)) found.push(parent);
			const inner = n.type === 'RegularElement' ? classOf(n) : parent;
			for (const f of [n.fragment, n.body, n.consequent, n.alternate]) {
				if (f) walk(f.nodes, inner);
			}
		}
	};
	walk(parse(readFileSync(file, 'utf8'), { modern: true }).fragment.nodes, []);
	return found;
}

const shared = (cls: string) => APP.filter((r) => r.selectors.some((s) => s.endsWith(cls)));
const checkPadding = APP.find((r) => r.selectors.includes('.tab-panel .check'))?.decls.get('padding');

describe('the tab chrome rows', () => {
	it('stand at the check row\'s padding', () => {
		expect(checkPadding).toBe('4px 0');
	});

	for (const cls of ['.seg-row', '.dim-row']) {
		it(`declare ${cls} once in app.css, for both carriers, at that padding`, () => {
			const rows = shared(cls);
			expect(rows.map((r) => [r.selectors, r.parents])).toEqual([[[`.tab-panel ${cls}`, `.popover-panel ${cls}`], []]]);
			expect(rows[0]?.decls.get('padding')).toBe(checkPadding);
		});
	}

	it('wrap a label and its pill, the pill ending at the right edge on one line or two', () => {
		expect(shared('.seg-row')[0]?.decls.get('flex-wrap')).toBe('wrap');
		const pill = shared('.seg-row .seg');
		expect(pill.map((r) => [r.selectors, r.decls.get('margin-left')])).toEqual([
			[['.tab-panel .seg-row .seg', '.popover-panel .seg-row .seg'], 'auto'],
		]);
	});

	it('have no copy in a component', () => {
		const copies = globSync('src/**/*.svelte').filter(
			(file) =>
				/<style/.test(readFileSync(file, 'utf8')) &&
				cssRulesOf(file).some((r) => r.selectors.some((s) => /\.(?:seg-row|dim-row|dim-val)\b/.test(s))),
		);
		expect(copies).toEqual([]);
	});

	for (const file of [...PANELS, 'src/lib/components/tabs/NavigationTab.svelte']) {
		it(`hold every Segmented of ${file.split('/').pop()} in a .seg-row`, () => {
			const parents = parentsOf(file, isSegmented);
			expect(parents.length).toBeGreaterThan(0);
			expect(parents.filter((c) => !c.includes('seg-row'))).toEqual([]);
		});
	}

	for (const file of PANELS) {
		it(`hold the night-dim slider of ${file.split('/').pop()} in a .dim-row`, () => {
			expect(parentsOf(file, isSlider)).toEqual([['dim-row']]);
		});
	}
});

describe('the view-conditions popover', () => {
	it('stands the look-ahead picker in the form row of the dates and the levels', () => {
		const file = 'src/lib/components/ViewConditionsPopover.svelte';
		expect(parentsOf(file, isSegmented)).toEqual([['group'], ['range-label']]);
		expect(cssRulesOf(file).filter((r) => r.selectors.some((s) => /\.horizon\b/.test(s)))).toEqual([]);
	});
});

describe('a Segmented', () => {
	it('keeps each option\'s text on one line, in its own rule alone', () => {
		const own = cssRulesOf('src/lib/components/Segmented.svelte').filter(
			(r) => r.selectors.includes('.seg button') && r.parents.length === 0,
		);
		expect(own.map((r) => r.decls.get('white-space'))).toEqual(['nowrap']);
		const others = globSync('src/**/*.svelte').filter(
			(file) => !file.endsWith('/Segmented.svelte') && /<style/.test(readFileSync(file, 'utf8')),
		);
		const elsewhere = ['src/app.css', ...others].flatMap((file) =>
			cssRulesOf(file)
				.filter((r) => r.decls.has('white-space') && r.selectors.some((s) => /\.seg button\)?$/.test(s)))
				.map((r) => `${file}: ${r.selectors.join(', ')}`),
		);
		expect(elsewhere).toEqual([]);
	});
});
