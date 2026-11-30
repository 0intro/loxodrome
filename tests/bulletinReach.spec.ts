/* A bulletin by hand (a paste, a file) covers a position where a State
 * whose NOTAMs it holds has a FIR holding it (state/notam.svelte.ts
 * handReach): a zone activated by NOTAM elsewhere may be active. The FIR
 * rings are EUROCONTROL's (pruatlas-firs.json), the zones the shipped rows:
 * LF-R 250 by NOTAM at all times, ED-R 32 A MUNSTER A by NOTAM outside its
 * weekly stretch, EG D201A ABERPORTH activated by NOTAM. */

import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rowToAirspace, type Airspace } from '$lib/data/airspaces';
import type { Publisher } from '$lib/data/publishers';

function rows(file: string, publisher: Publisher, keep: (id: string) => boolean): Airspace[] {
	const d = JSON.parse(readFileSync(`public/data/${file}`, 'utf8')) as { fields: string[]; rows: unknown[][] };
	const at = d.fields.indexOf('id');
	return d.rows.flatMap((r) => {
		const a = keep(String(r[at])) ? rowToAirspace(r, publisher) : null;
		return a ? [a] : [];
	});
}

const FIRS = rows('pruatlas-firs.json', 'pruatlas', (id) => /^(LF|ED|EG)/.test(id));
const ZONES = new Map(
	[
		...rows('fr-airspaces.json', 'fr', (id) => id === 'LFR250'),
		...rows('de-airspaces.json', 'de', (id) => id === 'EDR32A'),
		...rows('uk-airspaces.json', 'uk', (id) => id === 'EGD201A'),
	].map((a) => [a.id, a]),
);
let loaded: Airspace[] = FIRS;

vi.mock('$lib/state/data.svelte', () => ({
	dataState: { airspacesLoaded: true, airportsLoaded: false, supaipLoaded: true },
	getAirspaces: () => loaded,
	getSupaips: () => [],
	supaipByRef: () => null,
	airspaceByKey: () => null,
	getAirports: () => [],
	getNavaids: () => [],
	airportByIdent: () => null,
	airportLookup: () => null,
	firIdentSet: () => new Set(),
	navaidById: () => null,
	ensureAirports: () => Promise.resolve([]),
	ensureAirspaces: () => Promise.resolve(null),
	ensureNavaids: () => Promise.resolve([]),
	ensureSupaip: () => Promise.resolve([]),
}));

// Saturday 28 November 2026 at 10:00 UTC, outside ED-R 32 A's weekly stretch.
const SAT = Date.parse('2026-11-28T10:00:00Z');

// R2724/26, filed under LFEE: a French bulletin.
const FR = `R2724/26
Q) LFEE/QRRCA/IV/BO/W/000/017/4755N00724E002
A) LFEE
B) 2609280000 C) 2611272359
D) MON-FRI H24
E) RESTRICTED AREA LF-R 174 'MEYENHEIM' ACTIVE
F) SFC
G) 1700FT AMSL
`;

// A parachute area filed under EDGG: a German NOTAM.
const DE = `B4711/26 NOTAMN
Q) EDGG/QWPLW/IV/M/W/000/100/5003N00834E005
A) EDGG B) 2611280800 C) 2611281600
E) PJE WI 5NM RADIUS 500300N 0083400E
F) GND G) FL100
`;

// A runway closure filed under EDDK, Cologne, and one under EPWA, Warsaw,
// whose Polish FIR maps to no State the app reads.
const EDDK_NOTAM = `A2345/26 NOTAMN
Q) EDGG/QMRLC/IV/NBO/A/000/999/5052N00708E005
A) EDDK B) 2611280600 C) 2611281800
E) RWY 14L/32R CLSD
`;
const EPWA_NOTAM = `A6789/26 NOTAMN
Q) EPWW/QMRLC/IV/NBO/A/000/999/5210N02058E005
A) EPWA B) 2611280600 C) 2611281800
E) RWY 11/29 CLSD
`;

/** A zone's state at SAT under a bulletin pasted an hour before. */
async function under(text: string, id: string) {
	const { notamState, parseInput } = await import('$lib/state/notam.svelte');
	const { airspaceZone, zoneActivity } = await import('$lib/state/activity.svelte');
	vi.setSystemTime(SAT - 3_600_000);
	notamState.rawText = text;
	parseInput();
	vi.setSystemTime(SAT);
	const v = airspaceZone(ZONES.get(id) as Airspace);
	const z = v ? zoneActivity(v, { fromMs: SAT, toMs: SAT }) : null;
	return [z?.answer.state, z?.answer.reason];
}

describe('a bulletin by hand covers the FIRs of the States whose NOTAMs it holds', () => {
	beforeEach(() => {
		vi.resetModules();
		vi.useFakeTimers({ toFake: ['Date'] });
	});
	afterEach(() => {
		vi.useRealTimers();
		loaded = FIRS;
	});

	it('leaves the German and UK zones by NOTAM may be active under French NOTAMs alone', async () => {
		expect(await under(FR, 'LFR250')).toEqual(['inactive', 'notam-none']);
		expect(await under(FR, 'EDR32A')).toEqual(['activable', 'notam-unbriefed']);
		expect(await under(FR, 'EGD201A')).toEqual(['activable', 'notam-unbriefed']);
	});

	it('covers the German zones under a bulletin holding a German NOTAM', async () => {
		expect(await under(DE, 'EDR32A')).toEqual(['inactive', 'notam-none']);
		expect(await under(DE, 'EGD201A')).toEqual(['activable', 'notam-unbriefed']);
	});

	it('leaves a point outside every loaded FIR uncovered', async () => {
		loaded = [];
		expect(await under(FR, 'LFR250')).toEqual(['activable', 'notam-unbriefed']);
		const { briefedAtNow } = await import('$lib/state/notam.svelte');
		const a = ZONES.get('LFR250') as Airspace;
		expect(briefedAtNow({ lat: (a.bbox.minLat + a.bbox.maxLat) / 2, lon: (a.bbox.minLon + a.bbox.maxLon) / 2, ms: SAT }).miss).toBe('position');
	});
});

describe("an aerodrome's NOTAMs under a bulletin by hand", () => {
	const LFPN = { ident: 'LFPN', lat: 48.75194, lon: 2.10611 };
	const EDDF = { ident: 'EDDF', lat: 50.0333, lon: 8.5706 };
	const EDDK = { ident: 'EDDK', lat: 50.8659, lon: 7.1427 };
	const EPWA = { ident: 'EPWA', lat: 52.1657, lon: 20.9671 };
	const EPKK = { ident: 'EPKK', lat: 50.0777, lon: 19.7848 };

	beforeEach(() => {
		vi.resetModules();
	});
	afterEach(() => {
		loaded = FIRS;
	});

	/** How a bulletin of `text` holds each aerodrome's NOTAMs. */
	async function held(text: string, ...ads: { ident: string; lat: number; lon: number }[]) {
		const { aerodromeBriefed, notamState, parseInput } = await import('$lib/state/notam.svelte');
		notamState.rawText = text;
		parseInput();
		return ads.map((ad) => aerodromeBriefed(ad));
	}

	it('holds those in its reach and those it holds a NOTAM filed under, none elsewhere', async () => {
		expect(await held(FR, LFPN, EDDF)).toEqual(['full', 'none']);
		// With no German FIR loaded, EDDK is held by its own NOTAM alone, as
		// EPWA is, Poland being no State the app reads.
		loaded = FIRS.filter((a) => a.id.startsWith('LF'));
		expect(await held(`${FR}\n${EDDK_NOTAM}\n${EPWA_NOTAM}`, LFPN, EDDF, EDDK, EPWA, EPKK)).toEqual([
			'full',
			'none',
			'full',
			'full',
			'none',
		]);
	});

	it('keeps an aerodrome its panel fetched by name whole', async () => {
		await held(FR);
		const { aerodromeBriefed, notamState } = await import('$lib/state/notam.svelte');
		notamState.aerodromeFetches = {
			EDDF: { source: 'sofia', at: SAT, briefed: { from: SAT, to: SAT }, count: 0, withdrawn: [], unconfirmed: [], kept: [] },
		};
		expect(aerodromeBriefed(EDDF)).toBe('full');
	});
});
