/* What the datasets' strip says (components/DataBanner.svelte,
 * docs/data-updates.md "What the pilot sees"), rendered on the server in
 * both languages: one state at a time, in the shell only, none in flight. */

import { render } from 'svelte/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DATA_FORMAT } from '$lib/data/dataContract';
import type { DataManifest } from '$lib/data/dataManifest';

// The registries without the Leaflet they build layers with.
vi.mock('$lib/map/baseLayers', () => ({ baseLayerDef: () => ({ label: 'Plan IGN' }) }));
vi.mock('$lib/map/chartOverlays', () => ({ CHART_LAYERS: [], availableChartLayers: () => [] }));

const { dataUpdate } = await import('$lib/state/dataUpdate.svelte');
const { offlineQueue } = await import('$lib/state/offlineQueue.svelte');
const { offlineDocs } = await import('$lib/state/offlineDocs.svelte');
const { dataState } = await import('$lib/state/data.svelte');
const { nav } = await import('$lib/state/navRecording.svelte');
const { i18n } = await import('$lib/state/i18n.svelte');
const { default: DataBanner } = await import('$lib/components/DataBanner.svelte');
const { dataNotice } = await import('$lib/components/dataUpdateText');

/** The rendered text, tags and comments out, ASCII whitespace folded (not
 *  \s, which would fold the French narrow no-break space too). */
function text(locale: 'en' | 'fr' = 'en'): string {
	i18n.locale = locale;
	return render(DataBanner)
		.body.replace(/<!--[^]*?-->/g, '')
		.replace(/<[^>]+>/g, ' ')
		.replace(/[ \t\r\n]+/g, ' ')
		.trim();
}

const NNBSP = ' ';

const site: DataManifest = {
	format: DATA_FORMAT,
	builtAt: '2026-11-24T11:00:00Z',
	files: {
		'fr-supaip.json': { sha256: 'a', size: 900_000, wire: 150_000 },
		'ch-obstacles.json': { sha256: 'b', size: 400_000, wire: 90_000 },
		'fr-airspaces.next.meta.json': {
			sha256: 'c',
			size: 600,
			wire: 400,
			effective: '2026-11-26T00:00:00.000Z',
			generatedAt: '2026-11-24T10:00:00Z',
		},
	},
};
const offer = {
	changes: { names: Object.keys(site.files).sort(), bytes: 1_300_600, wire: 21_000_000 },
	builtAt: site.builtAt,
	asOf: '2026-11-24T10:00:00Z',
	cycle: null as string | null,
};
/** The session's generation and a newer one the store committed. */
const held: DataManifest = { ...site, builtAt: '2026-11-19T11:00:00Z' };

beforeEach(() => {
	vi.stubGlobal('window', { Capacitor: {} });
	vi.stubGlobal('location', { origin: 'https://loxodrome.fr' });
});

afterEach(() => {
	vi.unstubAllGlobals();
	i18n.locale = 'en';
	nav.recording = false;
	dataState.dataExpired = false;
	offlineDocs.packs = {};
	offlineQueue.running = null;
	offlineQueue.queue = [];
	Object.assign(dataUpdate, {
		phase: 'off',
		session: null,
		stored: null,
		offer: null,
		progress: null,
		settling: false,
		failure: null,
		checkOutcome: null,
		downloads: 0,
	});
});

describe('the datasets strip', () => {
	it('says there is no data, its size, and asks once to download it', () => {
		Object.assign(dataUpdate, { phase: 'none', offer: null });
		expect(text()).toBe('No aeronautical data on this device. Download');
		Object.assign(dataUpdate, { offer: { ...offer } });
		const en = text();
		expect(en).toContain('No aeronautical data on this device: download it, about 21 MB.');
		expect(en).toContain('Loxodrome takes its aeronautical data from loxodrome.fr, about 21 MB.');
		// The question is put off, and the answer says so: Later.
		expect(en).toMatch(/ Later Download$/);
		const fr = text('fr');
		expect(fr).toContain(`Aucune donnée aéronautique sur cet appareil${NNBSP}: téléchargez-les, environ 21 MB.`);
		expect(fr).toContain(`Les télécharger maintenant${NNBSP}?`);
		expect(fr).toMatch(/ Plus tard Télécharger$/);
	});

	it('leaves the question once a download was asked, one paused since included', () => {
		Object.assign(dataUpdate, { phase: 'none', offer: { ...offer }, downloads: 1 });
		expect(text()).toBe('No aeronautical data on this device: download it, about 21 MB. Download');
	});

	it('names what an update brings, its size, and the cycle it carries', () => {
		Object.assign(dataUpdate, { phase: 'available', offer: { ...offer, cycle: '2026-11-26' } });
		expect(text()).toBe(
			'Aeronautical data of 2026-11-24, with the AIRAC cycle of 2026-11-26: airspaces (France), obstacles (Switzerland), SUP AIP (France), about 21 MB. Update',
		);
		expect(text('fr')).toContain(
			`Données aéronautiques du 2026-11-24, avec le cycle AIRAC du 2026-11-26${NNBSP}: espaces aériens (France), obstacles (Suisse), SUP AIP (France), environ 21 MB.`,
		);
	});

	it('names what a repair fetches back as missing on the device', () => {
		Object.assign(dataUpdate, { phase: 'available', session: held, stored: held, offer: { ...offer, builtAt: held.builtAt } });
		expect(text()).toMatch(/^Aeronautical data files are missing on this device: .*, about 21 MB\. Update$/);
		expect(text('fr')).toMatch(new RegExp(`^Des fichiers de données aéronautiques manquent sur cet appareil${NNBSP}: .*, environ 21 MB\\. Mettre à jour$`));
	});

	it('puts the expiry of the data in use before the update', () => {
		Object.assign(dataUpdate, { phase: 'available', offer: { ...offer } });
		dataState.validUntil = '2026-11-26T00:00:00.000Z';
		dataState.dataExpired = true;
		expect(text()).toMatch(/^The aeronautical data in use expired on 2026-11-26\. Aeronautical data of 2026-11-24: /);
	});

	it('says the expiry alone with nothing newer, and what the last check found', () => {
		Object.assign(dataUpdate, { phase: 'current', checkOutcome: null });
		expect(text()).toBe('');
		dataState.validUntil = '2026-11-26T00:00:00.000Z';
		dataState.dataExpired = true;
		expect(text()).toBe('The aeronautical data in use expired on 2026-11-26. Update');
		dataUpdate.checkOutcome = 'current';
		expect(text()).toContain('expired on 2026-11-26. The data in use is the newest published.');
		dataUpdate.checkOutcome = 'unreachable';
		expect(text('fr')).toContain('périmées depuis le 2026-11-26. Le site n’a pas pu être joint.');
	});

	it('follows the download from the queue, then offers the reload', () => {
		Object.assign(dataUpdate, { phase: 'available', session: held, stored: held, offer: { ...offer } });
		offlineQueue.running = { kind: 'chart', id: 'fr500' };
		offlineQueue.queue = [{ kind: 'data', id: 'datasets', sizeBytes: null, localBytes: 0 }];
		expect(text()).toBe('The aeronautical data downloads once the download under way ends.');
		expect(text('fr')).toBe('Les données aéronautiques se téléchargeront à la fin du téléchargement en cours.');
		offlineQueue.queue = [];
		offlineQueue.running = { kind: 'data', id: 'datasets' };
		dataUpdate.progress = { done: 42, total: 100 };
		expect(text()).toBe('Downloading the aeronautical data, 42 %.');
		expect(text('fr')).toContain(`Téléchargement des données aéronautiques, 42${NNBSP}%.`);
		dataUpdate.settling = true;
		expect(text()).toContain('The site is publishing new data: the download goes on by itself.');
		Object.assign(dataUpdate, { settling: false, progress: null, phase: 'current', offer: null, stored: { ...site } });
		offlineQueue.running = null;
		expect(text()).toContain('The aeronautical data is downloaded. Reload to use it. Reload');
		expect(text('fr')).toContain('Les données aéronautiques sont téléchargées. Rechargez pour les utiliser. Recharger');
	});

	it('returns to its rest when the waiting download leaves the queue', () => {
		Object.assign(dataUpdate, { phase: 'available', session: held, stored: held, offer: { ...offer } });
		offlineQueue.queue = [{ kind: 'data', id: 'datasets', sizeBytes: null, localBytes: 0 }];
		offlineQueue.running = { kind: 'chart', id: 'fr500' };
		expect(text()).toContain('downloads once the download under way ends');
		offlineQueue.queue = [];
		expect(text()).toMatch(/^Aeronautical data of 2026-11-24: /);
	});

	it('keeps offering the reload of a committed generation past a later pause', () => {
		Object.assign(dataUpdate, { phase: 'available', session: held, stored: { ...site }, offer: { ...offer, builtAt: '2026-11-30T00:00:00Z' } });
		expect(text()).toContain('Reload to use it.');
	});

	it("keeps each download's progress and failure its own, a dismissal of the last one aside", () => {
		const key = (): string | undefined => dataNotice(() => {})?.key;
		Object.assign(dataUpdate, { phase: 'failed', failure: { kind: 'network', status: null }, downloads: 1 });
		const failed = key();
		offlineQueue.running = { kind: 'data', id: 'datasets' };
		const downloading = key();
		// The network back, the download resumed, and the same failure again.
		dataUpdate.downloads = 2;
		expect(key()).not.toBe(downloading);
		offlineQueue.running = null;
		expect(key()).not.toBe(failed);
	});

	it('says again what a dismissal held back once the data in use expires, or the site serves another build', () => {
		Object.assign(dataUpdate, { phase: 'available', session: held, stored: held, offer: { ...offer } });
		const key = (): string | undefined => dataNotice(() => {})?.key;
		const offered = key();
		dataState.validUntil = '2026-11-26T00:00:00.000Z';
		dataState.dataExpired = true;
		expect(key()).not.toBe(offered);
		expect(text()).toMatch(/^The aeronautical data in use expired on 2026-11-26\. /);
		dataState.dataExpired = false;
		dataUpdate.offer = { ...offer, builtAt: '2026-11-25T00:00:00Z' };
		expect(key()).not.toBe(offered);
	});

	it('quotes the HTTP status of a failure, else says its cause', () => {
		Object.assign(dataUpdate, { phase: 'failed', failure: { kind: 'network', status: 503 } });
		expect(text()).toContain('The aeronautical data did not download: HTTP 503. Retry now');
		dataUpdate.failure = { kind: 'network', status: null };
		expect(text()).toContain('did not download: the site could not be reached.');
		dataUpdate.failure = { kind: 'quota', status: null };
		expect(text('fr')).toContain(`n’ont pas pu être téléchargées${NNBSP}: l’espace manque sur cet appareil.`);
	});

	it('points an application too old for the published data at the store', () => {
		dataUpdate.phase = 'too-old';
		expect(text()).toBe(
			'This version of Loxodrome cannot read the aeronautical data now published. Update the application. Update',
		);
	});

	it('announces new editions of the packs held, last', () => {
		offlineDocs.packs['fr-sup-fr'] = {
			status: 'ready',
			progress: 0,
			sizeBytes: 200_000_000,
			heldBytes: 195_000_000,
			partBytes: 0,
			downloadedAt: '2026-11-01T08:00:00.000Z',
			updateAvailable: true,
			files: 656,
			missing: 0,
			cycle: null,
			stale: false,
			error: null,
			errorStatus: null,
		};
		Object.assign(dataUpdate, { phase: 'current', session: held, stored: held });
		expect(text()).toBe('1 offline pack has a new edition. View');
		expect(text('fr')).toBe('1 paquet hors ligne a une nouvelle édition. Voir');
		// Its update in the queue (the pilot's Update, or the automatic one),
		// the edition waits for nobody.
		offlineQueue.queue = [{ kind: 'doc', id: 'fr-sup-fr', sizeBytes: 200_000_000, localBytes: 0 }];
		expect(text()).toBe('');
		offlineQueue.queue = [];
		dataUpdate.stored = { ...site };
		expect(text()).toContain('The aeronautical data is downloaded.');
	});

	it('says nothing while a flight is under way, nor on the web', () => {
		Object.assign(dataUpdate, { phase: 'none', offer: { ...offer } });
		nav.recording = true;
		expect(text()).toBe('');
		nav.recording = false;
		// A relaunch after the app went away in flight, its last fix a minute old.
		nav.interrupted = true;
		nav.points = [{ lat: 48, lon: 2, altFt: 1500, timeMs: Date.now() - 60_000 }];
		expect(text()).toBe('');
		nav.interrupted = false;
		nav.points = [];
		vi.stubGlobal('window', {});
		expect(text()).toBe('');
	});
});
