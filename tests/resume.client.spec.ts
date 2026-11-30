/* The record read before its first write and kept current
 * (state/resume.svelte.ts installResume): a page the shell rebuilt, or one
 * Chrome discarded, comes back where the stored record says, a fresh start
 * opens as it always did and writes over it, and a change of panel is
 * written. The APK keeps the record in localStorage, a web tab in its own
 * sessionStorage. The shell's answer is faked (native/resume.ts). */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from './helpers/storage';

const env = vi.hoisted(() => ({ native: true, restored: true }));
vi.mock('$lib/native/platform', () => ({ isNativeApp: () => env.native }));
vi.mock('$lib/native/resume', () => ({ shellRestored: () => Promise.resolve(env.restored) }));

const KEY = 'loxodrome:resume';
const STATION = { kind: 'station', id: 'LFPO', lat: 48.72, lon: 2.38, name: 'Paris Orly' };
const KEPT = { page: 'brief', pageSection: { brief: 'supaip' }, activeTab: 'notams', detail: STATION };

async function boot(
	seed: Record<string, string>,
	document?: { wasDiscarded: boolean },
	mobile = true,
	tab: Record<string, string> = {},
) {
	const storage = memoryStorage(seed);
	const session = memoryStorage(tab);
	vi.stubGlobal('localStorage', storage);
	vi.stubGlobal('sessionStorage', session);
	vi.resetModules();
	const { flushSync } = await import('svelte');
	const { installResume } = await import('$lib/state/resume.svelte');
	const { ui } = await import('$lib/state/ui.svelte');
	// The layout App.svelte stamps before the resume is installed.
	ui.isMobile = mobile;
	// After the imports, which read no such document: only the install asks.
	if (document) {
		vi.stubGlobal('document', document);
	}
	const stop = installResume();
	const stored = () => JSON.parse((env.native ? storage : session).getItem(KEY) ?? 'null') as unknown;
	return { flushSync, ui, stop, stored, storage, session };
}

afterEach(() => {
	env.native = true;
	env.restored = true;
	vi.unstubAllGlobals();
});

describe('installResume', () => {
	it('brings a page the shell rebuilt back where the record says', async () => {
		const { flushSync, ui, stop, stored } = await boot({ [KEY]: JSON.stringify(KEPT) });
		await vi.waitFor(() => expect(ui.detail).toEqual(STATION));
		flushSync();
		expect([ui.page, ui.pageSection.brief, ui.activeTab]).toEqual(['brief', 'supaip', 'notams']);
		expect(stored()).toEqual(KEPT);
		stop();
	});

	// A rebuild before the panel's data has landed comes back to it too: the
	// record keeps the panel it owes while the restore waits.
	it('keeps the panel in the record while its restore waits for its data', async () => {
		const kept = { ...KEPT, detail: { kind: 'notam', entry: 'LFFF A1234/26 0' } };
		const { flushSync, ui, stop, stored } = await boot({ [KEY]: JSON.stringify(kept) });
		await vi.waitFor(() => expect(ui.activeTab).toBe('notams'));
		ui.activeTab = 'route';
		flushSync();
		expect(stored()).toMatchObject({ activeTab: 'route', detail: kept.detail });
		stop();
	});

	it('opens a fresh start as it always did, and writes over the record', async () => {
		env.restored = false;
		const { flushSync, ui, stop, stored } = await boot({ [KEY]: JSON.stringify(KEPT) });
		await vi.waitFor(() => expect(stored()).toMatchObject({ page: null, detail: null }));
		expect(ui.page).toBeNull();
		expect(ui.detail).toBeNull();
		ui.detail = { kind: 'place', id: 'fr:91223', lat: 48.43, lon: 2.16, name: 'Étampes' };
		flushSync();
		expect(stored()).toMatchObject({ detail: { kind: 'place', id: 'fr:91223' } });
		stop();
	});

	it('brings a tab Chrome discarded back, on the web', async () => {
		env.native = false;
		const { ui, stop } = await boot({}, { wasDiscarded: true }, true, { [KEY]: JSON.stringify(KEPT) });
		await vi.waitFor(() => expect(ui.detail).toEqual(STATION));
		expect(ui.page).toBe('brief');
		stop();
	});

	it('brings a desktop tab back to its tab and panel, with no page', async () => {
		env.native = false;
		const { ui, stop } = await boot({}, { wasDiscarded: true }, false, { [KEY]: JSON.stringify(KEPT) });
		await vi.waitFor(() => expect(ui.detail).toEqual(STATION));
		expect([ui.page, ui.activeTab]).toEqual([null, 'notams']);
		stop();
	});

	// Each web tab writes its own record: another tab's, in localStorage,
	// brings a discarded tab back to none of its places, and goes.
	it('brings a discarded web tab back to its own record, never another tab’s', async () => {
		env.native = false;
		const other = { page: 'airports', pageSection: {}, activeTab: 'airports', detail: null };
		const { flushSync, ui, stop, storage, session } = await boot({ [KEY]: JSON.stringify(other) }, { wasDiscarded: true }, false, {
			[KEY]: JSON.stringify(KEPT),
		});
		await vi.waitFor(() => expect(ui.detail).toEqual(STATION));
		expect(ui.activeTab).toBe('notams');
		expect(storage.getItem(KEY)).toBeNull();
		ui.activeTab = 'route';
		flushSync();
		expect(JSON.parse(session.getItem(KEY) ?? 'null')).toMatchObject({ activeTab: 'route' });
		stop();
	});
});
