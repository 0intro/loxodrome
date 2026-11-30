/* The public account route, ?account= (docs/accounts-sync.md): the boot
 * opens the account page signed in, or the login dialog armed to open it,
 * and then the address forgets the parameter, a door rather than a state,
 * so a reload or the address passed on opens the map as it does after any
 * other surface. Every other parameter stays, ?file= above all (the URL
 * wins over storage for routes). App's own loadInitial runs here
 * (tests/helpers/componentCode.ts) over stand-ins for what it calls. */

import { describe, expect, it, vi } from 'vitest';
import { componentCode, run } from './helpers/componentCode';

const app = componentCode('src/App.svelte');
const HASH = '#map=9/45.00000/5.00000';

async function boot(search: string, signed: boolean) {
	const calls: string[] = [];
	const replaceState = vi.fn();
	const load = run<() => Promise<void>>(
		{
			location: { search, pathname: '/', hash: HASH },
			history: { state: { nv: 'base' }, replaceState },
			signedIn: () => signed,
			openAccountModal: () => calls.push('page'),
			openAccountAfterLogin: () => calls.push('armed'),
			openLogin: () => calls.push('login'),
			fetch: () => Promise.resolve({ ok: false, status: 404 }),
			openIncomingBytes: () => Promise.resolve(),
			openFile: { failure: null },
			resumeRoutesRestore: () => {
				calls.push('restore');
				return Promise.resolve();
			},
		},
		`${app.declarations('loadInitial')};\nreturn loadInitial;`,
	);
	await load();
	return { calls, replaceState };
}

describe('?account=', () => {
	it('opens the page signed in, then drops itself from the address', async () => {
		const { calls, replaceState } = await boot('?account=', true);
		expect(calls).toEqual(['page']);
		expect(replaceState).toHaveBeenCalledExactlyOnceWith({ nv: 'base' }, '', `/${HASH}`);
	});

	it('arms the login signed out, then drops itself the same way', async () => {
		const { calls, replaceState } = await boot('?account=', false);
		expect(calls).toEqual(['armed', 'login']);
		expect(replaceState).toHaveBeenCalledExactlyOnceWith({ nv: 'base' }, '', `/${HASH}`);
	});

	it('drops the bare form a sign-in over a shared session leaves with', async () => {
		const { calls, replaceState } = await boot('?account', true);
		expect(calls).toEqual(['page']);
		expect(replaceState.mock.calls[0]?.[2]).toBe(`/${HASH}`);
	});

	it('keeps every other parameter, ?file= included', async () => {
		const { calls, replaceState } = await boot('?account=&file=https://example.org/plan.yaml', true);
		expect(calls).toEqual(['page', 'restore']);
		const url = new URL(String(replaceState.mock.calls[0]?.[2]), 'https://loxodrome.fr');
		expect([...url.searchParams]).toEqual([['file', 'https://example.org/plan.yaml']]);
		expect(url.hash).toBe(HASH);
	});

	it('leaves an address without it alone', async () => {
		expect((await boot('?file=https://example.org/plan.yaml', true)).replaceState).not.toHaveBeenCalled();
		expect((await boot('', true)).replaceState).not.toHaveBeenCalled();
	});
});
