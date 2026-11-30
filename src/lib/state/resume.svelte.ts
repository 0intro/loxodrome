/* Where the pilot was, so a page rebuilt behind their back comes back there
 * (docs/android.md "Coming back where the pilot was"): the phone page, the
 * section each page was left on, the desktop tab, and the panel open. One
 * record under one key of the view class, written whenever one of them
 * changes: in localStorage in the APK, which outlives the process Android
 * ends behind another app, and in the tab's own sessionStorage on the web,
 * written by that tab alone and kept through a discard. It is read once at
 * boot, before the first write, and applied only when the page was REBUILT
 * rather than opened: the Android shell says so when it built the activity
 * from saved state (after the WebView's renderer died, or after Android
 * ended the process behind another app), once, a file or a share opened to
 * the app winning over it, and Chrome when it had discarded the tab. A
 * first launch, one after a force stop and a reload start fresh. A NOTAM's
 * panel is kept by its entry's identity, never its index, and waits for
 * the kept briefing, and a supplement zone's by its name and its box. A
 * SIGMET's is left out: it is live data, which comes back with the next
 * fetch. */

import { zoneNamed, type SupBbox } from '$lib/data/supaip';
import { isNativeApp } from '$lib/native/platform';
import { shellRestored } from '$lib/native/resume';
import {
	airportByIdent,
	airspaceByKey,
	ensureAirports,
	ensureAirspaces,
	ensureNature,
	ensureNavaids,
	ensureObstacles,
	ensureSupaip,
	natureById,
	navaidById,
	obstacleById,
	supaipById,
} from './data.svelte';
import { notamEntryIndex, notamEntryKey } from './notam.svelte';
import { ensureZsm, zsmById } from './zsm.svelte';
import { readJson, readTabJson, removeItem, writeJson, writeTabJson } from './persist';
import { retryDataNow } from './dataRetry.svelte';
import { ui, type DetailTarget, type PhonePage, type SidebarTab } from './ui.svelte';

const KEY = 'loxodrome:resume';
/** How long a NOTAM's panel waits for the kept briefing to bring its entry
 *  back, and how often it looks. */
const NOTAM_WAIT_MS = 10_000;
const NOTAM_POLL_MS = 250;

// Records rather than lists, so the compiler holds them to the unions.
const PAGES: Record<PhonePage, true> = { airports: true, brief: true, plan: true, flight: true, layers: true, settings: true };
const TABS: Record<SidebarTab, true> = {
	notams: true,
	airports: true,
	route: true,
	aircraft: true,
	navigation: true,
	weather: true,
	layers: true,
	settings: true,
};

/** A panel as kept: a NOTAM's by its entry's identity, a supplement zone's
 *  by its name and its box beside its index, the rest as targeted. */
export type KeptDetail =
	| Exclude<DetailTarget, { kind: 'notam' } | { kind: 'sigmet' } | { kind: 'supaip' }>
	| { kind: 'notam'; entry: string }
	| { kind: 'supaip'; id: string; zone?: number | undefined; zoneName?: string | undefined; zoneBox?: SupBbox | undefined };

function isBox(v: unknown): v is SupBbox {
	if (typeof v !== 'object' || v === null) {
		return false;
	}
	const b = v as Record<string, unknown>;
	return [b.minLat, b.minLon, b.maxLat, b.maxLon].every(Number.isFinite);
}

export interface ResumeRecord {
	page: PhonePage | null;
	pageSection: Partial<Record<PhonePage, string>>;
	activeTab: SidebarTab;
	detail: KeptDetail | null;
}

const isPage = (v: unknown): v is PhonePage => typeof v === 'string' && Object.hasOwn(PAGES, v);
const isTab = (v: unknown): v is SidebarTab => typeof v === 'string' && Object.hasOwn(TABS, v);

function isKeptDetail(v: unknown): v is KeptDetail {
	if (typeof v !== 'object' || v === null) {
		return false;
	}
	const d = v as Record<string, unknown>;
	const text = (k: string): boolean => typeof d[k] === 'string';
	const at = (): boolean => Number.isFinite(d.lat) && Number.isFinite(d.lon);
	switch (d.kind) {
		case 'notam':
			return text('entry');
		case 'airport':
		case 'obstacle':
		case 'navaid':
		case 'nature':
		case 'zsm':
			return text('id');
		case 'airspace':
			return text('key');
		case 'supaip':
			return (
				text('id') &&
				(d.zone === undefined || Number.isInteger(d.zone)) &&
				(d.zoneName === undefined || typeof d.zoneName === 'string') &&
				(d.zoneBox === undefined || isBox(d.zoneBox))
			);
		case 'station':
		case 'place':
			return text('id') && at();
		default:
			return false;
	}
}

/** The stored record, or null for none or one this version cannot read. */
export function parseRecord(v: unknown): ResumeRecord | null {
	if (typeof v !== 'object' || v === null) {
		return null;
	}
	const r = v as Record<string, unknown>;
	if (!(r.page === null || isPage(r.page)) || !isTab(r.activeTab) || !(r.detail === null || isKeptDetail(r.detail))) {
		return null;
	}
	const pageSection: Partial<Record<PhonePage, string>> = {};
	if (typeof r.pageSection === 'object' && r.pageSection !== null) {
		for (const [page, section] of Object.entries(r.pageSection)) {
			if (isPage(page) && typeof section === 'string') {
				pageSection[page] = section;
			}
		}
	}
	return { page: r.page, pageSection, activeTab: r.activeTab, detail: r.detail };
}

function keptDetail(d: DetailTarget | null): KeptDetail | null {
	if (d === null || d.kind === 'sigmet') {
		return null;
	}
	if (d.kind === 'notam') {
		const entry = notamEntryKey(d.index);
		return entry === null ? null : { kind: 'notam', entry };
	}
	if (d.kind === 'supaip' && d.zone !== undefined) {
		const zone = supaipById(d.id)?.zones[d.zone];
		return zone === undefined ? { ...d } : { ...d, zoneName: zone.name, zoneBox: zone.bbox ?? undefined };
	}
	return { ...d };
}

/** The zone a kept supplement panel names, in the supplement as it reads
 *  now: a new dataset can renumber its zones, and some supplements name
 *  several alike. The zone of its name, told apart by its box where the
 *  name repeats (data/supaip.ts zoneNamed), else none, the supplement's
 *  panel whole. A record kept without a name keeps its index. */
function zoneOf(
	zones: readonly { name: string; bbox: SupBbox | null }[],
	d: { zone?: number | undefined; zoneName?: string | undefined; zoneBox?: SupBbox | undefined },
): number | undefined {
	if (d.zone === undefined) {
		return undefined;
	}
	if (d.zoneName === undefined) {
		return d.zone < zones.length ? d.zone : undefined;
	}
	const i = zoneNamed(zones, d.zoneName, d.zoneBox ?? null);
	return i >= 0 ? i : undefined;
}

/** Where the pilot is now. */
export function currentRecord(): ResumeRecord {
	return { page: ui.page, pageSection: { ...ui.pageSection }, activeTab: ui.activeTab, detail: keptDetail(ui.detail) };
}

async function notamIndexOf(entry: string): Promise<number | null> {
	const end = Date.now() + NOTAM_WAIT_MS;
	for (;;) {
		const index = notamEntryIndex(entry);
		if (index !== null || Date.now() >= end) {
			return index;
		}
		await new Promise((r) => setTimeout(r, NOTAM_POLL_MS));
	}
}

/** The panel's target once its data has loaded, null when it is gone (a
 *  new AIRAC cycle, a briefing replaced), 'failed' when its data did not
 *  land. */
async function resolveDetail(d: KeptDetail): Promise<DetailTarget | null | 'failed'> {
	try {
		switch (d.kind) {
			case 'notam': {
				const index = await notamIndexOf(d.entry);
				return index === null ? null : { kind: 'notam', index };
			}
			case 'airport':
				await ensureAirports();
				return airportByIdent(d.id) ? d : null;
			case 'airspace':
				await ensureAirspaces();
				return airspaceByKey(d.key) ? d : null;
			case 'obstacle':
				await ensureObstacles();
				return obstacleById(d.id) ? d : null;
			case 'navaid':
				await ensureNavaids();
				return navaidById(d.id) ? d : null;
			case 'nature':
				await ensureNature();
				return natureById(d.id) ? d : null;
			case 'zsm':
				await ensureZsm();
				return zsmById(d.id) ? d : null;
			case 'supaip': {
				await ensureSupaip();
				const sup = supaipById(d.id);
				return sup ? { kind: 'supaip', id: d.id, zone: zoneOf(sup.zones, d) } : null;
			}
			case 'station':
			case 'place':
				return d;
		}
	} catch {
		return 'failed';
	}
}

/** Put the pilot back where the record says: the page, its section and the
 *  tab at once, the panel once its data is in, unless the pilot has opened
 *  one meanwhile. A page opens on the phone's layout alone: on the
 *  desktop's, a page left standing makes the workspace and the toolbar
 *  inert, and a record another tab or a narrower window wrote can name
 *  one. A panel whose data did not land (a store slow after a rebuild, the
 *  network) is asked once more after the reads it waits on: false when it
 *  still did not, the panel still owed. */
export async function applyRecord(rec: ResumeRecord): Promise<boolean> {
	ui.activeTab = rec.activeTab;
	ui.pageSection = { ...ui.pageSection, ...rec.pageSection };
	if (ui.isMobile) {
		ui.page = rec.page;
	}
	if (rec.detail === null) {
		return true;
	}
	let target = await resolveDetail(rec.detail);
	if (target === 'failed') {
		await retryDataNow();
		target = await resolveDetail(rec.detail);
	}
	if (target === 'failed') {
		return false;
	}
	if (target !== null && ui.detail === null) {
		ui.detail = target;
		ui.detailBack = null;
		ui.detailReturn = null;
	}
	return true;
}

/** Whether this page was rebuilt rather than opened. */
function rebuilt(): Promise<boolean> {
	if (isNativeApp()) {
		return shellRestored();
	}
	return Promise.resolve((document as Document & { wasDiscarded?: boolean }).wasDiscarded === true);
}

function readRecord(): unknown {
	return isNativeApp() ? readJson<unknown>(KEY) : readTabJson<unknown>(KEY);
}

function writeRecord(rec: ResumeRecord): void {
	if (isNativeApp()) {
		writeJson(KEY, rec);
	} else {
		writeTabJson(KEY, rec);
	}
}

/** At boot: come back where the record says when the page was rebuilt,
 *  then keep the record current. Returns the teardown. Mounted by the
 *  flight app alone. */
export function installResume(): () => void {
	const kept = parseRecord(readRecord());
	if (!isNativeApp()) {
		// On the web the record is the tab's: one in localStorage names no tab.
		removeItem(KEY);
	}
	let stop: (() => void) | null = null;
	let gone = false;
	// The panel the record owes while its restore waits for its data: a
	// rebuild before it lands comes back to it too.
	let owed = $state<KeptDetail | null>(null);
	void (async () => {
		if (kept !== null && (await rebuilt())) {
			// The page, its section and the tab land now, the panel once its
			// data is in, written then with its own change.
			owed = kept.detail;
			void applyRecord(kept).then((settled) => {
				// A panel whose data never landed stays owed, so a later
				// rebuild comes back to it.
				if (settled) {
					owed = null;
				}
			});
		}
		if (gone) {
			return;
		}
		let last = '';
		stop = $effect.root(() => {
			$effect(() => {
				const rec = currentRecord();
				if (rec.detail === null && owed !== null) {
					rec.detail = owed;
				}
				const text = JSON.stringify(rec);
				if (text !== last) {
					last = text;
					writeRecord(rec);
				}
			});
		});
	})();
	return () => {
		gone = true;
		stop?.();
	};
}
