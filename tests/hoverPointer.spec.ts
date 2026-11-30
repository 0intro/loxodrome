/* A hover on the map or a chart follows the pointer's events. A finger's
 * tap fires pointerenter and pointerleave around its press, then the
 * compatibility mouseenter, mousedown, focus and click, and that mouseenter
 * meets its mouseleave only at the next tap elsewhere: a hover fed by mouse
 * events stayed lit after a tap on a Route-tab row, a leg or a nav log
 * enroute line, and the focus the tap gives its control comes after the
 * leave, lighting it again where a focus points too. Every hover now takes
 * pointerenter and pointerleave, and a row that points while it holds the
 * focus points on a focus it shows. Measured in Chromium and Firefox,
 * `:focus-visible` marks Tab's focus and a text box's alone. */

import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { focusVisible } from '$lib/ui/focus';
import { componentCode, run } from './helpers/componentCode';

const svelteFiles = globSync('src/**/*.svelte');

/** A focus event over a stand-in target, its focus shown or not. */
function focusOn(shown: boolean): FocusEvent {
	return { target: { matches: (sel: string) => sel === ':focus-visible' && shown } } as unknown as FocusEvent;
}

describe('every hover', () => {
	it('follows the pointer, never the mouse', () => {
		const mouse = svelteFiles.filter((f) => /\bonmouse(enter|leave|over|out)=/.test(readFileSync(f, 'utf8')));
		expect(mouse).toEqual([]);
	});

	it('takes its leave on the element that takes its enter', () => {
		const files = svelteFiles.filter((f) => readFileSync(f, 'utf8').includes('onpointerenter='));
		expect(files.length).toBeGreaterThan(20);
		for (const f of files) {
			for (const el of componentCode(f).elementsWith('onpointerenter')) {
				expect(Object.keys(el.attrs), `${f}:${el.line}`).toContain('onpointerleave');
			}
		}
	});
});

describe('focusVisible', () => {
	it("reads the target's :focus-visible", () => {
		expect(focusVisible(focusOn(true))).toBe(true);
		expect(focusVisible(focusOn(false))).toBe(false);
		expect(focusVisible({ target: null } as unknown as FocusEvent)).toBe(false);
	});
});

describe('a row that points while focused', () => {
	const rows = [
		{ file: 'src/lib/components/tabs/route/WaypointRow.svelte', cls: 'wp', attr: 'onfocusin', pointed: 'wp-3' },
		{ file: 'src/lib/components/tabs/route/WaypointRow.svelte', cls: 'leg', attr: 'onfocusin', pointed: 'route-1/wp-3' },
		{ file: 'src/lib/components/NavLogSheet.svelte', cls: 'ident-link', attr: 'onfocus', pointed: 'wp-3' },
		{ file: 'src/lib/components/NavLogSchedule.svelte', cls: 'clickable', attr: 'onfocus', pointed: 'fr:TMA PARIS 9' },
	];
	for (const r of rows) {
		it(`points on a focus it shows alone: ${r.file.split('/').pop()} .${r.cls}`, () => {
			const pointed: string[] = [];
			const handler = run<(e: FocusEvent) => void>(
				{ focusVisible, pointed },
				`const wp = { id: 'wp-3' };
				const ev = { key: 'fr:TMA PARIS 9' };
				const onHover = (w) => pointed.push(w.id);
				const hover = { set: (x) => pointed.push(x.id ?? x) };
				const hoverLeg = (routeId, fromId) => pointed.push(routeId + '/' + fromId);
				const activeRoute = () => ({ id: 'route-1' });
				return ${componentCode(r.file).attribute(r.cls, r.attr)};`,
			);
			handler(focusOn(false));
			expect(pointed).toEqual([]);
			handler(focusOn(true));
			expect(pointed).toEqual([r.pointed]);
		});
	}

	it('is every element that points on its focus', () => {
		// The undo chip's focus holds its countdown and lights nothing, and a
		// tap on its one button takes the chip down.
		const found: string[] = [];
		for (const f of svelteFiles) {
			for (const el of componentCode(f).elementsWith('onpointerenter')) {
				for (const a of ['onfocus', 'onfocusin']) {
					if (a in el.attrs && !f.endsWith('/UndoChip.svelte')) {
						expect(el.attrs[a], `${f}:${el.line}`).toContain('focusVisible(e)');
						found.push(`${f.split('/').pop()} ${a}`);
					}
				}
			}
		}
		expect(found.sort()).toEqual([
			'NavLogSchedule.svelte onfocus',
			'NavLogSheet.svelte onfocus',
			'WaypointRow.svelte onfocusin',
			'WaypointRow.svelte onfocusin',
		]);
	});
});
