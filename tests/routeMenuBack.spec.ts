/* The Route tab's "..." menu: its export formats and its Reorder routes view
 * are the sheet's second level (HeadOverlay's onBack), whose Back returns to
 * the actions with the sheet kept up, while a close lands the next opening
 * on the actions. The tab's own handlers run here over stand-ins
 * (tests/helpers/componentCode.ts). */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { componentCode, run } from './helpers/componentCode';

const file = 'src/lib/components/tabs/RouteTab.svelte';
const tab = componentCode(file);

interface Menu {
	open: boolean;
	view: string;
}

/** The menu after `steps`, from a view of its own. */
function menuAfter(view: string, steps: string): Menu {
	return run<Menu>(
		{},
		`let menuOpen = true;
		let menuView = ${JSON.stringify(view)};
		${tab.declarations('backToActions', 'closeMenu')};
		${steps};
		return { open: menuOpen, view: menuView };`,
	);
}

describe('the route menu\'s views', () => {
	it('step back to the actions, the sheet kept up', () => {
		for (const view of ['route', 'plan', 'order']) {
			expect(menuAfter(view, 'backToActions()'), view).toEqual({ open: true, view: 'actions' });
		}
	});

	it('close to the actions, so the next opening starts there', () => {
		expect(menuAfter('order', 'closeMenu()')).toEqual({ open: false, view: 'actions' });
	});

	it('are a second level in every view but the actions', () => {
		const src = readFileSync(file, 'utf8');
		expect(src).toMatch(/onClose=\{closeMenu\}\s*onBack=\{menuView === 'actions' \? undefined : backToActions\}/);
	});
});
