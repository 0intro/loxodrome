/* A telephone number as a link a phone dials: the number as a supplement or
 * the AIP prints it ("03 87 15 58 87", "+33 1 34 91 21 64") to its tel: URI
 * (RFC 3966), in its E.164 form. A French number dials under its territory's
 * country code, which ARCEP's plan national de numérotation (version of
 * 1 January 2026, sections 2.1 and 2.3) reads off the digits after the trunk
 * 0: "06 94 …" is Guyane's +594, "05 08 …" Saint-Pierre-et-Miquelon's +508.
 * internal/tel holds the same table for the datasets, and
 * tests/fixtures/tel-fr.json holds both to it. Pure. */

/** The overseas national prefixes of the French plan, trunk 0 included, by
 *  the country code they dial under, a range written "first-last". The
 *  empty code is the plan's reserve. Every other national number is
 *  metropolitan France's, +33. */
const FR_RANGES: readonly (readonly [code: string, prefixes: string])[] = [
	['590', '0590 0591 0690 0691 05987 09395 09475 09760 09761 09768 059850-059854 094700-094701'],
	['594', '0594 0694 05988 09396 09476 09764 09765 059855-059859 094702-094703'],
	['596', '0596 0597 0696 0697 05989 09397 09477 09766 09767 059860-059864 094704-094705'],
	[
		'262',
		'0262 0263 0269 0692 0693 02687-02689 06390-06398 063990-063997 063999 ' +
			'09398 09399 09478 09479 09762 09763 09769 09900 094706-094709',
	],
	['508', '0508 070840-070845 070850-070855'],
	['', '079 0264 0592 0593 0595 0599 02680-02686 05980-05984 059865-059869'],
];

/** The country codes of the French plan's six segments. */
const FR_CODES = ['33', '262', '508', '590', '594', '596'];

/** Country codes a French publication prints in parentheses without a plus:
 *  "(689) 40 86 13 00", "(681) 72 12 10". */
const BARE_CODES = [...FR_CODES, '681', '687', '689'];

/** The country codes of two digits (ITU-T E.164). The codes are a prefix
 *  code: 1 and 7 are the codes of one digit, and every code opening on two
 *  digits other than these has three. internal/tel twoDigitCodes. */
const TWO_DIGIT_CODES = new Set([
	'20', '27', '30', '31', '32', '33', '34', '36', '39', '40', '41', '43', '44', '45', '46', '47', '48', '49',
	'51', '52', '53', '54', '55', '56', '57', '58', '60', '61', '62', '63', '64', '65', '66', '81', '82', '84',
	'86', '90', '91', '92', '93', '94', '95', '98',
]);

/** The length of the country code digits open on. */
function codeLength(digits: string): number {
	if (digits[0] === '1' || digits[0] === '7') {
		return 1;
	}
	return TWO_DIGIT_CODES.has(digits.slice(0, 2)) ? 2 : 3;
}

/** The longest a number runs, country code included (ITU-T E.164). */
const E164_MAX = 15;
/** The shortest international number taken as one. */
const E164_MIN = 8;
/** The length of a French national number, trunk 0 included. */
const FR_NATIONAL_LEN = 10;
/** Saint-Pierre-et-Miquelon's polyvalent numbers dial abroad as "+508 PQMCDU",
 *  their last six digits (the plan's section 2.3.2 b). */
const SPM_POLYVALENT = '0508';
const SPM_SHORT_LEN = 6;

const prefixCode = new Map<string, string>(
	FR_RANGES.flatMap(([code, list]) =>
		list.split(' ').flatMap((p) => {
			const [first, last = first] = p.split('-');
			const out: [string, string][] = [];
			for (let n = Number(first); n <= Number(last); n++) {
				out.push([String(n).padStart(first.length, '0'), code]);
			}
			return out;
		}),
	),
);

/** The country code a French national number dials under, '' in reserve. */
function frenchCode(national: string): string {
	for (let len = 6; len >= 3; len--) {
		const code = prefixCode.get(national.slice(0, len));
		if (code !== undefined) {
			return code;
		}
	}
	return '33';
}

/** The E.164 form of a French national number ("0" and nine digits). */
function frenchDial(national: string): string | null {
	const code = frenchCode(national);
	if (code === '') {
		return null;
	}
	if (code === '508' && national.startsWith(SPM_POLYVALENT)) {
		return `+508${national.slice(-SPM_SHORT_LEN)}`;
	}
	return `+${code}${national.slice(1)}`;
}

/** The digits of an international number, its country code first, null
 *  for a national one, and '' for one no code opens: a code is printed
 *  whole before its first separator, so "+35 (0) 65 44 71 11" is a
 *  misprint, no Maltese +356 number, and no code opens on 0. A "(0)" after
 *  the code is the trunk 0, never dialled from abroad. */
function international(printed: string): string | null {
	const digits = (s: string) => s.replace(/\(\s*0\s*\)/g, '').replace(/\D/g, '');
	const lead = /^\s*\(?\s*(?:\+|00)\s*/.exec(printed);
	if (lead) {
		const rest = printed.slice(lead[0].length);
		const all = digits(rest);
		const first = /^\d*/.exec(rest)?.[0] ?? '';
		return all === '' || all[0] === '0' || first.length < codeLength(all) ? '' : all;
	}
	const bare = /^\s*\((\d{3})\)/.exec(printed);
	if (bare && BARE_CODES.includes(bare[1])) {
		return bare[1] + digits(printed.slice(bare[0].length));
	}
	return null;
}

/** The E.164 form of a printed number, or null for one the plan cannot
 *  place. A French number printed with +33 takes its territory's code too,
 *  the four digits after its trunk 0 deciding (section 2.3.2 b). */
export function dialNumber(printed: string): string | null {
	const intl = international(printed);
	if (intl === '') {
		return null;
	}
	if (intl !== null) {
		const code = FR_CODES.find((c) => intl.startsWith(c));
		if (code === undefined) {
			return intl.length >= E164_MIN && intl.length <= E164_MAX ? `+${intl}` : null;
		}
		const rest = intl.slice(code.length);
		const nsn = rest.startsWith('0') ? rest.slice(1) : rest;
		if (code === '508' && nsn.length === SPM_SHORT_LEN) {
			return `+508${nsn}`;
		}
		return nsn.length === FR_NATIONAL_LEN - 1 ? frenchDial(`0${nsn}`) : null;
	}
	const national = printed.replace(/^\s*\(\s*0\s*\)\s*/, '0').replace(/\D/g, '');
	return national.length === FR_NATIONAL_LEN && national.startsWith('0') ? frenchDial(national) : null;
}

/** The tel: URI of a printed number, or null for one the plan cannot place. */
export function telHref(printed: string): string | null {
	const dial = dialNumber(printed);
	return dial === null ? null : `tel:${dial}`;
}
