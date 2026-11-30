/* Pins the airspace row loader's arcs semantics: a non-empty arcs cell
 * loads, the EMPTY cell survives as [] (a fully-surrounded FIR renders
 * entirely in the de-emphasized internal form, so [] is meaningful and
 * distinct from "no siblings"), and null / absent omit the property. */
import { describe, expect, it } from 'vitest';
import { rowToAirspace } from '$lib/data/airspaces';

const ring: [number, number][] = [
	[50, -1],
	[50, 0],
	[51, 0],
	[51, -1],
];

function row(arcsCell: unknown, len = 15): unknown[] {
	const r: unknown[] = [
		'EGTT001', 'FIR', 'LONDON FIR', 'G',
		null, null, null, null,
		'', '', '',
		[], ring, '',
	];
	if (len >= 15) {
		r.push(arcsCell);
	}
	return r;
}

describe('rowToAirspace arcs cell', () => {
	it('loads a non-empty arcs cell', () => {
		const arcs = [[[50, -1], [50, 0]]];
		const a = rowToAirspace(row(arcs), 'uk');
		expect(a?.arcs).toEqual(arcs);
	});

	it('keeps the EMPTY arcs cell as [] (fully internal ring)', () => {
		const a = rowToAirspace(row([]), 'pruatlas');
		expect(a).not.toBeNull();
		expect(a && 'arcs' in a).toBe(true);
		expect(a?.arcs).toEqual([]);
	});

	it('omits arcs for a null cell and for short legacy rows', () => {
		const withNull = rowToAirspace(row(null), 'uk');
		expect(withNull && 'arcs' in withNull).toBe(false);
		const legacy = rowToAirspace(row(undefined, 13), 'faa');
		expect(legacy && 'arcs' in legacy).toBe(false);
	});
});

describe('rowToAirspace max and mnm cells', () => {
	// The AIXM maximum and minimum limits ride the upper and lower limits as
	// their second value: CTR CLERMONT "2700 ft AMSL / 1000 ft ASFC" above
	// SFC, TMA GENEVE 1 from "3500 ft AMSL / 1000 ft ASFC" (fr-airspaces.json).
	function fr(upper: unknown, lower: unknown, max: unknown, mnm: unknown): unknown[] {
		return ['LFLC', 'CTR', 'CLERMONT', 'D', upper, lower, max, mnm, '', '', '', [], ring, ''];
	}

	it('folds the max cell into the upper limit', () => {
		const a = rowToAirspace(fr(['ALT', '2700', 'FT'], ['HEI', '0', 'FT'], ['HEI', '1000', 'FT'], null), 'fr');
		expect(a?.vUpper).toEqual({
			ft: 2700, ref: 'AMSL', value: 2700, unit: 'ft',
			alt: { ft: 1000, ref: 'AGL', value: 1000, unit: 'ft' },
		});
		expect(a?.vLower?.alt).toBeUndefined();
	});

	it('folds the mnm cell into the lower limit', () => {
		const a = rowToAirspace(fr(['STD', '195', 'FL'], ['ALT', '3500', 'FT'], null, ['HEI', '1000', 'FT']), 'fr');
		expect(a?.vLower?.alt).toEqual({ ft: 1000, ref: 'AGL', value: 1000, unit: 'ft' });
		expect(a?.vUpper?.alt).toBeUndefined();
	});
});
