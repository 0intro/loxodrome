/* An aerodrome's telephone numbers as the airport rows carry them
 * (data/airports.ts AirportPhone, internal/tel): the column a row reads at
 * index 19, the unit order the app lists them in, the overlay's numbers
 * taking the place of the baseline's in the merge, the panel's table of
 * them and the AD 2 prose's links. */

import { render } from 'svelte/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadAirports, type Airport, type AirportPhone } from '$lib/data/airports';
import { mergeAixmOverlay } from '$lib/data/airportMerge';
import { blockPhones, linkNumbers, printedNumbers, sortPhones } from '$lib/data/atsPhones';
import ContactTable from '$lib/components/detail/ContactTable.svelte';

const FIELDS = [
	'ident', 'type', 'name', 'lat', 'lon', 'elev_ft', 'iso_country', 'municipality', 'iata', 'runways', 'access',
	'military', 'vfr', 'ifr', 'joint', 'frequencies', 'transition_alt_ft', 'charts', 'pads', 'phones',
];

function row(phones?: unknown): unknown[] {
	const r: unknown[] = ['LFPN', 'small_airport', 'TOUSSUS', 48.75, 2.11, 538, 'FR', '', '', [], 'cap', false, true,
		true, false, [], null, null, null];
	if (phones !== undefined) {
		r.push(phones);
	}
	return r;
}

function stubFetch(body: unknown) {
	vi.stubGlobal('fetch', () =>
		Promise.resolve(new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })),
	);
}

afterEach(() => vi.unstubAllGlobals());

describe('the phones column', () => {
	it('reads each number with its unit, dial and label', async () => {
		stubFetch({
			fields: FIELDS,
			phoneFields: ['unit', 'number', 'dial', 'label'],
			rows: [row([['ATS', '01 39 56 34 75', '+33139563475', 'SNA RP : Service de contrôle'], ['ATIS', '01 39 56 54 70', '+33139565470', '']])],
		});
		const [a] = await loadAirports('/data/zz-airports.json');
		expect(a.phones).toEqual([
			{ unit: 'ATS', number: '01 39 56 34 75', dial: '+33139563475', label: 'SNA RP : Service de contrôle' },
			{ unit: 'ATIS', number: '01 39 56 54 70', dial: '+33139565470', label: '' },
		]);
	});

	it('reads none from a row that stops short of it, or a null', async () => {
		stubFetch({ fields: FIELDS.slice(0, 19), rows: [row(), row(null)] });
		const airports = await loadAirports('/data/zz-airports.json');
		expect(airports.map((a) => a.phones)).toEqual([[], []]);
	});
});

describe('sortPhones', () => {
	it('lists the field\'s own unit first, the operator last, an unknown unit after all', () => {
		const p = (unit: string) => ({ unit, number: unit, dial: '+1', label: '' });
		expect(sortPhones([p('AD'), p('XYZ'), p('ATIS'), p('TWR'), p('MET'), p('AFIS')]).map((x) => x.unit)).toEqual([
			'TWR', 'AFIS', 'ATIS', 'MET', 'AD', 'XYZ',
		]);
	});
});

describe('the merge', () => {
	const ap = (p: Partial<Airport>): Airport => ({
		ident: 'LFPN', type: 'small_airport', name: '', lat: 48.75, lon: 2.11, elevFt: null, transitionAltFt: null,
		country: '', city: '', iata: '', runways: [], access: null, military: false, joint: false, vfr: false,
		ifr: false, radios: [], charts: [], pads: [], phones: [], source: null, ...p,
	});
	const tower = { unit: 'TWR', number: '01 39 56 34 75', dial: '+33139563475', label: '' };

	it('keeps the overlay\'s numbers, the baseline holding none', () => {
		const [out] = mergeAixmOverlay([ap({})], [ap({ phones: [tower], source: 'fr' })]);
		expect(out.phones).toEqual([tower]);
	});

	it('keeps the baseline\'s where the overlay prints none', () => {
		const [out] = mergeAixmOverlay([ap({ phones: [tower] })], [ap({ source: 'fr' })]);
		expect(out.phones).toEqual([tower]);
	});
});

// LFPN's, as fr-airports carries them (26 November 2026).
const LFPN: AirportPhone[] = [
	{ unit: 'ATS', number: '01 39 56 34 75', dial: '+33139563475', label: 'SNA RP : Service de contrôle' },
	{ unit: 'ATIS', number: '01 39 56 54 70', dial: '+33139565470', label: '' },
	{ unit: 'AD', number: '06 69 58 04 03', dial: '+33669580403', label: '' },
];

describe('linkNumbers', () => {
	it('links a number where the AIP prints it, its fax left as text', () => {
		expect(linkNumbers('SNA RP : Service de contrôle TEL : 01 39 56 34 75 - FAX : 01 39 56 43 26', LFPN)).toEqual([
			{ text: 'SNA RP : Service de contrôle TEL : ', href: null },
			{ text: '01 39 56 34 75', href: 'tel:+33139563475' },
			{ text: ' - FAX : 01 39 56 43 26', href: null },
		]);
	});

	it('links every number a text prints, the AD 2.2 entry whole', () => {
		expect(linkNumbers('06 69 58 04 03', LFPN)).toEqual([{ text: '06 69 58 04 03', href: 'tel:+33669580403' }]);
		expect(linkNumbers('01 39 56 54 70 / 06 69 58 04 03', LFPN).filter((p) => p.href)).toHaveLength(2);
	});

	it('never links a number inside a longer run of figures, nor without entries', () => {
		expect(linkNumbers('0601 39 56 34 750', LFPN)).toEqual([{ text: '0601 39 56 34 750', href: null }]);
		expect(linkNumbers('TEL : 01 39 56 34 75', [])).toEqual([{ text: 'TEL : 01 39 56 34 75', href: null }]);
		expect(linkNumbers('', LFPN)).toEqual([]);
	});
});

describe('the Telephone table', () => {
	const rows = LFPN.filter((p) => p.unit !== 'AD').map((p) => ({
		label: p.unit,
		detail: p.label,
		freq: '',
		phones: [{ text: p.number, href: `tel:${p.dial}` }],
		note: '',
	}));

	it('prints each unit, its words and its number as a link a phone dials', () => {
		const html = render(ContactTable, { props: { rows, lang: 'fr' } }).body;
		expect(html).toContain('href="tel:+33139563475"');
		expect(html).toContain('href="tel:+33139565470"');
		expect(html).toContain('SNA RP : Service de contrôle');
		expect(html.match(/class="detail[ "]/g)).toHaveLength(2);
		// A copy button for each number, for a desktop with no telephone application.
		expect(html.match(/class="copy[ "]/g)).toHaveLength(2);
	});

	it('keeps two columns where no row has words of its own', () => {
		const html = render(ContactTable, { props: { rows: rows.map((r) => ({ ...r, detail: '' })) } }).body;
		expect(html).not.toMatch(/class="detail[ "]/);
	});
});


describe('blockPhones', () => {
	const p = (unit: string, number: string): AirportPhone => ({ unit, number, dial: '+33' + number.replace(/\D/g, '').slice(1), label: '' });
	const phones = [p('AD', '02 96 94 95 00'), p('MET', '02 22 51 54 16'), p('AFIS', '02 96 76 78 24'), p('AD', '05 65 77 17 50')];

	it('lists the operator\'s numbers its directory leaves out, after the rest', () => {
		const printed = printedNumbers(['TEL : 02 96 94 95 00', 'Hours'], phones);
		expect([...printed]).toEqual(['02 96 94 95 00']);
		expect(blockPhones(phones, printed).map((x) => x.unit + ' ' + x.number)).toEqual([
			'AFIS 02 96 76 78 24', 'MET 02 22 51 54 16', 'AD 05 65 77 17 50',
		]);
	});

	it('lists every operator\'s number where no record prints them', () => {
		expect(blockPhones(phones, null).filter((x) => x.unit === 'AD')).toHaveLength(2);
	});
});
