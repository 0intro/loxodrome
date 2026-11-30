/* The datasets' contract with the applications already released
 * (src/lib/data/dataContract.ts, docs/data-updates.md "The contract"): the
 * committed datasets keep it, a file that breaks it is refused, and its
 * records are the readers' own tables, so a value a builder adds reaches a
 * reader that knows it. The build applies the same function to the
 * datasets it serves (vite.data.ts). */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
	AIRPORT_ACCESS,
	AIRPORT_TYPES,
	AIRSPACE_CLASSES,
	AIRSPACE_TYPES,
	AIXM_STATUS_WORDS,
	contractProblems,
	datasetKind,
	envelopeProblems,
	FUEL_FLAGS,
	FUEL_SCOPES,
	missingFiles,
	NATURE_REFS,
	NATURE_TYPES,
	NAVAID_TYPES,
	OBSTACLE_TYPES,
	PHONE_UNITS,
	VERTICAL_CODES,
	VERTICAL_UNITS,
} from '$lib/data/dataContract';
import { AIRSPACE_CATEGORY, AIRSPACE_CLASS_DESC, airspaceCategory } from '$lib/data/airspaces';
import { STATUS } from '$lib/data/aixmActivity';
import { CONDITIONS, SCOPES } from '$lib/data/fuel';
import { AIRPORT_KINDS } from '$lib/map/airportVisibility';
import { PHONE_UNIT_ORDER } from '$lib/data/atsPhones';
import { natureMinAltLabel, natureTypeLabel, type Nature } from '$lib/data/nature';
import { loadNavaids, NAVAID_LABELS } from '$lib/data/navaids';
import { OBSTACLE_LABELS } from '$lib/data/obstacles';
import { seasonEnd } from '$lib/data/zsm';
import { fromTriple } from '$lib/vertical/limits';

const DATA = join(process.cwd(), 'public', 'data');
const read = (name: string): unknown => JSON.parse(readFileSync(join(DATA, name), 'utf8'));
const datasets = readdirSync(DATA).filter((n) => n.endsWith('.json') && !n.endsWith('.meta.json'));

/** The files no record covers, by decision: object documents the
 *  application reads by key. */
const UNRECORDED = ['faa-designators.json', 'terrain.json'];

describe('the committed datasets', () => {
	it('keep the contract', () => {
		const problems = datasets.flatMap((n) => contractProblems(n, read(n)));
		expect(problems).toEqual([]);
	});

	it('each answer to a record, the object documents aside', () => {
		expect(datasets.filter((n) => datasetKind(n) === null).sort()).toEqual(UNRECORDED);
	});

	it('hold every file the application requires', () => {
		const names = new Set(readdirSync(DATA));
		for (const sheet of readdirSync(join(DATA, 'aircraft'), { recursive: true }) as string[]) {
			names.add(`aircraft/${sheet}`);
		}
		expect(missingFiles(names, read('aircraft.meta.json'))).toEqual([]);
	});
});

describe('a dataset that breaks the contract', () => {
	const doc = (fields: string[], rows: unknown[][] = []) => ({ fields, rows });
	const airspaceFields = (read('fr-airspaces.json') as { fields: string[] }).fields;
	const row = (over: Record<number, unknown> = {}): unknown[] => {
		const r: unknown[] = ['LFR1', 'R', 'R 1', '', ['STD', '95', 'FL'], ['SFC', '0', ''], null, null, '', '', '', [], [], '', null];
		for (const [i, v] of Object.entries(over)) {
			r[Number(i)] = v;
		}
		return r;
	};

	it('is refused for a column inserted, renamed, removed or appended unrecorded', () => {
		const inserted = [...airspaceFields.slice(0, 2), 'colour', ...airspaceFields.slice(2)];
		const renamed = airspaceFields.map((f) => (f === 'ring' ? 'shape' : f));
		const removed = airspaceFields.filter((f) => f !== 'name');
		const appended = [...airspaceFields, 'colour'];
		for (const fields of [inserted, renamed, removed, appended]) {
			expect(contractProblems('xx-airspaces.json', doc(fields)), fields.join()).toHaveLength(1);
		}
		// A list shorter than its record is an older builder's, read alike.
		expect(contractProblems('xx-airspaces.json', doc(airspaceFields.slice(0, 13)))).toEqual([]);
	});

	it('is refused for a header its kind does not record', () => {
		expect(contractProblems('xx-navaids.json', { ...doc(['id']), legFields: ['a'] })).toHaveLength(1);
	});

	it('is refused for a value no reader knows, named once with its count', () => {
		const rows = [row({ 1: 'ZZZ' }), row({ 1: 'ZZZ' }), row({ 4: ['ASFC', '1000', 'FT'] }), row({ 5: ['HEI', '0', 'YD'] })];
		expect(contractProblems('xx-airspaces.json', doc(airspaceFields, rows))).toEqual([
			'xx-airspaces.json: type "ZZZ" is a value no reader knows (2 rows)',
			'xx-airspaces.json: upper code "ASFC" is a value no reader knows (1 row)',
			'xx-airspaces.json: lower unit "YD" is a value no reader knows (1 row)',
		]);
		const navaids = doc(['id', 'type'], [['n', 'GLS']]);
		expect(contractProblems('xx-navaids.json', navaids)).toHaveLength(1);
		const obstacles = doc(['id', 'type'], [['o', 'balloon']]);
		expect(contractProblems('xx-obstacles.json', obstacles)).toHaveLength(1);
		expect(contractProblems('xx-airspaces.json', doc(airspaceFields, [row({ 3: 'C/D' })]))).toEqual([
			'xx-airspaces.json: class "C/D" is a value no reader knows (1 row)',
		]);
		const nature = doc(['id', 'type', 'name', 'lat', 'lon', 'minAlt', 'minAltRef'], [['n', 'PARK', '', 0, 0, 1000, 'QFE']]);
		expect(contractProblems('fr-nature.json', nature)).toEqual([
			'fr-nature.json: type "PARK" is a value no reader knows (1 row)',
			'fr-nature.json: minAltRef "QFE" is a value no reader knows (1 row)',
		]);
	});

	it("is refused for a supplement's status, limit or role no reader knows", () => {
		const fields = (read('fr-supaip.json') as { fields: string[] }).fields;
		const sup = (zone: Record<string, unknown>, phones: unknown = null): unknown[] => {
			const r: unknown[] = fields.map(() => null);
			r[fields.indexOf('zones')] = [zone];
			r[fields.indexOf('phones')] = phones;
			return r;
		};
		const good = { lower: ['SFC', '0', ''], upper: ['ALT', '3000', 'FT'], activations: [{ mode: 'notam' }, {}], standing: [{ mode: 'unread' }] };
		expect(contractProblems('fr-supaip.json', doc(fields, [sup(good, [{ role: 'during' }])]))).toEqual([]);
		const bad = {
			...good,
			geometry: { type: 'ellipse' },
			upper: ['QFE', '3000', 'FT'],
			activations: [{ mode: 'conditional' }],
			standing: [{ mode: 'seasonal' }],
			exclusions: [{ geometry: { type: 'arc' } }],
		};
		const badRow = sup(bad, [{ role: 'radio' }]);
		badRow[fields.indexOf('penetration')] = { kind: 'escort', text: '' };
		expect(contractProblems('fr-supaip.json', doc(fields, [badRow]))).toEqual([
			'fr-supaip.json: zones.geometry type "ellipse" is a value no reader knows (1 row)',
			'fr-supaip.json: zones.upper code "QFE" is a value no reader knows (1 row)',
			'fr-supaip.json: zones.activations mode "conditional" is a value no reader knows (1 row)',
			'fr-supaip.json: zones.standing mode "seasonal" is a value no reader knows (1 row)',
			'fr-supaip.json: zones.exclusions.geometry type "arc" is a value no reader knows (1 row)',
			'fr-supaip.json: penetration kind "escort" is a value no reader knows (1 row)',
			'fr-supaip.json: phones role "radio" is a value no reader knows (1 row)',
		]);
	});

	it("is refused for an aerodrome's type or access, a fuel value, or a status word no reader knows", () => {
		const airports = { fields: ['ident', 'type', 'name', 'lat', 'lon', 'elev_ft', 'iso_country', 'municipality', 'iata', 'runways', 'access'], rows: [['LFXX', 'emergency_aerodrome', 'X', 48, 2, 0, 'FR', '', '', [], 'private']] };
		expect(contractProblems('xx-airports.json', airports)).toEqual([
			'xx-airports.json: type "emergency_aerodrome" is a value no reader knows (1 row)',
			'xx-airports.json: access "private" is a value no reader knows (1 row)',
		]);
		const fuel = { fields: ['ident', 'avail', 'grades', 'flags'], rows: [['LFXX', 'dry', [['100LL', 'club']], ['ppr']]] };
		expect(contractProblems('fr-fuel.json', fuel)).toEqual([
			'fr-fuel.json: avail "dry" is a value no reader knows (1 row)',
			'fr-fuel.json: grades scope "club" is a value no reader knows (1 row)',
			'fr-fuel.json: flags "ppr" is a value no reader knows (1 row)',
		]);
		const lines = (text: string) => ({ fields: ['id', 'type', 'name', 'class', 'upper', 'lower', 'max', 'mnm', 'workHr', 'rmkWorkHr'], rows: [['EGR1', 'R', 'R1', '', null, null, null, null, '', text]] });
		expect(contractProblems('uk-airspaces.json', lines('Active: H24\nAvailable for activation'))).toEqual([]);
		expect(contractProblems('uk-airspaces.json', lines('Active: H24\nActive when notified: 0800-1700'))).toEqual([
			'uk-airspaces.json: rmkWorkHr status "Active when notified" is a value no reader knows (1 row)',
		]);
		// France's remarks are text its own reader reads (data/zoneHours.ts).
		expect(contractProblems('fr-airspaces.json', lines('(SUM -1HR)'))).toEqual([]);
	});

	it("is refused for a sidecar's envelope that misses its rows, a position that failed to parse aside", () => {
		const rows = (...pts: [number, number][]) => ({ fields: ['id', 'type', 'name', 'lat', 'lon'], rows: pts.map(([lat, lon], i) => [`n${i}`, 'VOR', 'X', lat, lon]) });
		const meta = { bbox: [1, 47, 3, 49] };
		expect(envelopeProblems('xx-navaids.json', rows([48, 2], [0, 0]), meta)).toEqual([]);
		expect(envelopeProblems('xx-navaids.json', rows([48, 2], [48, 5]), meta)).toEqual([
			"xx-navaids.json: 1 of its rows' points lie outside its sidecar's envelope",
		]);
		// Its pieces, where the sidecar states them: the gap between them holds none.
		const pieces = { bbox: [-62, 14, 3, 49], bboxes: [[-62, 14, -60, 17], [1, 47, 3, 49]] };
		expect(envelopeProblems('xx-navaids.json', rows([48, 2], [16, -61]), pieces)).toEqual([]);
		expect(envelopeProblems('xx-navaids.json', rows([30, -30]), pieces)).toHaveLength(1);
		// An envelope written in [lat, lon] order misses its rows, and one
		// whose ends cross is no envelope.
		expect(envelopeProblems('xx-navaids.json', rows([48, 2]), { bbox: [47, 1, 49, 3] })).toEqual([
			"xx-navaids.json: 1 of its rows' points lie outside its sidecar's envelope",
		]);
		expect(envelopeProblems('xx-navaids.json', rows([48, 2]), { bbox: [49, 1, 47, 3] })).toEqual([
			"xx-navaids.json: its sidecar's bbox [49,1,47,3] is no [minLon, minLat, maxLon, maxLat]",
		]);
		// An airspace's points are its ring's.
		const ring = { fields: ['id', 'type', 'name', 'class', 'upper', 'lower', 'max', 'mnm', 'workHr', 'rmkWorkHr', 'rmk', 'radio', 'ring'], rows: [['R1', 'R', 'R1', '', null, null, null, null, '', '', '', [], [[48, 2], [48, 4]]]] };
		expect(envelopeProblems('xx-airspaces.json', ring, meta)).toHaveLength(1);
	});

	it('lacks a file the application requires, or a sheet its index names', () => {
		const index = { files: ['f-gorq.yaml'], generic: { files: ['generic/c152.yaml'] } };
		expect(missingFiles(new Set(['airports.json']), index)).toContain('fr-airspaces.json');
		expect(missingFiles(new Set(['airports.json']), index)).toEqual(
			expect.arrayContaining(['aircraft/f-gorq.yaml', 'aircraft/generic/c152.yaml']),
		);
	});
});

describe("the contract's records", () => {
	const sorted = (xs: Iterable<string>): string[] => [...xs].sort();

	it("are the readers' own tables", () => {
		expect(sorted(AIRSPACE_TYPES)).toEqual(sorted(Object.keys(AIRSPACE_CATEGORY)));
		expect(sorted(OBSTACLE_TYPES)).toEqual(sorted(Object.keys(OBSTACLE_LABELS)));
		expect(sorted(NAVAID_TYPES)).toEqual(sorted(Object.keys(NAVAID_LABELS)));
		expect(sorted(AIRSPACE_CLASSES)).toEqual(sorted(['', 'Other', ...Object.keys(AIRSPACE_CLASS_DESC)]));
		expect(sorted(AIRPORT_TYPES)).toEqual(sorted(Object.keys(AIRPORT_KINDS)));
		expect(sorted(FUEL_SCOPES)).toEqual(sorted(SCOPES));
		expect(sorted(FUEL_FLAGS)).toEqual(sorted(CONDITIONS));
		expect(sorted(AIXM_STATUS_WORDS)).toEqual(sorted(Object.keys(STATUS)));
		expect(AIRPORT_ACCESS).toEqual([null, 'cap', 'restricted']);
		expect(PHONE_UNITS).toEqual(PHONE_UNIT_ORDER);
	});

	it("refuse a telephone number's unit no reader knows", () => {
		const fields = [
			'ident', 'type', 'name', 'lat', 'lon', 'elev_ft', 'iso_country', 'municipality', 'iata', 'runways',
			'access', 'military', 'vfr', 'ifr', 'joint', 'frequencies', 'transition_alt_ft', 'charts', 'pads', 'phones',
		];
		const doc = (unit: string) => ({
			fields,
			phoneFields: ['unit', 'number', 'dial', 'label'],
			rows: [['LFPN', 'small_airport', '', 48, 2, null, 'FR', '', '', [], null, false, true, true, false, [], null,
				null, null, [[unit, '01 39 56 34 75', '+33139563475', '']]]],
		});
		expect(contractProblems('zz-airports.json', doc('TWR'))).toEqual([]);
		expect(contractProblems('zz-airports.json', doc('TOWER'))).toEqual([
			'zz-airports.json: phones unit "TOWER" is a value no reader knows (1 row)',
		]);
		// The numbers the VAC plates print, beside fr-airports' own.
		const plate = (unit: string) => ({
			fields: ['ident', 'phones'],
			phoneFields: ['unit', 'number', 'dial', 'label'],
			rows: [['LFPN', [[unit, '01 39 56 54 70', '+33139565470', '']]]],
		});
		expect(contractProblems('fr-vacphones.json', plate('ATIS'))).toEqual([]);
		expect(contractProblems('fr-vacphones.json', plate('VOLMET'))).toEqual([
			'fr-vacphones.json: phones unit "VOLMET" is a value no reader knows (1 row)',
		]);
	});

	it("name the nature zones' types and references the nature reader tells apart", () => {
		const labels = NATURE_TYPES.map((t) => natureTypeLabel(t as Nature['type']));
		expect(new Set(labels).size).toBe(NATURE_TYPES.length);
		const zone = { minAlt: 1000 } as Nature;
		expect(NATURE_REFS.map((minAltRef) => natureMinAltLabel({ ...zone, minAltRef }))).toEqual([
			'1000 ft ASFC',
			'1000 ft AMSL',
			'FL 1000',
			'SFC',
			'UNL',
			'1000 ft',
		]);
		// A reference outside them reads with no datum.
		expect(natureMinAltLabel({ ...zone, minAltRef: 'QFE' })).toBe('1000 ft');
	});

	it('name the vertical codes and units the limits reader reads', () => {
		const refs = VERTICAL_CODES.map((code) => fromTriple([code, code === 'SFC' || code === 'UNL' ? '' : '100', 'FT']));
		expect(refs.map((v) => (v?.unl ? 'UNL' : v?.sfc ? 'SFC' : v?.ref))).toEqual(['SFC', 'AGL', 'AMSL', 'STD', 'UNL', 'UNKNOWN']);
		expect(VERTICAL_UNITS.map((unit) => fromTriple(['ALT', '100', unit])?.unit)).toEqual(['ft', 'm', 'FL', 'ft']);
		// A code outside them reads with no datum, compared as AMSL, and a
		// unit as feet: why a new one takes a format of its own.
		expect(fromTriple(['ASFC', '100', 'FT'])?.ref).toBe('UNKNOWN');
		expect(fromTriple(['ALT', '100', 'KM'])?.unit).toBe('ft');
	});

	it("leave a pass-through column's unknown value to a cautious reading", () => {
		// An unknown airspace type is drawn and alerted as controlled
		// airspace, never hidden.
		expect(airspaceCategory('ZZZ')).toBe('controlled');
		// A raptor species with no season end holds from its record on.
		expect(seasonEnd('Aigle royal', '2026-11-01')).toBeUndefined();
	});

	it('read a navaid of a type a later builder wrote as a waypoint, its frequency left out', async () => {
		// Its unit, kHz or MHz, is the type's: 414 read as MHz would be wrong.
		const doc = { fields: [], rows: [['n:1', 'BEACON2', 'ABC', 'ABC', 48, 2, '414', '', null, '', '']] };
		vi.stubGlobal('fetch', () => Promise.resolve(new Response(JSON.stringify(doc), { headers: { 'content-type': 'application/json' } })));
		try {
			const [n] = await loadNavaids('/data/zz-navaids.json');
			expect([n.type, n.freq]).toEqual(['WAYPOINT', '']);
		} finally {
			vi.unstubAllGlobals();
		}
	});
});
