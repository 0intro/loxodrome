/* The plan's Save pill (components/PlanSave.svelte) says where the plan
 * stands. Rendered on the server one state at a time, over stand-ins for
 * the facts it reads: Save on the accent's tint with the amber dot while
 * the plan holds unsaved work, a spinner in the dot's place while the save
 * runs, a flat check and Saved over a saved plan as it stands, flat words
 * with nothing to save. Save and Saved share one cell, so the pill keeps
 * its width, and only Save takes a press. */

import { render } from 'svelte/server';
import { describe, expect, it, vi } from 'vitest';
import { componentCode, run } from './helpers/componentCode';
import { cssRulesOf } from './helpers/cssRules';

const FILE = 'src/lib/components/PlanSave.svelte';

const { facts } = vi.hoisted(() => ({
	facts: {
		saving: false,
		canSave: false,
		unsaved: false,
		state: 'empty',
	},
}));

vi.mock('$lib/state/activePlan.svelte', () => ({
	canSavePlan: () => facts.canSave,
	planUnsaved: () => facts.unsaved,
}));
vi.mock('$lib/state/planDocument.svelte', () => ({
	planDocument: {
		get saving() {
			return facts.saving;
		},
	},
	planState: () => facts.state,
	saveAndAnswer: () => Promise.resolve(),
	openPlanMenuOnError: () => {},
}));

const { i18n } = await import('$lib/state/i18n.svelte');
const { default: PlanSave } = await import('$lib/components/PlanSave.svelte');

interface Pill {
	look: 'tint' | 'done' | 'idle';
	disabled: boolean;
	busy: boolean;
	mark: 'dot' | 'spin' | 'check' | null;
	/** A mark's slot laid out, filled or not. */
	slot: boolean;
	shown: string[];
	hidden: string[];
	/** The running words, read and never shown. */
	running: string | null;
	/** Words the screen reader skips. */
	unread: string[];
}

/** The pill as rendered over `f`, the facts left out at rest. */
function pill(f: Partial<typeof facts>, locale: 'en' | 'fr' = 'en'): Pill {
	Object.assign(facts, { saving: false, canSave: false, unsaved: false, state: 'empty' }, f);
	i18n.locale = locale;
	const body = render(PlanSave).body;
	const m = /<button type="button" class="([^"]*)"([^>]*)>([\s\S]*?)<\/button>/.exec(body);
	expect(m).not.toBeNull();
	const [, cls, attrs, inner] = m!;
	const classes = cls.split(/\s+/);
	expect(classes).toContain('btn');
	expect(classes).toContain('save-pill');
	const out: Pill = {
		look: classes.includes('done') ? 'done' : classes.includes('idle') ? 'idle' : 'tint',
		disabled: /aria-disabled="true"/.test(attrs),
		busy: /aria-busy="true"/.test(attrs),
		mark: /class="spin\b/.test(inner) ? 'spin' : /class="dot\b/.test(inner) ? 'dot' : /<svg/.test(inner) ? 'check' : null,
		slot: /class="mark\b/.test(inner),
		shown: [],
		hidden: [],
		running: null,
		unread: [],
	};
	const words = /<span class="words[^"]*">([\s\S]*?)<\/span>\s*$/.exec(inner.replace(/<!--[^]*?-->/g, ''));
	expect(words).not.toBeNull();
	for (const w of words![1].matchAll(/<span([^>]*)>([^<]*)<\/span>/g)) {
		const [, a, text] = w;
		const c = /class="([^"]*)"/.exec(a)?.[1] ?? '';
		if (/\bsr-only\b/.test(c)) {
			out.running = text;
			continue;
		}
		(/\boff\b/.test(c) ? out.hidden : out.shown).push(text);
		if (/aria-hidden="true"/.test(a)) {
			out.unread.push(text);
		}
	}
	return out;
}

describe('the plan’s Save pill', () => {
	it.each([
		['nothing to save', {}, { look: 'idle', disabled: true, busy: false, mark: null, slot: false, shown: ['Save'] }],
		[
			'a plan never saved, a route worth keeping',
			{ canSave: true, unsaved: true, state: 'new' },
			{ look: 'tint', disabled: false, busy: false, mark: 'dot', slot: true, shown: ['Save'] },
		],
		[
			'a saved plan with edits',
			{ canSave: true, unsaved: true, state: 'dirty' },
			{ look: 'tint', disabled: false, busy: false, mark: 'dot', slot: true, shown: ['Save'] },
		],
		[
			'a lossy copy, unchanged: Save with its slot kept for the spinner',
			{ canSave: true, state: 'lossy' },
			{ look: 'tint', disabled: false, busy: false, mark: null, slot: true, shown: ['Save'] },
		],
		[
			'a lossy copy with nothing left to store: never Saved',
			{ state: 'lossy' },
			{ look: 'idle', disabled: true, busy: false, mark: null, slot: false, shown: ['Save'] },
		],
		[
			'the save running',
			{ saving: true, canSave: true, unsaved: true, state: 'new' },
			{ look: 'tint', disabled: true, busy: true, mark: 'spin', slot: true, shown: ['Save'] },
		],
		[
			'a saved plan as it stands',
			{ state: 'saved' },
			{ look: 'done', disabled: true, busy: false, mark: 'check', slot: true, shown: ['Saved'] },
		],
		[
			'a saved plan emptied',
			{ unsaved: true, state: 'dirty' },
			{ look: 'idle', disabled: true, busy: false, mark: 'dot', slot: true, shown: ['Save'] },
		],
	] as const)('%s', (_, f, want) => {
		const p = pill(f);
		expect({ look: p.look, disabled: p.disabled, busy: p.busy, mark: p.mark, slot: p.slot, shown: p.shown }).toEqual(want);
		// The other word stays in the cell, hidden, so the width holds.
		expect([...p.shown, ...p.hidden].sort()).toEqual(['Save', 'Saved']);
	});

	it('reads its running words while the save runs, the shown Save left unread', () => {
		const p = pill({ saving: true, canSave: true, unsaved: true, state: 'new' });
		expect(p.running).toBe('Saving the plan…');
		expect(p.unread).toEqual(['Save']);
		const rest = pill({ canSave: true, unsaved: true, state: 'new' });
		expect(rest.running).toBeNull();
		expect(rest.unread).toEqual([]);
	});

	it('says Saved in French in the same cell', () => {
		const p = pill({ state: 'saved' }, 'fr');
		expect(p.shown).toEqual(['Enregistré']);
		expect(p.hidden).toEqual(['Enregistrer']);
	});

	it('saves on a press only while it offers Save', () => {
		const press = componentCode(FILE).declarations('save');
		for (const [look, calls] of [['save', 1], ['saving', 0], ['saved', 0], ['idle', 0]] as const) {
			const saveAndAnswer = vi.fn();
			run({ look, saveAndAnswer, shown: true, errorHere: false, openPlanMenuOnError: () => {} }, `${press}\nsave();\nreturn null;`);
			expect(saveAndAnswer, look).toHaveBeenCalledTimes(calls);
		}
	});

	it('opens the plan menu on a failure, unless its host says it and is still on screen', () => {
		// The app menu's pill: its sheet says the failure under the state
		// line. Gone from the screen, its press opens the menu as any other
		// pill's does, saveAndAnswer holding the failure back once the
		// press's activation is spent.
		const press = componentCode(FILE).declarations('save');
		const opened = (shown: boolean, errorHere: boolean): number => {
			const openPlanMenuOnError = vi.fn();
			let failure: () => void = () => {};
			const saveAndAnswer = (f: () => void): Promise<void> => {
				failure = f;
				return Promise.resolve();
			};
			run({ look: 'save', saveAndAnswer, shown, errorHere, openPlanMenuOnError }, `${press}\nsave();\nreturn null;`);
			failure();
			return openPlanMenuOnError.mock.calls.length;
		};
		expect(opened(true, false)).toBe(1);
		expect(opened(false, false)).toBe(1);
		expect(opened(true, true)).toBe(0);
		expect(opened(false, true)).toBe(1);
	});

	it('wears the state chip’s ink pair, and keeps its words in one cell', () => {
		const rules = cssRulesOf(FILE);
		const rule = (sel: string) => rules.find((r) => r.selectors.includes(sel))?.decls;
		// The pair tests/contrast.spec.ts holds at AA in both themes.
		expect(rule('.save-pill')?.get('color')).toBe('var(--accent)');
		expect(rule('.save-pill')?.get('background')).toBe('color-mix(in srgb, var(--accent) 13%, var(--surface))');
		expect(rule('.words > span')?.get('grid-area')).toBe('1 / 1');
		expect(rule('.off')?.get('visibility')).toBe('hidden');
	});
});
