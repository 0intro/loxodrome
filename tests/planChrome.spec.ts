/* Where the flight plan sits in the chrome (docs/workspace-surfaces.md):
 * the plan chip right after the toolbar's brand on desktop, on a phone the
 * head of the logo's app menu and the plan line atop the Plan page, and the
 * Route tab's menu holding what a route file holds and nothing of the
 * document. The node project renders no
 * component, so these read the sources, the radarCaution idiom. */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cssRulesOf } from './helpers/cssRules';

const read = (p: string): string => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

describe('the plan in the chrome', () => {
	it('sits right after the brand on the desktop toolbar, the phone bar wearing no chip', () => {
		const bar = read('src/lib/components/Toolbar.svelte');
		const brand = bar.indexOf('<div class="brand"');
		const chip = bar.indexOf('<PlanChip />');
		const conds = bar.indexOf('<ViewConditions />');
		expect(brand).toBeGreaterThan(0);
		expect(chip).toBeGreaterThan(brand);
		expect(conds).toBeGreaterThan(chip);
		expect(bar.slice(brand, chip)).toMatch(/\{#if !ui\.isMobile\}\s*$/);
	});

	it('gives way first: a zero basis, its natural width at most, its label the one track that shrinks', () => {
		const rule = cssRulesOf('src/lib/components/PlanChip.svelte').find((r) => r.selectors.includes('.plan-chip'));
		expect(rule?.decls.get('flex')).toBe('1000 1 0');
		expect(rule?.decls.get('max-width')).toBe('max-content');
		expect(rule?.decls.get('grid-template-columns')).toBe('auto minmax(0, max-content) 12px auto');
	});

	it('rides the phone’s Plan page as a row of its own, between the head and the body', () => {
		const pages = read('src/lib/components/phone/PhonePages.svelte');
		const head = pages.indexOf('</header>');
		const line = pages.indexOf('<PlanLine />');
		const body = pages.indexOf('<div class="page-body"');
		expect(line).toBeGreaterThan(head);
		expect(body).toBeGreaterThan(line);
		expect(pages.slice(head, line)).toMatch(/\{#if page === 'plan'\}\s*$/);
	});

	it('answers the phone line’s Save as Ctrl+S does, the menu on a failure', () => {
		// The line has no menu open, and a failed save's error renders only
		// in the menu: a bare savePlan would put the pill back at Save with
		// no word.
		expect(read('src/lib/components/phone/PlanLine.svelte')).toContain('<PlanSave />');
		const pill = read('src/lib/components/PlanSave.svelte');
		expect(pill).toMatch(/void saveAndAnswer\(\(\) => \{\s*if \(errorHere && shown\) \{\s*return;\s*\}\s*openPlanMenuOnError\(\);/);
		expect(pill).not.toMatch(/\bsavePlan\b/);
	});

	it('leads the phone’s app menu, its row opening the plan menu’s body as the second level', () => {
		const bar = read('src/lib/components/Toolbar.svelte');
		const sheet = bar.slice(bar.indexOf('open={moreOpen}'));
		const plan = sheet.indexOf('<PlanSave errorHere />');
		const account = sheet.indexOf('onclick={openAccountLevel}');
		expect(plan).toBeGreaterThan(0);
		expect(account).toBeGreaterThan(plan);
		expect(sheet).toMatch(/\{#if menuView === 'plan'\}\s*<PlanMenuBody onDone=\{closeAppMenu\} \/>/);
		expect(sheet).toMatch(/onClose=\{closeAppMenu\}\s*onBack=\{menuView === 'app' \? undefined : backToApp\}/);
		expect(sheet).toMatch(/\{:else if menuView === 'account'\}\s*<AccountMenuBody onDone=\{closeAppMenu\} \/>/);
	});

	it('marks the identity row as a level, as the plan row is, and names who is signed in', () => {
		const bar = read('src/lib/components/Toolbar.svelte');
		const row = bar.slice(bar.indexOf('onclick={openAccountLevel}'), bar.indexOf('</button>', bar.indexOf('onclick={openAccountLevel}')));
		expect(row).toContain('aria-label={accountName}');
		expect(row).toMatch(/\{#if accountDoor\}\s*<span class="acct-level"><Icon name="chevron-right" size=\{16\} \/><\/span>/);
		expect(bar).toContain("const accountName = $derived(signedIn() ? t.account.signedInAs(account.email ?? '') : t.account.title);");
	});

	it('leaves the Route tab’s menu to the route, its strip without the plan’s dot', () => {
		const tab = read('src/lib/components/tabs/RouteTab.svelte');
		expect(tab).not.toMatch(/t\.plan\./);
		expect(tab).not.toMatch(/savePlan|newPlan|pickPlanFile|downloadPlanFile|openFlights/);
		expect(read('src/lib/components/tabs/route/RouteStrip.svelte')).not.toMatch(/unstored/);
	});
});
