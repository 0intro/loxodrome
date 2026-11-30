/* The FIS service-closure extractor and its pure application ladder, pinned
 * on the REAL texts: the live A4694/26 (August, retrieved 2026-08-18), and
 * the June instance A3345/26 in both languages from the world fixtures (the
 * French half prints a COMMA decimal on the withdrawn frequency and carries
 * the corpus's own typo, "SI VOUS EVOLUE"). The Toulouse QSELT sibling pins
 * the hedged tier: "POTENTIALLY NOT AVBL" must flag, never close. The Bastia
 * NOTAM pins the QCACR filing, which closes on a text stating the outage
 * outright. */

import { describe, it, expect } from 'vitest';
import {
	applyClosures,
	closureFreqKey,
	isAuthoritativeClosure,
	parseServiceClosure,
	type ClosureCandidate,
} from '$lib/notam/serviceClosure';
import { isFlightInfoServiceQCode, isUnserviceableCondition } from '$lib/notam/qcode';
import { parseNotams, parseSections } from '$lib/notam/parser';
import { formatFreqMHz } from '$lib/format/radio';

const EN_AUG = `A4694/26 NOTAMN
Q) LFFF/QSEAU/IV/BO/AE/000/085/4924N00312E029
A) LFOB B) 2608010000 C) 2608312359
D) 01-07 09-12 14 16-26 28-31  H24
E) 'BEAUVAIS' INFO FREQ 119.800MHZ NOT AVBL :
- 'BEAUVAIS' FIS AREA 2 CLOSED
- CONTACT 'PARIS INFO' 125.700MHZ, OR IF IFR OR NGT VFR FLT CONTACT
'PARIS CTL' 128.275MHZ.`;

const FR_JUN = `A3345/26 NOTAMN
Q) LFFF/QSEAU/IV/BO/AE/000/085/4924N00312E029
A) LFOB B) 2606010000 C) 2606302359
E) FREQUENCE BEAUVAIS INFO 119,800MHZ INDISPONIBLE :
- SIV 2 BEAUVAIS FERME,
- CONTACTER PARIS INFO 125.700MHZ, OU SI VOUS EVOLUE EN IFR OU VFR DE
NUIT CONTACTEZ PARIS CONTROLE 128.275MHZ.`;

const EN_TOULOUSE = `A1576/26 NOTAMN
Q) LFBB/QSELT/IV/BO/A/000/999/4337N00121E005
A) LFBO B) 2603290600 C) 2610241800
D) 0600-1800
E) FIS ON 'TOULOUSE' INFO 121.250MHZ POTENTIALLY NOT AVBL :
- AN AUTOMATIC INFORMATION TRANSMITTER ON THIS FREQUENCE
- IN CASE OF EMERGENCY, CONTACT 'TOULOUSE' APP 129.305MHZ.`;

/* A7720/26 LFKB (tests/fixtures/world-{fr,en}-20261122.txt): QCACR,
 * "air/ground facility temporarily replaced by", the outage stated by the
 * text alone. */
const FR_BASTIA = `A7720/26 NOTAMN
Q) LFMM/QCACR/IV/BO/AE/000/115/4208N00923E022
A) LFKB B) 2611181513 C) 2611231600
E) FREQUENCE SIV SUD BASTIA 135.135MHZ HORS SERVICE, CONTACTER SIV NORD 124.725MHZ.`;

const EN_BASTIA = `A7720/26 NOTAMN
Q) LFMM/QCACR/IV/BO/AE/000/115/4208N00923E022
A) LFKB B) 2611181513 C) 2611231600
E) 'BASTIA' SOUTH FIS FREQ 135.135MHZ U/S, CONTACT 'BASTIA' NORTH
FIS ON FREQ 124.725MHZ.`;

function eOf(raw: string): string {
	const n = parseNotams(raw)[0];
	return parseSections(n.fullContent).E ?? '';
}

describe('parseServiceClosure', () => {
	it('reads the live August NOTAM (EN)', () => {
		expect(parseServiceClosure(eOf(EN_AUG))).toEqual({
			freq: '119.800',
			hedged: false,
			substitutes: [
				{ label: 'PARIS INFO', freq: '125.700' },
				{ label: 'PARIS CTL', freq: '128.275' },
			],
		});
	});

	it('reads the June instance (FR), comma decimal normalised', () => {
		expect(parseServiceClosure(eOf(FR_JUN))).toEqual({
			freq: '119.800',
			hedged: false,
			substitutes: [
				{ label: 'PARIS INFO', freq: '125.700' },
				{ label: 'PARIS CONTROLE', freq: '128.275' },
			],
		});
	});

	it('still yields the value on the hedged Toulouse text (the TIER, not the grammar, keeps it a flag)', () => {
		const c = parseServiceClosure(eOf(EN_TOULOUSE));
		expect(c.freq).toBe('121.250');
		expect(c.hedged).toBe(true);
		expect(c.substitutes).toEqual([{ label: 'TOULOUSE APP', freq: '129.305' }]);
	});

	it('reads a substitute whose name wraps onto the next line', () => {
		const one = "BEAUVAIS INFO 119.800MHZ NOT AVBL, FIS AREA 2 CLOSED, CONTACT 'PARIS INFO' 125.700MHZ";
		const wrapped = "BEAUVAIS INFO 119.800MHZ NOT AVBL, FIS AREA 2 CLOSED, CONTACT 'PARIS\nINFO' 125.700MHZ";
		expect(parseServiceClosure(wrapped)).toEqual(parseServiceClosure(one));
		expect(parseServiceClosure('BEAUVAIS INFO 119.800MHZ\nNOT AVBL, CONTACT PARIS\nINFO\n125.700MHZ').substitutes).toEqual([
			{ label: 'PARIS INFO', freq: '125.700' },
		]);
	});

	it('yields no frequency when no unavailability is adjacent to one', () => {
		expect(parseServiceClosure('ATIS: 120.005MHZ REPLACES 120.000MHZ').freq).toBeNull();
		expect(parseServiceClosure('').freq).toBeNull();
	});
});

describe('the tier gate on the real Q-codes', () => {
	it('QSEAU is the authoritative closure family', () => {
		const n = parseNotams(EN_AUG)[0];
		expect(isFlightInfoServiceQCode(n.qCode)).toBe(true);
		expect(isUnserviceableCondition(n.qCode)).toBe(true);
		expect(n.serviceStatus).toBe('unserviceable');
	});

	it('QSELT asserts the outage by TEXT only, the flag tier', () => {
		const n = parseNotams(EN_TOULOUSE)[0];
		expect(isFlightInfoServiceQCode(n.qCode)).toBe(true);
		expect(isUnserviceableCondition(n.qCode)).toBe(false);
		// classifyServiceStatus reads "NOT AVBL" out of the text, which is
		// exactly why the closure path must gate on the CONDITION: the text
		// tier carries the hedge ("POTENTIALLY") the classifier cannot see.
		expect(n.serviceStatus).toBe('unserviceable');
		expect(isAuthoritativeClosure(n.qCode, parseServiceClosure(eOf(EN_TOULOUSE)))).toBe(false);
	});

	it('QCACR closes on a text stating the outage outright, in either language', () => {
		for (const raw of [FR_BASTIA, EN_BASTIA]) {
			const n = parseNotams(raw)[0];
			const c = parseServiceClosure(eOf(raw));
			expect(isFlightInfoServiceQCode(n.qCode)).toBe(true);
			expect(isUnserviceableCondition(n.qCode)).toBe(false);
			expect(n.serviceStatus).toBe('unserviceable');
			expect(c).toMatchObject({ freq: '135.135', hedged: false });
			expect(isAuthoritativeClosure(n.qCode, c)).toBe(true);
		}
	});

	it('QCACR with a hedge can only flag, where QSEAU closes all the same', () => {
		const hedged = parseServiceClosure("'BASTIA' SOUTH FIS FREQ 135.135MHZ POTENTIALLY NOT AVBL");
		expect(hedged).toMatchObject({ freq: '135.135', hedged: true });
		expect(isAuthoritativeClosure('QCACR', hedged)).toBe(false);
		expect(isAuthoritativeClosure('QSEAU', hedged)).toBe(true);
	});
});

describe('the unit', () => {
	it('reads a decimal frequency stated without MHZ', () => {
		// C3443/26 EDHL: the publisher left the unit off, so the closure could
		// only ever be flagged, never applied.
		expect(parseServiceClosure('LUEBECK GROUND FREQ 121.78 U/S.').freq).toBe('121.78');
		expect(parseServiceClosure("'RENNES' FIS 126,950 NOT AVBL").freq).toBe('126.950');
	});

	it('still requires the unit after a whole number', () => {
		expect(parseServiceClosure('SECTOR 123 NOT AVBL').freq).toBe(null);
		expect(parseServiceClosure('FREQ 123 MHZ NOT AVBL').freq).toBe('123');
	});

	it('refuses a value carrying a distance unit', () => {
		expect(parseServiceClosure('RADAR SERVICE WITHIN 100.5 NM NOT AVBL').freq).toBe(null);
	});

	it('refuses the TAIL of a longer number', () => {
		// With the unit optional, a left guard matters as much as the right
		// one: the stated value SELECTS which published rows close.
		expect(parseServiceClosure('AD ELEV 1132.5 NOT AVBL').freq).toBe(null);
		expect(parseServiceClosure('FREQ 132.5 NOT AVBL').freq).toBe('132.5');
	});
});

describe('closureFreqKey', () => {
	it('mirrors formatFreqMHz across separators and precision', () => {
		for (const raw of ['119.8', '119.80', '119.800', '119,8', '119,800']) {
			expect(closureFreqKey(raw)).toBe('119.800');
			expect(closureFreqKey(raw)).toBe(formatFreqMHz(raw.replace(',', '.')));
		}
		expect(closureFreqKey('')).toBe('');
	});
});

describe('applyClosures', () => {
	// The real dataset rows: sector 2 on the withdrawn value, sector 1 on its
	// approach frequency, which must never close off a 119.8 statement.
	const SIV2 = { freq: '119.8', unit: 'LFOB BEAUVAIS', call: 'BEAUVAIS - INFORMATION' };
	const SIV1 = { freq: '123.985', unit: 'APP BEAUVAIS Approche', call: 'BEAUVAIS - APPROCHE' };
	const closure = parseServiceClosure(eOf(EN_AUG));
	const cand = (over: Partial<ClosureCandidate<string>> = {}): ClosureCandidate<string> => ({
		source: 'A4694/26',
		closure,
		active: true,
		authoritative: true,
		...over,
	});

	it('closes exactly the rows publishing the stated frequency', () => {
		const r = applyClosures([SIV2, SIV1], [cand()]);
		expect(r.flags).toEqual([]);
		expect(r.radios[0].closed).toBe(true);
		expect(r.radios[0].closedBy).toEqual({
			source: 'A4694/26',
			substitutes: closure.substitutes,
		});
		expect(r.radios[1].closed).toBeUndefined();
		// The input rows are never mutated.
		expect(SIV2).toEqual({ freq: '119.8', unit: 'LFOB BEAUVAIS', call: 'BEAUVAIS - INFORMATION' });
	});

	it('says nothing more of a second closure of a row already closed', () => {
		// A month's closure and a weekend one, both in force: the row closes
		// on the first, and the second once raised "could not be applied"
		// for a withdrawal that IS applied. The first keeps the credit.
		const r = applyClosures([SIV2, SIV1], [cand(), cand({ source: 'A5001/26' })]);
		expect(r.flags).toEqual([]);
		expect(r.radios[0].closed).toBe(true);
		expect(r.radios[0].closedBy?.source).toBe('A4694/26');
		expect(r.radios[1].closed).toBeUndefined();
	});

	it('flags instead of closing on an unknown schedule', () => {
		const r = applyClosures([SIV2], [cand({ active: null })]);
		expect(r.radios[0].closed).toBeUndefined();
		expect(r.flags).toEqual([{ source: 'A4694/26', freq: '119.800' }]);
	});

	it('does nothing while the schedule says the sector is staffed', () => {
		const r = applyClosures([SIV2], [cand({ active: false })]);
		expect(r.radios[0].closed).toBeUndefined();
		expect(r.flags).toEqual([]);
	});

	it('flags a text-only (hedged) outage, never closes on it', () => {
		const r = applyClosures([SIV2], [cand({ authoritative: false })]);
		expect(r.radios[0].closed).toBeUndefined();
		expect(r.flags).toHaveLength(1);
	});

	it('flags a statement with no frequency to narrow to', () => {
		const r = applyClosures(
			[SIV2],
			[cand({ closure: { freq: null, hedged: false, substitutes: [] } })],
		);
		expect(r.radios[0].closed).toBeUndefined();
		expect(r.flags).toEqual([{ source: 'A4694/26', freq: null }]);
	});

	it('flags a stated value no loaded row publishes (stale data)', () => {
		const r = applyClosures([SIV1], [cand()]);
		expect(r.radios[0].closed).toBeUndefined();
		expect(r.flags).toEqual([{ source: 'A4694/26', freq: '119.800' }]);
	});
});

/* F1698/26 LFBO (2026-09-18), the Toulouse QSELT family: the English half
 * hedges with MAY BE where the French half writes POTENTIELLEMENT. Both must
 * reach the flag, or the value is named to a French reader and withheld from
 * an English one. */
describe('the hedge both languages use', () => {
	it('names the value through either hedge', () => {
		const en = parseServiceClosure(
			'FLT INFO SERVICE ON TOULOUSE INFO 121.250MHZ MAY BE UNAVAILABLE : - AN AUTOMATIC INFO TRANSMITTER IS ACT ON THIS FREQ',
		);
		const fr = parseServiceClosure(
			"SERVICE D'INFORMATION DE VOL SUR TOULOUSE INFO 121.250MHZ POTENTIELLEMENT INDISPONIBLE : - UN REPONDEUR AUTOMATIQUE D'INFORMATION EST ACTIF SUR CETTE FREQUENCE",
		);
		expect(en?.freq).toBe('121.250');
		expect(fr?.freq).toBe('121.250');
		expect(en.hedged).toBe(true);
		expect(fr.hedged).toBe(true);
	});
});
