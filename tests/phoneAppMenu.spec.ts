/* The phone's app menu (Toolbar.svelte, the logo's sheet) holds two
 * levels: its own rows, led by the flight plan, and the plan menu's body,
 * which Back steps up from (HeadOverlay's onBack). Every opening starts at
 * the first level, the logo's and the printer key's, and a failed Save
 * says its words under the state line. The logo wears the plan's mark,
 * the chip's on desktop, and its label then names the plan. The toolbar's
 * own handlers run here over stand-ins (tests/helpers/componentCode.ts). */

import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { common as enCommon } from '$lib/i18n/en/common';
import { plan as enPlan } from '$lib/i18n/en/plan';
import { common as frCommon } from '$lib/i18n/fr/common';
import { plan as frPlan } from '$lib/i18n/fr/plan';
import { componentCode, run } from './helpers/componentCode';
import { cssRulesOf } from './helpers/cssRules';

const FILE = 'src/lib/components/Toolbar.svelte';
const bar = componentCode(FILE);
const LEVELS = bar.declarations('openAppMenu', 'closeAppMenu', 'toggleAppMenu', 'backToApp', 'openPlanLevel', 'openAccountLevel');

interface Menu {
	open: boolean;
	view: string;
}

/** The menu after `steps`, from `open` at `view`. */
function menuAfter(open: boolean, view: string, steps: string): Menu {
	return run<Menu>(
		{},
		`let moreOpen = ${open};
		let menuView = ${JSON.stringify(view)};
		${LEVELS};
		${steps};
		return { open: moreOpen, view: menuView };`,
	);
}

describe('the phone’s app menu', () => {
	it('opens the plan menu’s body from the plan row, and steps back up with the sheet kept', () => {
		expect(menuAfter(true, 'app', 'openPlanLevel()')).toEqual({ open: true, view: 'plan' });
		expect(menuAfter(true, 'plan', 'backToApp()')).toEqual({ open: true, view: 'app' });
	});

	it('opens the account popup’s body from the identity row when signed in, and steps back up', () => {
		const ctx = { accountDoor: true, openLogin: vi.fn(), freshAccountMenu: vi.fn() };
		const at = (view: string, step: string): Menu =>
			run<Menu>(ctx, `let moreOpen = true; let menuView = ${JSON.stringify(view)}; ${LEVELS}; ${step}; return { open: moreOpen, view: menuView };`);
		expect(at('app', 'openAccountLevel()')).toEqual({ open: true, view: 'account' });
		expect(ctx.freshAccountMenu).toHaveBeenCalledTimes(1);
		expect(at('account', 'backToApp()')).toEqual({ open: true, view: 'app' });
		expect(ctx.openLogin).not.toHaveBeenCalled();
	});

	it('closes the sheet for the login dialog from the identity row, signed out or expired', () => {
		const ctx = { accountDoor: false, openLogin: vi.fn(), freshAccountMenu: vi.fn() };
		const menu = run<Menu>(ctx, `let moreOpen = true; let menuView = 'app'; ${LEVELS}; openAccountLevel(); return { open: moreOpen, view: menuView };`);
		expect(menu).toEqual({ open: false, view: 'app' });
		expect(ctx.openLogin).toHaveBeenCalledTimes(1);
		expect(ctx.freshAccountMenu).not.toHaveBeenCalled();
	});

	it('reopens from the logo on its first level after a close at the second', () => {
		expect(menuAfter(true, 'plan', 'closeAppMenu()')).toEqual({ open: false, view: 'plan' });
		expect(menuAfter(true, 'plan', 'closeAppMenu(); toggleAppMenu()')).toEqual({ open: true, view: 'app' });
		expect(menuAfter(true, 'account', 'closeAppMenu(); toggleAppMenu()')).toEqual({ open: true, view: 'app' });
		expect(menuAfter(true, 'app', 'toggleAppMenu()')).toEqual({ open: false, view: 'app' });
	});

	it('says a failed Save under the state line, opening nothing', () => {
		// The pill's host shows the words (errorHere), where the press was
		// made, rather than a second sheet over its own.
		const said = (error: unknown): string =>
			run({ $derived: (v: unknown) => v, planDocument: { error }, t: { plan: enPlan } }, `${bar.declarations('saveError')};\nreturn saveError;`);
		expect(said({ op: 'save', detail: 'QuotaExceededError' })).toBe('Save failed: QuotaExceededError');
		expect(said({ op: 'download', detail: 'x' })).toBe('');
		expect(said(null)).toBe('');
		const src = readFileSync(FILE, 'utf8');
		expect(src).toContain('<PlanSave errorHere />');
		expect(src).toMatch(/\{#if saveError !== ''\}\s*<p class="error small plan-error" role="alert">\{saveError\}<\/p>/);
	});

	it('opens on its first level from the printer key, where it carries the dossier row', () => {
		const mount = bar.callback('onMount', 'registerAppPrinter');
		const pressed = run<Menu>(
			{ ui: { isMobile: true }, printableRoutes: [{}], dossierAction: { disabled: false }, openPrintMenu: () => {} },
			`let moreOpen = false;
			let menuView = 'plan';
			${LEVELS};
			let printer = null;
			const registerAppPrinter = (p) => { printer = p; };
			(${mount})();
			printer()();
			return { open: moreOpen, view: menuView };`,
		);
		expect(pressed).toEqual({ open: true, view: 'app' });
	});

	it('closes before New asks, in the same tick', () => {
		const order = run<boolean[]>(
			{},
			`let moreOpen = true;
			let menuView = 'app';
			const seen = [];
			const newPlan = () => { seen.push(moreOpen); return Promise.resolve(); };
			${LEVELS};
			${bar.declarations('newFromMenu')};
			newFromMenu();
			return seen;`,
		);
		expect(order).toEqual([false]);
	});

	it('names the plan and where it stands on the logo while a mark shows, Menu otherwise', () => {
		const label = (receipt: string | null, unsaved: boolean, t: unknown): string =>
			run<string>(
				{
					$derived: (v: unknown) => v,
					planDocument: { receipt },
					planUnsaved: () => unsaved,
					t,
					planId: 'LFPN → LFOZ',
					planStateLine: 'Unsaved changes.',
				},
				`${bar.declarations('planMark', 'logoLabel')};\nreturn logoLabel;`,
			);
		const en = { common: enCommon, plan: enPlan };
		expect(label(null, true, en)).toBe('Menu. Flight plan: LFPN → LFOZ. Unsaved changes.');
		expect(label('saved', false, en)).toBe('Menu. Flight plan: LFPN → LFOZ. Unsaved changes.');
		expect(label(null, false, en)).toBe('Menu');
		expect(label(null, true, { common: frCommon, plan: frPlan })).toBe('Menu. Plan de vol\u202f: LFPN → LFOZ. Unsaved changes.');
	});

	it('wears the plan’s mark over the logo’s corner, past the ring’s edge while the ring runs', () => {
		const mark = readFileSync(FILE, 'utf8').split('<span class="logo-mark">')[1] ?? '';
		const ring = /\{#if ([^}]+)\}\s*<span class="ring-slot">/.exec(mark)?.[1];
		expect(ring).toBe('offlineEntry && offlineQueue.busy');
		expect(mark.slice(0, mark.indexOf('</span>\n\t\t\t<Icon'))).toContain(`class:outside={${ring}}`);
		const at = (sel: string) => cssRulesOf(FILE).find((r) => r.selectors.includes(sel))?.decls;
		expect(at('.plan-badge')?.get('pointer-events')).toBe('none');
		expect(parseFloat(at('.plan-badge.outside')?.get('top') ?? '0')).toBeLessThan(parseFloat(at('.plan-badge')?.get('top') ?? '0'));
		expect(parseFloat(at('.plan-badge.ok.outside')?.get('top') ?? '0')).toBeLessThan(parseFloat(at('.plan-badge.ok')?.get('top') ?? '0'));
	});
});
