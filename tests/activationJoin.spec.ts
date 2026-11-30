/* The activation join beyond France (state/notamLinks.svelte.ts
 * activatedAirspaceIds): an activation NOTAM of a linked State reaches the
 * loaded zones whose numbered designators it cites, under its own Q) FIR's
 * grammar. Over the world fixtures, per publisher, the share of its
 * activation NOTAMs that reach a loaded zone is pinned, which is what links
 * it (data/publishers.ts activation). A briefing silent on a zone speaks
 * only for a zone the join can reach (nav/alertVolumes.ts
 * volumeLinksActivations), so no activation NOTAM may name such a zone, by
 * its designator or by a name no reached row shares, without reaching it.
 * The datasets are the shipped ones. */

import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { Airspace } from '$lib/data/airspaces';
import { activationFirPublisher, linksActivations, PUBLISHER_TABLE, type Publisher } from '$lib/data/publishers';
import { airspaceVolumes, volumeLinksActivations } from '$lib/nav/alertVolumes';
import { parseNotams } from '$lib/notam';
import { designatorKey, notamPublisher, usSuaCitable } from '$lib/notam/airspaceIds';
import { isActivationQCode } from '$lib/notam/qcode';
import type { Notam } from '$lib/notam/types';

vi.mock('$lib/state/data.svelte', async (importOriginal) => {
	const actual = await importOriginal<typeof import('$lib/state/data.svelte')>();
	const fs = await import('node:fs');
	const { rowToAirspace } = await import('$lib/data/airspaces');
	const all: Airspace[] = [];
	for (const file of fs.readdirSync('public/data')) {
		const m = /^([a-z]+)-airspaces\.json$/.exec(file);
		if (!m) {
			continue;
		}
		const d = JSON.parse(fs.readFileSync(`public/data/${file}`, 'utf8')) as { rows: unknown[][] };
		for (const r of d.rows) {
			const a = rowToAirspace(r, m[1] as Publisher);
			if (a) {
				all.push(a);
			}
		}
	}
	return { ...actual, getAirspaces: () => all, dataState: { ...actual.dataState, airspacesLoaded: true } };
});

const { getAirspaces } = await import('$lib/state/data.svelte');
const { activatedAirspaceIds, notamMentionsAirspace } = await import('$lib/state/notamLinks.svelte');

const FIXTURES = ['world-en-20260610.txt', 'world-en-20261122.txt'] as const;

/** The FIRs a publisher's activation NOTAMs come under: its NOTAM routing,
 *  else its activation's own (the FAA's). */
function routing(p: (typeof PUBLISHER_TABLE)[number]): readonly string[] {
	return p.firs.length > 0 ? p.firs : 'activation' in p && typeof p.activation === 'object' ? p.activation.firs : [];
}

/** A publisher's activation NOTAMs in a world fixture, each once: the raw
 *  text cut on the NOTAM header and kept by its Q) FIR before parsing, as
 *  ids collide across States in a world file. */
function activations(fixture: string, p: (typeof PUBLISHER_TABLE)[number]): Notam[] {
	const text = readFileSync(`tests/fixtures/${fixture}`, 'utf-8');
	const blocks = text.split(/\n(?=[A-Z]\d{4}\/\d{2} NOTAM[NRC]\b)/).filter((b) => {
		const m = /(^|\n)Q\)\s*([A-Z]{4})/.exec(b);
		return m !== null && routing(p).some((f) => m[2].startsWith(f));
	});
	const seen = new Set<string>();
	return parseNotams(blocks.join('\n\n')).filter((n) => {
		const fir = n.qualifier?.fir ?? '';
		if (seen.has(n.id) || !isActivationQCode(n.qCode) || (notamPublisher(fir, n.icaoCodes) ?? activationFirPublisher(fir)) !== p.id) {
			return false;
		}
		seen.add(n.id);
		return true;
	});
}

const ABROAD = PUBLISHER_TABLE.filter((p) => routing(p).length > 0 && p.id !== 'fr');

/** Per fixture and publisher: its activation NOTAMs, and those that reach a
 *  loaded zone. A publisher with none reached stays unlinked. */
const REACH: Record<(typeof FIXTURES)[number], Record<string, [number, number]>> = {
	'world-en-20260610.txt': {
		faa: [300, 72], uk: [125, 62], es: [247, 55], be: [59, 13], de: [42, 41], at: [20, 18], ge: [7, 7], nl: [86, 82],
		ro: [317, 179], fi: [81, 65], it: [77, 11], sk: [0, 0], ie: [18, 12], rs: [38, 0], xk: [0, 0], is: [9, 0], se: [16, 4],
	},
	'world-en-20261122.txt': {
		faa: [106, 77], uk: [60, 31], es: [294, 44], be: [33, 18], de: [7, 5], at: [13, 12], ge: [5, 5], nl: [7, 7],
		ro: [255, 153], fi: [47, 33], it: [81, 20], sk: [2, 0], ie: [8, 5], rs: [33, 0], xk: [0, 0], is: [1, 0], se: [10, 0],
	},
};

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

let keys: Set<string> | null = null;

/** The loaded rows' designator keys. */
function loadedKeys(): Set<string> {
	keys ??= new Set((getAirspaces() ?? []).map((a) => designatorKey(a.id)).filter((k): k is string => k !== null));
	return keys;
}

/** The sector letters a German E) text names after a number, from where
 *  the number ends: the letters glued to it, each its own sector where no
 *  row bears them together ("EDR76AB"), then an optional SECTOR and a run
 *  of letters, ranges and "AND" up to the first other word ("SECTOR A-D",
 *  "A, B AND C", "-E" after "EDR10A"), every range spelled out. */
function sectorRun(e: string, head: string, glued: string, from: number, loaded: Set<string>): Set<string> {
	const letters = new Set<string>(glued.length > 1 && !loaded.has(head + glued) ? [...glued] : glued ? [glued] : []);
	let last = glued.length === 1 ? glued : '';
	const span = /^[^(.\n]*/.exec(e.slice(from))?.[0] ?? '';
	for (const t of span.split(/[\s,/+&]+/).filter((x) => x !== '')) {
		if (t === 'SECTOR' || t === 'SECTORS' || t === 'AND') {
			continue;
		}
		const range = /^([A-Z])?-([A-Z])$/.exec(t);
		if (/^[A-Z]$/.test(t)) {
			letters.add(t);
			last = t;
		} else if (range && (range[1] ?? last) !== '') {
			for (let c = (range[1] ?? last).charCodeAt(0); c <= range[2].charCodeAt(0); c++) {
				letters.add(String.fromCharCode(c));
			}
			last = range[2];
		} else {
			break;
		}
	}
	return letters;
}

/** Does an E) text cite the zone, in any form a NOTAM writes its
 *  designator: the key's parts apart ("EG D61" for EGD061), the FAA's
 *  without its hyphen ("W13A HIGH" for W-13A HIGH), a sub-zone in a list
 *  after another ("EDR135B+C"), and a German sector in a range or a list
 *  after its number, or under its number alone where no row bears the
 *  number itself ("EDR205 SECTOR A-D", "EDR76A, B", "ED-R 76 A", "EDR305
 *  (TRA LAUTER 2)"). Null for a zone with no designator. */
function looseCite(id: string, publisher: string): ((e: string) => boolean) | null {
	if (publisher === 'faa') {
		const m = /^([RWP])-(\d{2,4})([A-Z]{0,2})(?: ([A-Z]+))?$/.exec(id);
		const re = m ? new RegExp(`\\b${m[1]}-?${m[2]}${m[3]}${m[4] ? `\\s+${m[4]}` : ''}\\b`) : null;
		return re ? (e) => re.test(e) : null;
	}
	const m = /^([A-Z]{2})([A-Z]+?)(\d+)([A-Z0-9]*)$/.exec(designatorKey(id) ?? '');
	if (!m) {
		return null;
	}
	// Its sub-zone also read in a list after another's ("EDR135B+C").
	const list = m[4] ? `|(?:[A-Z]\\d?\\s?[+/]\\s?)+${esc(m[4])}` : '';
	const re = new RegExp(`\\b${m[1]}[\\s-]?${m[2]}[\\s-]?0*${m[3]}(?:${m[4] ? `[\\s-]?${esc(m[4])}` : ''}${list})\\b`);
	if (publisher !== 'de') {
		return (e) => re.test(e);
	}
	const head = `${m[1]}${m[2]}${m[3]}`;
	const number = new RegExp(`\\b${m[1]}[\\s-]?${m[2]}[\\s-]?0*${m[3]}(?![0-9])([A-Z]*)`, 'g');
	return (e) => {
		if (re.test(e)) {
			return true;
		}
		const loaded = loadedKeys();
		return [...e.matchAll(number)].some((x) => {
			const letters = sectorRun(e, head, x[1], (x.index ?? 0) + x[0].length, loaded);
			return letters.size > 0 ? letters.has(m[4]) : m[4] === '' || !loaded.has(head);
		});
	};
}

/** The zones a linked publisher's activation NOTAMs name without reaching
 *  among those a silent briefing reads inactive (linked, and by NOTAM):
 *  cited by designator (looseCite), or by a name no reached row shares. */
function unreached(p: (typeof PUBLISHER_TABLE)[number], notams: Notam[]): string[] {
	const misses: string[] = [];
	const volumes = airspaceVolumes((getAirspaces() ?? []).filter((a) => a.source === p.id));
	const spoken = volumes.filter((v) => volumeLinksActivations(v) && v.activity.rules.some((r) => r.mode === 'notam'));
	for (const n of notams) {
		const reached = new Set(activatedAirspaceIds(n));
		const names = new Set(volumes.filter((v) => reached.has(v.id)).map((v) => v.name.toUpperCase()));
		const e = (/\bE\)([\s\S]*?)(?:\b[FG]\)|$)/.exec(n.fullContent)?.[1] ?? '').toUpperCase();
		for (const v of spoken) {
			if (reached.has(v.id)) {
				continue;
			}
			const cited = looseCite(v.id, p.id)?.(e) ?? false;
			const named = v.name.length >= 5 && !names.has(v.name.toUpperCase()) && new RegExp(`\\b${esc(v.name.toUpperCase())}\\b`).test(e);
			if (cited || named) {
				misses.push(`${n.id} ${v.id}`);
			}
		}
	}
	return misses;
}

/** A NOTAM of the fixture corpus as it was filed. */
function filed(fixture: string, id: string): string {
	const text = readFileSync(`tests/fixtures/${fixture}`, 'utf-8');
	const block = text.split(/\n(?=[A-Z]\d{4}\/\d{2} NOTAM[NRC]\b)/).find((b) => b.startsWith(`${id} NOTAM`));
	if (!block) {
		throw new Error(`${id} is not in ${fixture}`);
	}
	return block.trim();
}

/** The DFS's deactivations of 23 November 2026 (world-en-20261122), each
 *  sector list as the DFS wrote it: TRA-WESER 1's letter range, TRA LAUTER
 *  1's sectors, TRA LAUTER 2's number alone. */
const DFS_SECTOR_LISTS = ['B0900/26', 'B0903/26', 'B0911/26'] as const;

/** A deactivation as the activation it would be. */
const activated = (text: string): string => text.replace('/QRRCD/', '/QRRCA/').replace('DEACTIVATED', 'ACTIVE');

/** German activation NOTAMs in the forms the DFS writes: the fixture's
 *  three sector lists activated, then, from D9101/26, ranges glued to a
 *  letter, lists, the letter apart, the sectors after SECTOR, and a number
 *  alone, the last one before its F) item. */
function germanForms(): Notam[] {
	const own = (i: number, e: string) => `D${9101 + i}/26 NOTAMN
Q) EDMM/QRRCA/IV/BO/W/000/150/5126N01449E007
A) EDMM B) 2612041100 C) 2612041500
E) ${e}`;
	const forms = [
		'RESTRICTED AREA EDR10A-E (TODENDORF-PUTLOS) ADDN ACTIVE.',
		'RESTRICTED AREA EDR76A-D (OBERLAUSITZ) ADDN ACTIVE.',
		'RESTRICTED AREA EDR76A, B (OBERLAUSITZ) ADDN ACTIVE.',
		'RESTRICTED AREA EDR76A AND B (OBERLAUSITZ) ADDN ACTIVE.',
		'RESTRICTED AREA ED-R 76 A OBERLAUSITZ A ADDN ACTIVE.',
		'RESTRICTED AREA EDR107 SECTOR C W (TRA ALLGAEU 1) ACTIVE.',
		'RESTRICTED AREA EDR76 OBERLAUSITZ ADDN ACTIVE.',
		'RESTRICTED AREA EDR305\nF) FL245 G) FL660',
	];
	return parseNotams(
		[...DFS_SECTOR_LISTS.map((id) => activated(filed('world-en-20261122.txt', id))), ...forms.map((e, i) => own(i, e))].join('\n\n'),
	);
}

describe('the activation join beyond France', () => {
	for (const fixture of FIXTURES) {
		it(`reaches each linked State's zones from its activation NOTAMs (${fixture})`, () => {
			const got: Record<string, [number, number]> = {};
			for (const p of ABROAD) {
				const list = activations(fixture, p);
				got[p.id] = [list.length, list.filter((n) => activatedAirspaceIds(n).length > 0).length];
			}
			expect(got).toEqual(REACH[fixture]);
		});

		it(`reaches a State's own rows alone (${fixture})`, () => {
			const source = new Map((getAirspaces() ?? []).map((a) => [a.id, a.source]));
			for (const p of ABROAD) {
				for (const n of activations(fixture, p)) {
					for (const id of activatedAirspaceIds(n)) {
						expect([n.id, id, source.get(id)]).toEqual([n.id, id, p.id]);
					}
				}
			}
		});

		it(`never leaves a zone a briefing speaks for unreached (${fixture})`, () => {
			const misses = ABROAD.filter((x) => linksActivations(x.id)).flatMap((p) => unreached(p, activations(fixture, p)));
			expect(misses).toEqual([]);
		});
	}

	it('never leaves a German zone unreached in the forms the DFS writes', () => {
		const de = PUBLISHER_TABLE.find((p) => p.id === 'de')!;
		expect(unreached(de, germanForms())).toEqual([]);
	});

	it('links the States it reaches, and Serbia, Iceland, Slovakia and Kosovo none', () => {
		expect(ABROAD.filter((p) => linksActivations(p.id)).map((p) => p.id)).toEqual([
			'uk', 'es', 'be', 'de', 'at', 'faa', 'ge', 'nl', 'ro', 'fi', 'it', 'ie', 'se',
		]);
	});

	it('speaks for a zone the join can reach', () => {
		const row = (id: string) => (getAirspaces() ?? []).find((a) => a.id === id);
		const linked = (id: string) => {
			const a = row(id);
			return a ? airspaceVolumes([a]).map(volumeLinksActivations)[0] : undefined;
		};
		// Numbered designators of linked States, the FAA's, and France's own.
		expect([linked('EGD061'), linked('EDR117'), linked('R-5302B'), linked('LFR174')]).toEqual([true, true, true, true]);
		// Named outside the grammar, and a State left unlinked.
		expect([linked('EGVMIL001'), linked('EDRPEENEMU'), linked('LOTRASHR')]).toEqual([false, false, false]);
		const serbian = (getAirspaces() ?? []).find((a) => a.source === 'rs' && designatorKey(a.id) !== null);
		expect(serbian && airspaceVolumes([serbian]).map(volumeLinksActivations)[0]).toBe(false);
	});

	it('activates the FAA areas a NOTAM cites, a part where it names one', () => {
		const ids = (fir: string, e: string) =>
			activatedAirspaceIds(
				parseNotams(`A1234/26 NOTAMN
Q) ${fir}/QRDCA/IV/BO/W/000/230/2706N08108W050
A) ${fir} B) 2611230800 C) 2611231700
E) ${e}`)[0],
			);
		expect(ids('KZDC', 'AIRSPACE R5302B ACT 100FT AGL-14000FT')).toEqual(['R-5302B']);
		expect(ids('KZMA', 'AIRSPACE W13A HIGH ACT FL300-FL500')).toEqual(['W-13A HIGH']);
		expect(ids('KZMA', 'AIRSPACE W13A ACT')).toEqual(['W-13A HIGH', 'W-13A LOW']);
		expect(ids('PAZA', 'AIRSPACE YUKON 3B MOA ACT')).toEqual(['YUKON 3B MOA']);
		// An FAA zone the grammar names is one a silent briefing speaks for.
		expect(['R-5302B', 'W-13A HIGH', 'YUKON 3B MOA', 'MMTY'].map(usSuaCitable)).toEqual([true, true, true, false]);
	});

	it('activates the Italian zone a NOTAM cites with its slash sub-letter', () => {
		const [n] = parseNotams(`W3642/26 NOTAMN
Q) LIRR/QRRCA/IV/BO/W/000/080/4140N01450E005
A) LIRR B) 2611230800 C) 2611231600
E) RESTRICTED AREA LI R309/A - CASACALENDA ACTIVATED REF AIP ENR 5.1.2-34`);
		expect(activatedAirspaceIds(n)).toEqual(['LIR309A']);
	});

	it('activates the cross-border area a French NOTAM cites, on the Belgian row holding it', () => {
		// R3491/26 as the 2026-11-22 world briefing prints it.
		const [n] = parseNotams(`R3491/26 NOTAMN
Q) LFFF/QRRCA/IV/BO/W/065/115/4950N00442E024
A) LFFF B) 2611230800 C) 2611232030
E) LF-CBA16B ACT.
F) FL065 G) FL115`);
		expect(activatedAirspaceIds(n)).toEqual(['BE-LFCBA16B-CROSS-BORDER-AREA-16-BRAVO']);
	});

	it('activates the German zones a jammed sub-lettering names', () => {
		// B0921/26 and D4057/26 as autorouter returned them on 27 Nov 2026:
		// the weekend's extensions of ED-R 76 A to D, OBERLAUSITZ.
		const [ab, cd] = parseNotams(`B0921/26 NOTAMN
Q) EDMM/QRRCA/IV/BO/W/000/150/5126N01449E007
A) EDMM B) 2611271700 C) 2611292359
E) RESTRICTED AREA EDR76AB OBERLAUSITZ ADDN ACTIVE.
F) GND G) 15000FT AMSL

D4057/26 NOTAMN
Q) EDMM/QRRCA/IV/BO/W/000/029/5127N01438E006
A) EDMM B) 2611271700 C) 2611292359
E) RESTRICTED AREA EDR76CD (OBERLAUSITZ C D) ADDN ACTIVE.
F) GND G) 2900FT AMSL`);
		expect([activatedAirspaceIds(ab), activatedAirspaceIds(cd)]).toEqual([
			['EDR76A', 'EDR76B'],
			['EDR76C', 'EDR76D'],
		]);
		// A bracket listing other letters, or a letter naming no zone, leaves
		// the run unread.
		const [other, missing] = parseNotams(`D9001/26 NOTAMN
Q) EDMM/QRRCA/IV/BO/W/000/029/5127N01438E006
A) EDMM B) 2611271700 C) 2611292359
E) RESTRICTED AREA EDR76CD (OBERLAUSITZ C) ADDN ACTIVE.

D9002/26 NOTAMN
Q) EDMM/QRRCA/IV/BO/W/000/029/5127N01438E006
A) EDMM B) 2611271700 C) 2611292359
E) RESTRICTED AREA EDR76DX OBERLAUSITZ ADDN ACTIVE.`);
		expect([activatedAirspaceIds(other), activatedAirspaceIds(missing)]).toEqual([[], []]);
	});

	it("reads a jammed sub-lettering's bracket by the zone's name or bare letters, in any order", () => {
		const reach = (e: string) =>
			activatedAirspaceIds(
				parseNotams(`D9401/26 NOTAMN
Q) EDMM/QRRCA/IV/BO/W/000/029/5127N01438E006
A) EDMM B) 2611271700 C) 2611292359
E) ${e}`)[0],
			);
		expect(
			[
				'RESTRICTED AREA EDR76CD (OBERLAUSITZ D C) ADDN ACTIVE.',
				'RESTRICTED AREA EDR76CD (C D) ADDN ACTIVE.',
				'RESTRICTED AREA EDR76AB ADDN ACTIVE (REF AIP SUP 12/26 PAGE C).',
				'RESTRICTED AREA EDR76CD (C) ADDN ACTIVE.',
			].map(reach),
		).toEqual([['EDR76C', 'EDR76D'], ['EDR76C', 'EDR76D'], ['EDR76A', 'EDR76B'], []]);
	});

	it('activates the German sectors a range, a list or a number alone names', () => {
		// The DFS's deactivations activate nothing, and as activations reach
		// each sector: TRA-WESER 1 A to E, TRA LAUTER 1 A to D, and TRA LAUTER
		// 2 by its number alone, its flight plan buffer EDR305Z apart.
		const lists = parseNotams(DFS_SECTOR_LISTS.map((id) => filed('world-en-20261122.txt', id)).join('\n\n'));
		expect(lists.map((n) => [n.id, n.qCode, activatedAirspaceIds(n)])).toEqual([
			['B0900/26', 'QRRCD', []],
			['B0903/26', 'QRRCD', []],
			['B0911/26', 'QRRCD', []],
		]);
		const reach = (n: Notam) => [...activatedAirspaceIds(n)].sort();
		expect(germanForms().map(reach)).toEqual([
			['EDR202A', 'EDR202B', 'EDR202C', 'EDR202D', 'EDR202E'],
			['EDR205A', 'EDR205B', 'EDR205C', 'EDR205D'],
			['EDR305A', 'EDR305B', 'EDR305C', 'EDR305D'],
			['EDR10A', 'EDR10B', 'EDR10C', 'EDR10D', 'EDR10E'],
			['EDR76A', 'EDR76B', 'EDR76C', 'EDR76D'],
			['EDR76A', 'EDR76B'],
			['EDR76A', 'EDR76B'],
			['EDR76A'],
			['EDR107C', 'EDR107W'],
			['EDR76A', 'EDR76B', 'EDR76C', 'EDR76D'],
			['EDR305A', 'EDR305B', 'EDR305C', 'EDR305D'],
		]);
		// A letter no loaded sector bears reaches nothing, the number then
		// read as written. A number a row bears alone is that row.
		const guards = parseNotams(`D9201/26 NOTAMN
Q) EDMM/QRRCA/IV/BO/W/000/150/5126N01449E007
A) EDMM B) 2612041100 C) 2612041500
E) RESTRICTED AREA EDR76 X OBERLAUSITZ ADDN ACTIVE.

D9202/26 NOTAMN
Q) EDMM/QRRCA/IV/BO/W/000/150/5126N01449E007
A) EDMM B) 2612041100 C) 2612041500
E) RESTRICTED AREA EDR134 WILDFLECKEN ADDN ACTIVE.

D9203/26 NOTAMN
Q) EDMM/QRRCA/IV/BO/W/000/150/5126N01449E007
A) EDMM B) 2612041100 C) 2612041500
E) RESTRICTED AREA EDR999 ADDN ACTIVE.`);
		expect(guards.map(reach)).toEqual([[], ['EDR134'], []]);
	});

	it('cites each German sub-zone the join reads, whatever the condition', () => {
		// TRA LAUTER 1 and 2 deactivated as the DFS filed it, and ED-R 76 C and
		// D jammed in an amendment raising their upper limit.
		const [lauter1, lauter2] = parseNotams(['B0903/26', 'B0911/26'].map((id) => filed('world-en-20261122.txt', id)).join('\n\n'));
		const [raised] = parseNotams(`D9301/26 NOTAMN
Q) EDMM/QRRCH/IV/BO/W/000/055/5127N01438E006
A) EDMM B) 2612051000 C) 2612061600
E) RESTRICTED AREA EDR76CD (OBERLAUSITZ C D) UPPER LIMIT RAISED TO 5500FT AMSL.
F) GND G) 5500FT AMSL`);
		const rows = getAirspaces() ?? [];
		const cites = (n: Notam, ids: string[]) => ids.filter((id) => notamMentionsAirspace(n, rows.find((a) => a.id === id)!));
		const lauter = (n: number) => ['A', 'B', 'C', 'D'].map((s) => `EDR${n}${s}`);
		expect([cites(lauter1, lauter(205)), cites(lauter2, lauter(305)), cites(raised, ['EDR76C', 'EDR76D'])]).toEqual([
			lauter(205),
			lauter(305),
			['EDR76C', 'EDR76D'],
		]);
	});

	it('activates the UK danger area a NOTAM cites, under its own grammar', () => {
		const [n] = parseNotams(`B1234/26 NOTAMN
Q) EGTT/QRDCA/IV/BO/W/000/030/5041N00320W003
A) EGTT B) 2611230800 C) 2611231700
E) DANGER AREA EGD061 WOODBURY COMMON ACTIVATED.
F) SFC G) 3000FT AMSL`);
		expect(activatedAirspaceIds(n)).toEqual(['EGD061']);
	});
});
