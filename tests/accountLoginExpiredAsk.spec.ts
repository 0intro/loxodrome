/* The 12 h cap reaching a shared session over changes not uploaded yet
 * keeps the data and asks (state/sync.svelte.ts checkSharedExpiry,
 * `sync.expiredPendingAsk`). The session's next request then fails as
 * expired, and an expired session's door is the login dialog, so the
 * dialog says it on its first step: the changes wait, and signing in again
 * with the same address keeps them (another address ends the session). */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en } from '$lib/i18n/en';
import { fr } from '$lib/i18n/fr';

const root = new URL('..', import.meta.url).pathname;
const dialog = readFileSync(join(root, 'src/lib/components/LoginModal.svelte'), 'utf-8');

describe('the login dialog over a shared session the cap ended unsent', () => {
	it('says the changes wait for a sign-in, on the address step, while the ask stands', () => {
		const block = /\{#if stage === 'email' && sync\.expiredPendingAsk\}([\s\S]*?)\{\/if\}/.exec(dialog);
		expect(block, 'the ask is read where the dialog opens').not.toBeNull();
		expect(block?.[1]).toMatch(/<p class="lg-error" role="alert">\{t\.account\.expiredSharedPending\} \{t\.account\.expiredSharedSignIn\}<\/p>/);
	});

	it('says it in both languages', () => {
		for (const a of [en.account, fr.account]) {
			expect(a.expiredSharedPending.length).toBeGreaterThan(0);
			expect(a.expiredSharedSignIn.length).toBeGreaterThan(0);
		}
		expect(fr.account.expiredSharedSignIn).not.toBe(en.account.expiredSharedSignIn);
	});
});
