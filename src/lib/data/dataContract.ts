/* What a released application needs of the datasets it reads
 * (docs/data-updates.md, "The contract"). The Android application takes its
 * datasets from the site at each start, so a dataset built tomorrow reaches
 * an application built today, which reads its columns by position and its
 * classed values by name.
 *
 * Three things are recorded here, and each only grows while DATA_FORMAT
 * stands:
 * - the files the application reads as a fault when absent;
 * - each kind's header lists, in their longest form: a file's list is a
 *   prefix of its record, a column appended at its end, never inserted,
 *   renamed or removed;
 * - the values of the columns the builders classify and the readers branch
 *   on. A value no reader knows would be read as their fallback: an airspace
 *   type as controlled airspace, a vertical code as AMSL, a navaid type as a
 *   waypoint. A value added here ships with its reader, and where an older
 *   reader's fallback would mislead, DATA_FORMAT moves with it.
 *
 * Pure and self-contained, imported by extension: vite.data.ts loads it at
 * build time, as vite.shared.ts loads airacValidity.ts, and the build refuses
 * a dataset that breaks it. tests/datasetFields.spec.ts holds it to the
 * committed datasets and to the readers' own tables. */

/** The format of the datasets the site serves. An application reading a
 *  manifest of a larger format keeps the data it holds. */
export const DATA_FORMAT = 1;

/** The files whose absence the application reads as a fault: the sidecars
 *  its required loaders read (data/meta.ts metaLoader) and the datasets it
 *  reads with readDataJson. The aircraft index names more (missingFiles). */
export const REQUIRED_FILES: readonly string[] = [
	'aircraft.meta.json',
	'airports.json',
	'airports.meta.json',
	'be-supaip.json',
	'es-supaip.json',
	'faa-airspaces.meta.json',
	'faa-designators.json',
	'faa-designators.meta.json',
	'fr-adcharts.meta.json',
	'fr-aerodrome-facilities.meta.json',
	'fr-airports.meta.json',
	'fr-airspaces.json',
	'fr-airspaces.meta.json',
	'fr-nature.meta.json',
	'fr-navaids.meta.json',
	'fr-obstacles.meta.json',
	'fr-supaip.json',
	'fr-supaip.meta.json',
	'metar-stations.meta.json',
	'pruatlas-firs.meta.json',
];

/** The airspace types the readers know (data/airspaces.ts
 *  AIRSPACE_CATEGORY). */
export const AIRSPACE_TYPES: readonly string[] = [
	'A', 'ACC', 'ACTIVITY', 'ADIZ', 'AEROBATIC', 'ARTCC', 'ATZ', 'BALLOON', 'CBA', 'CLASS', 'CTA', 'CTR', 'D',
	'DLG-ATS', 'FBZ', 'FIC', 'FIR', 'FRA', 'GLIDER', 'LTA', 'MOA', 'MODEL', 'OCA', 'P', 'PARACHUTE', 'PARAGLIDER',
	'R', 'RMZ', 'SATA', 'SIV', 'TFR', 'TMA', 'TMZ', 'TMZ-RMZ', 'TOWING', 'TRA', 'TRSA', 'TSA', 'UAS', 'UIR', 'UTA', 'W',
];

/** The airspace classes the readers grade by (data/airspaces.ts
 *  AIRSPACE_CLASS_DESC), '' for none stated and the FAA's 'Other'. A class
 *  outside them grades no clearance and drops the nav log's contact. */
export const AIRSPACE_CLASSES: readonly string[] = ['', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'Other'];

/** A vertical limit's codes and units (vertical/limits.ts fromTriple). The
 *  empty code is a reference dropped upstream, compared as AMSL. */
export const VERTICAL_CODES: readonly string[] = ['SFC', 'HEI', 'ALT', 'STD', 'UNL', ''];
export const VERTICAL_UNITS: readonly string[] = ['FT', 'M', 'FL', ''];

/** The obstacle types the readers know (data/obstacles.ts
 *  OBSTACLE_LABELS). */
export const OBSTACLE_TYPES: readonly string[] = [
	'antenna', 'bridge', 'building', 'cable', 'chimney', 'church', 'crane', 'derrick', 'flarestack', 'lattice',
	'lighthouse', 'mast', 'mine', 'other', 'portal', 'powerplant', 'pylon', 'silo', 'tower', 'watertower',
	'windturbine',
];

/** The navaid types the readers know (data/navaids.ts NAVAID_LABELS). */
export const NAVAID_TYPES: readonly string[] = [
	'DME', 'ILS', 'ILS-DME', 'LOC', 'MKR', 'NDB', 'TACAN', 'VFR_REPORTING_POINT', 'VOR', 'VOR-DME', 'VORTAC',
	'WAYPOINT',
];

/** A supplement period's statuses, firm being none (cmd/supaip status.go).
 *  The reader reads any other unread (data/supaip.ts knownMode). */
export const SUPAIP_MODES: readonly string[] = ['activable', 'notam', 'unread'];

/** A supplement telephone number's roles (cmd/supaip phones.go). */
export const PHONE_ROLES: readonly string[] = ['known', 'before', 'during', 'manager', 'contact'];

/** A supplement zone's shapes and its penetration rule's kinds (data/supaip.ts
 *  SupAipGeometry, SupAipPenetration). The reader draws a shape outside
 *  them as the zone's box and reads a kind outside them as other. */
export const SUPAIP_GEOMETRIES: readonly string[] = ['polygon', 'multipolygon', 'circle'];
export const PENETRATION_KINDS: readonly string[] = ['circumvent', 'forbidden', 'conditional', 'other'];

/** A nature zone's types and minimum altitude references (data/nature.ts
 *  natureTypeLabel, natureMinAltLabel). A reference outside them reads
 *  with no datum. */
export const NATURE_TYPES: readonly string[] = ['NATURE', 'SENSITIVE', 'BIRD'];
export const NATURE_REFS: readonly string[] = ['AGL', 'AMSL', 'FL', 'SFC', 'UNL', ''];

/** An aerodrome's types (map/airportVisibility.ts AIRPORT_KINDS), the
 *  builders' as much as OurAirports': a type outside them is never drawn
 *  and leaves the diversion list, and a closed field under another word
 *  would read as open. */
export const AIRPORT_TYPES: readonly string[] = [
	'large_airport', 'medium_airport', 'small_airport', 'heliport', 'seaplane_base', 'balloonport', 'closed',
];

/** An aerodrome's access (map/airportSymbols.ts airportStatus): none, open
 *  to civil traffic beside the military ('cap'), or restricted. */
export const AIRPORT_ACCESS: readonly (string | null)[] = [null, 'cap', 'restricted'];

/** A fuel row's availability, its grades' scopes and its conditions
 *  (data/fuel.ts). The reader drops a row of another availability, reads a
 *  scope it does not know as anyone's and drops a condition it does not
 *  know, so a restriction the builder adds would read as none. */
export const FUEL_AVAIL: readonly string[] = ['yes', 'no'];
export const FUEL_SCOPES: readonly string[] = ['', 'civ', 'mil'];
export const FUEL_FLAGS: readonly string[] = ['h24', 'or', 'hx', 'based'];

/** An aerodrome telephone number's units (internal/tel Units,
 *  data/atsPhones.ts PHONE_UNIT_ORDER): the ATS units, MET for weather by
 *  telephone, AD for the aerodrome operator. A reader lists a unit it does
 *  not know last, under the unit's own name. */
export const PHONE_UNITS: readonly string[] = ['TWR', 'AFIS', 'ATS', 'A/A', 'APP', 'ACS', 'FIS', 'ATIS', 'MET', 'AD'];

/** The status words opening each line of a restricted area's hours remark
 *  where the app reads it as activity (data/aixmActivity.ts): the UK's and
 *  Germany's, as internal/aixm5 statusWords writes them. A line opening on
 *  another reads unread, a firm timetable then merely activable. */
// i18n-ignore: the words the data carries, matched as written
export const AIXM_STATUS_WORDS: readonly string[] = ['Active', 'Available for activation', 'Inactive', 'Intermittent', 'Other'];

/** The datasets whose hours remarks the app reads as AIXM status lines. */
const STATUS_LINE_FILES = /^(uk|de)-airspaces(\.next)?\.json$/;

interface KindRecord {
	/** Each header list the kind's files carry, in its longest form. */
	headers: Readonly<Record<string, readonly string[]>>;
	/** The columns of `fields` whose values are classed, by name. */
	classed?: Readonly<Record<string, readonly (string | null)[]>>;
	/** The columns of `fields` holding vertical limits. */
	limits?: readonly string[];
}

const AIRPORT_FIELDS = [
	'ident', 'type', 'name', 'lat', 'lon', 'elev_ft', 'iso_country', 'municipality', 'iata', 'runways', 'access',
	'military', 'vfr', 'ifr', 'joint', 'frequencies', 'transition_alt_ft', 'charts', 'pads', 'phones',
];
const RUNWAY_FIELDS = [
	'le', 'he', 'length_ft', 'width_ft', 'surface', 'lit', 'le_lda_ft', 'le_tora_ft', 'le_toda_ft', 'le_asda_ft',
	'he_lda_ft', 'he_tora_ft', 'he_toda_ft', 'he_asda_ft', 'le_lgt', 'he_lgt', 'le_pos', 'he_pos',
];
const AIRSPACE_FIELDS = [
	'id', 'type', 'name', 'class', 'upper', 'lower', 'max', 'mnm', 'workHr', 'rmkWorkHr', 'rmk', 'radio', 'ring',
	'subtype', 'arcs',
];
const SUPAIP_FIELDS = [
	'id', 'title', 'region', 'descriptionFr', 'descriptionEn', 'lieu', 'urlPdf', 'validFrom', 'validTo', 'ifr',
	'vfr', 'airac', 'fir', 'adhp', 'zones', 'bbox', 'geometrySource', 'parseConfidence', 'warnings', 'urlPdfEn',
	'contacts', 'penetration', 'manager', 'phones',
];
const CHART_FIELDS = ['code', 'title', 'path'];
const PHONE_FIELDS = ['unit', 'number', 'dial', 'label'];

const RECORDS: Readonly<Record<string, KindRecord>> = {
	airports: {
		headers: {
			fields: AIRPORT_FIELDS,
			runwayFields: RUNWAY_FIELDS,
			frequencyFields: ['freq', 'unit', 'call'],
			chartFields: ['code', 'title', 'url'],
			padFields: ['lat', 'lon', 'tlof_len_m', 'tlof_wid_m', 'fato_len_m', 'fato_wid_m'],
			phoneFields: PHONE_FIELDS,
		},
		classed: { type: AIRPORT_TYPES, access: AIRPORT_ACCESS },
	},
	airspaces: {
		headers: { fields: AIRSPACE_FIELDS },
		classed: { type: AIRSPACE_TYPES, class: AIRSPACE_CLASSES },
		limits: ['upper', 'lower', 'max', 'mnm'],
	},
	navaids: {
		headers: { fields: ['id', 'type', 'ident', 'name', 'lat', 'lon', 'freq', 'channel', 'elev', 'rmk', 'ad'] },
		classed: { type: NAVAID_TYPES },
	},
	obstacles: {
		headers: { fields: ['id', 'type', 'name', 'lat', 'lon', 'elev', 'hgt', 'lit', 'group', 'rmk'] },
		classed: { type: OBSTACLE_TYPES },
	},
	facilities: {
		headers: {
			fields: ['ident', 'site', 'arp', 'hours', 'fireCat', 'services', 'passenger', 'contact', 'directory', 'fuel'],
			itemFields: ['cat', 'text'],
		},
	},
	nature: {
		headers: { fields: ['id', 'type', 'name', 'lat', 'lon', 'minAlt', 'minAltRef'] },
		classed: { type: NATURE_TYPES, minAltRef: NATURE_REFS },
	},
	supaip: { headers: { fields: SUPAIP_FIELDS } },
	adcharts: { headers: { fields: ['icao', 'ad', 'charts'], chartFields: CHART_FIELDS } },
	'adcharts-fr': { headers: { fields: ['icao', 'charts', 'vac'], chartFields: CHART_FIELDS } },
	'adcharts-uk': { headers: { fields: ['icao', 'charts'], chartFields: CHART_FIELDS } },
	'adcharts-us': { headers: { fields: ['icao', 'charts'], chartFields: ['code', 'title', 'pdf'] } },
	'adcharts-de': { headers: { fields: ['icao', 'permalink'] } },
	places: { headers: { fields: ['id', 'name', 'lat', 'lon', 'pop', 'admin', 'alt'] } },
	fuel: {
		headers: { fields: ['ident', 'avail', 'grades', 'flags', 'src', 'text', 'aipText'] },
		classed: { avail: FUEL_AVAIL },
	},
	vacgeo: { headers: { fields: ['ident', 'section', 'page', 'kind', 'clip', 'sw', 'ne', 'lat', 'lon', 'aff', 'quality'] } },
	vacphones: { headers: { fields: ['ident', 'phones'], phoneFields: PHONE_FIELDS } },
	'metar-stations': {
		headers: { fields: ['icaoId', 'iata', 'faa', 'wmo', 'site', 'lat', 'lon', 'elev', 'country', 'region', 'priority', 'taf'] },
	},
	zsm: { headers: { fields: ['id', 'name', 'species', 'taxon', 'active', 'topM', 'overflyM', 'modified', 'ring'] } },
};

/** The chart indexes whose shape is their publisher's own; every other
 *  publisher's is the eAIP cohort's. */
const OWN_CHART_INDEXES: readonly string[] = ['fr', 'uk', 'us', 'de'];

const SINGLES: Readonly<Record<string, string>> = {
	'fr-fuel': 'fuel',
	'fr-vacgeo': 'vacgeo',
	'fr-vacphones': 'vacphones',
	'fr-zsm': 'zsm',
	'metar-stations': 'metar-stations',
};

/** The kind a dataset answers to, by its file name under /data/, null for
 *  a file no record covers: a sidecar, an aircraft sheet, the terrain
 *  manifest, the designators. */
export function datasetKind(name: string): string | null {
	if (!name.endsWith('.json') || name.endsWith('.meta.json') || name.includes('/')) {
		return null;
	}
	const base = name.replace(/(\.next)?\.json$/, '');
	if (base === 'airports' || base.endsWith('-airports')) {
		return 'airports';
	}
	if (base === 'pruatlas-firs' || base.endsWith('-airspaces')) {
		return 'airspaces';
	}
	for (const [suffix, kind] of [
		['-navaids', 'navaids'],
		['-obstacles', 'obstacles'],
		['-aerodrome-facilities', 'facilities'],
		['-nature', 'nature'],
		['-supaip', 'supaip'],
	] as const) {
		if (base.endsWith(suffix)) {
			return kind;
		}
	}
	if (base.endsWith('-adcharts')) {
		const publisher = base.slice(0, -'-adcharts'.length);
		return OWN_CHART_INDEXES.includes(publisher) ? `adcharts-${publisher}` : 'adcharts';
	}
	if (base.startsWith('places-')) {
		return 'places';
	}
	return SINGLES[base] ?? null;
}

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isPrefix(list: readonly unknown[], of: readonly string[]): boolean {
	return list.length <= of.length && list.every((x, i) => x === of[i]);
}

// i18n-ignore-start: build diagnostics for the deploy log, stay EN (docs/i18n.md rule 7)

/** Values found outside their record, by what holds them, each with its
 *  count: one line a value, never one a row. */
class Strays {
	private readonly seen = new Map<string, number>();

	add(where: string, value: unknown): void {
		const key = `${where} ${JSON.stringify(value)}`;
		this.seen.set(key, (this.seen.get(key) ?? 0) + 1);
	}

	lines(name: string): string[] {
		return [...this.seen].map(([key, n]) => `${name}: ${key} is a value no reader knows (${n} ${n === 1 ? 'row' : 'rows'})`);
	}
}

function checkLimit(strays: Strays, where: string, limit: unknown): void {
	if (limit === null || limit === undefined) {
		return;
	}
	if (!Array.isArray(limit) || limit.length < 3) {
		strays.add(`${where} limit`, limit);
		return;
	}
	if (!VERTICAL_CODES.includes(limit[0] as string)) {
		strays.add(`${where} code`, limit[0]);
	}
	if (!VERTICAL_UNITS.includes(limit[2] as string)) {
		strays.add(`${where} unit`, limit[2]);
	}
}

function checkMode(strays: Strays, where: string, rule: unknown): void {
	if (!isRecord(rule) || rule.mode === undefined || rule.mode === null) {
		return;
	}
	if (!SUPAIP_MODES.includes(rule.mode as string)) {
		strays.add(`${where} mode`, rule.mode);
	}
}

function checkGeometry(strays: Strays, where: string, g: unknown): void {
	if (g === null || g === undefined) {
		return;
	}
	if (!isRecord(g) || !SUPAIP_GEOMETRIES.includes(g.type as string)) {
		strays.add(`${where} type`, isRecord(g) ? g.type : g);
	}
}

/** A supplement's nested values: its zones' shapes, limits and the
 *  statuses of their periods, its penetration rule's kind, and its
 *  telephone numbers' roles. */
function checkSupplement(strays: Strays, row: unknown[], fields: readonly string[]): void {
	const zones = row[fields.indexOf('zones')];
	for (const z of Array.isArray(zones) ? zones : []) {
		if (!isRecord(z)) {
			continue;
		}
		checkGeometry(strays, 'zones.geometry', z.geometry);
		checkLimit(strays, 'zones.lower', z.lower);
		checkLimit(strays, 'zones.upper', z.upper);
		for (const a of Array.isArray(z.activations) ? z.activations : []) {
			checkMode(strays, 'zones.activations', a);
		}
		for (const s of Array.isArray(z.standing) ? z.standing : []) {
			checkMode(strays, 'zones.standing', s);
		}
		for (const e of Array.isArray(z.exclusions) ? z.exclusions : []) {
			if (isRecord(e)) {
				checkGeometry(strays, 'zones.exclusions.geometry', e.geometry);
				checkLimit(strays, 'zones.exclusions.lower', e.lower);
				checkLimit(strays, 'zones.exclusions.upper', e.upper);
			}
		}
	}
	const rule = fields.includes('penetration') ? row[fields.indexOf('penetration')] : null;
	if (isRecord(rule) && !PENETRATION_KINDS.includes(rule.kind as string)) {
		strays.add('penetration kind', rule.kind);
	}
	const at = fields.indexOf('phones');
	const phones = at >= 0 ? row[at] : null;
	for (const p of Array.isArray(phones) ? phones : []) {
		if (isRecord(p) && !PHONE_ROLES.includes(p.role as string)) {
			strays.add('phones role', p.role);
		}
	}
}

/** A fuel row's nested values: its grades' scopes and its conditions. */
function checkFuel(strays: Strays, row: unknown[], fields: readonly string[]): void {
	const grades = row[fields.indexOf('grades')];
	for (const g of Array.isArray(grades) ? grades : []) {
		if (Array.isArray(g) && !FUEL_SCOPES.includes(g[1] as string)) {
			strays.add('grades scope', g[1]);
		}
	}
	const flags = row[fields.indexOf('flags')];
	for (const f of Array.isArray(flags) ? flags : []) {
		if (!FUEL_FLAGS.includes(f as string)) {
			strays.add('flags', f);
		}
	}
}

/** An aerodrome's telephone numbers' units. */
function checkPhones(strays: Strays, row: unknown[], fields: readonly string[]): void {
	const at = fields.indexOf('phones');
	const phones = at >= 0 ? row[at] : null;
	for (const p of Array.isArray(phones) ? phones : []) {
		if (Array.isArray(p) && !PHONE_UNITS.includes(p[0] as string)) {
			strays.add('phones unit', p[0]);
		}
	}
}

/** A status-line hours remark's lines, each opening on a status word. */
function checkStatusLines(strays: Strays, row: unknown[], fields: readonly string[]): void {
	const text = row[fields.indexOf('rmkWorkHr')];
	if (typeof text !== 'string' || text === '') {
		return;
	}
	for (const line of text.split('\n')) {
		const word = AIXM_STATUS_WORDS.find((w) => line === w || line.startsWith(`${w}:`));
		if (word === undefined) {
			strays.add('rmkWorkHr status', line.split(':')[0]);
		}
	}
}

/** Why a dataset under /data/ breaks the contract, one line a reason, none
 *  when it keeps it or no record covers it. `doc` is the parsed file. */
export function contractProblems(name: string, doc: unknown): string[] {
	const kind = datasetKind(name);
	if (kind === null) {
		return [];
	}
	const rec = RECORDS[kind];
	if (!isRecord(doc)) {
		return [`${name}: not an object with fields and rows`];
	}
	const out: string[] = [];
	for (const [key, list] of Object.entries(doc)) {
		if (key !== 'fields' && !key.endsWith('Fields')) {
			continue;
		}
		const want = rec.headers[key];
		if (!want) {
			out.push(`${name}: ${key} is a header ${kind} does not record`);
		} else if (!Array.isArray(list) || !isPrefix(list, want)) {
			out.push(`${name}: ${key} ${JSON.stringify(list)} is not a prefix of ${JSON.stringify(want)}`);
		}
	}
	const fields = doc.fields;
	if (!Array.isArray(fields) || !Array.isArray(doc.rows)) {
		out.push(`${name}: no fields and rows`);
		return out;
	}
	const strays = new Strays();
	const classed = Object.entries(rec.classed ?? {}).flatMap(([col, values]) => {
		const at = fields.indexOf(col);
		return at >= 0 ? [{ col, at, values }] : [];
	});
	const limits = (rec.limits ?? []).flatMap((col) => {
		const at = fields.indexOf(col);
		return at >= 0 ? [{ col, at }] : [];
	});
	for (const row of doc.rows as unknown[]) {
		if (!Array.isArray(row)) {
			out.push(`${name}: a row is not a list`);
			continue;
		}
		for (const c of classed) {
			if (!c.values.includes(row[c.at] as string)) {
				strays.add(c.col, row[c.at]);
			}
		}
		for (const l of limits) {
			checkLimit(strays, l.col, row[l.at]);
		}
		if (kind === 'supaip') {
			checkSupplement(strays, row, fields as string[]);
		}
		if (kind === 'fuel') {
			checkFuel(strays, row, fields as string[]);
		}
		if (kind === 'airports' || kind === 'vacphones') {
			checkPhones(strays, row, fields as string[]);
		}
		if (STATUS_LINE_FILES.test(name) && fields.includes('rmkWorkHr')) {
			checkStatusLines(strays, row, fields as string[]);
		}
	}
	return [...out, ...strays.lines(name)];
}

/** A sidecar envelope, [minLon, minLat, maxLon, maxLat] (internal/aip
 *  bbox.go). */
function isEnvelope(v: unknown): v is [number, number, number, number] {
	return (
		Array.isArray(v) &&
		v.length === 4 &&
		v.every((x) => typeof x === 'number' && Number.isFinite(x)) &&
		v[0] <= v[2] &&
		v[1] <= v[3] &&
		v[1] >= -90 &&
		v[3] <= 90 &&
		v[0] >= -180 &&
		v[2] <= 180
	);
}

/** How far a written coordinate may round off its envelope, in degrees. */
const ENVELOPE_SLACK = 1e-4;

/** Why a dataset's sidecar envelope misses its rows, none when it holds
 *  them or the sidecar states none. The coverage gate loads a country only
 *  where its bbox, or one of its bboxes, meets the areas the app is asked
 *  about (state/coverage.svelte.ts): a row outside them would never load
 *  where it lies, and nothing would say so. A point at (0, 0), where a
 *  position that failed to parse lands, is left out as the envelope's
 *  builder leaves it. `meta` is the parsed sidecar. */
export function envelopeProblems(name: string, doc: unknown, meta: unknown): string[] {
	if (!isRecord(meta) || meta.bbox === undefined) {
		return [];
	}
	if (!isEnvelope(meta.bbox)) {
		return [`${name}: its sidecar's bbox ${JSON.stringify(meta.bbox)} is no [minLon, minLat, maxLon, maxLat]`];
	}
	const pieces = meta.bboxes === undefined ? [meta.bbox] : meta.bboxes;
	if (!Array.isArray(pieces) || pieces.length === 0 || !pieces.every(isEnvelope)) {
		return [`${name}: its sidecar's bboxes are no list of [minLon, minLat, maxLon, maxLat]`];
	}
	if (!isRecord(doc) || !Array.isArray(doc.fields) || !Array.isArray(doc.rows)) {
		return [];
	}
	const fields = doc.fields as unknown[];
	const lat = fields.indexOf('lat');
	const lon = fields.indexOf('lon');
	const ring = fields.indexOf('ring');
	const points = (row: unknown[]): [unknown, unknown][] =>
		lat >= 0 && lon >= 0
			? [[row[lat], row[lon]]]
			: ring >= 0 && Array.isArray(row[ring])
				? (row[ring] as unknown[]).flatMap((p) => (Array.isArray(p) ? [[p[0], p[1]] as [unknown, unknown]] : []))
				: [];
	const within = (b: readonly number[], y: number, x: number): boolean =>
		x >= b[0] - ENVELOPE_SLACK && x <= b[2] + ENVELOPE_SLACK && y >= b[1] - ENVELOPE_SLACK && y <= b[3] + ENVELOPE_SLACK;
	let outside = 0;
	for (const row of doc.rows as unknown[]) {
		if (!Array.isArray(row)) {
			continue;
		}
		for (const [y, x] of points(row)) {
			if (typeof y !== 'number' || typeof x !== 'number' || !Number.isFinite(y) || !Number.isFinite(x) || (y === 0 && x === 0)) {
				continue;
			}
			if (!pieces.some((b) => within(b, y, x))) {
				outside++;
			}
		}
	}
	return outside === 0 ? [] : [`${name}: ${outside} of its rows' points lie outside its sidecar's envelope`];
}

// i18n-ignore-end

/** The files a generation must hold and lacks: REQUIRED_FILES, and the
 *  sheets the aircraft index names (`index`, the parsed aircraft.meta.json,
 *  null when it is absent). */
export function missingFiles(names: ReadonlySet<string>, index: unknown): string[] {
	const sheets: string[] = [];
	if (isRecord(index)) {
		for (const list of [index.files, isRecord(index.generic) ? index.generic.files : null]) {
			for (const f of Array.isArray(list) ? list : []) {
				if (typeof f === 'string') {
					sheets.push(`aircraft/${f}`);
				}
			}
		}
	}
	return [...REQUIRED_FILES, ...sheets].filter((f) => !names.has(f));
}
