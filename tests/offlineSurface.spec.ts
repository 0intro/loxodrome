/* Offline data as the Android shell renders it (OfflineModal.svelte): what a
 * press says to a screen reader, the running ring as a progressbar, the
 * regions' folds, the band's hidden face, and the editions waiting said at
 * the top, every family's, where "Update all" sat in the charts' section
 * and counted a new VAC edition as a chart. */
import { readFileSync } from 'node:fs';
import { render } from 'svelte/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/native/platform', () => ({ isNativeApp: () => true }));
vi.mock('$lib/map/baseLayers', () => ({ baseLayerDef: () => ({ label: 'Plan IGN' }) }));
vi.mock('$lib/map/chartOverlays', () => ({
	CHART_LAYERS: [
		{ id: 'fr500', group: 'france', label: 'SIA OACI 1/500 000', coverageKey: 'fr500Coverage', archive: 'https://charts.example/fr500/archive' },
		{ id: 'es500', group: 'europe', label: 'ENAIRE VFR 1/500 000', coverageKey: 'es500Coverage', archive: 'https://charts.example/es500/archive' },
	],
	CHART_GROUP_ORDER: ['france', 'europe', 'us'],
	availableChartLayers: () => [],
}));

const { t } = await import('$lib/state/i18n.svelte');
const { openOffline } = await import('$lib/state/offlineModal.svelte');
const { offlineCharts } = await import('$lib/state/offlineCharts.svelte');
const { offlineDocs } = await import('$lib/state/offlineDocs.svelte');
const { offlineQueue } = await import('$lib/state/offlineQueue.svelte');
const { default: OfflineModal } = await import('$lib/components/OfflineModal.svelte');
type PackView = import('$lib/state/offlineCharts.svelte').PackView;

const view = (extra: Partial<PackView> = {}): PackView => ({
	status: 'none' as const,
	progress: 0,
	sizeBytes: 1_611_761_357,
	heldBytes: 0,
	partBytes: 0,
	downloadedAt: null,
	updateAvailable: false,
	error: null,
	errorStatus: null,
	...extra,
});

function html(): string {
	openOffline();
	return render(OfflineModal).body;
}

const text = (h: string): string =>
	h
		.replace(/<!--[^]*?-->/g, '')
		// A date or scale kept whole sits in an inline span, part of its line.
		.replace(/<span class="whole[^"]*">([^<]*)<\/span>/g, '$1')
		.replace(/<[^>]+>/g, ' ')
		.replace(/[ \t\r\n]+/g, ' ')
		.trim();

afterEach(() => {
	offlineCharts.packs = {};
	offlineDocs.packs = {};
	offlineQueue.running = null;
	offlineQueue.queue = [];
	offlineQueue.progress = 0;
	offlineQueue.busy = false;
});

describe('a row\'s press', () => {
	it('names the verb, the item and the size', () => {
		offlineCharts.packs.fr500 = view();
		const h = html();
		expect(h).toContain('aria-label="Download SIA OACI 1/500 000, 1.6 GB"');
		expect(h).toContain('title="Download SIA OACI 1/500 000, 1.6 GB"');
	});

	it('runs in a ring that is the progressbar, its words the status line', () => {
		offlineCharts.packs.fr500 = view({ status: 'downloading', progress: 0.42, partBytes: 676_939_770 });
		offlineQueue.running = { kind: 'chart', id: 'fr500' };
		const h = html();
		expect(h).toMatch(/role="progressbar"[^>]*aria-label="SIA OACI 1\/500 000"[^>]*aria-valuenow="42"[^>]*aria-valuetext="42 %, 677 MB of 1.6 GB"/);
		expect(h).toContain('aria-label="Pause SIA OACI 1/500 000"');
	});

	it('says a held copy\'s update failed, and offers Retry, the copy still served', () => {
		offlineCharts.packs.fr500 = view({
			status: 'ready',
			heldBytes: 1_611_761_357,
			downloadedAt: '2026-11-02T08:00:00Z',
			updateAvailable: true,
			error: 'download',
			errorStatus: 503,
		});
		const h = html();
		expect(text(h)).toContain('Failed');
		expect(text(h)).toContain('HTTP 503');
		expect(h).toContain('aria-label="Retry SIA OACI 1/500 000"');
		expect(h).not.toContain('aria-label="Update SIA OACI 1/500 000');
		offlineCharts.packs.fr500 = view({ status: 'ready', heldBytes: 1_611_761_357, updateAvailable: true, error: 'quota' });
		expect(text(html())).toContain(t.offline.errors.quota);
	});

	it('keeps Delete in the ⋮ of a held copy, named after the row', () => {
		offlineCharts.packs.fr500 = view({ status: 'ready', heldBytes: 1_611_761_357, downloadedAt: '2026-11-02T08:00:00Z' });
		const h = html();
		expect(h).toContain('aria-label="More for SIA OACI 1/500 000"');
		expect(text(h)).toContain('Offline copy 2026-11-02, 1.6 GB');
	});
});

describe('the regions', () => {
	it('open France when nothing is held, the others folded', () => {
		offlineCharts.packs.fr500 = view();
		offlineCharts.packs.es500 = view({ sizeBytes: 825_710_171 });
		const h = html();
		expect(h).toMatch(/aria-expanded="true"[^>]*aria-controls="offline-group-france"/);
		expect(h).toMatch(/aria-expanded="false"[^>]*aria-controls="offline-group-europe"/);
		expect(text(h)).toContain('Rest of Europe 1 chart, 826 MB');
	});

	it('say a region\'s size once every chart\'s is known, its count alone before', () => {
		offlineCharts.packs.fr500 = view();
		offlineCharts.packs.es500 = view({ sizeBytes: null });
		const t = text(html());
		expect(t).toContain('Rest of Europe 1 chart ENAIRE');
		expect(t).not.toContain('1 chart, 1 MB');
	});

	it('open a region holding a chart', () => {
		offlineCharts.packs.fr500 = view();
		offlineCharts.packs.es500 = view({ status: 'ready', sizeBytes: 825_710_171, heldBytes: 825_710_171 });
		const h = html();
		expect(h).toMatch(/aria-expanded="true"[^>]*aria-controls="offline-group-europe"/);
		expect(h).toMatch(/aria-expanded="false"[^>]*aria-controls="offline-group-france"/);
		expect(text(h)).toContain('Rest of Europe 1 of 1 on this device');
	});
});

describe('the band', () => {
	/** Each face's aria-hidden and its words, in order: the storage, then
	 *  the queue. */
	function faces(h: string): { hidden: string; words: string }[] {
		const parts = h.split(/(?=<div class="face)/).slice(1);
		return parts.map((f) => ({
			hidden: /^<div class="face[^"]*"[^>]*aria-hidden="(\w+)"/.exec(f)?.[1] ?? '?',
			words: text(f),
		}));
	}

	it('hides its queue face from screen readers at rest, and its storage face while the queue works', () => {
		offlineCharts.packs.fr500 = view({ status: 'ready', heldBytes: 1_611_761_357 });
		let [rest, busy] = faces(html());
		expect(rest.hidden).toBe('false');
		expect(rest.words).toContain('1.6 GB on this device');
		expect(busy.hidden).toBe('true');

		offlineQueue.busy = true;
		offlineQueue.running = { kind: 'chart', id: 'es500' };
		[rest, busy] = faces(html());
		expect(rest.hidden).toBe('true');
		expect(busy.hidden).toBe('false');
		expect(busy.words).toContain('Downloading 1 of 1');
	});
});

describe('the editions waiting', () => {
	it('are said at the top for every family, a VAC edition alone outside the charts', () => {
		offlineCharts.packs.fr500 = view({ status: 'ready', heldBytes: 1_611_761_357 });
		offlineDocs.packs['fr-vac'] = {
			...view({ status: 'ready', sizeBytes: 176_915_228, heldBytes: 176_000_000, updateAvailable: true }),
			files: 471,
			missing: 0,
			cycle: null,
			stale: false,
		};
		const t = text(html());
		const notice = t.indexOf('1 new edition, 177 MB Update all');
		expect(notice).toBeGreaterThan(-1);
		expect(notice).toBeLessThan(t.indexOf('Aeronautical charts'));
	});
});

describe('the band', () => {
	it('names Stop all in full beside its short words, and leaves a size unknown with no value', () => {
		offlineQueue.busy = true;
		offlineQueue.running = { kind: 'chart', id: 'fr500' };
		offlineQueue.runningSize = null;
		const h = html();
		expect(h).toMatch(/<button[^>]*aria-label="Stop all downloads"[^>]*>Stop all<\/button/);
		const bar = /<div class="bar[^"]*"[^>]*role="progressbar"[^>]*>/.exec(h)?.[0] ?? '';
		expect(bar).toContain('aria-valuetext=');
		expect(bar).not.toContain('aria-valuenow');
		expect(h).toContain('<p class="sr-only');
		offlineQueue.runningSize = null;
	});

	it('says a run\'s end, its completions shown and its failures heard', async () => {
		const { runEnd } = await import('$lib/state/offlineQueueText');
		const chart = { kind: 'chart', id: 'fr500' } as const;
		const doc = { kind: 'doc', id: 'fr-vac' } as const;
		expect(runEnd({ settled: 2, done: [chart], doneBytes: 1_611_761_357, failed: [doc] })).toEqual({
			shown: '1 download complete, 1.6 GB',
			said: '1 download complete, 1.6 GB. 1 download failed',
		});
		expect(runEnd({ settled: 1, done: [], doneBytes: 0, failed: [doc] })).toEqual({ shown: null, said: '1 download failed' });
		expect(runEnd({ settled: 1, done: [], doneBytes: 0, failed: [] })).toEqual({ shown: null, said: '' });
	});
});

describe('a row\'s lines', () => {
	it('keeps every status line to one line in every state, its words in its title', () => {
		// A line that wrapped at rest would lose one at the press, and every
		// row below would move.
		const css = readFileSync('src/lib/components/offline/OfflineRow.svelte', 'utf8');
		const rule = /\.pack-status:not\(\.extra\)\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
		expect(rule).toContain('white-space: nowrap');
		expect(rule).toContain('text-overflow: ellipsis');
		offlineCharts.packs.fr500 = view({ status: 'ready', heldBytes: 1_611_761_357, downloadedAt: '2026-10-29T08:00:00.000Z' });
		expect(html()).toMatch(/class="pack-status[^"]*"[^>]*title="Offline copy 2026-10-29, 1.6 GB"/);
	});

	it('says what a document pack lacks in its note, its status line saying its copy', () => {
		offlineDocs.packs['fr-vac'] = {
			...view({ status: 'ready', sizeBytes: 176_915_228, heldBytes: 176_000_000, downloadedAt: '2026-11-20T08:00:00.000Z' }),
			files: 471,
			missing: 3,
			cycle: null,
			stale: false,
		};
		const h = html();
		expect(text(h)).toContain('helistation. 3 documents not published by the SIA.');
		expect(h).toMatch(/class="pack-status[^"]*"[^>]*title="471 documents, 176 MB, 2026-11-20"/);
	});

	it('says 0 MB held from the press, never an empty figure', () => {
		offlineCharts.packs.fr500 = view({ status: 'downloading', progress: 0, partBytes: 0 });
		offlineQueue.running = { kind: 'chart', id: 'fr500' };
		expect(text(html())).toContain('0 %, 0 MB of 1.6 GB');
	});

	it('keeps an empty status line on a row with a press, its size unknown', () => {
		offlineCharts.packs.fr500 = view({ sizeBytes: null });
		const h = html();
		const at = h.indexOf('data-key="chart/fr500"');
		expect(at).toBeGreaterThan(0);
		const next = h.indexOf('data-key=', at + 1);
		const row = h.slice(at, next < 0 ? undefined : next);
		expect(row).toContain('aria-label="Download SIA OACI 1/500 000"');
		expect(row).toContain('class="pack-status');
	});
});
