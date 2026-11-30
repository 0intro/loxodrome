/* The account page's buttons that start work read their running form from
 * the press to the outcome, absorbing a second press through aria-disabled
 * (visual-language.md). "Download a copy of my data" takes seconds (a full
 * pull, then the zip) and reads "Preparing the copy". Cancel the deletion,
 * Sync now, the two sudo actions while their code is sent and the step's
 * Confirm do the same, and a press while one works starts nothing. The
 * page's own code runs here (tests/helpers/componentCode.ts) over
 * stand-ins. */

import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { componentCode, run } from './helpers/componentCode';

const page = componentCode('src/lib/components/AccountModal.svelte');
const src = readFileSync('src/lib/components/AccountModal.svelte', 'utf-8');

describe("the account page's download", () => {
	it('works once while busy, then rests', async () => {
		let finish: (v: null) => void = () => {};
		const downloadAccountCopy = vi.fn(
			() =>
				new Promise<null>((resolve) => {
					finish = resolve;
				}),
		);
		const m = run<{ downloadData: () => Promise<void>; busy: () => boolean }>(
			{ $state: <T>(v: T): T => v, downloadAccountCopy, flowErr: null },
			`${page.declarations('downloading', 'downloadData')};
			return { downloadData, busy: () => downloading };`,
		);
		const first = m.downloadData();
		expect(m.busy()).toBe(true);
		await m.downloadData();
		expect(downloadAccountCopy).toHaveBeenCalledTimes(1);
		finish(null);
		await first;
		expect(m.busy()).toBe(false);
	});

	it('keeps the button focusable while it works', () => {
		expect(src).toMatch(/<button class="btn acc-busy" aria-disabled=\{downloading\} onclick=\{\(\) => void downloadData\(\)\}>/);
	});
});

describe("the account page's other running buttons", () => {
	it('each reads its running form in the idle label\'s cell, focusable', () => {
		for (const [busy, idle, running] of [
			['busy', 'restoreAccount', 'restoring'],
			['sync.syncing', 'syncNow', 'statusSyncing'],
			["asking === 'everywhere'", 'signOutEverywhere', 'sendingCode'],
			["asking === 'delete'", 'deleteAccount', 'sendingCode'],
			['step.busy', 'sudoConfirm', 'confirming'],
		]) {
			const cell = new RegExp(
				`<span class="acc-label" class:off=\\{${esc(busy)}\\}>\\{t\\.account\\.${idle}\\}</span>\\s*` +
					`<span class="acc-label" class:off=\\{${esc(busy.startsWith('asking') ? busy.replace('===', '!==') : `!${busy}`)}\\}>\\{t\\.account\\.${running}\\}</span>`,
			);
			expect(src, idle).toMatch(cell);
		}
		expect(src).not.toMatch(/(?<!-)disabled=\{(busy|sync\.syncing|step\.busy \|\|)/);
	});

	it('sends one code for a press, a second waiting for it', async () => {
		let answer: () => void = () => {};
		const requestSudoCode = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					answer = resolve;
				}),
		);
		const m = run<{ startSudo: (a: string) => Promise<void>; step: () => unknown }>(
			{ $state: <T>(v: T): T => v, requestSudoCode },
			`let sudo = null;\n${page.declarations('asking', 'startSudo')};\nreturn { startSudo, step: () => sudo };`,
		);
		const first = m.startSudo('delete');
		await m.startSudo('delete');
		await m.startSudo('everywhere');
		expect(requestSudoCode).toHaveBeenCalledOnce();
		answer();
		await first;
		expect(m.step()).toMatchObject({ action: 'delete', busy: false });
	});
});

function esc(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
