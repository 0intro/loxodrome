/* The first download in a session that held no data (docs/data-updates.md,
 * "The read"): every /data/ read before it fails as a failure worth asking
 * again, never as a file the site lacks, and the commit's retryDataNow
 * lands the same reads without a reload. Through the real loader, its
 * retry and the store, over a fake Cache Storage holding the committed
 * file. */

import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DATA_FORMAT } from '$lib/data/dataContract';
import type { DataManifest } from '$lib/data/dataManifest';
import { setDataSource } from '$lib/data/dataSource';
import { sha256Hex } from '$lib/offline/dataDownload';
import { fakeCaches } from './helpers/cacheStorageFake';

afterEach(async () => {
	(await import('$lib/state/dataRetry.svelte')).resetDataRetryForTest();
	setDataSource(null);
	vi.unstubAllGlobals();
});

describe('a session with no data', () => {
	it('fails its reads as worth asking again, and lands them once the first generation commits', async () => {
		vi.stubGlobal('caches', fakeCaches().caches);
		const store = await import('$lib/offline/dataStore');
		const retry = await import('$lib/state/dataRetry.svelte');
		const ref = await import('$lib/state/referenceData.svelte');
		setDataSource((url) => store.readStored(url));

		await expect(ref.ensureFaaDesignators()).rejects.toThrow('no aeronautical data on this device');
		expect(ref.referenceDataState.designatorsLoaded).toBe(false);
		expect(ref.isKnownDesignator('C172')).toBeNull();

		const bytes = readFileSync('public/data/faa-designators.json');
		const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
		const sha = await sha256Hex(body);
		await store.putContent(sha, body, 'application/json');
		const m: DataManifest = {
			format: DATA_FORMAT,
			builtAt: '2026-11-24T11:00:00Z',
			files: { 'faa-designators.json': { sha256: sha, size: bytes.byteLength, wire: bytes.byteLength } },
		};
		await expect(store.commitGeneration(m)).resolves.toEqual({ adopted: true });

		await retry.retryDataNow();
		await vi.waitFor(() => expect(ref.referenceDataState.designatorsLoaded).toBe(true));
		expect(ref.isKnownDesignator('C172')).toBe(true);
	});
});
