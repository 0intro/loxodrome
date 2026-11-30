/* One generation of the datasets: everything under /data/ as one deploy of
 * the site serves it, named by /data/manifest.json (docs/data-updates.md,
 * "The manifest"). The build writes it (vite.data.ts) and the Android
 * application reads it, to fetch what it lacks and to judge whether the
 * site serves newer data than it holds.
 *
 * Pure and self-contained, imported by extension: the Vite config loads it
 * at build time. */

import { shippedDataValidUntilMs } from './airacValidity.ts';
import { DATA_FORMAT } from './dataContract.ts';

/** The manifest's name under /data/. */
export const MANIFEST_NAME = 'manifest.json';

/** One file of a generation. */
export interface DataFileEntry {
	/** The file's content, its SHA-256 in lower-case hex. */
	sha256: string;
	/** Its bytes. */
	size: number;
	/** About what it costs on the wire, compressed as the site serves it. */
	wire: number;
	/** A sidecar's AIRAC effective date and build time, as it states them. */
	effective?: string;
	generatedAt?: string;
}

export interface DataManifest {
	/** The contract the files keep (dataContract.ts DATA_FORMAT). */
	format: number;
	/** When the site built it: generations are ordered by it. */
	builtAt: string;
	/** Every file, by its name under /data/ ("aircraft/f-gorq.yaml"). */
	files: Record<string, DataFileEntry>;
}

const HEX64 = /^[0-9a-f]{64}$/;
const NAME = /^[A-Za-z0-9_-][A-Za-z0-9._-]*(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/;

function isRecord(v: unknown): v is Record<string, unknown> {
	return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isCount(v: unknown): v is number {
	return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

/** A file's name as a manifest may state it: a path under /data/, every
 *  segment named, none climbing out. */
export function isDataName(name: string): boolean {
	return NAME.test(name) && !name.split('/').some((s) => s === '.' || s === '..');
}

/** The manifest a document states, 'too-new' for one of a format this
 *  application cannot read, null for anything malformed. */
export function parseManifest(doc: unknown): DataManifest | 'too-new' | null {
	if (!isRecord(doc) || !isCount(doc.format) || doc.format < 1) {
		return null;
	}
	if (doc.format > DATA_FORMAT) {
		return 'too-new';
	}
	if (typeof doc.builtAt !== 'string' || !Number.isFinite(Date.parse(doc.builtAt)) || !isRecord(doc.files)) {
		return null;
	}
	// A name is a plain key, "__proto__" and "constructor" included.
	const files = Object.create(null) as Record<string, DataFileEntry>;
	for (const [name, e] of Object.entries(doc.files)) {
		if (!isDataName(name) || !isRecord(e) || typeof e.sha256 !== 'string' || !HEX64.test(e.sha256)) {
			return null;
		}
		if (!isCount(e.size) || !isCount(e.wire)) {
			return null;
		}
		const entry: DataFileEntry = { sha256: e.sha256, size: e.size, wire: e.wire };
		if (typeof e.effective === 'string') {
			entry.effective = e.effective;
		}
		if (typeof e.generatedAt === 'string') {
			entry.generatedAt = e.generatedAt;
		}
		files[name] = entry;
	}
	return { format: doc.format, builtAt: doc.builtAt, files };
}

/** Whether `want` was built after `have`. A generation only moves forward:
 *  an edge still serving a deploy's manifest older than the device's reads
 *  as nothing new. */
export function isNewer(have: DataManifest | null, want: DataManifest): boolean {
	return have === null || Date.parse(want.builtAt) > Date.parse(have.builtAt);
}

/** The generation's date: its newest sidecar build time, null when no
 *  sidecar states one. */
export function generationDate(m: DataManifest): string | null {
	let best: string | null = null;
	for (const [name, e] of Object.entries(m.files)) {
		if (name.endsWith('.meta.json') && e.generatedAt && (best === null || Date.parse(e.generatedAt) > Date.parse(best))) {
			best = e.generatedAt;
		}
	}
	return best;
}

/** When the generation's datasets stop being current, an ISO instant: one
 *  AIRAC cycle after its newest effective date, or the home State's when
 *  that is earlier (data/airacValidity.ts), the stamp the web build gives
 *  the same tree (__DATA_VALID_UNTIL__). Null when no sidecar dates it. */
export function manifestValidUntil(m: DataManifest): string | null {
	const sidecars = Object.entries(m.files)
		.filter(([name]) => name.endsWith('.meta.json'))
		.map(([file, e]) => ({ file, effective: e.effective }));
	const ms = shippedDataValidUntilMs(sidecars, Date.parse(m.builtAt));
	return ms === null ? null : new Date(ms).toISOString();
}

/** A sidecar's name: its build time moves at every run, whether or not its
 *  dataset did. */
function isSidecar(name: string): boolean {
	return name.endsWith('.meta.json');
}

/** What a newer generation brings over the one held. */
export interface ManifestChanges {
	/** The files added, changed or removed, a sidecar whose dataset and
	 *  effective date stand aside: its build time alone moved. Sorted. */
	names: string[];
	/** The raw bytes and about the bytes on the wire of the content the
	 *  device lacks, each content once however many files share it: what
	 *  downloading it costs. */
	bytes: number;
	wire: number;
}

/** What `want` brings over `have`, null when nothing a pilot needs: an
 *  older or equal build, or only sidecars rewritten with a new build time.
 *  Its size leaves out the content `present` holds, what a download cut
 *  short kept. */
export function manifestChanges(
	have: DataManifest | null,
	want: DataManifest,
	present: ReadonlySet<string> = new Set(),
): ManifestChanges | null {
	if (!isNewer(have, want)) {
		return null;
	}
	const held = have?.files ?? {};
	const shas = new Set([...Object.values(held).map((e) => e.sha256), ...present]);
	const names: string[] = [];
	let bytes = 0;
	let wire = 0;
	for (const [name, e] of Object.entries(want.files)) {
		const before = held[name];
		if (!shas.has(e.sha256)) {
			shas.add(e.sha256);
			bytes += e.size;
			wire += e.wire;
		}
		if (before?.sha256 === e.sha256) {
			continue;
		}
		if (before && isSidecar(name) && before.effective === e.effective) {
			continue;
		}
		names.push(name);
	}
	for (const name of Object.keys(held)) {
		if (!(name in want.files)) {
			names.push(name);
		}
	}
	if (names.length === 0) {
		return null;
	}
	return { names: names.sort(), bytes, wire };
}

/** The families a file belongs to, as the retry banner names them, and
 *  `terrain` for the elevation manifest. */
export type DataGroup =
	| 'airports'
	| 'airspaces'
	| 'obstacles'
	| 'navaids'
	| 'nature'
	| 'zsm'
	| 'supaip'
	| 'charts'
	| 'facilities'
	| 'fuel'
	| 'vacgeo'
	| 'phones'
	| 'metarStations'
	| 'designators'
	| 'aircraft'
	| 'places'
	| 'terrain';

const SUFFIX_GROUPS: readonly (readonly [string, DataGroup])[] = [
	['-aerodrome-facilities', 'facilities'],
	['-adcharts', 'charts'],
	['-supaip', 'supaip'],
	['-airports', 'airports'],
	['-airspaces', 'airspaces'],
	['-obstacles', 'obstacles'],
	['-navaids', 'navaids'],
	['-nature', 'nature'],
];

const NAMED_GROUPS: Readonly<Record<string, { group: DataGroup; source: string | null }>> = {
	airports: { group: 'airports', source: null },
	aircraft: { group: 'aircraft', source: null },
	places: { group: 'places', source: null },
	terrain: { group: 'terrain', source: null },
	'faa-designators': { group: 'designators', source: 'faa' },
	'metar-stations': { group: 'metarStations', source: null },
	'pruatlas-firs': { group: 'airspaces', source: 'pruatlas' },
	'fr-fuel': { group: 'fuel', source: 'fr' },
	'fr-vacgeo': { group: 'vacgeo', source: 'fr' },
	'fr-vacphones': { group: 'phones', source: 'fr' },
	'fr-zsm': { group: 'zsm', source: 'fr' },
};

/** The family a file of /data/ belongs to and the prefix naming who
 *  published it ("fr", "faa", "pruatlas"), null for a worldwide file or a
 *  country's place names. Null for a file of no family. */
export function groupOf(name: string): { group: DataGroup; source: string | null } | null {
	if (name.startsWith('aircraft/')) {
		return { group: 'aircraft', source: null };
	}
	const base = name.replace(/(\.next)?(\.meta)?\.json$/, '');
	if (base.startsWith('places-') || base === 'places') {
		return { group: 'places', source: null };
	}
	const named = NAMED_GROUPS[base];
	if (named) {
		return named;
	}
	for (const [suffix, group] of SUFFIX_GROUPS) {
		if (base.endsWith(suffix)) {
			return { group, source: base.slice(0, -suffix.length) };
		}
	}
	return null;
}
