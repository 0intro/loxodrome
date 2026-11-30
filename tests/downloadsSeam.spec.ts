/* The download service's seam (native/downloads.ts): a start says whether
 * its card is up, so the queue keeps the screen awake otherwise, and the
 * metered reading listens before it reads, so a change between the two
 * still lands. The plugin is a fake behind a mocked @capacitor/core, with
 * fresh module state per case, the handle being parked in the module. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface FakePlugin {
	refuse: boolean;
	/** What a start answers, undefined for a shell from before the answer. */
	up: boolean | undefined;
	/** What `running` answers, or a throw for an older shell. */
	running: boolean | 'throws';
	metered: boolean | undefined;
	calls: string[];
	network: ((e: { metered?: boolean }) => void) | null;
}

const plugin = vi.hoisted((): FakePlugin => ({ refuse: false, up: undefined, running: false, metered: true, calls: [], network: null }));

vi.mock('$lib/native/platform', () => ({ isNativeApp: () => true }));
vi.mock('@capacitor/core', () => ({
	registerPlugin: () => ({
		start: () => {
			plugin.calls.push('start');
			return plugin.refuse ? Promise.reject(new Error('refused')) : Promise.resolve(plugin.up === undefined ? undefined : { up: plugin.up });
		},
		running: () =>
			plugin.running === 'throws' ? Promise.reject(new Error('not implemented')) : Promise.resolve({ running: plugin.running }),
		metered: () => {
			plugin.calls.push('metered');
			return Promise.resolve({ metered: plugin.metered });
		},
		addListener: (event: string, fn: (e: { metered?: boolean }) => void) => {
			plugin.calls.push(`listen ${event}`);
			if (event === 'network') {
				plugin.network = fn;
			}
			return Promise.resolve({ remove: () => Promise.resolve() });
		},
	}),
}));

beforeEach(() => {
	plugin.refuse = false;
	plugin.up = undefined;
	plugin.running = false;
	plugin.metered = true;
	plugin.calls = [];
	plugin.network = null;
	vi.resetModules();
});

const START = {
	title: 'Downloading 1 of 1',
	text: '1.6 GB left',
	progress: 0,
	stopLabel: 'Stop all downloads',
	channel: 'Downloads',
	paused: { title: 'Downloads paused', text: 'Open Loxodrome to resume.' },
};

describe('startDownloadService', () => {
	it('says the card is up, taken down by a stop asked while it started, or refused', async () => {
		const { startDownloadService } = await import('$lib/native/downloads');
		plugin.up = true;
		expect(await startDownloadService(START)).toBe('up');
		plugin.up = false;
		expect(await startDownloadService(START)).toBe('stopped');
		// A shell from before the answer resolves with nothing: up.
		plugin.up = undefined;
		expect(await startDownloadService(START)).toBe('up');
		plugin.refuse = true;
		expect(await startDownloadService(START)).toBe('refused');
	});
});

describe('downloadServiceRunning', () => {
	it('says whether a service runs, and no from a shell without the call', async () => {
		const { downloadServiceRunning } = await import('$lib/native/downloads');
		expect(await downloadServiceRunning()).toBe(false);
		plugin.running = true;
		expect(await downloadServiceRunning()).toBe(true);
		plugin.running = 'throws';
		expect(await downloadServiceRunning()).toBe(false);
	});
});

describe('watchNativeMetered', () => {
	it('listens before it reads, then passes each boolean reading on', async () => {
		const { watchNativeMetered } = await import('$lib/native/downloads');
		const seen: boolean[] = [];
		await watchNativeMetered((m) => seen.push(m));
		expect(plugin.calls).toEqual(['listen network', 'metered']);
		expect(seen).toEqual([true]);
		plugin.network?.({ metered: false });
		plugin.network?.({});
		expect(seen).toEqual([true, false]);
	});
});
