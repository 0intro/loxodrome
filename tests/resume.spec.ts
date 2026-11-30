/* Coming back where the pilot was (state/resume.svelte.ts): the record a
 * rebuilt page reads, what it keeps of the panel (a NOTAM's by its entry's
 * identity, a SIGMET's never), and the order of the restore: the page, its
 * section and the tab at once, the panel once its data is in, unless the
 * pilot opened one meanwhile. And the shell's half, which says the page was
 * rebuilt (ResumePlugin.java). */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResumeRecord } from '$lib/state/resume.svelte';

const data = vi.hoisted(() => ({
	/** Reads of the supplements still to fail, as a store slow after a
	 *  rebuild fails them. */
	fail: 0,
	supaips: new Set<string>(),
	zones: [{ name: 'ZRT BLOIS' }] as { name: string; bbox?: { minLat: number; minLon: number; maxLat: number; maxLon: number } }[],
	gate: Promise.resolve(),
}));
vi.mock('$lib/state/data.svelte', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/state/data.svelte')>();
	return {
		...actual,
		ensureSupaip: async () => {
			await data.gate;
			if (data.fail > 0) {
				data.fail--;
				throw new TypeError('the data store did not answer');
			}
			return [];
		},
		supaipById: (id: string) => (data.supaips.has(id) ? { id, zones: data.zones } : null),
	};
});

const { parseNotams } = await import('$lib/notam');
const { notamState } = await import('$lib/state/notam.svelte');
const { ui } = await import('$lib/state/ui.svelte');
const { applyRecord, currentRecord, parseRecord } = await import('$lib/state/resume.svelte');

const read = (rel: string): string => readFileSync(join(process.cwd(), rel), 'utf8');

/** A restricted area a NOTAM creates over the Somme. */
const zone = (id: string) =>
	`${id} NOTAMN
Q) LFFF/QRTCA/IV/BO/W/000/015/5013N00137E005
A) LFFF B) 2611230000 C) 2611292359
E) ZONE REGLEMENTEE TEMPORAIRE (ZRT) 'ZRT SOMME 2' :
LIMITES LATERALES :
501654N 0013537E
501457N 0014121E
501012N 0014150E
501040N 0013207E
501654N 0013537E
F) SFC G) 1500FT AMSL`;

const BLOIS: ResumeRecord = {
	page: 'brief',
	pageSection: { brief: 'supaip' },
	activeTab: 'notams',
	detail: { kind: 'supaip', id: 'metropole-2026-153', zone: 0 },
};

/** A promise and the hand that settles it. */
function gate(): { promise: Promise<void>; open: () => void } {
	let open = () => {};
	const promise = new Promise<void>((resolve) => (open = resolve));
	return { promise, open };
}

beforeEach(() => {
	ui.isMobile = true;
	ui.page = null;
	ui.pageSection = {};
	ui.activeTab = 'route';
	ui.detail = null;
	notamState.notams = [];
	data.supaips = new Set(['metropole-2026-153']);
	data.zones = [{ name: 'ZRT BLOIS' }];
	data.gate = Promise.resolve();
	data.fail = 0;
});

describe('the record', () => {
	it('reads back what was written, and nothing this version cannot read', () => {
		expect(parseRecord(JSON.parse(JSON.stringify(BLOIS)))).toEqual(BLOIS);
		expect(parseRecord(null)).toBeNull();
		expect(parseRecord('brief')).toBeNull();
		expect(parseRecord({ ...BLOIS, page: 'cockpit' })).toBeNull();
		expect(parseRecord({ ...BLOIS, activeTab: 'radar' })).toBeNull();
		expect(parseRecord({ ...BLOIS, detail: { kind: 'sigmet', id: 'LFFF-1' } })).toBeNull();
		expect(parseRecord({ ...BLOIS, detail: { kind: 'notam', index: 3 } })).toBeNull();
		expect(parseRecord({ ...BLOIS, detail: { kind: 'station', id: 'LFPO' } })).toBeNull();
		expect(parseRecord({ ...BLOIS, pageSection: { brief: 'supaip', cockpit: 'x', plan: 3 } })?.pageSection).toEqual({ brief: 'supaip' });
	});

	it('keeps a NOTAM by its entry, so the panel follows it to a new index', async () => {
		notamState.notams = parseNotams(`${zone('R0001/26')}\n\n${zone('R0002/26')}`);
		ui.detail = { kind: 'notam', index: 1, fromList: true };
		const rec = currentRecord();
		expect(rec.detail).toMatchObject({ kind: 'notam' });
		// The briefing comes back with a NOTAM ahead of it.
		notamState.notams = parseNotams(`${zone('R0009/26')}\n\n${zone('R0001/26')}\n\n${zone('R0002/26')}`);
		ui.detail = null;
		await applyRecord(rec);
		expect(ui.detail).toEqual({ kind: 'notam', index: 2 });
		expect(notamState.notams[2]?.id).toBe('R0002/26');
	});

	it('keeps a station and a place whole, a SIGMET not at all', () => {
		ui.detail = { kind: 'station', id: 'LFPO', lat: 48.72, lon: 2.38, name: 'Paris Orly' };
		expect(currentRecord().detail).toEqual({ kind: 'station', id: 'LFPO', lat: 48.72, lon: 2.38, name: 'Paris Orly' });
		ui.detail = { kind: 'place', id: 'fr:91223', lat: 48.43, lon: 2.16, name: 'Étampes', commune: true };
		expect(currentRecord().detail).toEqual({ kind: 'place', id: 'fr:91223', lat: 48.43, lon: 2.16, name: 'Étampes', commune: true });
		ui.detail = { kind: 'sigmet', id: 'LFFF-1' };
		expect(currentRecord().detail).toBeNull();
	});
});

describe("a supplement's zone", () => {
	// A new dataset can renumber a supplement's zones, and some supplements
	// name several alike: the record keeps the zone's name and its box, and
	// the restore finds it by its name, by its box where the name repeats.
	it('is kept by its name beside its index', () => {
		data.zones = [{ name: 'ZRT BLOIS' }, { name: 'ZRT CHAMBORD' }];
		ui.detail = { kind: 'supaip', id: 'metropole-2026-153', zone: 1 };
		expect(currentRecord().detail).toEqual({ kind: 'supaip', id: 'metropole-2026-153', zone: 1, zoneName: 'ZRT CHAMBORD' });
	});

	it('comes back where its name now stands, or as the supplement whole', async () => {
		const rec: ResumeRecord = { ...BLOIS, detail: { kind: 'supaip', id: 'metropole-2026-153', zone: 1, zoneName: 'ZRT CHAMBORD' } };
		data.zones = [{ name: 'ZRT CHAMBORD' }, { name: 'ZRT BLOIS' }];
		await applyRecord(rec);
		expect(ui.detail).toEqual({ kind: 'supaip', id: 'metropole-2026-153', zone: 0 });
		ui.detail = null;
		data.zones = [{ name: 'ZRT BLOIS' }, { name: 'ZRT AMBOISE' }];
		await applyRecord(rec);
		expect(ui.detail).toEqual({ kind: 'supaip', id: 'metropole-2026-153' });
	});

	it('comes back to the same one of zones named alike, whatever their order', async () => {
		const box = (lat: number) => ({ minLat: lat, minLon: -0.1, maxLat: lat + 0.1, maxLon: 0.1 });
		const first = { name: 'ZRT SAUMUR', bbox: box(47.1) };
		const second = { name: 'ZRT SAUMUR', bbox: box(47.3) };
		data.zones = [first, second];
		ui.detail = { kind: 'supaip', id: 'metropole-2026-153', zone: 1 };
		const rec: ResumeRecord = { ...BLOIS, detail: currentRecord().detail };
		expect(rec.detail).toEqual({ kind: 'supaip', id: 'metropole-2026-153', zone: 1, zoneName: 'ZRT SAUMUR', zoneBox: second.bbox });
		ui.detail = null;
		data.zones = [{ name: 'ZRT ANGERS', bbox: box(47.5) }, second, first];
		await applyRecord(rec);
		expect(ui.detail).toEqual({ kind: 'supaip', id: 'metropole-2026-153', zone: 1 });
	});

	it('keeps the index of a record written without a name while the supplement holds it', async () => {
		await applyRecord({ ...BLOIS, detail: { kind: 'supaip', id: 'metropole-2026-153', zone: 0 } });
		expect(ui.detail).toEqual({ kind: 'supaip', id: 'metropole-2026-153', zone: 0 });
		ui.detail = null;
		await applyRecord({ ...BLOIS, detail: { kind: 'supaip', id: 'metropole-2026-153', zone: 4 } });
		expect(ui.detail).toEqual({ kind: 'supaip', id: 'metropole-2026-153' });
	});
});

describe('the restore', () => {
	it('puts the page, its section and the tab back at once, the panel once its data is in', async () => {
		const g = gate();
		data.gate = g.promise;
		const done = applyRecord(BLOIS);
		expect([ui.page, ui.pageSection.brief, ui.activeTab, ui.detail]).toEqual(['brief', 'supaip', 'notams', null]);
		g.open();
		await done;
		expect(ui.detail).toEqual({ kind: 'supaip', id: 'metropole-2026-153', zone: 0 });
	});

	it('opens no page on the desktop, which a page would make inert', async () => {
		ui.isMobile = false;
		await applyRecord(BLOIS);
		expect([ui.page, ui.activeTab]).toEqual([null, 'notams']);
		expect(ui.detail).toEqual({ kind: 'supaip', id: 'metropole-2026-153', zone: 0 });
	});

	it('opens the panel once a read that failed lands, asked again', async () => {
		data.fail = 1;
		await expect(applyRecord(BLOIS)).resolves.toBe(true);
		expect(ui.detail).toEqual({ kind: 'supaip', id: 'metropole-2026-153', zone: 0 });
	});

	it('keeps the panel owed while its data does not land', async () => {
		data.fail = 2;
		await expect(applyRecord(BLOIS)).resolves.toBe(false);
		expect(ui.detail).toBeNull();
	});

	it('leaves the panel closed when its subject is gone', async () => {
		data.supaips = new Set();
		await applyRecord(BLOIS);
		expect(ui.page).toBe('brief');
		expect(ui.detail).toBeNull();
	});

	it('leaves the panel the pilot opened meanwhile', async () => {
		const g = gate();
		data.gate = g.promise;
		const done = applyRecord(BLOIS);
		ui.detail = { kind: 'airport', id: 'LFPN' };
		g.open();
		await done;
		expect(ui.detail).toEqual({ kind: 'airport', id: 'LFPN' });
	});

	it('waits for the kept briefing to bring a NOTAM back', async () => {
		notamState.notams = parseNotams(zone('R0002/26'));
		ui.detail = { kind: 'notam', index: 0 };
		const rec = currentRecord();
		notamState.notams = [];
		ui.detail = null;
		const done = applyRecord(rec);
		setTimeout(() => (notamState.notams = parseNotams(zone('R0002/26'))), 300);
		await done;
		expect(ui.detail).toEqual({ kind: 'notam', index: 0 });
	});
});

describe("the shell's half", () => {
	it('answers whether the activity was built from saved state', () => {
		const activity = read('android/app/src/main/java/fr/loxodrome/app/MainActivity.java');
		expect(activity).toMatch(/public void onCreate\(Bundle savedInstanceState\) \{\s*restored = savedInstanceState != null;/);
		expect(activity).toContain('registerPlugin(ResumePlugin.class);');
		const plugin = read('android/app/src/main/java/fr/loxodrome/app/ResumePlugin.java');
		expect(plugin).toContain('@CapacitorPlugin(name = "Resume")');
		expect(plugin).toContain('ret.put("restored", restored);');
		expect(read('src/lib/native/resume.ts')).toContain("registerPlugin<ResumePlugin>('Resume')");
		expect(read('src/App.svelte')).toContain('onMount(() => installResume());');
	});

	// A reload in the same activity starts fresh (the AIRAC Reload, a Reset).
	it('answers once, so a reload in the same activity starts fresh', () => {
		const plugin = read('android/app/src/main/java/fr/loxodrome/app/ResumePlugin.java');
		expect(plugin).toMatch(/restored = activity\.restored;\s*activity\.restored = false;/);
		expect(read('android/app/src/main/java/fr/loxodrome/app/MainActivity.java')).toContain('volatile boolean restored;');
	});

	// The pilot asked for the file: it wins over the place a rebuild brings
	// back (measured on the Redmi, local pass g5-pass.mjs).
	it('gives way to a file or a share opened to the app', () => {
		expect(read('android/app/src/main/java/fr/loxodrome/app/MainActivity.java')).toMatch(
			/protected void onNewIntent\(Intent intent\) \{\s*String action = intent\.getAction\(\);\s*if \(Intent\.ACTION_VIEW\.equals\(action\) \|\| Intent\.ACTION_SEND\.equals\(action\)\) \{\s*restored = false;\s*\}\s*super\.onNewIntent\(intent\);/,
		);
	});
});
