/* The numbers the VAC plates print (data/vacPhones.ts, cmd/vacphones),
 * joined to the ones an aerodrome's AIP prints (data/atsPhones.ts
 * joinPhones, state/vacPhones.svelte.ts atsPhones): the shipped file's
 * rows, the AIP's entry standing where both print a number, France's
 * aerodromes alone reading plates, and the file read with the French rows
 * so the service worker holds it for a panel opened offline. */

import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Airport, AirportPhone } from '$lib/data/airports';
import { joinPhones, PHONE_UNIT_ORDER, phoneLine } from '$lib/data/atsPhones';
import { FR_VACPHONES_URL, loadFrVacPhones } from '$lib/data/vacPhones';
import { FOLIGNO, PARIS, drain, fetched, serveCoverageSite } from './helpers/coverageSite';

const FAILURE = 'Panne de radiocommunication\\\\Radiocommunication failure';

/** Serve the committed /data/ files, a 404 for the rest. */
function serveShipped(): void {
	vi.stubGlobal('fetch', (input: string | URL) => {
		const path = typeof input === 'string' ? input : input.pathname;
		try {
			const text = readFileSync(new URL(`../public${path}`, import.meta.url), 'utf-8');
			return Promise.resolve(new Response(text, { headers: { 'content-type': 'application/json' } }));
		} catch {
			return Promise.resolve(new Response('', { status: 404 }));
		}
	});
}

const ap = (p: Partial<Airport>): Airport => ({
	ident: 'LFKJ', type: 'medium_airport', name: '', lat: 41.92, lon: 8.8, elevFt: null, transitionAltFt: null,
	country: 'FR', city: '', iata: '', runways: [], access: null, military: false, joint: false, vfr: true,
	ifr: true, radios: [], charts: [], pads: [], phones: [], source: 'fr', ...p,
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('the shipped plate numbers', () => {
	it('read each number with its unit, dial and label', async () => {
		serveShipped();
		const rows = await loadFrVacPhones(FR_VACPHONES_URL);
		expect(rows.length).toBeGreaterThan(80);
		const ajaccio = rows.find((r) => r.ident === 'LFKJ');
		expect(ajaccio?.phones).toContainEqual({ unit: 'TWR', number: '(+33)4 95 23 59 60', dial: '+33495235960', label: FAILURE });
		for (const r of rows) {
			for (const p of r.phones) {
				expect(PHONE_UNIT_ORDER, `${r.ident} ${p.number}`).toContain(p.unit);
				expect(p.dial, `${r.ident} ${p.number}`).toMatch(/^\+\d{8,15}$/);
			}
		}
	});

	it('read no rows from a document of another shape', async () => {
		vi.stubGlobal('fetch', () =>
			Promise.resolve(new Response(JSON.stringify({ fields: ['ident'], rows: [['LFKJ']] }), { headers: { 'content-type': 'application/json' } })),
		);
		expect(await loadFrVacPhones(FR_VACPHONES_URL)).toEqual([]);
	});
});

describe('joinPhones', () => {
	const tel = (unit: string, number: string, label = ''): AirportPhone => ({
		unit, number, dial: '+33' + number.replace(/\D/g, '').slice(1), label,
	});

	it('adds the numbers the plate prints after the AIP\'s', () => {
		const aip = [tel('ATIS', '04 95 23 59 85')];
		const plate = [tel('ATIS', '04 95 23 59 85'), tel('TWR', '04 95 23 59 70')];
		expect(joinPhones(aip, plate)).toEqual([aip[0], plate[1]]);
	});

	it('keeps the AIP\'s entry where both print a number', () => {
		// Bâle-Mulhouse's switchboard: the AIP files it under the operator,
		// AD 2.2, the plate's ATS item under the tower.
		const aip = [tel('AD', '03 89 90 31 11', 'FRANCE')];
		expect(joinPhones(aip, [tel('TWR', '03 89 90 31 11')])).toEqual(aip);
	});

	it('keeps the plate\'s AFIS where the AIP gives its number to the operator alone', () => {
		// Albi: AD 2.3 sends the reader to the operator ("TEL gestionnaire
		// AD"), whose AD 2.2 number the plate's ATS item gives the AFIS.
		const aip = [tel('AD', '05 63 49 15 25')];
		const plate = [tel('AFIS', '05 63 49 15 25')];
		expect(joinPhones(aip, plate)).toEqual([aip[0], plate[0]]);
		// An AIP entry naming another unit stands alone.
		const twr = [tel('TWR', '05 63 49 15 25')];
		expect(joinPhones(twr, plate)).toEqual(twr);
	});

	it('knows two extensions of one switchboard apart', () => {
		const aip = [tel('AD', '05.33.94.02.00')];
		const plate = [tel('MET', '05.33.94.02.00 poste 24839')];
		expect(joinPhones(aip, plate)).toEqual([aip[0], plate[0]]);
		expect(joinPhones(plate, [tel('MET', '05 33 94 02 00 poste 24839')])).toEqual(plate);
	});
});

describe('phoneLine', () => {
	it('reads the line as internal/tel Line does', () => {
		const e = (number: string, dial: string): AirportPhone => ({ unit: 'ATS', number, dial, label: '' });
		expect(phoneLine(e('+995322744477(701)', '+995322744477'))).toBe('+995322744477;ext=701');
		expect(phoneLine(e('01452-857700 Ext 223', '+441452857700'))).toBe('+441452857700;ext=223');
		expect(phoneLine(e('+33 (0)1 39 56 34 75', '+33139563475'))).toBe('+33139563475');
		expect(phoneLine(e('207-561-2500 EXTN 1', '+12075612500'))).toBe('+12075612500;ext=1');
		expect(phoneLine(e('05.40.51.06.20 poste/extension 24716', '+33540510620'))).toBe('+33540510620;ext=24716');
		expect(phoneLine(e('+40-(268)-410.777 (int 212)', '+40268410777'))).toBe('+40268410777;ext=212');
	});
});

describe('atsPhones', () => {
	beforeEach(() => {
		vi.resetModules();
	});

	it('answers the AIP\'s numbers until the plates arrive, then both', async () => {
		serveShipped();
		const s = await import('$lib/state/vacPhones.svelte');
		const own = [{ unit: 'ATIS', number: '04 95 23 59 85', dial: '+33495235985', label: '' }];
		const ajaccio = ap({ phones: own });
		expect(s.atsPhones(ajaccio)).toEqual(own);
		await s.ensureVacPhones('fr');
		const all = s.atsPhones(ajaccio);
		expect(all[0]).toEqual(own[0]);
		expect(all.map((p) => p.number)).toContain('04 95 20 11 95');
		expect(all.filter((p) => p.dial === '+33495235985')).toHaveLength(1);
	});

	it('reads no plate for another publisher\'s aerodrome', async () => {
		serveShipped();
		const s = await import('$lib/state/vacPhones.svelte');
		await s.ensureVacPhones('fr');
		expect(s.atsPhones(ap({ source: 'uk' }))).toEqual([]);
		await expect(s.ensureVacPhones('uk')).resolves.toEqual([]);
	});
});

describe('the plate numbers, read with the French rows', () => {
	beforeEach(() => {
		vi.resetModules();
		serveCoverageSite();
	});

	afterEach(async () => {
		(await import('$lib/state/dataRetry.svelte')).resetDataRetryForTest();
	});

	it('are read once French aerodromes are published', async () => {
		const cov = await import('$lib/state/coverage.svelte');
		const data = await import('$lib/state/data.svelte');
		cov.setCoverageViewport(PARIS);
		await data.ensureAirports();
		await drain();
		expect(fetched('/data/fr-vacphones.json')).toBe(1);
	});

	it('are left alone over another country', async () => {
		const cov = await import('$lib/state/coverage.svelte');
		const data = await import('$lib/state/data.svelte');
		cov.setCoverageViewport(FOLIGNO);
		await data.ensureAirports();
		await drain();
		expect(fetched('/data/fr-vacphones.json')).toBe(0);
	});
});
