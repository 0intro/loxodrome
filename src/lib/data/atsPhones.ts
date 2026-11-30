/* An aerodrome's telephone numbers, as the airport rows carry them
 * (data/airports.ts AirportPhone, internal/tel): the order the app lists
 * them in. Pure. */

import type { AirportPhone } from '$lib/data/airports';

/** The units a number reaches, in the order the app lists them: the
 *  aerodrome's own ATS unit first, then the units serving it, the
 *  recordings, the operator last. */
export const PHONE_UNIT_ORDER: readonly string[] = ['TWR', 'AFIS', 'ATS', 'A/A', 'APP', 'ACS', 'FIS', 'ATIS', 'MET', 'AD'];

function rank(unit: string): number {
	const r = PHONE_UNIT_ORDER.indexOf(unit);
	return r < 0 ? PHONE_UNIT_ORDER.length : r;
}

/** A stable copy of `phones` in unit order, a unit this reader does not
 *  know after the rest. */
export function sortPhones(phones: readonly AirportPhone[]): AirportPhone[] {
	return phones
		.map((p, i) => ({ p, i }))
		.sort((a, b) => rank(a.p.unit) - rank(b.p.unit) || a.i - b.i)
		.map((x) => x.p);
}

/** The extension a printed number ends on, internal/tel extRe's: "(701)",
 *  "(int 212)", "Ext 223", "EXTN 1", "poste 24813", "poste/extension
 *  24716". */
const EXT_RE =
	/(?:\(\s*(?:(?:ext\.?|int\.?|poste)\s*)?(\d{1,6})\s*\)|\b(?:poste\s*\/\s*extension|extension|extn|ext\.?|poste|int\.?)\s*:?\s*(\d{1,6}))\s*$/i;

/** The line a number reaches, internal/tel Line's: its dial, and the
 *  extension its printed number carries. Two entries are one number when
 *  their lines are: a switchboard and its extensions are several. */
export function phoneLine(p: AirportPhone): string {
	const m = EXT_RE.exec(p.number);
	return m ? `${p.dial};ext=${m[1] ?? ''}${m[2] ?? ''}` : p.dial;
}

/** An aerodrome's numbers: the ones its AIP prints, then the ones its VAC
 *  plate prints that the AIP does not, a number known by its line
 *  (phoneLine). Where both print a number the AIP's entry stands: its unit
 *  comes from the section the AIP files it under (the operator's AD 2.2
 *  entry, a PPR line naming a handling agent), which the plate's ATS item
 *  reprints the number without. An AFIS's number the AIP gives the operator
 *  alone is also the AFIS's: the operator runs the AFIS at Albi, Nevers or
 *  Le Mans, whose AD 2.2 entry prints the number the plate's ATS item gives
 *  the AFIS. */
export function joinPhones(aip: readonly AirportPhone[], plate: readonly AirportPhone[]): readonly AirportPhone[] {
	const out = [...aip];
	for (const p of plate) {
		const line = phoneLine(p);
		const same = out.filter((q) => phoneLine(q) === line);
		if (same.length === 0 || (p.unit === 'AFIS' && same.every((q) => q.unit === 'AD'))) {
			out.push(p);
		}
	}
	return out;
}

/** The numbers an aerodrome's Telephone block lists, in unit order: all
 *  but the operator's, then the operator's that `printed` holds no number
 *  of. `printed` is the numbers the aerodrome's directory record prints,
 *  which links them where it prints them, null for a field with no record
 *  to print them (the web app offline before it read the publisher's
 *  directory, a number the VAC plate alone prints). */
export function blockPhones(phones: readonly AirportPhone[], printed: ReadonlySet<string> | null): AirportPhone[] {
	return sortPhones(phones).filter((p) => p.unit !== 'AD' || !printed?.has(p.number));
}

/** The numbers of `phones` the texts print, as linkNumbers finds them. */
export function printedNumbers(texts: readonly string[], phones: readonly AirportPhone[]): Set<string> {
	const out = new Set<string>();
	for (const text of texts) {
		for (const part of linkNumbers(text, phones)) {
			if (part.href) {
				out.add(part.text);
			}
		}
	}
	return out;
}

/** A run of text, or a number it prints and the link that dials it. */
export interface TextPart {
	text: string;
	href: string | null;
}

/** The parts of a text, each number it prints that is one of `phones` a
 *  part linking to its dial. A number is found as the AIP prints it, the
 *  entry's own spelling, and never inside a longer run of figures. */
export function linkNumbers(text: string, phones: readonly AirportPhone[]): TextPart[] {
	const dials = new Map<string, string>();
	for (const p of phones) {
		if (p.number && !dials.has(p.number)) {
			dials.set(p.number, p.dial);
		}
	}
	const numbers = [...dials.keys()].sort((a, b) => b.length - a.length);
	const parts: TextPart[] = [];
	let from = 0;
	let plain = 0;
	const isFigure = (c: string | undefined) => c !== undefined && c >= '0' && c <= '9';
	while (from < text.length && numbers.length > 0) {
		let at = -1;
		let hit = '';
		for (const n of numbers) {
			let i = text.indexOf(n, from);
			while (i >= 0 && (isFigure(text[i - 1]) || isFigure(text[i + n.length]))) {
				i = text.indexOf(n, i + 1);
			}
			if (i >= 0 && (at < 0 || i < at)) {
				at = i;
				hit = n;
			}
		}
		if (at < 0) {
			break;
		}
		if (at > plain) {
			parts.push({ text: text.slice(plain, at), href: null });
		}
		parts.push({ text: hit, href: `tel:${dials.get(hit)}` });
		from = plain = at + hit.length;
	}
	if (plain < text.length) {
		parts.push({ text: text.slice(plain), href: null });
	}
	return parts;
}

