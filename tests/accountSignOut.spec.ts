/* The account popup's sign-out (state/accountMenu.svelte.ts). A keep signs
 * out at once. An erasing sign-out (a shared end, the box ticked) is
 * refused first under a recording in another tab, then asks over what it
 * would lose, on a phone only while the press's activation holds: a
 * question pushed after a user Back would make Chrome for Android's next
 * Back skip the app's entries, and a desktop's takes no entry. A second
 * press of the popup joins the first, and a fresh opening
 * of a host leaves a running flow alone. The account page's Sign out
 * everywhere and Delete my account run the same flow with their server
 * call, which comes after the refusal, the question and the refusal asked
 * again, and before the device signs out, and which never joins a running
 * flow. The engine, the history module and the account are
 * stand-ins here, so what runs is the flow. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { componentCode, run } from './helpers/componentCode';
import { cssRulesOf } from './helpers/cssRules';

interface Rig {
	mode: 'personal' | 'shared';
	pending: number | null;
	unfiled: boolean;
	refusal: 'recording' | 'recording-elsewhere' | null;
	outcome: 'signed-out' | 'recording' | 'recording-elsewhere';
	kept: boolean;
	/** The session still stored on the device (another tab has not ended it). */
	stored: boolean;
	/** A phone, where the question takes a history entry. */
	mobile: boolean;
	/** The refusals the recording check answers in turn, the last one kept. */
	refusals?: ('recording' | 'recording-elsewhere' | null)[];
	calls: string[];
}

async function rig(over: Partial<Rig> = {}) {
	const r: Rig = {
		mode: 'personal',
		pending: 0,
		unfiled: false,
		refusal: null,
		outcome: 'signed-out',
		kept: true,
		stored: true,
		mobile: true,
		calls: [],
		...over,
	};
	vi.resetModules();
	vi.doMock('$lib/ui/backClose', () => ({ activationKept: () => () => r.kept }));
	vi.doMock('$lib/state/account.svelte', () => ({
		account: {
			get mode() {
				return r.mode;
			},
		},
	}));
	vi.doMock('$lib/state/navRecording.svelte', () => ({ unfiledFlight: () => r.unfiled }));
	vi.doMock('$lib/state/ui.svelte', () => ({
		ui: {
			get isMobile() {
				return r.mobile;
			},
		},
	}));
	vi.doMock('$lib/state/sync.svelte', () => ({
		recordingRefusal: () => {
			r.calls.push('refusal');
			return Promise.resolve(r.refusals !== undefined && r.refusals.length > 1 ? (r.refusals.shift() ?? null) : (r.refusals?.[0] ?? r.refusal));
		},
		syncNow: () => {
			r.calls.push('flush');
			return Promise.resolve();
		},
		countPendingDocs: (o?: { personal?: boolean }) => {
			r.calls.push(o?.personal ? 'count personal' : 'count');
			return Promise.resolve(r.pending);
		},
		sessionStillStored: () => r.stored,
		signOutDevice: (o: { wipe: boolean }) => {
			r.calls.push(`sign-out wipe=${o.wipe}`);
			return Promise.resolve(r.outcome);
		},
	}));
	const m = await import('$lib/state/accountMenu.svelte');
	return { r, m };
}

describe("the account popup's sign-out", () => {
	it('signs a keep out at once, counting nothing', async () => {
		const { r, m } = await rig({ pending: 3, unfiled: true });
		expect(await m.signOut()).toBe('signed-out');
		expect(r.calls).toEqual(['flush', 'sign-out wipe=false']);
		expect(m.accountMenu.question).toBeNull();
		expect(m.accountMenu.signingOut).toBe(false);
	});

	it('signs out at once over nothing to lose, the page then leaving', async () => {
		const { r, m } = await rig({ mode: 'shared' });
		expect(await m.signOut()).toBe('leaving');
		expect(r.calls).toEqual(['refusal', 'flush', 'count', 'sign-out wipe=false']);
		// The navigation is under way: the button keeps its running form.
		expect(m.accountMenu.signingOut).toBe(true);
	});

	it('asks over changes unsent, and Cancel signs nothing out', async () => {
		const { r, m } = await rig({ mode: 'shared', pending: 2 });
		const running = m.signOut();
		await vi.waitFor(() => expect(m.accountMenu.question).toEqual({ pending: 2, unfiled: false, end: 'shared', action: 'sign-out' }));
		m.answerSignOut(false);
		expect(await running).toBe('cancelled');
		expect(r.calls).not.toContain('sign-out wipe=false');
		expect(m.accountMenu.question).toBeNull();
		expect(m.accountMenu.signingOut).toBe(false);
	});

	it('signs out on the question’s Sign out', async () => {
		const { r, m } = await rig({ mode: 'shared', pending: null });
		const running = m.signOut();
		await vi.waitFor(() => expect(m.accountMenu.question).not.toBeNull());
		m.answerSignOut(true);
		expect(await running).toBe('leaving');
		expect(r.calls.at(-1)).toBe('sign-out wipe=false');
	});

	it('asks a ticked wipe over a flight the library never took', async () => {
		const { r, m } = await rig({ unfiled: true });
		m.accountMenu.wipe = true;
		const running = m.signOut();
		await vi.waitFor(() => expect(m.accountMenu.question).toEqual({ pending: 0, unfiled: true, end: 'wipe', action: 'sign-out' }));
		m.answerSignOut(true);
		expect(await running).toBe('leaving');
		// Counted with the personal wipe's own inputs.
		expect(r.calls).toEqual(['refusal', 'flush', 'count personal', 'sign-out wipe=true']);
	});

	it('asks nothing once another tab has signed the session out, the end taking the device as it stands', async () => {
		const { r, m } = await rig({ mode: 'shared', pending: 143, stored: false });
		expect(await m.signOut()).toBe('leaving');
		expect(r.calls).toEqual(['refusal', 'flush', 'sign-out wipe=false']);
		expect(m.accountMenu.question).toBeNull();
	});

	it('is refused under a recording in another tab, before any flush', async () => {
		const { r, m } = await rig({ mode: 'shared', pending: 2, refusal: 'recording-elsewhere' });
		expect(await m.signOut()).toBe('refused');
		expect(r.calls).toEqual(['refusal']);
		expect(m.accountMenu.error).toBe('recording-elsewhere');
		expect(m.accountMenu.signingOut).toBe(false);
	});

	it('says a refusal the engine answers, a recording begun under the flush', async () => {
		const { m } = await rig({ outcome: 'recording-elsewhere' });
		expect(await m.signOut()).toBe('refused');
		expect(m.accountMenu.error).toBe('recording-elsewhere');
	});

	it('asks nothing once the press’s activation is spent, and signs nothing out', async () => {
		const { r, m } = await rig({ mode: 'shared', pending: 1 });
		const running = m.signOut();
		// A user Back during the flush.
		r.kept = false;
		expect(await running).toBe('unasked');
		expect(m.accountMenu.question).toBeNull();
		expect(r.calls).not.toContain('sign-out wipe=false');
		expect(m.accountMenu.signingOut).toBe(false);
	});

	it('asks on a desktop whatever came since the press, its question taking no history entry', async () => {
		const { r, m } = await rig({ mode: 'shared', pending: 1, mobile: false });
		const running = m.signOut();
		r.kept = false;
		await vi.waitFor(() => expect(m.accountMenu.question).not.toBeNull());
		m.answerSignOut(false);
		expect(await running).toBe('cancelled');
	});

	it('joins a second press to the first', async () => {
		const { r, m } = await rig();
		const first = m.signOut();
		const second = m.signOut();
		expect(second).toBe(first);
		await first;
		expect(r.calls.filter((c) => c.startsWith('sign-out'))).toHaveLength(1);
	});

	it('starts each opening fresh, a running flow left as it is', async () => {
		const { m } = await rig({ pending: 1 });
		m.accountMenu.wipe = true;
		const running = m.signOut();
		await vi.waitFor(() => expect(m.accountMenu.question).not.toBeNull());
		m.freshAccountMenu();
		expect(m.accountMenu.wipe).toBe(true);
		m.answerSignOut(false);
		await running;
		m.freshAccountMenu();
		expect(m.accountMenu.wipe).toBe(false);
		expect(m.accountMenu.error).toBeNull();
	});
});

describe("the account page's sudo end", () => {
	function call(r: Rig, fail = false): () => Promise<void> {
		return () => {
			r.calls.push('server');
			return fail ? Promise.reject(new Error('wrong-code')) : Promise.resolve();
		};
	}

	it('calls the server after the flush and before the device signs out', async () => {
		const { r, m } = await rig();
		expect(await m.signOut({ wipe: false, before: call(r) })).toBe('signed-out');
		expect(r.calls).toEqual(['flush', 'server', 'sign-out wipe=false']);
	});

	it('is refused under a recording before the server is called', async () => {
		const { r, m } = await rig({ mode: 'shared', refusal: 'recording-elsewhere' });
		expect(await m.signOut({ before: call(r) })).toBe('refused');
		expect(r.calls).toEqual(['refusal']);
	});

	it('asks over work not uploaded before the server is called', async () => {
		const { r, m } = await rig({ mode: 'shared', pending: 1 });
		const running = m.signOut({ before: call(r) });
		await vi.waitFor(() => expect(m.accountMenu.question).not.toBeNull());
		expect(r.calls).not.toContain('server');
		m.answerSignOut(false);
		expect(await running).toBe('cancelled');
		expect(r.calls).not.toContain('server');
		const again = m.signOut({ before: call(r) });
		await vi.waitFor(() => expect(m.accountMenu.question).not.toBeNull());
		m.answerSignOut(true);
		expect(await again).toBe('leaving');
		expect(r.calls.slice(-2)).toEqual(['server', 'sign-out wipe=false']);
	});

	it('takes its own wipe over the popup’s box', async () => {
		const { r, m } = await rig({ unfiled: true });
		m.accountMenu.wipe = true;
		expect(await m.signOut({ wipe: false, before: call(r) })).toBe('signed-out');
		expect(r.calls).toEqual(['flush', 'server', 'sign-out wipe=false']);
	});

	it('is refused before the server call by a recording begun under the question', async () => {
		const { r, m } = await rig({ mode: 'shared', pending: 1, refusals: [null, 'recording-elsewhere'] });
		const running = m.signOut({ before: call(r), action: 'everywhere' });
		await vi.waitFor(() => expect(m.accountMenu.question?.action).toBe('everywhere'));
		m.answerSignOut(true);
		expect(await running).toBe('refused');
		expect(r.calls).not.toContain('server');
		expect(m.accountMenu.error).toBe('recording-elsewhere');
	});

	it('never joins a running sign-out with its server call', async () => {
		const { r, m } = await rig({ mode: 'shared', pending: 1 });
		const popup = m.signOut();
		await vi.waitFor(() => expect(m.accountMenu.question).not.toBeNull());
		expect(await m.signOut({ before: call(r), action: 'delete' })).toBe('unasked');
		m.answerSignOut(false);
		await popup;
		expect(r.calls).not.toContain('server');
	});

	it('ends nothing when the server call fails, and rejects with its error', async () => {
		const { r, m } = await rig();
		await expect(m.signOut({ before: call(r, true) })).rejects.toThrow('wrong-code');
		expect(r.calls).toEqual(['flush', 'server']);
		expect(m.accountMenu.signingOut).toBe(false);
	});
});

describe('the popup while a sign-out runs', () => {
	// The end clears the account before its last waits (the revoke, the walk
	// out of the page): the popup keeps its face, busy, until the flow
	// answers, rather than offer Sign in over a page about to go.
	const root = new URL('..', import.meta.url).pathname;
	const body = componentCode('src/lib/components/AccountMenuBody.svelte');
	const face = (signingOut: boolean, email: string | null, authExpired = false): boolean =>
		run(
			{
				$derived: (v: unknown) => v,
				accountMenu: { signingOut },
				account: { email, authExpired },
				signedIn: () => email !== null,
			},
			`${body.declarations('signedInFace')};\nreturn signedInFace;`,
		);

	it('keeps the signed-in face once the account is cleared under it', () => {
		expect(face(true, null)).toBe(true);
		expect(face(false, null)).toBe(false);
		expect(face(false, 'a@example.org')).toBe(true);
		expect(face(false, 'a@example.org', true)).toBe(false);
	});

	it('shows the address it last showed, the chip still expanded over it', () => {
		const src = readFileSync(join(root, 'src/lib/components/AccountMenuBody.svelte'), 'utf-8');
		expect(src).toMatch(/\{#if !signedInFace\}/);
		expect(src).toMatch(/<p class="ap-address">\{address\}<\/p>/);
		// The head pads its lines to the items' text, PlanMenuBody's head.
		const head = cssRulesOf('src/lib/components/AccountMenuBody.svelte').find((r) => r.selectors.includes('.ap-head'));
		expect(head?.decls.get('padding')).toBe('0 8px');
		expect(src).toMatch(/<div class="ap-head">[\s\S]*<\/div>\s*<div class="ap-sep" aria-hidden="true"><\/div>/);
		// The status line is read with the popup: as a live region it would be
		// spoken every minute and at each document a pass uploads.
		expect(src).toMatch(/<p class="muted small">\{accountStatusText\(\)\}<\/p>/);
		const toolbar = readFileSync(join(root, 'src/lib/components/Toolbar.svelte'), 'utf-8');
		expect(toolbar).toContain('aria-expanded={accountMenu.open ? true : accountDoor ? false : undefined}');
	});
});
