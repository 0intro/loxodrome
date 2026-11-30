/* Whether a sign-out asks before it runs, and what it says
 * (sync/signOut.ts, components/accountText.ts). Only a sign-out that
 * erases can lose work, a shared session's end or the personal wipe, and
 * it asks only over what it would lose: documents the next pass would
 * push, a count the stores could not give, a flight the library never
 * took. A personal sign-out that keeps the data signs out at once, every
 * document staying on the device. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { en } from '$lib/i18n/en';
import { fr } from '$lib/i18n/fr';
import { SHARED_SESSION_MS, sharedSessionEndMs, signOutQuestion, type SignOutAction } from '$lib/sync/signOut';
import { componentCode, run } from './helpers/componentCode';

// The status line's sources: the question's words read neither, and the real
// modules pull Leaflet in, which a node spec cannot load.
vi.mock('$lib/state/notam.svelte', () => ({ notamState: { tick: 0 } }));
vi.mock('$lib/state/sync.svelte', () => ({ sync: {} }));

const root = new URL('..', import.meta.url).pathname;
const worker = readFileSync(join(root, 'account-api/worker.ts'), 'utf-8');

type Input = Parameters<typeof signOutQuestion>[0];

describe('whether a sign-out asks', () => {
	const cases: [string, Input, ReturnType<typeof signOutQuestion>][] = [
		['a keep with changes unsent', { shared: false, wipe: false, pending: 3, unfiled: false }, null],
		['a keep with the count unread and a flight unfiled', { shared: false, wipe: false, pending: null, unfiled: true }, null],
		['a shared end with nothing to lose', { shared: true, wipe: false, pending: 0, unfiled: false }, null],
		['a wipe with nothing to lose', { shared: false, wipe: true, pending: 0, unfiled: false }, null],
		['a shared end with changes unsent', { shared: true, wipe: false, pending: 2, unfiled: false }, { pending: 2, unfiled: false, end: 'shared', action: 'sign-out' }],
		['a shared end with the count unread', { shared: true, wipe: false, pending: null, unfiled: false }, { pending: null, unfiled: false, end: 'shared', action: 'sign-out' }],
		['a wipe over a flight unfiled', { shared: false, wipe: true, pending: 0, unfiled: true }, { pending: 0, unfiled: true, end: 'wipe', action: 'sign-out' }],
		['a wipe with changes unsent', { shared: false, wipe: true, pending: 1, unfiled: false }, { pending: 1, unfiled: false, end: 'wipe', action: 'sign-out' }],
		['a shared end with the box ticked', { shared: true, wipe: true, pending: 1, unfiled: false }, { pending: 1, unfiled: false, end: 'shared', action: 'sign-out' }],
	];
	for (const [name, input, want] of cases) {
		it(name, () => {
			expect(signOutQuestion(input)).toEqual(want);
		});
	}
});

describe('what the question says', () => {
	async function words(): Promise<typeof import('$lib/components/accountText').signOutQuestionText> {
		return (await import('$lib/components/accountText')).signOutQuestionText;
	}

	it('names the loss, then what the end erases, in both languages', async () => {
		const say = await words();
		for (const a of [en.account, fr.account]) {
			expect(say({ pending: 2, unfiled: true, end: 'shared', action: 'sign-out' }, a)).toBe(`${a.signOutPending(2)} ${a.signOutUnfiled} ${a.signOutShared}`);
			expect(say({ pending: null, unfiled: false, end: 'wipe', action: 'sign-out' }, a)).toBe(`${a.pendingUnknown} ${a.signOutRemoves}`);
			expect(say({ pending: 0, unfiled: true, end: 'wipe', action: 'sign-out' }, a)).toBe(`${a.signOutUnfiled} ${a.signOutRemoves}`);
		}
	});

	it('tells a wipe what it removes, never that the data stays', async () => {
		const say = await words();
		for (const a of [en.account, fr.account]) {
			expect(say({ pending: 1, unfiled: false, end: 'wipe', action: 'sign-out' }, a)).not.toContain(a.signOutKeep);
		}
	});

	it('promises a deletion nothing the account keeps', async () => {
		const say = await words();
		for (const a of [en.account, fr.account]) {
			expect(say({ pending: 1, unfiled: false, end: 'wipe', action: 'delete' }, a)).toBe(`${a.signOutPending(1)} ${a.deleteRemoves}`);
		}
	});
});

describe("the shared session's end line", () => {
	it('names the UTC day of an end on another day, French saying "le"', async () => {
		const { sessionEndText } = await import('$lib/components/accountText');
		const { fmtDayMonth, i18n } = await import('$lib/state/i18n.svelte');
		const evening = Date.UTC(2026, 10, 29, 18, 0);
		expect(sessionEndText(Date.UTC(2026, 10, 29, 20, 40), Date.UTC(2026, 10, 29, 8, 40))).toMatch(
			/^This session ends by itself at 20:40Z \(\d\d:\d\d\)\.$/,
		);
		const morning = Date.UTC(2026, 10, 30, 6, 0);
		expect(sessionEndText(morning, evening)).toMatch(
			new RegExp(`^This session ends by itself at ${fmtDayMonth('2026-11-30')} 06:00Z \\(\\d\\d:\\d\\d\\)\\.$`),
		);
		i18n.locale = 'fr';
		try {
			expect(sessionEndText(morning, evening)).toMatch(
				new RegExp(`^Cette session se termine d’elle-même le ${fmtDayMonth('2026-11-30').replace('.', '\\.')} 06:00Z \\(\\d\\d:\\d\\d\\)\\.$`),
			);
			expect(sessionEndText(Date.UTC(2026, 10, 29, 20, 40), Date.UTC(2026, 10, 29, 8, 40))).toMatch(/ à 20:40Z /);
		} finally {
			i18n.locale = 'en';
		}
	});
});

describe('the press a question answers', () => {
	it('is the popup by default, and the page names its own', () => {
		const base = { shared: true, wipe: false, pending: 1, unfiled: false };
		expect(signOutQuestion(base)?.action).toBe('sign-out');
		expect(signOutQuestion({ ...base, action: 'everywhere' })?.action).toBe('everywhere');
		expect(signOutQuestion({ ...base, action: 'delete' })?.action).toBe('delete');
	});

	it('names the answer in AccountHost, whose dialog asks over it', () => {
		const host = componentCode('src/lib/components/AccountHost.svelte');
		expect(host.attributeOf('ConfirmDialog', 'confirmLabel')).toBe('(answer)');
		const answer = (action: SignOutAction): string =>
			run({ $derived: (v: unknown) => v, accountMenu: { question: { action } }, t: en }, `${host.declarations('answer')};\nreturn answer;`);
		expect(answer('sign-out')).toBe(en.account.signOutAction);
		expect(answer('everywhere')).toBe(en.account.signOutEverywhere);
		expect(answer('delete')).toBe(en.account.deleteAccount);
	});
});

describe('the end of a shared session', () => {
	it("is the Worker's absolute cap from the sign-in", () => {
		const m = /const SESSION_SHARED_MS = (\d+) \* 3_600_000;/.exec(worker);
		expect(m, 'SESSION_SHARED_MS moved in account-api/worker.ts').not.toBeNull();
		expect(SHARED_SESSION_MS).toBe(Number(m?.[1]) * 3_600_000);
		expect(sharedSessionEndMs(1_000)).toBe(1_000 + SHARED_SESSION_MS);
	});

	it('is unknown for an account stored with no sign-in time', () => {
		expect(sharedSessionEndMs(0)).toBeNull();
	});
});
