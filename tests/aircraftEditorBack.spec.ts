/* The aircraft editor's leave question and the Back. A Back with unsaved
 * edits raises the discard question in the editor's own history entry: the
 * question's dialog takes none, and the shell answers that its surface
 * stayed up, so the Back returns to that entry (ui/backClose.ts). A dialog
 * opened by a Back pushed its entry with no user activation, and Chrome for
 * Android's next Back then skipped the editor's entry toward leaving the
 * app over the edits (measured on the Redmi). A Back while the question
 * stands is its Cancel. The components' own code runs here over stand-ins
 * (tests/helpers/componentCode.ts). */

import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { componentCode, run } from './helpers/componentCode';

const EDITOR = 'src/lib/components/AircraftEditorModal.svelte';

describe('the aircraft editor and the Back', () => {
	it('answers a standing question Cancel, else asks the leave guard toward the close', () => {
		const close = componentCode(EDITOR).declarations('requestClose');
		const after = (standing: boolean): { question: unknown; asked: unknown[] } =>
			run(
				{},
				`let question = ${standing ? "{ kind: 'discard', run: () => {} }" : 'null'};
				const asked = [];
				const closeAircraftEditor = () => {};
				const leave = (proceed) => asked.push(proceed === closeAircraftEditor ? 'close' : 'other');
				${close};
				requestClose();
				return { question, asked };`,
			);
		expect(after(true)).toEqual({ question: null, asked: [] });
		expect(after(false)).toEqual({ question: null, asked: ['close'] });
	});

	it('raises its questions in its own entry, their dialog taking none', () => {
		const src = readFileSync(EDITOR, 'utf8');
		const dialog = src.slice(src.indexOf('{#if question}'));
		expect(dialog).toMatch(/<ConfirmDialog[\s\S]*?backEntry=\{false\}[\s\S]*?\/>/);
	});

	it('takes the dialog’s Back entry on a phone unless its host holds one', () => {
		const effect = componentCode('src/lib/components/ConfirmDialog.svelte').callback('$effect', 'registerBackClose');
		const registered = (isMobile: boolean, backEntry: boolean): number => {
			const registerBackClose = vi.fn(() => () => undefined);
			run({ ui: { isMobile }, backEntry, onCancel: () => {}, registerBackClose }, `return (${effect})();`);
			return registerBackClose.mock.calls.length;
		};
		expect(registered(true, true)).toBe(1);
		expect(registered(true, false)).toBe(0);
		expect(registered(false, true)).toBe(0);
	});

	it('closes the dialog on the Back answering nothing, whatever its caller returns', () => {
		// A caller's `() => (answered = true)` returns true, which the stack
		// reads as a surface kept up (ui/backClose.ts).
		const effect = componentCode('src/lib/components/ConfirmDialog.svelte').callback('$effect', 'registerBackClose');
		let closer: (() => unknown) | null = null;
		const onCancel = vi.fn(() => true);
		run(
			{
				ui: { isMobile: true },
				backEntry: true,
				onCancel,
				registerBackClose: (fn: () => unknown) => {
					closer = fn;
					return () => undefined;
				},
			},
			`return (${effect})();`,
		);
		expect(closer).not.toBeNull();
		expect(closer!()).toBeUndefined();
		expect(onCancel).toHaveBeenCalledTimes(1);
	});

	it('has the shell answer whether its surface stayed up after its close', () => {
		const dismiss = componentCode('src/lib/components/SurfaceShell.svelte').declarations('dismiss');
		const answer = (closes: boolean): boolean =>
			run(
				{},
				`let open = true;
				const onClose = () => { if (${closes}) { open = false; } };
				const onEscape = undefined;
				${dismiss};
				return dismiss();`,
			);
		expect(answer(true)).toBe(false);
		expect(answer(false)).toBe(true);
	});
});
