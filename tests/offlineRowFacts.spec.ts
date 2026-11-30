/* The offline manager's rows as facts (offline/managerRows.ts): what each
 * row is doing, folded from its module's view and the queue, and whether the
 * surface serves it at all. */

import { describe, expect, it } from 'vitest';
import { dataRowState, downloadsHeld, owedBytes, packRowState, rowServed, terrainRowState } from '$lib/offline/managerRows';

const idle = { running: false, queued: false, waiting: false };

describe('a pack row', () => {
	it('reads the queue before the archive', () => {
		const held = { status: 'ready' as const, partBytes: 0 };
		expect(packRowState(held, { running: true, queued: false, waiting: false })).toBe('running');
		expect(packRowState(held, { running: false, queued: true, waiting: false })).toBe('queued');
		expect(packRowState(held, idle)).toBe('ready');
	});

	it('stays ready through an update that kept a part', () => {
		expect(packRowState({ status: 'ready', partBytes: 40_000_000 }, idle)).toBe('ready');
	});

	it('reads a part without an archive as paused', () => {
		expect(packRowState({ status: 'none', partBytes: 40_000_000 }, idle)).toBe('paused');
		expect(packRowState({ status: 'none', partBytes: 0 }, idle)).toBe('none');
		expect(packRowState(undefined, idle)).toBe('none');
	});

	it('reads the head of a waiting queue as waiting, its part kept', () => {
		const word = { running: false, queued: true, waiting: true };
		expect(packRowState({ status: 'none', partBytes: 40_000_000 }, word)).toBe('waiting');
		expect(packRowState({ status: 'ready', partBytes: 40_000_000 }, word)).toBe('waiting');
		expect(terrainRowState({ status: 'idle', count: 120 }, word)).toBe('waiting');
		expect(dataRowState({ failed: false, held: true }, word)).toBe('waiting');
	});

	it('keeps a failure until the queue takes the job again', () => {
		expect(packRowState({ status: 'error', partBytes: 0 }, idle)).toBe('error');
		expect(packRowState({ status: 'error', partBytes: 0 }, { running: false, queued: true, waiting: false })).toBe('queued');
	});
});

describe('the terrain row', () => {
	it('is held while any tile is pinned, the plan unread, and never paused', () => {
		expect(terrainRowState({ status: 'ready', count: 881 }, idle)).toBe('ready');
		expect(terrainRowState({ status: 'idle', count: 0 }, idle)).toBe('none');
		expect(terrainRowState({ status: 'error', count: 400 }, idle)).toBe('error');
		expect(terrainRowState({ status: 'ready', count: 881 }, { running: true, queued: false, waiting: false })).toBe('running');
	});

	it('reads THIS plan\'s share once the plan is read, never another plan\'s pins', () => {
		expect(terrainRowState({ status: 'ready', count: 538, plan: { held: 0, total: 881 } }, idle)).toBe('none');
		expect(terrainRowState({ status: 'ready', count: 538, plan: { held: 412, total: 881 } }, idle)).toBe('ready');
		expect(terrainRowState({ status: 'ready', count: 881, plan: { held: 881, total: 881 } }, idle)).toBe('ready');
	});
});

describe('the datasets row', () => {
	it('reads the queue, then the failure, then the generation held', () => {
		expect(dataRowState({ failed: true, held: true }, { running: false, queued: true, waiting: false })).toBe('queued');
		expect(dataRowState({ failed: true, held: true }, idle)).toBe('error');
		expect(dataRowState({ failed: false, held: true }, idle)).toBe('ready');
		expect(dataRowState({ failed: false, held: false }, idle)).toBe('none');
	});
});

describe('a row the surface serves', () => {
	const row = { canDownload: false, canDelete: false, canDiscard: false, state: 'none' as const };

	it('is absent with nothing to offer and nothing held', () => {
		expect(rowServed(row)).toBe(false);
	});

	it('shows for a download, a delete, a discard or a job under way', () => {
		expect(rowServed({ ...row, canDownload: true })).toBe(true);
		expect(rowServed({ ...row, canDelete: true })).toBe(true);
		expect(rowServed({ ...row, canDiscard: true })).toBe(true);
		for (const state of ['running', 'queued', 'waiting', 'error'] as const) {
			expect(rowServed({ ...row, state })).toBe(true);
		}
		expect(rowServed({ ...row, state: 'paused' })).toBe(false);
	});
});

describe('the Layers door\'s count', () => {
	it('counts every family downloaded, the datasets and the terrain beside the packs', () => {
		expect(downloadsHeld({ packs: [], dataBytes: 0, terrain: { count: 0, bytes: 0 } })).toEqual({ count: 0, bytes: 0 });
		// The shell holds its datasets from the first start: something is downloaded.
		expect(downloadsHeld({ packs: [], dataBytes: 106_000_000, terrain: { count: 0, bytes: 0 } })).toEqual({
			count: 1,
			bytes: 106_000_000,
		});
		expect(
			downloadsHeld({ packs: [1_611_761_357, 176_915_228], dataBytes: 106_000_000, terrain: { count: 538, bytes: 11_000_000 } }),
		).toEqual({ count: 4, bytes: 1_611_761_357 + 176_915_228 + 106_000_000 + 11_000_000 });
	});
});

describe('what packs still owe', () => {
	it('sums their sizes less their parts, and knows nothing with one size unknown', () => {
		expect(owedBytes([])).toBe(0);
		expect(owedBytes([{ sizeBytes: 1_600_000_000, partBytes: 600_000_000 }, { sizeBytes: 380_000_000, partBytes: 0 }])).toBe(1_380_000_000);
		// Update all over one pack of unknown size asks, as that pack's own press does.
		expect(owedBytes([{ sizeBytes: 380_000_000, partBytes: 0 }, { sizeBytes: null, partBytes: 0 }])).toBeNull();
	});
});
