/* The Account screen's figures (`/v1/account`, and the pending count, which
 * lists and hashes every document) refresh as the screen opens and after
 * each settled sync while it is open. LazySurface keeps the screen mounted
 * once opened, and its effect fetched them again after every sync with the
 * screen closed. The effect itself runs here (tests/helpers/componentCode.ts)
 * over stand-ins for what it reads. */

import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { componentCode, run } from './helpers/componentCode';

const modal = componentCode('src/lib/components/AccountModal.svelte');

/** The figures' effect run once, as the screen stands: how often it asked. */
function asked(open: boolean, signed = true, expired = false): number {
	const refreshInfo = vi.fn();
	const effect = run<() => void>(
		{
			sync: { lastSyncMs: 1 },
			accountModal: { open },
			signedIn: () => signed,
			account: { authExpired: expired },
			refreshInfo,
		},
		`return ${modal.callback('$effect', 'refreshInfo')};`,
	);
	effect();
	return refreshInfo.mock.calls.length;
}

describe("the Account screen's figures", () => {
	it('refresh while the screen is open', () => {
		expect(asked(true)).toBe(1);
	});

	it('wait while the screen is closed', () => {
		expect(asked(false)).toBe(0);
	});

	it('wait for a signed-in session that has not expired', () => {
		expect(asked(true, false)).toBe(0);
		expect(asked(true, true, true)).toBe(0);
	});

	it('stay the screen’s: the account popup, opened at every visit, fetches none of them', () => {
		for (const file of ['src/lib/components/AccountMenuBody.svelte', 'src/lib/components/AccountHost.svelte']) {
			expect(readFileSync(file, 'utf-8'), file).not.toMatch(/\b(fetchAccount|countPendingDocs)\b/);
		}
	});
});

describe("the Account page's state, one account's", () => {
	/** The page's account follow over its own state, started for `first`. */
	function page(first: string | null) {
		const account = { userId: first };
		const api = run<{ follow: () => void; seen: () => Record<string, unknown> }>(
			{ account },
			`let info = { sessions: [] };
			let infoErr = null;
			let pending = 3;
			let holdings = { plans: 1 };
			let deleteNotice = 5;
			let shownFor = account.userId;
			const follow = ${modal.callback('$effect', 'shownFor')};
			return { follow, seen: () => ({ info, pending, holdings, deleteNotice }) };`,
		);
		return { account, ...api };
	}

	it("starts the next account from nothing, never the last one's devices and figures", () => {
		const p = page('u1');
		p.follow();
		expect(p.seen()).toEqual({ info: { sessions: [] }, pending: 3, holdings: { plans: 1 }, deleteNotice: 5 });
		p.account.userId = null;
		p.follow();
		// Signed out after a deletion that kept the data, the notice stays.
		expect(p.seen()).toEqual({ info: null, pending: 0, holdings: null, deleteNotice: 5 });
		p.account.userId = 'u2';
		p.follow();
		expect(p.seen().deleteNotice).toBeNull();
	});

	it('drops an answer for an account signed out meanwhile', () => {
		const src = modal.declarations('refreshInfo');
		expect(src).toMatch(/const got = await fetchAccount\(token\);\s*\/\/[^\n]*\n\s*if \(accountToken\(\) !== token\) \{\s*return;/);
		expect(src).toMatch(/if \(accountToken\(\) === token\) \{\s*pending = count;/);
	});
});

describe("the Account page's status", () => {
	it('says why the devices are missing when /account fails', async () => {
		const refresh = run<() => Promise<{ info: unknown; infoErr: (() => string) | null }>>(
			{
				account: { status: 'active' },
				accountToken: () => 'T',
				holdingsOf: () => null,
				readSyncRegistry: () => ({}),
				fetchAccount: () => Promise.reject(new TypeError('Failed to fetch')),
				countPendingDocs: () => Promise.resolve(0),
				markAuthExpired: () => undefined,
				ApiError: class extends Error {},
				wordApi: (e: Error) => () => e.message,
			},
			`let info = null;\nlet infoErr = null;\nlet pending = 0;\nlet holdings = null;\n${modal.declarations('refreshInfo')};\nreturn async () => { await refreshInfo(); return { info, infoErr }; };`,
		);
		const out = await refresh();
		expect(out.info).toBeNull();
		expect(out.infoErr?.()).toBe('Failed to fetch');
		expect(readFileSync('src/lib/components/AccountModal.svelte', 'utf-8')).toMatch(
			/\{#if info === null && infoErr !== null\}\s*<p class="acc-error" role="alert">\{infoErr\(\)\}<\/p>/,
		);
	});

	/** refreshInfo over stand-ins, the device holding `held` and the server
	 *  answering `served`. */
	async function refreshed(held: string, served: string) {
		const account = { status: held };
		const setAccountStatus = vi.fn((s: string) => {
			account.status = s;
		});
		const syncNow = vi.fn(() => Promise.resolve());
		const refresh = run<() => Promise<void>>(
			{
				account,
				accountToken: () => 'T',
				holdingsOf: () => null,
				readSyncRegistry: () => ({}),
				fetchAccount: () => Promise.resolve({ status: served, quotaBytes: 1, bytesUsed: 0, sessions: [] }),
				liftHoldsWithin: () => undefined,
				countPendingDocs: () => Promise.resolve(0),
				markAuthExpired: () => undefined,
				ApiError: Error,
				setAccountStatus,
				syncNow,
			},
			`let info = null;\nlet infoErr = null;\nlet pending = 0;\nlet holdings = null;\n${modal.declarations('refreshInfo')};\nreturn refreshInfo;`,
		);
		await refresh();
		return { account, setAccountStatus, syncNow };
	}

	it("follows the server's, a deletion cancelled from another device resuming the passes", async () => {
		const r = await refreshed('pending_delete', 'active');
		expect(r.account.status).toBe('active');
		expect(r.syncNow).toHaveBeenCalledOnce();
	});

	it('writes nothing when they agree', async () => {
		const r = await refreshed('active', 'active');
		expect(r.setAccountStatus).not.toHaveBeenCalled();
		expect(r.syncNow).not.toHaveBeenCalled();
	});
});

describe('an opening of the Account page', () => {
	/** The page's reset at an opening, over a sudo step `busy` or not. */
	function reopened(busy: boolean): unknown {
		return run<unknown>(
			{ accountModal: { open: true }, untrack: (f: () => unknown) => f() },
			`let sudo = { action: 'delete', code: '123456', busy: ${busy}, err: null, wipe: false };
			let renaming = true;
			let flowErr = {};
			let wasOpen = false;
			(${modal.callback('$effect', 'wasOpen')})();
			return sudo;`,
		);
	}

	it('starts at rest', () => {
		expect(reopened(false)).toBeNull();
	});

	it('keeps a step still running, whose answer it then says', () => {
		expect(reopened(true)).toMatchObject({ busy: true, code: '123456' });
	});
});

describe("the Account page's rename box", () => {
	it('takes the focus and a name, and gives the focus back to its button', async () => {
		const src = readFileSync('src/lib/components/AccountModal.svelte', 'utf-8');
		expect(src).toMatch(/class="search acc-rename"\s*aria-label=\{t\.account\.renameDevice\}\s*use:autofocus/);
		const focus = vi.fn();
		const end = run<() => boolean>(
			{ tick: () => Promise.resolve(), renameBtn: { focus } },
			`let renaming = true;\n${modal.declarations('endRename')};\nreturn () => (endRename(), renaming);`,
		);
		expect(end()).toBe(false);
		await Promise.resolve();
		expect(focus).toHaveBeenCalledOnce();
	});
});
