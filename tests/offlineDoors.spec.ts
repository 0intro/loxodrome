/* The doors to Offline data drawn as its rows and its ring: the ring's arc
 * is the queue's progressbar beside a button and decoration inside one (the
 * logo, the app menu's row), and the plan's terrain is one row
 * (components/offline/terrainRow.ts) for the surface and the Route tab, the
 * Route tab's menu ending on the way to Offline data, its download offer the
 * Android shell's. */
import { readFileSync } from 'node:fs';
import { render } from 'svelte/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

interface TerrainFake {
	tiles: number;
	/** This plan's share as planCoverage() answers it: `held` pinned or in a
	 *  held terrain pack, `packed` in a pack. */
	cov: { held: number; total: number; packed: number } | null | 'unread';
	/** What each press's mobile-data question was asked with. */
	asked: (number | null)[];
	manager: boolean;
	state: { status: string; progress: number; count: number; bytes: number; newestTs: number; error: string | null };
}

const terrain = vi.hoisted(
	(): TerrainFake => ({
		tiles: 538,
		cov: 'unread',
		asked: [],
		manager: true,
		state: { status: 'idle', progress: 0, count: 0, bytes: 0, newestTs: 0, error: null },
	}),
);

vi.mock('$lib/state/offlineTerrain.svelte', () => ({
	offlineTerrain: terrain.state,
	plannedTileCount: () => terrain.tiles,
	planCoverage: () => terrain.cov,
	// The module's rule: the share the pins lack, else the whole plan.
	terrainOwedBytes: () =>
		50_000 * (terrain.cov !== null && terrain.cov !== 'unread' ? terrain.cov.total - terrain.cov.held : terrain.tiles),
	// No route, no share: the module's null.
	planRoutePoints: () => (terrain.cov === null ? [] : [[{ lat: 48.75, lon: 2.11 }, { lat: 47.05, lon: 2.37 }]]),
	pinRadiusNM: () => 15,
	cancelTerrainPins: () => undefined,
	downloadTerrainPins: () => undefined,
	removeTerrainPins: () => Promise.resolve(),
}));

vi.mock('$lib/state/mobileDataAsk.svelte', () => ({
	askBeforeMobileData: (_refs: unknown, bytes: number | null, start: () => void) => {
		terrain.asked.push(bytes);
		start();
	},
}));

vi.mock('$lib/state/offlineModal.svelte', () => ({
	offlineManagerAvailable: () => terrain.manager,
	openOffline: () => undefined,
}));

const { default: ProgressRing } = await import('$lib/components/ProgressRing.svelte');
const { manageExtra, terrainRowServed, terrainRowView } = await import('$lib/components/offline/terrainRow');

afterEach(() => {
	terrain.tiles = 538;
	terrain.cov = 'unread';
	terrain.asked = [];
	terrain.manager = true;
	Object.assign(terrain.state, { status: 'idle', progress: 0, count: 0, bytes: 0, newestTs: 0, error: null });
});

describe('the ring', () => {
	it('is the progressbar beside a button, and decoration inside one', () => {
		const bar = render(ProgressRing, { props: { kind: 'arc', fraction: 0.33, label: 'Offline data', valuetext: 'Offline data 33 %' } }).body;
		expect(bar).toMatch(/role="progressbar"[^>]*aria-label="Offline data"[^>]*aria-valuenow="33"/);
		const deco = render(ProgressRing, { props: { kind: 'arc', fraction: 0.33, decorative: true } }).body;
		expect(deco).toContain('aria-hidden="true"');
		expect(deco).not.toContain('role="progressbar"');
	});
});

describe('the toolbar\'s ring', () => {
	it('draws the whole queue\'s share, a track alone with no size known', () => {
		const src = readFileSync('src/lib/components/Toolbar.svelte', 'utf8');
		expect(src).toContain('const queueShare = $derived(queueFigures().fraction);');
		// One job's progress is no share of the queue, which the band says too.
		expect(src).not.toMatch(/queueFigures\(\)\.fraction \?\?/);
		const ring = render(ProgressRing, { props: { kind: 'arc', fraction: null, decorative: true } }).body;
		expect(ring).toContain('class="track');
		expect(ring).not.toContain('class="arc');
	});
});

describe('a ring over its press', () => {
	/* Every ring sits in an absolutely positioned slot, which paints above the
	 * button beside it: a tap on the ring's centre reached the slot and never
	 * the press (measured on the play_phone emulator with a real tap). */
	it('lets a tap through to the button beneath', () => {
		for (const file of ['src/lib/components/offline/OfflineRow.svelte', 'src/lib/components/Toolbar.svelte']) {
			const css = readFileSync(file, 'utf8');
			const rule = /\.ring-slot\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
			expect(rule, file).toContain('position: absolute');
			expect(rule, file).toContain('pointer-events: none');
		}
	});
});

describe('the plan\'s terrain row in the shell', () => {
	const ask = (): void => undefined;

	it('says its scope in the note and its estimate in the status line, before a pin', () => {
		const row = terrainRowView(ask, true);
		expect(row.note).toBe('1 route, 15 NM corridor');
		// Where a pack says its size, so a press swaps the line in place.
		expect(row.status).toBe('538 tiles, about 27 MB');
		expect(row.action).toMatchObject({ kind: 'download', label: 'Download Route corridors, 27 MB' });
	});

	it('reads what of THIS plan the pins hold, the rest offered', () => {
		const pinned = { status: 'ready', count: 538, bytes: 11_000_000, newestTs: Date.parse('2026-11-25') };
		// Another plan's pins alone: the row downloads this one's, its Delete kept.
		Object.assign(terrain.state, pinned);
		terrain.cov = { held: 0, total: 538, packed: 0 };
		let row = terrainRowView(ask, true);
		expect(row.action).toMatchObject({ kind: 'download' });
		expect(row.menu.map((m) => m.label)).toEqual(['Delete the pinned terrain (11 MB)']);
		// A share of this plan: its count, and the missing tiles offered. The
		// pins' 11 MB are partly another plan's, so the line leaves them out.
		terrain.cov = { held: 195, total: 538, packed: 0 };
		row = terrainRowView(ask, true);
		expect(row.status).toBe('195 of 538 tiles pinned, 2026-11-25');
		expect(row.action).toMatchObject({ kind: 'update', label: 'Update Route corridors, 17 MB' });
		// All of it: held.
		terrain.cov = { held: 538, total: 538, packed: 0 };
		row = terrainRowView(ask, true);
		expect(row.status).toBe('538 tiles pinned, 11 MB, 2026-11-25');
		expect(row.action).toBe('held');
	});

	it('leaves to a held terrain pack the tiles it covers, its note naming them', () => {
		terrain.tiles = 200;
		terrain.cov = { held: 338, total: 538, packed: 338 };
		const row = terrainRowView(ask, true);
		expect(row.note).toBe('1 route, 15 NM corridor, 338 tiles in the downloaded terrain');
		expect(row.status).toBe('200 tiles, about 10 MB');
		expect(row.action).toMatchObject({ kind: 'download', label: 'Download Route corridors, 10 MB' });
	});

	it('reads held with nothing to press where a pack covers the plan whole, a failure before it included', () => {
		terrain.tiles = 0;
		terrain.cov = { held: 538, total: 538, packed: 538 };
		let row = terrainRowView(ask, true);
		expect(row).toMatchObject({ note: '1 route, 15 NM corridor', status: 'In the downloaded terrain', action: 'held', state: 'ready' });
		expect(row.menu).toEqual([]);
		Object.assign(terrain.state, { status: 'error', error: 'download' });
		row = terrainRowView(ask, true);
		expect(row).toMatchObject({ status: 'In the downloaded terrain', action: 'held', chip: null });
		// The plan's pins under the pack: their Delete kept.
		Object.assign(terrain.state, { status: 'ready', error: null, count: 538, bytes: 11_000_000, newestTs: Date.parse('2026-11-25') });
		row = terrainRowView(ask, true);
		expect(row.status).toBe('In the downloaded terrain');
		expect(row.menu.map((m) => m.label)).toEqual(['Delete the pinned terrain (11 MB)']);
	});

	it('claims nothing held until this plan\'s share is read', () => {
		Object.assign(terrain.state, { status: 'ready', count: 538, bytes: 11_000_000, newestTs: Date.parse('2026-11-25') });
		const row = terrainRowView(ask, true);
		expect(row.status).toBe('538 tiles pinned, 11 MB, 2026-11-25');
		expect(row.action).toBeNull();
	});

	it('asks about what its press fetches, the share the pins lack', () => {
		Object.assign(terrain.state, { status: 'ready', count: 195, bytes: 4_000_000, newestTs: Date.parse('2026-11-25') });
		terrain.cov = { held: 195, total: 538, packed: 0 };
		const row = terrainRowView(ask, true);
		expect(row.action).toMatchObject({ kind: 'update', label: 'Update Route corridors, 17 MB' });
		if (row.action !== null && row.action !== 'held') {
			row.action.run();
		}
		expect(terrain.asked).toEqual([17_150_000]);
	});

	it('asks before it deletes every pin, whatever plan pinned them', () => {
		Object.assign(terrain.state, { status: 'ready', count: 538, bytes: 11_000_000, newestTs: Date.parse('2026-11-25') });
		terrain.cov = { held: 0, total: 538, packed: 0 };
		const asked: string[] = [];
		const row = terrainRowView((message) => void asked.push(message), true);
		row.menu.find((m) => m.danger)?.run();
		// Where a held pack covers some of the plan, the pins' loss is the rest.
		terrain.cov = { held: 538, total: 538, packed: 538 };
		terrainRowView((message) => void asked.push(message), true)
			.menu.find((m) => m.danger)
			?.run();
		expect(asked).toEqual([
			'Delete all the pinned terrain? Minimum altitudes, the vertical profile and terrain alerts would need a connection again.',
			'Delete all the pinned terrain? Outside the downloaded terrain, minimum altitudes, the vertical profile and terrain alerts would need a connection again.',
		]);
	});

	it('offers the way to Offline data only where the surface serves', () => {
		expect(manageExtra().map((m) => m.label)).toEqual(['Manage offline data']);
		terrain.manager = false;
		expect(manageExtra()).toEqual([]);
	});

	it('ends its menu on what the caller adds, after its own rows', () => {
		Object.assign(terrain.state, { status: 'ready', count: 538, bytes: 11_000_000, newestTs: Date.parse('2026-11-25') });
		const manage = { label: 'Manage offline data', icon: 'download', danger: false, run: () => undefined };
		const row = terrainRowView(ask, true, [manage]);
		expect(row.status).toBe('538 tiles pinned, 11 MB, 2026-11-25');
		expect(row.menu.map((m) => m.label)).toEqual([
			'Pin this plan’s terrain again',
			'Delete the pinned terrain (11 MB)',
			'Manage offline data',
		]);
	});
});

describe('the plan\'s terrain row in a browser', () => {
	const ask = (): void => undefined;
	const held = { status: 'ready', count: 538, bytes: 11_000_000, newestTs: Date.parse('2026-11-25') };

	it('offers no download, and stands only while pins are held', () => {
		const row = terrainRowView(ask, false);
		expect(row.status).toBe('');
		expect(row.action).toBeNull();
		expect(terrainRowServed(row, false)).toBe(false);
		// The shell serves the same plan with its press.
		expect(terrainRowServed(terrainRowView(ask, true), true)).toBe(true);
	});

	it('says what the pins hold of this plan, Delete alone in its menu', () => {
		Object.assign(terrain.state, held);
		// Another plan's pins.
		terrain.cov = { held: 0, total: 538, packed: 0 };
		let row = terrainRowView(ask, false);
		expect(terrainRowServed(row, false)).toBe(true);
		expect(row.status).toBe('0 of 538 tiles pinned, 2026-11-25');
		expect(row.action).toBeNull();
		expect(row.menu.map((m) => m.label)).toEqual(['Delete the pinned terrain (11 MB)']);
		// A share of this plan: its count, the rest offered nowhere.
		terrain.cov = { held: 195, total: 538, packed: 0 };
		row = terrainRowView(ask, false);
		expect(row.status).toBe('195 of 538 tiles pinned, 2026-11-25');
		expect(row.action).toBeNull();
		expect(row.menu.map((m) => m.label)).toEqual(['Delete the pinned terrain (11 MB)']);
		// All of it: held, and no pin again.
		terrain.cov = { held: 538, total: 538, packed: 0 };
		row = terrainRowView(ask, false);
		expect(row.action).toBe('held');
		expect(row.menu.map((m) => m.label)).toEqual(['Delete the pinned terrain (11 MB)']);
	});

	it('invites no route to be pinned', () => {
		Object.assign(terrain.state, held);
		terrain.tiles = 0;
		terrain.cov = null;
		const row = terrainRowView(ask, false);
		expect(row.note).toBe('');
		expect(row.status).toBe('538 tiles pinned, 11 MB, 2026-11-25');
		expect(row.action).toBe('held');
	});

	it('offers no retry after a failure', () => {
		Object.assign(terrain.state, { ...held, status: 'error', error: 'download' });
		terrain.cov = { held: 0, total: 538, packed: 0 };
		const row = terrainRowView(ask, false);
		expect(row.action).toBeNull();
		expect(row.menu.map((m) => m.label)).toEqual(['Delete the pinned terrain (11 MB)']);
	});
});
