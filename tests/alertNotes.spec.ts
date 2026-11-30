/* The pilot's note is an input of the alerts' evaluation like the briefing
 * (state/airspaceAlert.svelte.ts): clearing a note with the playhead still
 * brings its zone's alert back at once, a promotion being instant (a
 * demotion holds DEMOTE_HOLD_MS of playhead time). */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupAip } from '$lib/data/supaip';
import type { TrackPoint } from '$lib/nav/trace';
import { fromTriple } from '$lib/vertical/limits';

// The flight: 7 July 2026 at 10:00 UTC, inside ZRT TEST at 800 ft.
const T = Date.parse('2026-07-07T10:00:00Z');

const RING: [number, number][] = [
	[48.6, 2.4],
	[48.6, 2.8],
	[49.0, 2.8],
	[49.0, 2.4],
];

// 100/2026 creates ZRT TEST, activable on 7 July from 08:00 to 12:00.
const SUP: SupAip = {
	id: 'metropole-2026-100',
	title: '100/2026',
	number: 100,
	year: 2026,
	region: 'metropole',
	descriptionFr: '',
	descriptionEn: '',
	lieu: '',
	urlPdf: '',
	urlPdfEn: '',
	validFrom: '2026-07-01',
	validTo: '2026-07-31',
	ifr: true,
	vfr: true,
	airac: false,
	fir: ['LFFF'],
	adhp: [],
	zones: [
		{
			name: 'ZRT TEST',
			geometry: { type: 'polygon', ring: RING },
			bbox: { minLat: 48.6, minLon: 2.4, maxLat: 49.0, maxLon: 2.8 },
			lower: ['HEI', '0', 'FT'],
			upper: ['ALT', '5500', 'FT'],
			vLower: fromTriple(['HEI', '0', 'FT']),
			vUpper: fromTriple(['ALT', '5500', 'FT']),
			geometrySource: 'pdf-polygon',
			sameAs: '',
			exclusions: [],
			excluded: [],
			standing: [],
			activations: [{ date: '2026-07-07', from: '08:00', to: '12:00', mode: 'activable' }],
		},
	],
	bbox: { minLat: 48.6, minLon: 2.4, maxLat: 49.0, maxLon: 2.8 },
	geometrySource: 'pdf-polygon',
	parseConfidence: 'high',
	warnings: [],
	contacts: [],
	penetration: { kind: 'conditional', text: '' },
	manager: '',
	phones: [],
};

// The datasets the evaluation's signature compares by identity, stable as
// the store's own.
const SUPS = [SUP];
const NONE: never[] = [];

vi.mock('$lib/map/terrain', () => ({
	elevationFtAt: () => Promise.resolve(300),
	peekElevationFtAt: () => undefined,
}));
vi.mock('$lib/state/data.svelte', () => ({
	dataState: { airspacesLoaded: true, airportsLoaded: false, supaipLoaded: true },
	getAirspaces: () => NONE,
	getSupaips: () => SUPS,
	supaipByRef: (number: number, year: number) => (number === 100 && year === 2026 ? SUP : null),
	getAirports: () => NONE,
	getNavaids: () => NONE,
	airportByIdent: () => null,
	airportLookup: () => null,
	firIdentSet: () => new Set(),
	navaidById: () => null,
	ensureAirports: () => Promise.resolve([]),
	ensureAirspaces: () => Promise.resolve(null),
	ensureNavaids: () => Promise.resolve([]),
	ensureSupaip: () => Promise.resolve([SUP]),
}));
vi.mock('$lib/state/routeTerrain.svelte', () => ({ routeTerrainSamples: () => null }));

/** A short airborne trace inside the zone ending at T. */
function trace(): TrackPoint[] {
	const pts: TrackPoint[] = [];
	for (let i = 0; i < 20; i++) {
		pts.push({
			lat: 48.8 + i * 0.001,
			lon: 2.6,
			altFt: 800,
			timeMs: T - (19 - i) * 1000,
			speedKt: 60,
			trackDeg: 0,
		});
	}
	return pts;
}

describe("the pilot's note in the alerts", () => {
	beforeEach(() => {
		vi.resetModules();
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(T);
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it('alerts again as soon as the note is cleared, the playhead still', async () => {
		const { importTrace } = await import('$lib/state/navRecording.svelte');
		const { airspaceAlerts } = await import('$lib/state/airspaceAlert.svelte');
		const notes = await import('$lib/state/zoneNotes.svelte');
		notes.setZoneNote('metropole-2026-100#0', { state: 'inactive', notedAtMs: T - 120_000, untilMs: T + 2 * 3_600_000, unit: 'PARIS INFO', name: 'ZRT TEST' });
		importTrace(trace(), 'msl');
		const state = () => airspaceAlerts()?.alerts.find((a) => a.volume.id === 'metropole-2026-100#0')?.activityState ?? null;
		expect(state()).toBe(null);
		notes.clearZoneNote('metropole-2026-100#0');
		expect(state()).toBe('activable');
	});
});
