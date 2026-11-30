/* A deletion whose end reloads the page (a shared session, or the step's
 * "Remove my data from this device" ticked) says its date before the end
 * runs: the page's signed-out face, which says it after a keep, goes with
 * the document. The page's own submitSudo runs here
 * (tests/helpers/componentCode.ts) over stand-ins for the server and the
 * sign-out flow, which runs the server call as its before step. */

import { describe, expect, it } from 'vitest';
import { componentCode, run } from './helpers/componentCode';

const page = componentCode('src/lib/components/AccountModal.svelte');

const DATE = Date.UTC(2026, 11, 5);

async function confirm(action: 'delete' | 'everywhere', mode: 'personal' | 'shared', wipe = false): Promise<string[]> {
	const calls: string[] = [];
	const submit = run<() => Promise<void>>(
		{
			sudo: { action, code: '123456', busy: false, err: null, wipe },
			accountToken: () => 'token',
			account: { mode },
			accountMenu: { error: null },
			flowErr: null,
			deleteNotice: null,
			t: {},
			wordApi: (e: unknown) => () => String(e),
			signOutEverywhere: () => {
				calls.push('server everywhere');
				return Promise.resolve();
			},
			deleteAccount: () => {
				calls.push('server delete');
				return Promise.resolve(DATE);
			},
			acknowledge: (date: number) => {
				calls.push(`said ${date === DATE ? 'the date' : date}`);
				return Promise.resolve();
			},
			signOut: async (o: { wipe: boolean; before: () => Promise<void> }) => {
				await o.before();
				calls.push(`end wipe=${o.wipe}`);
				return 'leaving';
			},
		},
		`${page.declarations('submitSudo')};\nreturn submitSudo;`,
	);
	await submit();
	return calls;
}

describe('a deletion whose end reloads', () => {
	it('says its date between the server call and the end, on a shared computer', async () => {
		expect(await confirm('delete', 'shared')).toEqual(['server delete', 'said the date', 'end wipe=false']);
	});

	it('says it when the step removes this device’s data', async () => {
		expect(await confirm('delete', 'personal', true)).toEqual(['server delete', 'said the date', 'end wipe=true']);
	});

	it('leaves a keep to the page’s signed-out face', async () => {
		expect(await confirm('delete', 'personal')).toEqual(['server delete', 'end wipe=false']);
	});

	it('says nothing for Sign out everywhere', async () => {
		expect(await confirm('everywhere', 'shared')).toEqual(['server everywhere', 'end wipe=false']);
	});
});
