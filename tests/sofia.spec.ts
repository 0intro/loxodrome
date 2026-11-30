import { describe, it, expect } from 'vitest';
import {
	buildNarrowRouteBody,
	latLonToSofiaToken,
	narrowRouteAlternates,
	narrowRouteTokens,
	parseSofiaResponse,
	sofiaDepartureMs,
	sofiaNotamToIcaoText,
	SOFIA_DEPARTURE_GUARD_MS,
	SOFIA_DURATION_HHMM,
	SOFIA_DURATION_MS,
	SOFIA_MAX_DURATION_MS,
	sofiaRadiusNM,
	type NarrowRoutePoint,
	type SofiaNotam,
} from '$lib/sofia/client';
import {
	chartHttpFailure,
	clearerFailure,
	fetchFailure,
	httpFailure,
	noAerodromeFailure,
	notPdfFailure,
	payloadFailure,
	retryBudget,
	type SofiaFailure,
} from '$lib/sofia/failure';
import { parseNotams } from '$lib/notam/parser';

// Fixture NOTAMs mirroring the real SOFIA response fields (an ICAO-format
// coordinate, a split Q-code, the ISO validity pair, F/G limits, "PERM").

// New/replace aerodrome NOTAM with a NOTAMR predecessor.
const NOTAM_A: SofiaNotam = {
	id: 'A1',
	series: 'E',
	number: 3272,
	year: 26,
	type: 'R',
	referredSeries: 'E',
	referredNumber: 3111,
	referredYear: 26,
	qLine: { fir: 'LFFF', code23: 'FU', code45: 'LT', traffic: 'IV', purpose: 'NBO', scope: 'A', lower: 0, upper: 999 },
	coordinates: '4849N00237E',
	radius: 5,
	itemA: 'LFPL',
	startValidity: '2026-06-30T15:14:00Z',
	endValidity: '2026-07-08T23:59:00Z',
	itemE: 'UL AERO NOT AVBL.',
	multiLanguage: { itemE: 'UL AERO NON DISPONIBLE.' },
};

// En-route NOTAM with an activity schedule (D) and vertical limits (F/G).
const NOTAM_B: SofiaNotam = {
	id: 'B1',
	series: 'A',
	number: 4121,
	year: 26,
	type: 'N',
	qLine: { fir: 'LFFF', code23: 'SE', code45: 'AU', traffic: 'IV', purpose: 'BO', scope: 'AE', lower: 0, upper: 85 },
	coordinates: '4924N00312E',
	radius: 29,
	itemA: 'LFOB',
	startValidity: '2026-07-01T00:00:00Z',
	endValidity: '2026-07-31T23:59:00Z',
	itemD: '01-12 14-17 19 21 23 26-31 H24',
	itemE: "'BEAUVAIS' INFO FREQ 119.800MHZ NOT AVBL.",
	itemF: 'SFC',
	itemG: '1700FT AMSL',
};

// Permanent en-route NOTAM ("PERM" end validity).
const NOTAM_C: SofiaNotam = {
	id: 'C1',
	series: 'F',
	number: 1170,
	year: 26,
	type: 'R',
	referredSeries: 'F',
	referredNumber: 695,
	referredYear: 26,
	qLine: { fir: 'LFFF', code23: 'AN', code45: 'XX', traffic: 'I', purpose: 'BO', scope: 'E', lower: 65, upper: 195 },
	coordinates: '4943N00120E',
	radius: 79,
	itemA: 'LFFF',
	startValidity: '2026-06-02T07:27:00Z',
	endValidity: 'PERM',
	itemE: 'REVERSAL OF THE PARITY OF THE LOWER ROUTE R50.',
};

/** A response envelope whose stringified `status.message` nests the NOTAMs the
 *  heterogeneous way SOFIA does, with NOTAM_A appearing twice (ADDep + FIR). */
function envelope(): unknown {
	return {
		'status.code': '200',
		'status.message': JSON.stringify({
			nbNotams: 3,
			listnotams: {
				ADDep: { code: 'LFPL', name: 'LOGNES', avertissements_navigation: [NOTAM_A] },
				FIR: {
					organisation_espace_procedures: {
						code23: 'SE',
						sortedNotamsByImpactedAerodromes: [
							{ code: 'LFOB', name: 'BEAUVAIS', notam: [NOTAM_A, NOTAM_B] },
						],
						sortedNotamsByPurpose: [{ notam: [NOTAM_C] }],
					},
				},
				Other: [],
				// A non-NOTAM object (no qLine) the walk must skip.
				_meta: { note: 'not a notam' },
			},
		}),
	};
}

describe('buildNarrowRouteBody', () => {
	it('encodes the postNarrowRoutePibRequest form the way SOFIA expects', () => {
		const body = buildNarrowRouteBody(['LFPL', '4900N00230E', 'LFPK'], {
			widthNM: 15,
			radiusADNM: 10,
			validFrom: new Date('2026-07-03T23:05:00Z'),
		});
		const p = new URLSearchParams(body);
		expect(p.get(':operation')).toBe('postNarrowRoutePibRequest');
		expect(p.getAll('route[]')).toEqual(['LFPL', '4900N00230E', 'LFPK']);
		expect(p.get('width')).toBe('15');
		expect(p.get('radiusAD')).toBe('10');
		expect(p.get('fl_lower')).toBe('0');
		expect(p.get('fl_upper')).toBe('999');
		expect(p.get('traffic')).toBe('VI');
		// HHMM, one SOFIA day where the caller names no duration.
		expect(p.get('duration')).toBe('2359');
		expect(p.get('valid_from')).toBe('2026-07-03T23:05:00Z');
		expect(p.get('departure_date')).toBe('03-07-2026');
		expect(p.get('departure_time')).toBe('2305');
		expect(p.get('lang')).toBe('fr');
	});

	// The duration is the only statement of what a briefing covers in TIME,
	// and the fetch view derives its coverage caution from it rather than
	// restating the figure. If the two drift, a period wider than the
	// briefing reads as fully briefed again.
	it('holds a typed radius to whole miles SOFIA takes, 1 to 45', () => {
		expect([5, 50, 0, -3, 12.6, 45].map(sofiaRadiusNM)).toEqual([5, 45, 1, 1, 13, 45]);
	});

	it('derives the briefed span from the duration it actually sends', () => {
		const sent = (durationMs?: number) =>
			new URLSearchParams(
				buildNarrowRouteBody(['LFPL', 'LFPK'], {
					widthNM: 15,
					radiusADNM: 10,
					validFrom: new Date('2026-07-03T23:05:00Z'),
					durationMs,
				}),
			).get('duration');
		expect(sent()).toBe(SOFIA_DURATION_HHMM);
		expect(sent(SOFIA_DURATION_MS)).toBe('2359');
		expect(sent(2 * SOFIA_DURATION_MS)).toBe('4758');
		expect(sent(SOFIA_MAX_DURATION_MS)).toBe('9600');
		// 23:59 as milliseconds, one minute short of a full day.
		expect(SOFIA_DURATION_MS).toBe(86_340_000);
	});

	it('upper-cases and trims route tokens (SOFIA rejects lower-case idents)', () => {
		const body = buildNarrowRouteBody([' lfpl ', 'lfpk', ''], {
			widthNM: 15,
			radiusADNM: 10,
			validFrom: new Date('2026-07-03T23:05:00Z'),
		});
		// Blank tokens dropped; the rest canonicalised to trimmed upper-case.
		expect(new URLSearchParams(body).getAll('route[]')).toEqual(['LFPL', 'LFPK']);
	});
});

describe('narrowRouteTokens', () => {
	const ad = (token: string): NarrowRoutePoint => ({ token, aerodrome: true });
	const pt = (token: string): NarrowRoutePoint => ({ token, aerodrome: false });

	/** The whole point of the retrace: SOFIA corridors the union of the
	 *  segments between consecutive tokens, so every consecutive pair emitted
	 *  has to be a pair that is ADJACENT on the drawn route. Anything else
	 *  would brief a corridor the aircraft never flies. */
	function everyPairIsARouteLeg(points: NarrowRoutePoint[], tokens: string[]): boolean {
		const legs = new Set<string>();
		for (let i = 1; i < points.length; i++) {
			legs.add(`${points[i - 1].token}|${points[i].token}`);
			legs.add(`${points[i].token}|${points[i - 1].token}`);
		}
		for (let i = 1; i < tokens.length; i++) {
			if (!legs.has(`${tokens[i - 1]}|${tokens[i]}`)) {
				return false;
			}
		}
		return true;
	}

	it('leaves an aerodrome-to-aerodrome route exactly as drawn', () => {
		// The common case: nothing to fix, so nothing changes.
		const points = [ad('LFPL'), pt('4823N00252E'), ad('LFEM')];
		expect(narrowRouteTokens(points)).toEqual(['LFPL', '4823N00252E', 'LFEM']);
	});

	it('retraces to an aerodrome when the route ends on a free point', () => {
		// The LFEM alternate drawn to a pin: SOFIA answers
		// "Erreur serveur : Le format d'un des paramètres n'est pas bon :
		// route[]" for a coordinate at either end, and briefs the same
		// corridor when the walk comes back.
		const points = [ad('LFEM'), pt('4754N00211E')];
		expect(narrowRouteTokens(points)).toEqual(['LFEM', '4754N00211E', 'LFEM']);
	});

	it('retraces when the route STARTS on a free point', () => {
		const points = [pt('4754N00211E'), ad('LFEM')];
		expect(narrowRouteTokens(points)).toEqual(['LFEM', '4754N00211E', 'LFEM']);
	});

	it('anchors on an aerodrome in the middle, walking each side out and back', () => {
		const points = [pt('4754N00211E'), ad('LFEM'), pt('4800N00300E')];
		expect(narrowRouteTokens(points)).toEqual([
			'LFEM',
			'4754N00211E',
			'LFEM',
			'4800N00300E',
			'LFEM',
		]);
	});

	it('uses the first and last aerodromes, so only the loose ends are retraced', () => {
		const points = [pt('P0'), ad('LFPL'), pt('P2'), ad('LFEM'), pt('P4')];
		expect(narrowRouteTokens(points)).toEqual([
			'LFPL',
			'P0',
			'LFPL',
			'P2',
			'LFEM',
			'P4',
			'LFEM',
		]);
	});

	it('never widens the corridor: every pair it emits is a leg of the route', () => {
		const routes: NarrowRoutePoint[][] = [
			[ad('LFPL'), pt('P1'), ad('LFEM')],
			[ad('LFEM'), pt('P1')],
			[pt('P0'), ad('LFEM')],
			[pt('P0'), ad('LFEM'), pt('P2')],
			[pt('P0'), ad('LFPL'), pt('P2'), ad('LFEM'), pt('P4')],
			[pt('P0'), pt('P1'), ad('LFPL'), pt('P3'), pt('P4')],
		];
		for (const points of routes) {
			const tokens = narrowRouteTokens(points);
			expect(tokens).not.toBeNull();
			expect(everyPairIsARouteLeg(points, tokens ?? [])).toBe(true);
			// And an aerodrome at each end, which is all SOFIA asks for.
			const idents = new Set(points.filter((p) => p.aerodrome).map((p) => p.token));
			expect(idents.has(tokens?.[0] ?? '')).toBe(true);
			expect(idents.has(tokens?.[tokens.length - 1] ?? '')).toBe(true);
		}
	});

	it('never demotes an aerodrome the route already departs from or arrives at', () => {
		// The retrace can only ADD the radiusAD scan an endpoint gets, so a
		// briefing can grow but never shrink.
		expect(narrowRouteTokens([ad('LFPL'), pt('P1'), ad('LFEM')])?.[0]).toBe('LFPL');
		expect(narrowRouteTokens([ad('LFPL'), pt('P1'), pt('P2')])?.[0]).toBe('LFPL');
		const arriving = narrowRouteTokens([pt('P0'), pt('P1'), ad('LFEM')]);
		expect(arriving?.[arriving.length - 1]).toBe('LFEM');
	});

	it('reports a route with no aerodrome at all instead of guessing one', () => {
		expect(narrowRouteTokens([pt('4754N00211E'), pt('4800N00300E')])).toBeNull();
		expect(narrowRouteTokens([])).toBeNull();
	});
});

describe('parseSofiaResponse', () => {
	it('walks the grouped tree and de-duplicates a NOTAM seen under two branches', () => {
		const notams = parseSofiaResponse(envelope());
		expect(notams).toHaveLength(3);
		const ids = notams.map((n) => n.id).sort();
		expect(ids).toEqual(['A1', 'B1', 'C1']);
	});

	it('throws a readable error when SOFIA reports a server error', () => {
		// A rejected request (e.g. a route whose endpoints aren't aerodromes)
		// returns status.message as plain text, not the JSON NOTAM tree.
		expect(() =>
			parseSofiaResponse({ 'status.code': '500', 'status.message': 'Erreur serveur : bad route' }),
		).toThrow(/SOFIA: Erreur serveur/);
	});

	it('throws on a payload without a briefing message', () => {
		expect(() => parseSofiaResponse({})).toThrow();
		expect(() => parseSofiaResponse(null)).toThrow();
	});

	/** An envelope whose status.message is `inner`, stringified. */
	const reply = (inner: unknown): unknown => ({ 'status.code': '200', 'status.message': JSON.stringify(inner) });
	const failureOf = (payload: unknown): SofiaFailure | null => {
		try {
			parseSofiaResponse(payload);
			return null;
		} catch (e) {
			return payloadFailure(e);
		}
	};

	it('refuses a JSON reply that holds no bulletin, as malformed', () => {
		// Read as an empty bulletin, '{}' or an error object committed a
		// briefing with no NOTAM and no gap: a false all-clear.
		expect(failureOf(reply({}))?.code).toBe('malformed');
		expect(failureOf(reply({ error: 'maintenance' }))?.code).toBe('malformed');
		expect(failureOf(reply({ nbNotams: 2, listNotams: {} }))?.code).toBe('malformed');
	});

	it('refuses a bulletin listing fewer NOTAMs than it counts, as malformed', () => {
		// nbNotams counts what the de-duplicated walk collects: equal on all
		// 225 replies of the 2026-09-18 corpus. Fewer collected is a shape
		// the walk cannot read, and a briefing short with nothing said.
		expect(failureOf(reply({ nbNotams: 5, listnotams: {} }))?.code).toBe('malformed');
		expect(failureOf(reply({ nbNotams: 4, listnotams: { ADDep: [NOTAM_A, NOTAM_B, NOTAM_C] } }))?.code).toBe('malformed');
	});

	it('reads a bulletin that states it holds nothing as empty', () => {
		expect(parseSofiaResponse(reply({ nbNotams: 0, listnotams: {} }))).toEqual([]);
		expect(parseSofiaResponse(reply({ nbNotams: 0, listnotams: { ADDep: [], ADDes: [], FIR: {}, Other: [] } }))).toEqual([]);
		expect(parseSofiaResponse(reply({ nbNotams: 0 }))).toEqual([]);
	});

	it('reads a list without a count, and a count it meets', () => {
		expect(parseSofiaResponse(reply({ listnotams: { ADDep: [NOTAM_A] } }))).toHaveLength(1);
		expect(parseSofiaResponse(reply({ nbNotams: 1, listnotams: { ADDep: [NOTAM_A], FIR: [NOTAM_A] } }))).toHaveLength(1);
	});
});

describe('sofiaNotamToIcaoText', () => {
	it('reconstructs an ICAO block from a typical NOTAM', () => {
		const text = sofiaNotamToIcaoText(NOTAM_A);
		expect(text.split('\n')[0]).toBe('E3272/26 NOTAMR E3111/26');
		expect(text).toMatch(/\nQ\) LFFF\/QFULT\/IV\/NBO\/A\/000\/999\/4849N00237E005/);
		expect(text).toContain('A) LFPL');
		expect(text).toContain('B) 2606301514 C) 2607082359');
		expect(text).toContain('E) UL AERO NOT AVBL.');
	});

	it('selects the E-item language, falling back when only one form exists', () => {
		// NOTAM_A carries both forms; 'fr' takes multiLanguage.itemE, the default 'en' itemE.
		expect(sofiaNotamToIcaoText(NOTAM_A, 'fr')).toContain('E) UL AERO NON DISPONIBLE.');
		expect(sofiaNotamToIcaoText(NOTAM_A, 'en')).toContain('E) UL AERO NOT AVBL.');
		expect(sofiaNotamToIcaoText(NOTAM_A)).toContain('E) UL AERO NOT AVBL.');
		// NOTAM_B carries only the English form; 'fr' falls back to it.
		expect(sofiaNotamToIcaoText(NOTAM_B, 'fr')).toContain(
			"E) 'BEAUVAIS' INFO FREQ 119.800MHZ NOT AVBL.",
		);
	});

	it('keeps the English text in French mode when the French one is empty', () => {
		// SOFIA sends every NOTAM outside the French NOTAM office with
		// multiLanguage.itemE set to the empty string.
		const n: SofiaNotam = { ...NOTAM_B, multiLanguage: { itemE: '' } };
		expect(sofiaNotamToIcaoText(n, 'fr')).toContain("E) 'BEAUVAIS' INFO FREQ 119.800MHZ NOT AVBL.");
		expect(sofiaNotamToIcaoText(n, 'en')).toContain("E) 'BEAUVAIS' INFO FREQ 119.800MHZ NOT AVBL.");
	});

	it('writes the type of a new NOTAM and joins EST to an estimated item C', () => {
		const n: SofiaNotam = { ...NOTAM_B, estimation: 'EST' };
		const text = sofiaNotamToIcaoText(n);
		expect(text.split('\n')[0]).toBe('A4121/26 NOTAMN');
		expect(text).toContain('B) 2607010000 C) 2607312359EST\n');
		expect(sofiaNotamToIcaoText(NOTAM_B)).toContain('C) 2607312359\n');
	});

	it('leaves a NOTAMC out of the briefing', () => {
		// A briefing holds the NOTAMs in force, and a NOTAMC cancels one.
		const n: SofiaNotam = { ...NOTAM_B, type: 'C', referredSeries: 'A', referredNumber: 4100, referredYear: 26 };
		expect(sofiaNotamToIcaoText(n)).toBe('');
	});

	it('emits D) / F) / G) and PERM where present', () => {
		const b = sofiaNotamToIcaoText(NOTAM_B);
		expect(b).toContain('D) 01-12 14-17 19 21 23 26-31 H24');
		expect(b).toContain('F) SFC');
		expect(b).toContain('G) 1700FT AMSL');
		const c = sofiaNotamToIcaoText(NOTAM_C);
		expect(c).toContain('C) PERM');
	});

	it('returns the empty string for a record with no id and no Q-line', () => {
		expect(sofiaNotamToIcaoText({})).toBe('');
	});

	it('round-trips through parseNotams into a complete Notam', () => {
		const [n] = parseNotams(sofiaNotamToIcaoText(NOTAM_A));
		expect(n.id).toBe('E3272/26');
		expect(n.replaces).toBe('E3111/26');
		expect(n.qCode).toBe('QFULT');
		expect(n.qualifier?.fir).toBe('LFFF');
		expect(n.qualifier?.traffic).toBe('IV');
		expect(n.qualifier?.scope).toBe('A');
		expect(n.qualifier?.lat).toBeCloseTo(48.82, 1);
		expect(n.qualifier?.lon).toBeCloseTo(2.62, 1);
		expect(n.qualifier?.radius).toBe(5);
		expect(n.icaoCodes).toEqual(['LFPL']);
		expect(n.startDate?.toISOString()).toBe('2026-06-30T15:14:00.000Z');
	});

	it('parses a permanent NOTAM as permanent', () => {
		const [n] = parseNotams(sofiaNotamToIcaoText(NOTAM_C));
		expect(n.permanent).toBe(true);
	});

	it('feeds the whole briefing through parseNotams', () => {
		const text = parseSofiaResponse(envelope())
			.map((n) => sofiaNotamToIcaoText(n))
			.join('\n\n');
		const notams = parseNotams(text);
		expect(notams.map((n) => n.id).sort()).toEqual(['A4121/26', 'E3272/26', 'F1170/26']);
	});
});

describe('latLonToSofiaToken', () => {
	it('formats DDMM[N/S]DDDMM[E/W], rounded to the minute', () => {
		expect(latLonToSofiaToken(48.8167, 2.6167)).toBe('4849N00237E');
		expect(latLonToSofiaToken(-9.5, -0.5)).toBe('0930S00030W');
	});
});

// The proxy answers its refusals and upstream errors as plain text with a
// status; SOFIA's own errors arrive as a JSON envelope. A skipped route is
// reported to the pilot, so each of those has to reach a distinct cause.
function response(status: number, headers: Record<string, string> = {}): Response {
	return new Response('', { status, headers });
}

describe('fetchFailure', () => {
	it('reads a spent client budget as a timeout', () => {
		// What AbortSignal.timeout rejects with.
		const e = new DOMException('signal timed out', 'TimeoutError');
		expect(fetchFailure(e, 'https://proxy.test').code).toBe('timeout');
	});

	it('reads the pilot’s own stop as cancelled, not as a fault', () => {
		// Stop and the budget share one AbortSignal.any; only the name differs.
		const e = new DOMException('The operation was aborted', 'AbortError');
		expect(fetchFailure(e, 'https://proxy.test').code).toBe('cancelled');
	});

	it('reads a response that never arrived as unreachable, naming the proxy', () => {
		const f = fetchFailure(new TypeError('Failed to fetch'), 'https://proxy.test');
		expect(f.code).toBe('unreachable');
		expect(f.detail).toContain('https://proxy.test');
		expect(f.detail).toContain('Failed to fetch');
	});

	it('names the request in the wire line, the briefing by default', () => {
		const e = new DOMException('signal timed out', 'TimeoutError');
		expect(fetchFailure(e, 'https://proxy.test').detail).toBe(
			'SOFIA briefing timed out: signal timed out',
		);
		expect(fetchFailure(e, 'https://proxy.test', 'SOFIA chart catalog').detail).toBe(
			'SOFIA chart catalog timed out: signal timed out',
		);
	});
});

describe('httpFailure', () => {
	it('reads 429 as busy and keeps Retry-After in seconds', () => {
		const f = httpFailure(response(429, { 'Retry-After': '12' }), 'server busy: retry shortly');
		expect(f.code).toBe('busy');
		expect(f.retryAfterS).toBe(12);
		expect(f.detail).toContain('server busy');
	});

	it('reads 429 without Retry-After as busy with no wait to quote', () => {
		const f = httpFailure(response(429), '');
		expect(f.code).toBe('busy');
		expect(f.retryAfterS).toBeUndefined();
	});

	it('reads 404 as a worker that predates the route', () => {
		expect(httpFailure(response(404), 'not found').code).toBe('notDeployed');
	});

	it('reads the worker 502 as an upstream failure', () => {
		const f = httpFailure(response(502), 'upstream error: The operation was aborted');
		expect(f.code).toBe('upstream');
		expect(f.detail).toContain('aborted');
	});

	it('reads any other status as a proxy failure, framed with the status', () => {
		expect(httpFailure(response(413), 'body too large')).toEqual({
			code: 'proxy',
			detail: 'SOFIA fetch failed: HTTP 413: body too large',
		});
	});
});

// The chart relay passes aviation.meteo.fr's own status through, so its
// codes read differently from the catalog route's: a 4xx is Météo-France
// refusing the link, never a worker that predates the route.
describe('chartHttpFailure', () => {
	it('reads 429 as busy, with the wait to quote', () => {
		const f = chartHttpFailure(response(429, { 'Retry-After': '30' }), 'busy');
		expect(f.code).toBe('busy');
		expect(f.retryAfterS).toBe(30);
	});

	it('reads a 5xx as the upstream failing, which a second attempt may recover', () => {
		const f = chartHttpFailure(response(502), 'upstream error: timed out');
		expect(f).toEqual({
			code: 'upstream',
			detail: 'chart download failed: HTTP 502: upstream error: timed out',
		});
		expect(chartHttpFailure(response(500), '').code).toBe('upstream');
	});

	it('reads a 4xx as a spent link, never as a missing route', () => {
		expect(chartHttpFailure(response(404), 'not found').code).toBe('expired');
		expect(chartHttpFailure(response(403), '').code).toBe('expired');
	});

	it('reads a 200 that is not a PDF as a spent link', () => {
		expect(notPdfFailure()).toEqual({ code: 'expired', detail: 'chart response is not a PDF' });
	});
});

describe('payloadFailure', () => {
	it('reads SOFIA’s own server error as a refusal', () => {
		// unwrapSofiaMessage prefixes the plain-text status.message with "SOFIA: ".
		const f = payloadFailure(new Error('SOFIA: Erreur serveur : la route est invalide'));
		expect(f.code).toBe('refused');
		expect(f.detail).toContain('Erreur serveur');
	});

	it('reads an envelope shape it cannot read as malformed', () => {
		expect(payloadFailure(new Error('SOFIA returned no payload.')).code).toBe('malformed');
	});
});

describe('clearerFailure', () => {
	const timeout: SofiaFailure = { code: 'timeout', detail: 'SOFIA briefing timed out' };
	const refused: SofiaFailure = { code: 'refused', detail: 'SOFIA: Erreur serveur' };
	const busy: SofiaFailure = { code: 'busy', detail: 'HTTP 429' };

	it('prefers a retry that reached SOFIA over a first attempt that timed out', () => {
		expect(clearerFailure(timeout, refused)).toBe(refused);
	});

	it('keeps the first failure when the retry explains no more', () => {
		expect(clearerFailure(refused, timeout)).toBe(refused);
		expect(clearerFailure(timeout, busy)).toBe(timeout);
	});
});

describe('retryBudget', () => {
	it('never retries a decision', () => {
		// A proxy 429 turned us away on purpose, and a Stop is the pilot's.
		expect(retryBudget('busy')).toBe(0);
		expect(retryBudget('cancelled')).toBe(0);
		// Settled here, without asking; there is nothing to ask again.
		expect(retryBudget('noAerodrome')).toBe(0);
		// A spent chart link answers the same however often it is asked.
		expect(retryBudget('expired')).toBe(0);
		expect(noAerodromeFailure().code).toBe('noAerodrome');
	});

	it('tries a refusal once like anything else, since SOFIA meant it', () => {
		// This pair was worth two attempts while
		// "Le format d'un des paramètres n'est pas bon : [departure_date,
		// departure_time, lang]" was read as a spurious refusal clearing on
		// retry. It is SOFIA declining a departure already behind the clock,
		// refused three times out of three when measured (2026-09-06), so the
		// extra attempt was never anything but another doomed POST at a
		// flood-prone service. The departure is clamped at the source now
		// (sofiaDepartureMs), and `refused` means again what failure.ts says:
		// SOFIA read the request and would refuse it again.
		expect(retryBudget('refused')).toBe(1);
		expect(retryBudget('malformed')).toBe(1);
	});

	it('tries a transport failure once, since each attempt can cost the whole budget', () => {
		expect(retryBudget('timeout')).toBe(1);
		expect(retryBudget('unreachable')).toBe(1);
		expect(retryBudget('upstream')).toBe(1);
		expect(retryBudget('proxy')).toBe(1);
		expect(retryBudget('notDeployed')).toBe(1);
	});
});

describe('sofiaDepartureMs', () => {
	// 19:41:23Z on the day of the reported failure.
	const NOW = Date.parse('2026-09-06T19:41:23Z');

	// SOFIA refuses a departure earlier than the current UTC minute and would
	// refuse it again. The app was handing it the EVALUATION WINDOW's start,
	// which is a display instant: the Flight period opens an hour before the
	// ETD, so every briefing made within an hour of departure was refused, and
	// with no ETD stated at all the start was always in the past.
	it('never asks for a departure SOFIA has already refused', () => {
		// The reported case: the window read 19:00Z, the clock read 19:41Z.
		const reported = Date.parse('2026-09-06T19:00:00Z');
		expect(sofiaDepartureMs(reported, NOW)).toBeGreaterThan(NOW);
		// And the ordinary one, a period that merely floors to the past minute.
		expect(sofiaDepartureMs(NOW - 23_000, NOW)).toBeGreaterThan(NOW);
	});

	// SOFIA caps no look-ahead (measured accepted at +30 days), so a plan made
	// for next week must still be briefed for next week, not for now.
	it('leaves a window that already opens in the future exactly where it is', () => {
		const nextWeek = Date.parse('2026-09-13T08:00:00Z');
		expect(sofiaDepartureMs(nextWeek, NOW)).toBe(nextWeek);
	});

	it('lands on a whole minute, since the body prints HHMM', () => {
		// buildNarrowRouteBody truncates to the minute, so anything inside a
		// minute would travel as that minute's start, which can be past again.
		expect(sofiaDepartureMs(0, NOW) % 60_000).toBe(0);
		expect(sofiaDepartureMs(NOW - 1, NOW) % 60_000).toBe(0);
	});

	it('keeps a minute to two ahead, so a request survives its own flight time', () => {
		for (const offset of [0, 1, 999, 30_000, 59_999]) {
			const now = NOW + offset;
			const ahead = sofiaDepartureMs(0, now) - now;
			expect(ahead).toBeGreaterThanOrEqual(SOFIA_DEPARTURE_GUARD_MS);
			expect(ahead).toBeLessThan(SOFIA_DEPARTURE_GUARD_MS + 60_000);
		}
	});

	// Resolved per ATTEMPT, and a briefing paces its routes, retries them and
	// waits on cold PIBs for minutes; a value frozen at the start went stale
	// and took every route behind the next minute boundary with it.
	it('never moves backwards as a briefing runs on', () => {
		let previous = 0;
		for (let elapsed = 0; elapsed <= 5 * 60_000; elapsed += 7_000) {
			const asked = sofiaDepartureMs(NOW - 3600_000, NOW + elapsed);
			expect(asked).toBeGreaterThanOrEqual(previous);
			expect(asked).toBeGreaterThan(NOW + elapsed);
			previous = asked;
		}
	});

	// Total on purpose: a window start that failed to resolve must fall back to
	// briefing from now, not reach Date.toISOString inside the body builder and
	// throw there, where it would surface as an unclassified route failure.
	it('briefs from now when the window start did not resolve', () => {
		const asked = sofiaDepartureMs(Number.NaN, NOW);
		expect(Number.isFinite(asked)).toBe(true);
		expect(asked).toBeGreaterThan(NOW);
	});

	it('reaches the wire as a departure ahead of the request that carries it', () => {
		const body = buildNarrowRouteBody(['LFPL', 'LFEM'], {
			widthNM: 15,
			radiusADNM: 10,
			validFrom: new Date(sofiaDepartureMs(Date.parse('2026-09-06T19:00:00Z'), NOW)),
		});
		const p = new URLSearchParams(body);
		expect(p.get('departure_date')).toBe('06-09-2026');
		expect(Number(p.get('departure_time'))).toBeGreaterThan(1941);
	});
});

describe('the alternate or overflown aerodromes (alt[])', () => {
	it('go out upper-cased, each once, the route ends left out', () => {
		expect(narrowRouteAlternates(['LFPN', '4900N00230E', 'LFOB'], [' lfpt', 'LFOB', 'LFPT', 'LFPN', 'LFOP'])).toEqual([
			'LFPT',
			'LFOP',
		]);
	});

	it('are eight at most, as many as SOFIA was seen to answer whole', () => {
		const nine = ['LFOA', 'LFOC', 'LFOD', 'LFOE', 'LFOF', 'LFOG', 'LFOH', 'LFOI', 'LFOJ'];
		expect(narrowRouteAlternates(['LFPN', 'LFPT'], nine)).toEqual(nine.slice(0, 8));
	});

	it('ride the body as repeated alt[], and none without a list', () => {
		const opts = { widthNM: 16, radiusADNM: 30, validFrom: new Date('2026-11-26T12:00:00Z') };
		const asked = new URLSearchParams(buildNarrowRouteBody(['LFPN', 'LFOB'], { ...opts, alt: ['LFPT', 'lfop'] }));
		expect(asked.getAll('alt[]')).toEqual(['LFPT', 'LFOP']);
		expect(asked.getAll('route[]')).toEqual(['LFPN', 'LFOB']);
		expect(asked.get('radiusAD')).toBe('30');
		expect(new URLSearchParams(buildNarrowRouteBody(['LFPN', 'LFOB'], opts)).getAll('alt[]')).toEqual([]);
	});
});
