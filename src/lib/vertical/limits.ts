/* Canonical vertical-limit handling: the one datum-aware type every
 * altitude comparison and display goes through (docs/vertical-limits.md).
 *
 * Aviation vertical limits are published against three datums that are not
 * mutually comparable without context:
 *   - AMSL: altitude above mean sea level (QNH); AIXM code ALT.
 *   - AGL:  height above the surface (SIA: ASFC); AIXM code HEI. The true
 *           AMSL value varies with the ground under the zone.
 *   - STD:  pressure altitude (flight level, 1013.25 hPa); AIXM code STD.
 * plus the sentinels SFC / GND (the surface itself) and UNL (no ceiling).
 *
 * Conversion policy:
 *   - FL compares as feet x100: the standard-atmosphere approximation, off
 *     by the day's QNH (about 28 ft/hPa). Uniform and documented; never
 *     refined here.
 *   - AGL compares exactly only when the caller supplies the ground
 *     elevation at the evaluation point. Without it the role-conservative
 *     endpoints apply: a floor uses its minimum plausible AMSL value (the
 *     published height itself, since ground >= 0) and a ceiling is
 *     unbounded, so datum uncertainty can never hide a zone someone might
 *     be inside.
 *   - Stored data never mutates; conversion happens in the predicates. */

/** An AIXM [code, value, uom] vertical-limit triple as emitted by the Go
 *  pipelines. Codes: STD (flight level), ALT (AMSL), HEI (above surface),
 *  SFC (surface), UNL (unlimited), '' (reference dropped upstream). */
export type VerticalLimit = [string, string, string];

/** Feet per metre (ES airspace rows and NOTAM items publish metric limits). */
const FT_PER_M = 3.28084;

export interface VLimit {
	/** Comparison value in feet IN ITS OWN DATUM: FL x100, metres converted,
	 *  Infinity when `unl`. Never compare directly against another datum;
	 *  go through the endpoint helpers. */
	ft: number;
	/** Datum the published value is referenced to. UNKNOWN (reference
	 *  dropped upstream or unstated) compares as AMSL and displays bare. */
	ref: 'AMSL' | 'AGL' | 'STD' | 'UNKNOWN';
	/** Published numeric value in its own unit, for display ("FL 085"
	 *  keeps 85, "600 m AMSL" keeps 600). Infinity when `unl`, 0 when
	 *  `sfc`. */
	value: number;
	/** Published unit; '' for the sentinels. */
	unit: 'ft' | 'm' | 'FL' | '';
	/** Published as unlimited (UNL). */
	unl?: true;
	/** Published as the surface (SFC / GND / HEI 0). */
	sfc?: true;
	/** The same limit published a second time in another datum, the AIXM
	 *  maximum (beside an upper limit) or minimum (beside a lower one):
	 *  "2700 ft AMSL / 1000 ft ASFC". The limit is the higher of the two at
	 *  each point (AIP France GEN 2.1-1 §2.1.1 d), AIXM 5.1 maximumLimit and
	 *  minimumLimit), which every helper below takes. */
	alt?: VLimit | undefined;
}

const UNL_LIMIT: VLimit = { ft: Infinity, ref: 'STD', value: Infinity, unit: '', unl: true };
const SFC_LIMIT: VLimit = { ft: 0, ref: 'AGL', value: 0, unit: '', sfc: true };

/** A limit with its second published value (`alt`), or the one of the two
 *  present. An unlimited limit is the higher of any pair and keeps no
 *  second value. The shared sentinels are copied, never written. */
export function withAlt(l: VLimit | null, alt: VLimit | null): VLimit | null {
	if (!alt || l?.unl) {
		return l;
	}
	if (!l || alt.unl) {
		return alt;
	}
	return { ...l, alt };
}

/** Does reading the limit need the ground: an AGL value, or an AGL second
 *  value beside another datum? */
export function limitNeedsGround(l: VLimit): boolean {
	return l.ref === 'AGL' || l.alt?.ref === 'AGL';
}

export interface FromTripleOpts {
	/** Normalize the legacy unlimited encoding STD 999 / 9999 FL to UNL.
	 *  On for fr / faa / pruatlas rows, where FL999 is the encoding
	 *  convention for "unlimited", not a real level. Off for supaip (its
	 *  historic fabricated FL660 is indistinguishable from a genuinely
	 *  printed FL660 and is fixed at the source instead) and for uk / es
	 *  (their legacy datasets encode UNL as null, unknowable at load). */
	legacyFl999Unl?: boolean;
}

/** Parse a dataset triple into the canonical limit. Returns null for a
 *  missing limit (null triple or unparseable value). */
export function fromTriple(
	triple: VerticalLimit | null | undefined,
	opts?: FromTripleOpts,
): VLimit | null {
	if (!triple) {
		return null;
	}
	const [code, val, uom] = triple;
	if (code === 'UNL') {
		return UNL_LIMIT;
	}
	if (code === 'SFC' || (code === 'HEI' && (val === '0' || val === ''))) {
		return SFC_LIMIT;
	}
	const n = parseFloat(val);
	if (Number.isNaN(n)) {
		return null;
	}
	if (uom === 'FL') {
		if (opts?.legacyFl999Unl && (n === 999 || n === 9999)) {
			return UNL_LIMIT;
		}
		return { ft: n * 100, ref: 'STD', value: n, unit: 'FL' };
	}
	const metres = uom === 'M';
	const ref =
		code === 'HEI' ? 'AGL'
		: code === 'ALT' ? 'AMSL'
		: code === 'STD' ? 'STD'
		: 'UNKNOWN';
	return {
		ft: metres ? n * FT_PER_M : n,
		ref,
		value: n,
		unit: metres ? 'm' : 'ft',
	};
}

/* NOTAM item F) / G) grammar, per OPADD: SFC | GND | UNL | FL nnn |
 * <n> FT/M [AMSL|MSL|AGL|ASFC|SFC]. A bare "5000FT" defaults to AMSL
 * (ICAO Doc 8126 convention). The value+unit rule runs first so an ASFC
 * suffix is consumed before the bare SFC sentinel could match. */
const NOTAM_VALUE_RE = /(\d{1,5}(?:\.\d+)?)\s*(FT|M)\b\s*(AMSL|MSL|AGL|ASFC|SFC)?/i;
const NOTAM_FL_RE = /\bFL\s*(\d{1,3})\b/i;
const NOTAM_UNL_RE = /\bUNL(?:TD|IMITED)?\b/i;
const NOTAM_SFC_RE = /\b(?:SFC|GND)\b/i;

/** Parse one NOTAM F) or G) item into the canonical limit. Returns null
 *  when no limit grammar matches (the coarse Q-line band then applies). */
export function fromNotamLimit(text: string | null | undefined): VLimit | null {
	if (!text) {
		return null;
	}
	const m = NOTAM_VALUE_RE.exec(text);
	if (m) {
		const n = parseFloat(m[1]);
		const metres = m[2].toUpperCase() === 'M';
		const refWord = (m[3] ?? '').toUpperCase();
		const agl = refWord === 'AGL' || refWord === 'ASFC' || refWord === 'SFC';
		return {
			ft: metres ? n * FT_PER_M : n,
			ref: agl ? 'AGL' : 'AMSL',
			value: n,
			unit: metres ? 'm' : 'ft',
		};
	}
	const fl = NOTAM_FL_RE.exec(text);
	if (fl) {
		const n = parseInt(fl[1], 10);
		return { ft: n * 100, ref: 'STD', value: n, unit: 'FL' };
	}
	if (NOTAM_UNL_RE.test(text)) {
		return UNL_LIMIT;
	}
	if (NOTAM_SFC_RE.test(text)) {
		return SFC_LIMIT;
	}
	return null;
}

/** Minimum plausible AMSL feet of a FLOOR. AGL floors sit at height + ground
 *  (>= the height itself); with the ground unknown the height is the
 *  conservative minimum, so a zone is never hidden by datum uncertainty. A
 *  floor published twice is the higher of its two values. */
export function floorMinFt(l: VLimit, groundFt?: number | null): number {
	const ft = l.ref === 'AGL' ? l.ft + (groundFt ?? 0) : l.ft;
	return l.alt ? Math.max(ft, floorMinFt(l.alt, groundFt)) : ft;
}

/** Maximum plausible AMSL feet of a CEILING. An AGL ceiling with the ground
 *  unknown is unbounded (conservative: the zone may top out anywhere above
 *  the published height); UNL is always unbounded. A ceiling published
 *  twice is the higher of its two values. */
export function ceilingMaxFt(l: VLimit, groundFt?: number | null): number {
	if (l.unl) {
		return Infinity;
	}
	const ft = l.ref === 'AGL' ? (groundFt != null ? l.ft + groundFt : Infinity) : l.ft;
	return l.alt ? Math.max(ft, ceilingMaxFt(l.alt, groundFt)) : ft;
}

/** The ground under a FOOTPRINT: its lowest and highest elevation, feet AMSL.
 *
 *  The two ends travel together because no single scalar is conservative for
 *  both edges of an AGL band: a floor sits at height + ground, so the LOWEST
 *  ground keeps the zone from being hidden above the aircraft, while a ceiling
 *  sits at height + ground too, so the HIGHEST ground keeps it from being cut
 *  off below. One value fed to both silently biased one edge the moment the
 *  ground stopped being a single point. Either end may be null (no terrain),
 *  which the two helpers already read as their conservative endpoint. */
export interface GroundBand {
	minFt: number | null;
	maxFt: number | null;
}

/** The band of a POINT query, which has no footprint: both ends are the same
 *  reading. Naming it keeps a point and a footprint distinguishable at the
 *  call site instead of collapsing back into one scalar. */
export function groundBandAtPoint(ft: number | null | undefined): GroundBand {
	const v = ft ?? null;
	return { minFt: v, maxFt: v };
}

/** Ground with nothing known about it. */
export const GROUND_UNKNOWN: GroundBand = { minFt: null, maxFt: null };

/** Exact AMSL feet of a limit at a point whose ground elevation is known;
 *  null when the limit, or its second value, is AGL and the ground is not.
 *  A limit published twice is the higher of its two values. */
export function exactFt(l: VLimit, groundFt: number | null): number | null {
	if (l.unl) {
		return Infinity;
	}
	const ft = l.ref === 'AGL' ? (groundFt != null ? l.ft + groundFt : null) : l.ft;
	if (!l.alt || ft == null) {
		return ft;
	}
	const alt = exactFt(l.alt, groundFt);
	return alt == null ? null : Math.max(ft, alt);
}

/** A limit's figure for a drawing where the ground under it is unread: the
 *  higher of its published values, each read at its face. */
export function faceFt(l: VLimit): number {
	return l.alt ? Math.max(l.ft, faceFt(l.alt)) : l.ft;
}

/** A vertical band in feet; -Infinity / Infinity mark unbounded sides. */
export interface FtBand {
	floor: number;
	ceiling: number;
}

/** How much of a volume's vertical extent the publisher stated.
 *
 *  Three states, not two, because a volume with a published floor and no
 *  ceiling is a different thing from one with neither: the first is
 *  "from 3000 ft upwards, top unstated", the second is "somewhere in
 *  this outline". Every consumer used to decide this for itself and they
 *  disagreed (`||` in the alert evaluator, `&&` in the route profile),
 *  so one FAA class-E shelf was "known, unlimited ceiling" to the banner
 *  and "unknown, never a crossing" to the profile. */
export type VExtent = 'known' | 'open' | 'unknown';

/** Classify a limit pair. Callers that must not overstate what the AIP
 *  said test for `'known'`; callers deciding whether the volume can be
 *  evaluated at all test for `!== 'unknown'`. */
export function vExtent(lower: VLimit | null, upper: VLimit | null): VExtent {
	if (lower && upper) {
		return 'known';
	}
	if (lower || upper) {
		return 'open';
	}
	return 'unknown';
}

/** The ICAO airspace classes, the most restrictive first: GM1 SERA.6001(a),
 *  "Class B airspace is considered less restrictive than Class A airspace;
 *  Class C airspace less restrictive than Class B airspace, etc." */
const CLASS_ORDER = 'ABCDEFG';

/** Is this an ICAO airspace class letter? */
export function isAirClass(c: string): boolean {
	return c.length === 1 && CLASS_ORDER.includes(c);
}

/** Whose rules decide a level two vertically adjoining airspaces share:
 *  SERA's (every European publisher) or the US's (the FAA). */
export type LevelRegime = 'sera' | 'us';

/** Below or above a level. */
export type LevelSide = 'below' | 'above';

/** Which side of a level shared by two vertically adjoining airspaces a
 *  flight exactly at it is in, from the class just below and just above it
 *  (a side no classed airspace covers reads G, the uncontrolled
 *  background). AMC1 SERA.6001: "flights at a common level should comply
 *  with the requirements of, and be given services applicable to, the less
 *  restrictive class of airspace", and UK AIP ENR 1.4-1 §1.2 puts a flight
 *  at the base of a control area or the upper limit of a control zone over
 *  or under class G in class G. The US gives the level to the more
 *  restrictive class: class A "from 18,000 feet MSL up to and including FL
 *  600" (AIM 3-2-2), class E "to, but not including, 18,000 feet MSL" (AIM
 *  3-2-6), class G "up to, but not including, the overlying controlled
 *  airspace" (AIM 3-2-5). One class on both sides holds the level on both. */
export function levelOwner(below: string, above: string, regime: LevelRegime): LevelSide | 'both' {
	const b = classRank(below);
	const a = classRank(above);
	if (a === b) {
		return 'both';
	}
	const aboveLessRestrictive = a > b;
	if (regime === 'sera') {
		return aboveLessRestrictive ? 'above' : 'below';
	}
	return aboveLessRestrictive ? 'below' : 'above';
}

function classRank(c: string): number {
	const i = CLASS_ORDER.indexOf(c);
	return i < 0 || c.length !== 1 ? CLASS_ORDER.length - 1 : i;
}

/** A volume as the class lookup reads it; a volume with no `airClass`
 *  carries no ICAO class. */
export interface ClassedVolume {
	airClass?: string | undefined;
	vLower: VLimit | null;
	vUpper: VLimit | null;
}

/** The class of the airspace just below or just above a level at one point,
 *  among `volumes` (those holding the point laterally): the most
 *  restrictive class covering that side, else G. */
export function classAt(
	volumes: readonly ClassedVolume[],
	levelFt: number,
	side: LevelSide,
	ground: GroundBand = GROUND_UNKNOWN,
): string {
	let best = 'G';
	for (const v of volumes) {
		const c = v.airClass ?? '';
		if (!isAirClass(c) || classRank(c) >= classRank(best)) {
			continue;
		}
		const lo = v.vLower ? floorMinFt(v.vLower, ground.minFt) : -Infinity;
		const hi = v.vUpper ? ceilingMaxFt(v.vUpper, ground.maxFt) : Infinity;
		if (side === 'above' ? lo <= levelFt && levelFt < hi : lo < levelFt && levelFt <= hi) {
			best = c;
		}
	}
	return best;
}

/** The class letters around one point, `classAt` over the volumes there. */
export type ClassesAt = (levelFt: number, side: LevelSide) => string;

/** Does a limit at its own level belong to its volume: the floor when the
 *  side above owns the level, the ceiling when the side below does
 *  (`levelOwner`). Without the classes around the point, or for a volume
 *  carrying no ICAO class, the floor is outside and the ceiling inside. */
export function ownsLevel(
	edge: 'floor' | 'ceiling',
	levelFt: number,
	airClass: string | undefined,
	regime: LevelRegime,
	classes: ClassesAt | undefined,
): boolean {
	if (!classes || !isAirClass(airClass ?? '')) {
		return edge === 'ceiling';
	}
	const owner = levelOwner(classes(levelFt, 'below'), classes(levelFt, 'above'), regime);
	return edge === 'floor' ? owner !== 'below' : owner !== 'above';
}

/** Is a flight at `altFt` inside the volume, its limits read over `ground`?
 *  Inside between its limits, a missing one unbounded; at a limit, as
 *  `ownsLevel` gives it, from the classes around the point. */
export function insideBand(
	v: ClassedVolume,
	altFt: number,
	ground: GroundBand = GROUND_UNKNOWN,
	regime: LevelRegime = 'sera',
	classes?: ClassesAt,
): boolean {
	const lo = v.vLower ? floorMinFt(v.vLower, ground.minFt) : -Infinity;
	const hi = v.vUpper ? ceilingMaxFt(v.vUpper, ground.maxFt) : Infinity;
	if (lo < altFt && altFt < hi) {
		return true;
	}
	if (altFt === lo) {
		return ownsLevel('floor', altFt, v.airClass, regime, classes);
	}
	if (altFt === hi) {
		return ownsLevel('ceiling', altFt, v.airClass, regime, classes);
	}
	return false;
}

/** Conservative band-overlap predicate: does the [lower, upper] limit pair
 *  possibly intersect the filter band? A missing side is unbounded; AGL
 *  limits use their conservative endpoints unless a `GroundBand` is given,
 *  the floor reading its low end and the ceiling its high one. */
export function bandIntersects(
	lower: VLimit | null,
	upper: VLimit | null,
	band: FtBand,
	ground: GroundBand = GROUND_UNKNOWN,
): boolean {
	const lo = lower ? floorMinFt(lower, ground.minFt) : -Infinity;
	const hi = upper ? ceilingMaxFt(upper, ground.maxFt) : Infinity;
	return lo <= band.ceiling && hi >= band.floor;
}

/** The NOTAM's vertical band in feet for filtering, per the OPADD
 *  precedence: the operational F) / G) items win when either parsed; else
 *  the Q-line FL band (x100) applies with its conventions (000 = from the
 *  surface, 999 = unlimited or unknown, unbounded for matching); else null
 *  (no vertical statement: never filter on it). */
export function notamBandFt(
	fgLower: VLimit | null,
	fgUpper: VLimit | null,
	qualifier: { lower: number; upper: number } | null,
): FtBand | null {
	if (fgLower || fgUpper) {
		return {
			floor: fgLower ? floorMinFt(fgLower) : -Infinity,
			ceiling: fgUpper ? ceilingMaxFt(fgUpper) : Infinity,
		};
	}
	if (
		qualifier &&
		Number.isFinite(qualifier.lower) &&
		Number.isFinite(qualifier.upper)
	) {
		return {
			// 999 is "unlimited or unknown" on EITHER side: a 999 lower must
			// stay unbounded for matching, not become a 99 900 ft floor.
			floor: qualifier.lower === 999 ? -Infinity : qualifier.lower * 100,
			ceiling: qualifier.upper === 999 ? Infinity : qualifier.upper * 100,
		};
	}
	return null;
}

/** Format a limit for display, SIA vocabulary: "2500 ft AMSL",
 *  "800 ft ASFC", "600 m AMSL", "FL 085", "SFC", "UNL"; an unknown
 *  reference renders bare ("12500 ft"). A limit published twice prints both,
 *  as the AIP does: "2700 ft AMSL / 1000 ft ASFC". Empty string for a
 *  missing limit. */
export function formatVLimit(l: VLimit | null): string {
	if (!l) {
		return '';
	}
	if (l.alt) {
		return `${formatVLimit({ ...l, alt: undefined })} / ${formatVLimit(l.alt)}`;
	}
	if (l.unl) {
		return 'UNL';
	}
	if (l.sfc) {
		return 'SFC';
	}
	if (l.unit === 'FL') {
		return 'FL ' + String(l.value).padStart(3, '0');
	}
	let s = String(l.value);
	if (l.unit) {
		s += ' ' + l.unit;
	}
	if (l.ref === 'AGL') {
		s += ' ASFC';
	} else if (l.ref === 'AMSL') {
		s += ' AMSL';
	}
	return s;
}
