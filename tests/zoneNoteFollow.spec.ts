/* A pilot's note on a supplement zone follows its zone when a new
 * generation of the datasets renumbers the zones (state/zoneNotes.svelte.ts
 * followZones, called by state/data.svelte.ts as it publishes the
 * supplements, before their revision moves). The earlier session noted ZRT
 * BRAVO, the second zone. The new generation puts a zone in front, so
 * BRAVO is the third and ALPHA the second: the note must sit on BRAVO, and
 * ALPHA reads none. run-2026-001 renumbered its zones this way between two
 * builds. */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { memoryStorage } from './helpers/storage';

const SUP = 'metropole-2026-093';
const T = Date.UTC(2026, 10, 23, 10);
const RING: [number, number][] = [
	[43.0, -0.1],
	[43.0, 0.1],
	[43.2, 0.1],
	[43.2, -0.1],
];

/** A row of fr-supaip.json in its positional layout (cmd/supaip/api.go
 *  outputFields), every zone over the same square. */
function row(id: string, names: string[]): unknown[] {
	const zones = names.map((name) => ({
		name,
		geometry: { type: 'polygon', ring: RING },
		bbox: [43.0, -0.1, 43.2, 0.1],
		lower: null,
		upper: null,
		geometrySource: 'pdf-polygon',
		activations: [],
	}));
	return [id, '093/2026', 'metropole', '', '', '', '', '', '', false, false, false, [], [], zones, null, 'none', 'none', [], '', [], null, ''];
}

const stored = {
	[`${SUP}#1`]: { state: 'inactive', notedAtMs: T, untilMs: T + 6 * 3_600_000, unit: 'BLOIS INFO', name: 'ZRT BRAVO' },
};

beforeAll(() => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(T);
	vi.stubGlobal('localStorage', memoryStorage({ 'loxodrome:zone-notes': JSON.stringify(stored) }));
	vi.stubGlobal('fetch', (url: unknown) =>
		Promise.resolve(
			new Response(
				JSON.stringify(
					String(url).includes('fr-supaip')
						? { fields: [], rows: [row(SUP, ['ZRT NEW', 'ZRT ALPHA', 'ZRT BRAVO'])] }
						: { fields: [], rows: [] },
				),
				{ status: 200, headers: { 'content-type': 'application/json' } },
			),
		),
	);
});

afterAll(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('a note on a renumbered supplement zone', () => {
	it('sits on its zone before any reader sees the new zones', async () => {
		const { dataState, ensureSupaip } = await import('$lib/state/data.svelte');
		const { planScope } = await import('$lib/state/planScope.svelte');
		const { clearZoneNote, followZones, setZoneNote, zoneNote, zoneNotes } = await import('$lib/state/zoneNotes.svelte');
		const revision = dataState.revision.supaip;
		let revisionAtFollow: number | null = null;
		planScope.zoneNotes = {
			note: (id) => zoneNote(id),
			all: () => zoneNotes.byZone,
			set: (id, n) => setZoneNote(id, n),
			clear: clearZoneNote,
			follow: (zonesOf) => {
				revisionAtFollow = dataState.revision.supaip;
				followZones(zonesOf);
			},
		};
		await ensureSupaip();
		expect(revisionAtFollow).toBe(revision);
		expect(zoneNote(`${SUP}#1`)).toBeNull();
		expect(zoneNote(`${SUP}#2`)?.name).toBe('ZRT BRAVO');
	});

	it('keeps the box of the zone a panel takes it on, which tells zones named alike apart', async () => {
		const { componentCode, run } = await import('./helpers/componentCode');
		const code = componentCode('src/lib/components/detail/ZoneNote.svelte');
		const set = vi.fn();
		const volume = { id: `${SUP}#2`, name: 'ZRT BRAVO', bbox: { minLat: 43, minLon: -0.1, maxLat: 43.2, maxLon: 0.1 } };
		const take = run<(state: 'active' | 'inactive') => void>(
			{ volume, notes: { set }, untilTyped: '', unitTyped: '', defaultUnit: 'BLOIS INFO', defaultUntilMs: T + 3_600_000, nextClockMs: () => null },
			`${code.declarations('take')}; return take;`,
		);
		take('inactive');
		expect(set).toHaveBeenCalledWith(volume.id, expect.objectContaining({ name: 'ZRT BRAVO', box: volume.bbox }));
	});
});
