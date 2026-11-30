/* What the offline manager's rows say (OfflineModal.svelte), rendered on the
 * server in both languages: the words a pilot reads beside each download. */

import { render } from 'svelte/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DATA_FORMAT } from '$lib/data/dataContract';
import type { DataFileEntry, DataManifest } from '$lib/data/dataManifest';

// The registries without the Leaflet they build layers with.
vi.mock('$lib/map/baseLayers', () => ({ baseLayerDef: () => ({ label: 'Plan IGN' }) }));
vi.mock('$lib/map/chartOverlays', () => ({
	CHART_LAYERS: [],
	CHART_GROUP_ORDER: ['france', 'europe', 'us'],
	availableChartLayers: () => [],
}));

const { openOffline } = await import('$lib/state/offlineModal.svelte');
const { offlineTerrain } = await import('$lib/state/offlineTerrain.svelte');
const { offlineDocs } = await import('$lib/state/offlineDocs.svelte');
const { offlineQueue } = await import('$lib/state/offlineQueue.svelte');
const { i18n } = await import('$lib/state/i18n.svelte');
const { dataUpdate } = await import('$lib/state/dataUpdate.svelte');
const { default: OfflineModal } = await import('$lib/components/OfflineModal.svelte');

/** The rendered text, tags and comments out, ASCII whitespace folded (not
 *  \s, which would fold the French narrow no-break space too). The surface
 *  is opened first: a render tears its shell down, which lets the slot go a
 *  microtask later (releaseOrphanedSurface). */
/** The rendered markup, for what a press says to a screen reader. */
function html(): string {
	openOffline();
	return render(OfflineModal).body;
}

function text(): string {
	openOffline();
	return render(OfflineModal)
		.body.replace(/<!--[^]*?-->/g, '')
		// A date or scale kept whole sits in an inline span, part of its line.
		.replace(/<span class="whole[^"]*">([^<]*)<\/span>/g, '$1')
		.replace(/<[^>]+>/g, ' ')
		.replace(/[ \t\r\n]+/g, ' ')
		.trim();
}

afterEach(() => {
	vi.useRealTimers();
	Object.assign(dataUpdate, {
		phase: 'off',
		session: null,
		stored: null,
		offer: null,
		progress: null,
		failure: null,
		checkedAt: null,
		checkOutcome: null,
	});
	i18n.locale = 'en';
	offlineTerrain.count = 0;
	offlineTerrain.bytes = 0;
	offlineTerrain.newestTs = 0;
	offlineDocs.packs = {};
	offlineQueue.running = null;
	offlineQueue.queue = [];
});

describe('the terrain section', () => {
	it('counts the pinned terrain in tiles, never documents', () => {
		offlineTerrain.count = 4210;
		offlineTerrain.bytes = 180_000_000;
		offlineTerrain.newestTs = Date.UTC(2026, 10, 17);
		expect(text()).toContain('4210 tiles pinned, 180 MB, 2026-11-17');
		expect(text()).not.toContain('4210 documents');
		i18n.locale = 'fr';
		expect(text()).toContain('4210 tuiles');
		expect(text()).not.toContain('4210 documents');
	});
});

/* A held document pack stays 'ready' through its update, and the row used to
 * print its stored-documents line whatever it was doing: an update running
 * read "656 documents, 195 MB, 2026-11-01" for its percentage, a queued one
 * lost its place, and a paused one its figure beside Resume update. */
describe('a held document pack through an update', () => {
	function hold(partBytes: number, progress = 0): void {
		offlineDocs.packs['fr-sup-fr'] = {
			status: 'ready',
			progress,
			sizeBytes: 200_000_000,
			heldBytes: 195_000_000,
			partBytes,
			downloadedAt: '2026-11-01T08:00:00.000Z',
			updateAvailable: true,
			files: 656,
			missing: 0,
			cycle: null,
			stale: false,
			error: null,
			errorStatus: null,
		};
	}

	it('reads its documents at rest', () => {
		hold(0);
		expect(text()).toContain('656 documents, 195 MB, 2026-11-01');
	});

	it('says how far the running update is', () => {
		hold(40_000_000, 0.2);
		offlineQueue.running = { kind: 'doc', id: 'fr-sup-fr' };
		expect(text()).toContain('20 %, 40 MB of 200 MB');
		expect(text()).not.toContain('656 documents');
	});

	it('says its place in the queue, the running job counted ahead', () => {
		hold(0);
		offlineQueue.running = { kind: 'chart', id: 'fr500' };
		offlineQueue.queue = [
			{ kind: 'chart', id: 'fr250', sizeBytes: 1_100_000_000, localBytes: 0 },
			{ kind: 'doc', id: 'fr-sup-fr', sizeBytes: 200_000_000, localBytes: 0 },
		];
		expect(text()).toContain('Waiting, 2 ahead');
	});

	it('says where its paused update stands, beside the documents it holds', () => {
		hold(40_000_000);
		// The row's one line says the paused update, its held copy still
		// served and counted in the band.
		expect(text()).toContain('Update paused at 20 %, 40 MB of 200 MB kept');
		expect(text()).toContain('195 MB in this browser');
		// Off the shell the menu holds the row's actions: the part's Discard
		// and the copy's Delete.
		expect(html()).toContain('aria-label="More for AIP Supplements in force in FR"');
		i18n.locale = 'fr';
		expect(text()).toContain('195 MB dans ce navigateur');
		expect(text()).toMatch(/Mise à jour suspendue à 20/);
	});
});

/* The Android application's datasets (docs/data-updates.md): the row over
 * the queue's data job, the cycles and dates the stored generation holds,
 * and what an update brings. */
describe('the datasets', () => {
	let shas = 0;
	const entry = (extra: Partial<DataFileEntry> = {}): DataFileEntry => ({ sha256: `sha${shas++}`, size: 1000, wire: 500, ...extra });
	const manifest: DataManifest = {
		format: DATA_FORMAT,
		builtAt: '2026-11-20T00:00:00Z',
		files: {
			'fr-airspaces.json': entry({ size: 50_000_000 }),
			'fr-airspaces.meta.json': entry({ effective: '2026-10-29T00:00:00.000+01:00', generatedAt: '2026-10-20T10:00:00Z' }),
			'fr-airspaces.next.meta.json': entry({ effective: '2026-11-26T00:00:00.000+01:00', generatedAt: '2026-11-18T05:30:00Z' }),
			'fr-supaip.meta.json': entry({ generatedAt: '2026-11-19T06:00:00Z' }),
			'fr-zsm.meta.json': entry({ generatedAt: '2026-11-23T04:00:00Z' }),
			'fr-adcharts.meta.json': entry({ effective: '2026-10-29T00:00:00.000+01:00' }),
		},
	};
	const hold = (now: number, extra: Partial<typeof dataUpdate> = {}): void => {
		vi.useFakeTimers({ now, toFake: ['Date'] });
		Object.assign(dataUpdate, { phase: 'current', session: manifest, stored: manifest, ...extra });
	};

	it('says a failure on one line, as a pack does', () => {
		hold(Date.UTC(2026, 10, 24, 12), {
			phase: 'failed',
			failure: { kind: 'network', status: 503 },
			offer: { changes: { names: ['fr-supaip.json'], bytes: 1_000_000, wire: 500_000 }, builtAt: '2026-11-24T11:00:00Z', asOf: null, cycle: null },
		});
		expect(text()).toContain('Download failed: HTTP 503.');
		dataUpdate.failure = { kind: 'network', status: null };
		expect(text()).toContain('Download failed: the site could not be reached.');
		i18n.locale = 'fr';
		expect(text()).toContain('Échec du téléchargement\u202f: le site n’a pas pu être joint.');
	});

	it('stays out of a session that starts no data update', () => {
		expect(text()).not.toContain('Aeronautical data');
	});

	it('says what the device holds, its cycles and dates, in both languages', () => {
		hold(Date.UTC(2026, 10, 24, 12), { checkedAt: Date.UTC(2026, 10, 24, 10, 2), checkOutcome: 'current' });
		const en = text();
		expect(en).toContain('Aeronautical datasets Published 2026-11-23, 50 MB');
		expect(en).toContain('AIRAC in force 2611, since 2026-10-29 Next cycle 2612, effective 2026-11-26, on this device');
		expect(en).toContain('SUP AIP list 2026-11-19 Raptor sensitivity zones 2026-11-23 Aerodrome charts 2026-10-29');
		expect(en).toContain('Checked 10:02Z. The data in use is the newest published. Check now');
		// The band's legend counts the datasets with the rest.
		expect(en).toMatch(/Data 50 MB/);
		i18n.locale = 'fr';
		const fr = text();
		expect(fr).toContain('AIRAC en vigueur 2611, depuis le 2026-10-29 Cycle suivant 2612, en vigueur le 2026-11-26, sur cet appareil');
		expect(fr).toContain('Vérifié à 10:02Z.');
	});

	it('names what an update brings, and offers it', () => {
		hold(Date.UTC(2026, 10, 24, 12), {
			phase: 'available',
			offer: { changes: { names: ['ch-obstacles.json', 'fr-supaip.json'], bytes: 4_000_000, wire: 3_000_000 }, builtAt: '2026-11-24T11:00:00Z', asOf: null, cycle: null },
		});
		expect(text()).toContain('New: obstacles (Switzerland), SUP AIP (France), about 3 MB');
		expect(html()).toContain('aria-label="Update Aeronautical datasets, 3 MB"');
		i18n.locale = 'fr';
		expect(text()).toContain('Nouveau\u202f: obstacles (Suisse), SUP AIP (France), environ 3 MB');
	});

	it('says what a check that reached the site found, and offers the Reload a committed generation waits for', () => {
		hold(Date.UTC(2026, 10, 24, 12), { checkedAt: Date.UTC(2026, 10, 24, 10, 2), checkOutcome: 'refused', checkStatus: 404 });
		expect(text()).toContain('Checked 10:02Z. The site answered HTTP 404. Check now');
		dataUpdate.checkStatus = null;
		expect(text()).toContain('Checked 10:02Z. The site answered with unreadable data.');
		i18n.locale = 'fr';
		expect(text()).toContain('Le site a répondu par des données illisibles.');
		i18n.locale = 'en';
		dataUpdate.stored = { ...manifest, builtAt: '2026-11-26T00:00:00Z' };
		expect(text()).toMatch(/Reload Reloading… Check now/);
	});

	it('offers the Reload a committed generation waits for before any newer data a later check found', () => {
		hold(Date.UTC(2026, 10, 24, 12), {
			phase: 'available',
			offer: { changes: { names: ['fr-supaip.json'], bytes: 1_000_000, wire: 1_000_000 }, builtAt: '2026-11-27T00:00:00Z', asOf: null, cycle: null },
		});
		dataUpdate.stored = { ...manifest, builtAt: '2026-11-26T00:00:00Z' };
		const t1 = text();
		expect(t1).toMatch(/Reload Reloading…/);
		expect(t1).not.toContain('New: SUP AIP (France)');
		expect(t1).not.toMatch(/1 new edition/);
	});

	it('names what a repair fetches back as missing', () => {
		hold(Date.UTC(2026, 10, 24, 12), {
			phase: 'available',
			offer: { changes: { names: ['fr-supaip.json'], bytes: 1_000_000, wire: 500_000 }, builtAt: manifest.builtAt, asOf: null, cycle: null },
		});
		expect(text()).toContain('Missing: SUP AIP (France), about 1 MB');
		expect(html()).toContain('aria-label="Update Aeronautical datasets, 1 MB"');
		i18n.locale = 'fr';
		expect(text()).toContain('Manquant\u202f: SUP AIP (France), environ 1 MB');
	});

	it('offers the first download with its size, then follows it', () => {
		vi.useFakeTimers({ now: Date.UTC(2026, 10, 24, 12), toFake: ['Date'] });
		Object.assign(dataUpdate, {
			phase: 'none',
			offer: { changes: { names: ['fr-supaip.json'], bytes: 100_000_000, wire: 27_000_000 }, builtAt: '2026-11-24T11:00:00Z', asOf: null, cycle: null },
		});
		expect(text()).toContain('Aeronautical datasets The aerodromes, airspaces, obstacles and SUP AIP the map draws, from loxodrome.fr About 27 MB');
		expect(html()).toContain('aria-label="Download Aeronautical datasets, 27 MB"');
		offlineQueue.running = { kind: 'data', id: 'datasets' };
		// In what crosses the network, as the offer quoted it: the transfer's
		// share of the 27 MB, never the 100 MB the files unpack to.
		dataUpdate.progress = { done: 25_000_000, total: 100_000_000 };
		expect(text()).toContain('25 %, 7 MB of 27 MB');
		expect(html()).toContain('aria-label="Pause Aeronautical datasets"');
	});

	it('colours a date one cycle behind amber and two red, as About does', () => {
		const html = (): string => {
			openOffline();
			return render(OfflineModal).body;
		};
		hold(Date.UTC(2026, 11, 1));
		expect(html()).toMatch(/<dd class="[^"]*\bstale\b[^"]*">2026-11-19<\/dd>/);
		expect(html()).toMatch(/<dd class="[^"]*\bfresh\b[^"]*">\s*2612, since 2026-11-26/);
		expect(html()).not.toContain('Next cycle');
		hold(Date.UTC(2027, 0, 5));
		expect(html()).toMatch(/<dd class="[^"]*\bexpired\b[^"]*">2026-11-19<\/dd>/);
	});
});
