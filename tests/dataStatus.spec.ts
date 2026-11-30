/* What a stored generation holds (src/lib/format/dataUpdate.ts dataStatus,
 * Offline data's datasets section): France's AIRAC cycle in force and the
 * next one held, read through the app's one slot picker across the AIRAC
 * date, and the dates of the SUP AIP list, the raptor zones and the
 * aerodrome charts. */

import { describe, expect, it } from 'vitest';
import { DATA_FORMAT } from '$lib/data/dataContract';
import type { DataFileEntry, DataManifest } from '$lib/data/dataManifest';
import { dataStatus } from '$lib/format/dataUpdate';

let shas = 0;
/** A file of its own content, unless `extra` names a content another has. */
const entry = (extra: Partial<DataFileEntry> = {}): DataFileEntry => ({ sha256: `sha${shas++}`, size: 1000, wire: 500, ...extra });

/** A generation holding AIRAC 2611 (in force from 2026-10-29) and 2612's
 *  pre-release (from 2026-11-26), the SIA's local-midnight stamps. */
const m: DataManifest = {
	format: DATA_FORMAT,
	builtAt: '2026-11-20T00:00:00Z',
	files: {
		'fr-airspaces.json': entry({ size: 50_000_000 }),
		'fr-airspaces.meta.json': entry({ effective: '2026-10-29T00:00:00.000+01:00', generatedAt: '2026-10-20T10:00:00Z' }),
		'fr-airspaces.next.json': entry({ size: 49_000_000 }),
		'fr-airspaces.next.meta.json': entry({ effective: '2026-11-26T00:00:00.000+01:00', generatedAt: '2026-11-18T05:30:00Z' }),
		'fr-supaip.meta.json': entry({ generatedAt: '2026-11-19T06:00:00Z' }),
		'fr-zsm.meta.json': entry({ generatedAt: '2026-11-23T04:00:00Z' }),
		'fr-adcharts.meta.json': entry({ effective: '2026-10-29T00:00:00.000+01:00', generatedAt: '2026-10-20T10:00:00Z' }),
	},
};

describe('a stored generation', () => {
	it('holds the cycle in force and the next one before the AIRAC date', () => {
		const s = dataStatus(m, Date.UTC(2026, 10, 24, 12));
		expect([s.airac?.cycle, s.next?.cycle]).toEqual(['2611', '2612']);
		expect([s.supaip, s.zsm, s.charts]).toEqual(['2026-11-19T06:00:00Z', '2026-11-23T04:00:00Z', '2026-10-29T00:00:00.000+01:00']);
		expect(s.asOf).toBe('2026-11-23T04:00:00Z');
		expect(s.bytes).toBe(99_005_000);
	});

	it('puts the next cycle in force on its date, and holds none after it', () => {
		for (const now of [Date.UTC(2026, 10, 26, 0, 0, 1), Date.UTC(2026, 11, 10)]) {
			const s = dataStatus(m, now);
			expect([s.airac?.cycle, s.airac?.effective, s.next]).toEqual(['2612', '2026-11-26T00:00:00.000+01:00', null]);
		}
	});

	it('counts the content two names share once', () => {
		const s = dataStatus({ ...m, files: { 'a.json': entry({ sha256: 'same' }), 'a.next.json': entry({ sha256: 'same' }) } }, Date.UTC(2026, 10, 24));
		expect(s.bytes).toBe(1000);
	});

	it('holds no cycle where no sidecar dates one', () => {
		const s = dataStatus({ ...m, files: { 'airports.json': entry() } }, Date.UTC(2026, 10, 24));
		expect([s.airac, s.next, s.supaip, s.zsm, s.charts, s.asOf]).toEqual([null, null, null, null, null, null]);
	});
});
