/* The ?account= deep link's one-shot (state/accountModal.svelte.ts): a link
 * that boots signed out arms it and opens the login dialog, and the login's
 * success opens the account page. A login closed without signing in
 * drops it, so a later sign-in in the same page opens no account page
 * unasked. A dismissal at the merge question answers Not now, and one over
 * the running sign-in only hides the dialog, the sign-in's end deciding.
 * The dialog's own code runs here over stand-ins
 * (tests/helpers/componentCode.ts). */

import { describe, expect, it, vi } from 'vitest';
import { componentCode, run } from './helpers/componentCode';

describe("the ?account= link's one-shot", () => {
	it('goes with a login closed unsigned', async () => {
		const shot = await import('$lib/state/accountModal.svelte');
		const login = await import('$lib/state/loginModal.svelte');
		shot.openAccountAfterLogin();
		login.openLogin();
		login.closeLogin();
		expect(shot.afterLoginArmed()).toBe(false);
	});

	it("opens the account screen after a successful login, taken before the dialog's close drops it", () => {
		const finish = componentCode('src/lib/components/LoginModal.svelte').declarations('finish');
		const opened = vi.fn();
		let armed = true;
		const take = (): boolean => {
			const was = armed;
			armed = false;
			return was;
		};
		run(
			{
				// closeLogin, the dialog's onClose, drops the one-shot.
				onClose: () => {
					take();
				},
				takeAfterLogin: take,
				openAccountModal: opened,
			},
			`${finish};\nfinish();`,
		);
		expect(opened).toHaveBeenCalledTimes(1);
	});
});

describe('a login dismissed after it has started signing in', () => {
	const dialog = componentCode('src/lib/components/LoginModal.svelte');

	/** The dialog's submit, finish and dismissal over stand-ins: `first`
	 *  is what the engine's sign-in answers once its verify and first pass
	 *  are done, held until `land` runs. */
	function rig(o: { unadopted: number; fails?: boolean }) {
		let armed = true;
		const calls: string[] = [];
		let land: () => void = () => {};
		const take = (): boolean => {
			const was = armed;
			armed = false;
			return was;
		};
		const api = run<{ submitCode: () => Promise<void>; dismiss: () => void; stage: () => string }>(
			{
				$state: (v: unknown) => v,
				account: { mode: 'personal' },
				sync: { unadopted: o.unadopted },
				email: 'a@example.org',
				code: '123456',
				remember: true,
				afterLoginArmed: () => armed,
				takeAfterLogin: take,
				onClose: () => {
					calls.push('close');
					take();
				},
				hideLogin: () => calls.push('hide'),
				openAccountModal: () => calls.push('page'),
				refusalText: () => () => 'refused',
				wordApi: () => () => 'failed',
				signIn: () =>
					new Promise((resolve, reject) => {
						land = () => (o.fails ? reject(new Error('400')) : resolve({ kind: 'signed-in', created: false, differentAccount: false }));
					}),
			},
			`${dialog.declarations('stage', 'busy', 'leaving', 'hidden', 'flowErr', 'mergeDifferent', 'mergeCount', 'finish', 'dismiss', 'submitCode')};
			return { submitCode, dismiss, stage: () => stage };`,
		);
		return { api, calls, land: () => land(), armed: () => armed };
	}

	it('hides the dialog over the running sign-in, whose end opens the page', async () => {
		const { api, calls, land } = rig({ unadopted: 0 });
		const submitted = api.submitCode();
		api.dismiss();
		expect(calls).toEqual(['hide']);
		land();
		await submitted;
		expect(calls).toEqual(['hide', 'close', 'page']);
	});

	it('leaves the merge question to the page when the dialog is hidden', async () => {
		const { api, calls, land } = rig({ unadopted: 3 });
		const submitted = api.submitCode();
		api.dismiss();
		land();
		await submitted;
		expect(api.stage()).not.toBe('merge');
		expect(calls).toEqual(['hide', 'close', 'page']);
	});

	it('answers Not now at the merge question, the page opening', async () => {
		const { api, calls, land } = rig({ unadopted: 3 });
		const submitted = api.submitCode();
		land();
		await submitted;
		expect(api.stage()).toBe('merge');
		api.dismiss();
		expect(calls).toEqual(['close', 'page']);
	});

	it('drops the one-shot when the hidden sign-in fails', async () => {
		const { api, calls, land, armed } = rig({ unadopted: 0, fails: true });
		const submitted = api.submitCode();
		api.dismiss();
		land();
		await submitted;
		expect(calls).toEqual(['hide']);
		expect(armed()).toBe(false);
	});

	it('closes as before when nothing runs', () => {
		const { api, calls, armed } = rig({ unadopted: 0 });
		api.dismiss();
		expect(calls).toEqual(['close']);
		expect(armed()).toBe(false);
	});
});
