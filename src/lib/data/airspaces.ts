/* Loader and types for the generated airspaces dataset
 * (public/data/fr-airspaces.json from cmd/fr). The loadOverlay helpers
 * below handle the FAA and pruatlas overlays, which use the same row
 * schema. */

import type { AirspaceCategory, Publisher } from '$lib/state/layers.svelte';
import { formatFreqMHz, workableRadios } from '$lib/format/radio';
import { readDataJson, readDataJsonSoft } from '$lib/data/fetchData';
import {
	NO_ENTRY,
	parseEntryConditions,
	type EntryConditions,
} from '$lib/data/airspaceEntry';
import {
	floorMinFt,
	ceilingMaxFt,
	fromTriple,
	isAirClass,
	withAlt,
	type LevelRegime,
	type VLimit,
	type VerticalLimit,
} from '$lib/vertical/limits';

export type { VerticalLimit, VLimit };

export interface AirspaceRadio {
	freq: string;
	unit: string;
	call: string;
	/** True while a service-closure NOTAM withdraws this frequency (stamped by
	 *  the resolver, state/freqOverride.svelte.ts; never present on dataset
	 *  rows). The pure route / format modules read this one bit: a closed row
	 *  keeps its published value for display but is UNUSABLE as a contact, so
	 *  the ladder falls back to the published data underneath. Provenance
	 *  rides the resolver's own EffectiveAirspaceRadio. */
	closed?: boolean;
}

export interface Airspace {
	/** Shared parent designation; multiple Airspace rows can share an `id`
	 *  when the source data splits a single MOA / restricted area into a
	 *  parent ring plus exclusion sub-rings (e.g. all 8 "POWDER RIVER 2
	 *  LOW MOA" rows). Used for NOTAM-to-airspace activation matching. */
	id: string;
	/** Per-row unique selection identifier (`id + '|' + name`). Distinct
	 *  for every parent/exclusion sub-ring even when `id` is shared.
	 *  Used wherever a single row needs to be addressed: selection,
	 *  airspaceIndex lookup, highlight, ui.detail. */
	key: string;
	type: string;
	name: string;
	airClass: string;
	upper: VerticalLimit | null;
	lower: VerticalLimit | null;
	/** Canonical datum-aware limits, precomputed from the triples at load
	 *  time so the hot predicates (map altitude filter, route walks) do
	 *  float comparisons only. The raw triples above stay for the frozen
	 *  display strings (classACeilingLabel in the route YAML). The AIXM
	 *  maximum and minimum limits ride them as their second value
	 *  (`VLimit.alt`): 607 French rows publish one ("2700 ft AMSL / 1000 ft
	 *  ASFC", CTR CLERMONT), every other pipeline none. */
	vUpper: VLimit | null;
	vLower: VLimit | null;
	workHr: string;
	rmkWorkHr: string;
	rmk: string;
	/** The published entry conditions, per traffic category, parsed once at
	 *  load like the vertical limits (type R only; NO_ENTRY elsewhere).
	 *  Feeds both the live alert tier and the profile's forbidden-crossing
	 *  tier through the one shared `zoneEntryAction`. */
	entry: EntryConditions;
	radio: AirspaceRadio[];
	ring: [number, number][];
	/** External FIR boundary arcs, any publisher: the runs of the ring
	 *  NOT shared with a same-state same-type sibling FIR, split off by
	 *  the generators (internal/firarcs). Convention-neutral semantic
	 *  data: under the SIA convention the deco layer draws the ink
	 *  FIR-limit form along these and the de-emphasized grey form along
	 *  the internal chains; a future theme would restyle both without
	 *  touching the data. EMPTY = every run internal (a fully-surrounded
	 *  ring, e.g. a US interior centre, prints entirely de-emphasized);
	 *  absent = no siblings, full-ring ink. */
	arcs?: [number, number][][];
	/** AIXM txtLocalType verbatim (e.g. "VOL", "TRVL", "UAC" for D-OTHER
	 *  activity zones, "FBZ" / "TMZ" / etc. for RAS subtypes). Empty when
	 *  the source has no txtLocalType. Surfaced on the detail panel when
	 *  it adds info beyond the emitted `type`. */
	subtype: string;
	category: AirspaceCategory;
	/** Publisher of this row. Tagged at load time by the per-source
	 *  fetcher so the Layers tab can hide whole datasets without
	 *  rebuilding the merged list. */
	source: Publisher;
	/** Relative ring area (degree²); used to order airspaces, smallest on top. */
	area: number;
	/** Axis-aligned ring bounding box; a cheap pre-filter for spatial queries. */
	bbox: { minLat: number; minLon: number; maxLat: number; maxLon: number };
	/** Rings taken out of the footprint: the FAA exclusion sub-areas lying
	 *  inside this row's ring, each a row of its own carrying this
	 *  airspace's volume there (attachExclusionHoles). Absent for most. */
	holes?: [number, number][][] | undefined;
}

/** The shared `id` behind a per-row `key`, the inverse of the `id|name`
 *  construction below. A caller holding one row's key and a structure keyed by
 *  id (the activation hatch, which is drawn once per activated id) needs this
 *  to make the two meet: several rows share an id, so comparing keys across
 *  that boundary silently misses. */
export function airspaceIdOfKey(key: string): string {
	const bar = key.indexOf('|');
	return bar < 0 ? key : key.slice(0, bar);
}

interface RawAirspaces {
	fields: string[];
	rows: unknown[][];
}

/** Each airspace type the readers know, and its category. A type outside
 *  it reads as controlled airspace (airspaceCategory), so the datasets the
 *  site serves carry only these (data/dataContract.ts AIRSPACE_TYPES, held
 *  to its keys by tests/datasetFields.spec.ts). */
export const AIRSPACE_CATEGORY: Record<string, AirspaceCategory> = {
	TMA: 'controlled', CTR: 'controlled', CTA: 'controlled', ATZ: 'controlled',
	CLASS: 'controlled',
	// LTA (Lower Traffic Area) is the French national control area filling the
	// lower region FL 115 - FL 195 outside the named TMA / CTA / AWY; class D
	// or E. The 500k chart groups it with TMA / CTA (Legende2026, "Espaces
	// aeriens controles"). cmd/fr types it from txtLocalType, not codeActivity.
	LTA: 'controlled',
	TRSA: 'controlled', SATA: 'controlled', UTA: 'controlled',
	// French RAS subtypes that are still controlled airspace:
	// DLG-ATS = delegated ATS (one ANSP runs another's airspace),
	// FRA = Free Route Airspace (IFR routing aid in upper levels).
	'DLG-ATS': 'controlled', FRA: 'controlled',
	R: 'restricted', D: 'restricted', P: 'restricted',
	MOA: 'restricted', W: 'restricted', A: 'restricted',
	ADIZ: 'restricted', TFR: 'restricted',
	// CBA (Cross-Border Area) files with the restricted family: the
	// Legende2026 prints it in the R / D hatch row, not beside TRA.
	CBA: 'restricted',
	// D-OTHER sporting / recreational zones; cmd/airspaces splits these
	// by codeActivity. The generic ACTIVITY bucket carries the majority
	// (paragliding launch points, balloon centres, glider winch sites).
	// FBZ, the flight plan buffer zone (isFlightPlanBuffer), files here so
	// the route walks pass over it as over the activities.
	ACTIVITY: 'activity', PARAGLIDER: 'activity', PARACHUTE: 'activity',
	BALLOON: 'activity', GLIDER: 'activity', TOWING: 'activity',
	FBZ: 'activity',
	// The kinds cmd/fr now reads off the SIA's txtLocalType rather than
	// folding into the generic bucket (docs/fr-aip.md).
	MODEL: 'activity', AEROBATIC: 'activity', UAS: 'activity',
	// French RAS subtypes (TMZ = Transponder Mandatory Zone, RMZ = Radio
	// Mandatory Zone) get their own category alongside controlled airspace.
	// TMZ-RMZ is a single zone that demands both.
	TMZ: 'trafficmgmt', RMZ: 'trafficmgmt', 'TMZ-RMZ': 'trafficmgmt',
	// TSA rides beside TRA (Belgium publishes TRA/TSA volumes).
	TRA: 'transit', TSA: 'transit',
	// The US centres (FAA ARTCC) and area control centres (ACC) are
	// FIR-equivalents: they share the FIR comb symbol and the FIR / UIR
	// Layers-tab toggle, and their panels carry Item A) briefings (isFirLike).
	FIR: 'fir', UIR: 'fir', OCA: 'fir', ARTCC: 'fir', ACC: 'fir',
	// FIC = the FIR-level FIS sectors (PARIS / MARSEILLE Information and
	// the overseas equivalents; cmd/fr splits them off SIV by their
	// FIR-ident+FS codeId). Same family and Layers toggle as the APP SIVs,
	// but NOT charted: their limits ride the FIR boundaries and the 500k
	// prints "SIV APP" limits only, so the resolver draws them as nothing.
	SIV: 'siv', FIC: 'siv',
};

/** Whose rules decide a level two airspaces of this publisher share
 *  (vertical/limits.ts levelOwner): the FAA's rows the US's, every other
 *  publisher's SERA's. */
export function levelRegime(source: Publisher): LevelRegime {
	return source === 'faa' ? 'us' : 'sera';
}

/** Does a row feed a class lookup (vertical/limits.ts classAt)? It states
 *  an ICAO class above G, and it is no FIR-family row: a FIR's letter names
 *  an upper layer (LONDON FIR is filed class C from the surface, class C
 *  holding above FL 195 alone, UK AIP ENR 1.4 2.3.1.1), and the alerts read
 *  none. A class G row never changes the answer, G being what a side no
 *  row covers reads. */
export function classLookupRow(a: { airClass: string; category: string }): boolean {
	return a.category !== 'fir' && a.airClass !== 'G' && isAirClass(a.airClass);
}

export function airspaceCategory(type: string): AirspaceCategory {
	return AIRSPACE_CATEGORY[type] ?? 'controlled';
}

/* satisfies (not an annotation) keeps the keys literal so the FR mirror in
 * $lib/i18n is key-checked against this canonical English table. */
// i18n-ignore-start: canonical English labels, FR mirror in $lib/i18n/fr/data.ts
export const AIRSPACE_TYPE_LABELS = {
	TMA: 'Terminal Control Area',
	CTR: 'Control Zone',
	CTA: 'Control Area',
	LTA: 'Lower Traffic Area',
	ATZ: 'Aerodrome Traffic Zone',
	R: 'Restricted Area',
	D: 'Danger Area',
	P: 'Prohibited Area',
	TRA: 'Temporary Reserved Area',
	TSA: 'Temporary Segregated Area',
	CBA: 'Cross-Border Area',
	FIR: 'Flight Information Region',
	UIR: 'Upper Information Region',
	SIV: 'Flight Information Sector',
	FIC: 'Flight Information Centre sector',
	OCA: 'Oceanic Control Area',
	ACC: 'Area Control Centre',
	ARTCC: 'Air Route Traffic Control Center',
	CLASS: 'Controlled Airspace',
	TRSA: 'Terminal Radar Service Area',
	SATA: 'Special Air Traffic Area',
	UTA: 'Upper Control Area',
	ADIZ: 'Air Defense Identification Zone',
	TFR: 'Temporary Flight Restriction',
	MOA: 'Military Operations Area',
	W: 'Warning Area',
	A: 'Alert Area',
	ACTIVITY: 'Aerial activity (sporting / recreational)',
	AEROBATIC: 'Aerobatic activity',
	MODEL: 'Model aircraft flying site',
	UAS: 'Unmanned aircraft activity',
	PARAGLIDER: 'Paragliding activity',
	PARACHUTE: 'Parachute dropping',
	BALLOON: 'Balloon activity',
	GLIDER: 'Glider winch launch',
	TOWING: 'Glider towing',
	TMZ: 'Transponder Mandatory Zone',
	RMZ: 'Radio Mandatory Zone',
	'TMZ-RMZ': 'Transponder + Radio Mandatory Zone',
	FBZ: 'Flight Plan Buffer Zone',
	'DLG-ATS': 'Delegated ATS airspace',
	FRA: 'Free Route Airspace',
} satisfies Record<string, string>;
// i18n-ignore-end

/** Whether a row is a flight plan buffer zone: the airspace an IFR flight
 *  plan keeps clear of around a reserved or restricted area while it is
 *  active (ERNIP Part 3 4.6.2.3.2), "Pour les besoins de dépôt de plan de
 *  vol uniquement. For flight planning purposes only." in AIP France ENR 5.1
 *  and 5.2. A filing construct for IFR flight plans: the map leaves it out
 *  and the alerts pass over it, and the lists and its panel keep it. */
export function isFlightPlanBuffer(a: Pick<Airspace, 'type'>): boolean {
	return a.type === 'FBZ';
}

export function airspaceTypeLabel(type: string): string {
	// The table's keys are literal (for the i18n mirror); the data field is an
	// open string, so widen at the read.
	return (AIRSPACE_TYPE_LABELS as Record<string, string>)[type] ?? type;
}

/** Whether a type is a special-use zone whose designator (R / D / P) is drawn
 *  as a letter in the restricted-airspace red: on the vertical-profile column
 *  badge and in the right-click airspace menus. */
export function isZoneType(type: string): boolean {
	return type === 'R' || type === 'D' || type === 'P';
}

/** FIR-family row for NOTAM-ownership purposes: category 'fir' covers FIR /
 *  UIR / OCA, the US centres (ARTCC: KZNY, KZAB, ...) a NOTAM's Item A)
 *  files under as it does a FIR, and ACC. */
export function isFirLike(a: Pick<Airspace, 'category' | 'type'>): boolean {
	return a.category === 'fir';
}

/** The ICAO location indicator a FIR-like row answers to: the id itself when
 *  it leads with four letters (LFFF, KZNY), the leading four letters of the
 *  suffixed national ids (uk EGTT001 → EGTT, EGGXOCA1 → EGGX); null when the
 *  id has no four-letter head (fr OCA4521) or the row is not FIR-like.
 *  France files its FIR and UIR under the same indicator (both LFFF), so the
 *  two rows deliberately resolve to the same briefing. */
export function firIdent(a: Pick<Airspace, 'id' | 'category' | 'type'>): string | null {
	if (!isFirLike(a)) {
		return null;
	}
	const m = /^([A-Z]{4})/.exec(a.id.toUpperCase());
	return m ? m[1] : null;
}

/** The single-letter chip drawn on an airspace's vertical-profile column.
 *  A Restricted / Danger / Prohibited area shows its designator (R / D / P)
 *  in the restricted-airspace red; any other airspace shows its ICAO class
 *  letter (A-G) in the accent colour. Null when the airspace has neither. */
export function airspaceBadge(
	a: Pick<Airspace, 'type' | 'airClass'>,
): { text: string; kind: 'class' | 'zone' } | null {
	if (isZoneType(a.type)) {
		return { text: a.type, kind: 'zone' };
	}
	return a.airClass ? { text: a.airClass, kind: 'class' } : null;
}

/** The nav-log schedule's one chip per row: `airspaceBadge`'s model made
 *  TOTAL over every schedule-relevant category (everything but the FIR
 *  family, which `scheduleRelevant` excludes). R / D / P keep the profile's
 *  zone chip (CBA joins them: a red zone-style "CBA" chip, the Legende2026
 *  files CBA with the R / D family) and classed controlled airspace its
 *  ICAO class chip, matching `airspaceBadge` exactly; every other row chips
 *  by category: the type code on the category ink (restricted W / A / MOA /
 *  ADIZ / TFR, transit TRA / TSA, trafficmgmt TMZ / RMZ, classless
 *  controlled on the accent), and SIV / activity zones an EMPTY filled
 *  square (text ''), the SIA chart's own boundary mark. Null only for
 *  category 'fir'. */
export interface AirspaceScheduleBadge {
	text: string;
	kind: 'class' | 'zone' | 'category';
	category: AirspaceCategory;
}

export function airspaceScheduleBadge(
	a: Pick<Airspace, 'type' | 'airClass' | 'category'>,
): AirspaceScheduleBadge | null {
	switch (a.category) {
		case 'fir':
			return null;
		case 'controlled':
			return a.airClass
				? { text: a.airClass, kind: 'class', category: a.category }
				: { text: a.type, kind: 'category', category: a.category };
		case 'restricted':
			return isZoneType(a.type) || a.type === 'CBA'
				? { text: a.type, kind: 'zone', category: a.category }
				: { text: a.type, kind: 'category', category: a.category };
		case 'siv':
		case 'activity':
			// The empty filled square: the chart's own SIV boundary mark, and
			// the activity family's swatch; the type text follows the chip.
			return { text: '', kind: 'category', category: a.category };
		default:
			// transit, trafficmgmt: the type code on the category ink.
			return { text: a.type, kind: 'category', category: a.category };
	}
}

/** The vertical profiles' airspace filter rows, the Garmin navigators'
 *  Airspace page ported to the vocabulary this data actually carries
 *  (GTN Xi Pilot's Guide 190-02327-03 "Airspace Selections": Class B/TMA,
 *  Class C/CTA, Class A/D, Restricted, MOA (Military), Other). Garmin
 *  splits controlled airspace by CLASS and everything else by KIND, which
 *  is the right axis here too, except that class A and class D are kept
 *  apart: in Europe class A forbids VFR outright while class D only wants
 *  a clearance, so Garmin's "Class A/D" pairing would put the one row a
 *  VFR pilot must never lose beside an ordinary one. Class E earns its own
 *  row for the mirror reason: Garmin buries it in "Other" and it is where
 *  French VFR actually flies.
 *
 *  Two rows Garmin has no equivalent for. `trafficmgmt` (RMZ / TMZ) is
 *  split out because it is the ONE airspace family the regulation makes
 *  you talk to: SERA.6005(a) wants a continuous watch and "before entering
 *  a radio mandatory zone, an initial call ... shall be made". Filing it
 *  in the catch-all would let one tick hide the only volume a pilot is
 *  required to call. And `fir` / `siv` name the structural background,
 *  And `fir` / `siv` name the structural background. The FIR row stays
 *  column-only, a FIR being one slab across a whole leg; the FIS row is
 *  offered everywhere, because 94 of the 110 French sectors have their
 *  ceiling inside the VFR band and a profile is the only surface that can
 *  show a climb leaving one. */
export type AirspaceFilterGroup =
	| 'classA'
	| 'classB'
	| 'classC'
	| 'classD'
	| 'classE'
	| 'restricted'
	| 'military'
	| 'trafficmgmt'
	| 'other'
	| 'activity'
	| 'fir'
	| 'siv';

/** Display order of the filter rows: the five ICAO classes, then the
 *  families a flight ENTERS, then the two background rows, the FIR (which
 *  the column profiles alone offer) and the FIS sectors. Exhaustive over
 *  AirspaceFilterGroup by construction. */
export const AIRSPACE_FILTER_GROUPS = [
	'classA',
	'classB',
	'classC',
	'classD',
	'classE',
	'restricted',
	'military',
	'trafficmgmt',
	'other',
	'activity',
	'fir',
	'siv',
] as const satisfies readonly AirspaceFilterGroup[];

/** The rows the ROUTE chart offers (the trace chart takes
 *  TRACE_BAND_FILTER_GROUPS, below): everything but `fir`, whose volumes
 *  the chart profiles' walk never produces. A FIR really is one slab
 *  across the whole leg with no vertical structure a VFR flight meets; a
 *  FIS sector is the opposite, and its row is offered here. */
export const PROFILE_BAND_FILTER_GROUPS = AIRSPACE_FILTER_GROUPS.filter((g) => g !== 'fir');

/** The rows the TRACE profile offers: the band rows less the FIS sectors.
 *  Drawing those honestly needs the in-force emphasis, since they nest, and
 *  that needs an altitude-aware schedule walk the trace cannot feed yet -
 *  `traceAsWaypoints` carries `alt: 0` on every vertex and `inBand`'s floor
 *  test is strict, so the walk answers an empty timeline. A row the surface
 *  cannot serve is absent, never disabled. */
export const TRACE_BAND_FILTER_GROUPS = PROFILE_BAND_FILTER_GROUPS.filter((g) => g !== 'siv');

/** The ICAO classes that name a filter row. F and G do not: the profiles
 *  drop class G as clutter unless its kind names a row (kindNamesRow), and
 *  class F is two rows in the whole coverage. */
const CLASS_GROUP: Record<string, AirspaceFilterGroup> = {
	A: 'classA', B: 'classB', C: 'classC', D: 'classD', E: 'classE',
};

/** Special-use types whose KIND names their row whatever class they carry:
 *  Belgium files W as class B / C / E, two ADIZ rows carry class A, and
 *  five danger areas carry class G. A type that says what a volume IS
 *  outranks a class that says how it is served. */
const TYPE_GROUP: Record<string, AirspaceFilterGroup> = {
	// A temporary flight restriction is a RESTRICTION, not an "other": it
	// files with R / D rather than beside unclassed controlled airspace.
	R: 'restricted', D: 'restricted', CBA: 'restricted', TFR: 'restricted',
	MOA: 'military', W: 'military', A: 'military', TRA: 'military', TSA: 'military',
	RMZ: 'trafficmgmt', TMZ: 'trafficmgmt', 'TMZ-RMZ': 'trafficmgmt',
	ADIZ: 'other',
};

/** The one filter row an airspace answers to, or null when it answers to
 *  NONE, i.e. when no row can hide it. (The toolbar's LEVEL BAND is a
 *  separate, app-wide condition and still applies to a row-less volume,
 *  exactly as it does on the map.)
 *
 *  The resolution ORDER is the contract:
 *
 *  1. A PROHIBITED area names no row. Garmin's own rule, stated flatly in
 *     both pilot's guides ("Airspace alerts for Prohibited airspace cannot
 *     be disabled"), and on its map P is the last thing decluttered.
 *  2. Aerial activity answers to its own row, `activity`, whatever class
 *     it carries.
 *  3. The structural background answers to its OWN row, `fir` or `siv`,
 *     never to a class row. A FIR that carries a class (18 rows do) must
 *     not vanish from a COLUMN profile when Class A is unticked, the frame
 *     going with the picture; and the two rows exist at all because those
 *     profiles draw FIR / UIR / SIV / FIC columns and nothing else could
 *     hide them.
 *  4. Type before class, per TYPE_GROUP: type `A` is an Alert Area, not
 *     class A.
 *  5. Then the ICAO class letter.
 *  6. Anything controlled that is left carries no A-E class (the field is
 *     '', 'G' or the FAA rows' literal 'Other'), so it is Other. Unknown
 *     future types land here too, `airspaceCategory` defaulting to
 *     controlled.
 *  7. Everything else fails OPEN, which is the only safe default for a
 *     dataset that changes every 28 days.
 *
 *  Pure; the shape is a Pick, so Airspace, AirspaceCorridorBand and
 *  PlacedBand all satisfy it with no adapter. */
export function airspaceFilterGroup(
	a: Pick<Airspace, 'type' | 'airClass' | 'category'>,
): AirspaceFilterGroup | null {
	if (a.type === 'P') {
		return null;
	}
	if (a.category === 'activity') {
		return 'activity';
	}
	if (a.category === 'fir') {
		return 'fir';
	}
	if (a.category === 'siv') {
		return 'siv';
	}
	const byType = TYPE_GROUP[a.type];
	if (byType) {
		return byType;
	}
	const byClass = CLASS_GROUP[a.airClass];
	if (byClass) {
		return byClass;
	}
	return a.category === 'controlled' ? 'other' : null;
}

/** Whether an airspace's KIND names its filter row (a type row, aerial
 *  activity, the FIS sectors, the FIR family), or it is a prohibited area,
 *  which names none and is never hidden, rather than its class naming it.
 *  The route and trace walks keep such a volume whatever class it carries:
 *  the shipped data files 22 of the 23 French RMZs as class G. */
export function kindNamesRow(a: Pick<Airspace, 'type' | 'category'>): boolean {
	return (
		a.type === 'P' ||
		a.category === 'activity' ||
		a.category === 'fir' ||
		a.category === 'siv' ||
		TYPE_GROUP[a.type] != null
	);
}

/** Does the pilot's row choice let this airspace through? A row-less
 *  airspace (a prohibited area) always passes; the level band, being
 *  nobody's row, is applied by the caller. */
export function airspaceGroupShown(
	a: Pick<Airspace, 'type' | 'airClass' | 'category'>,
	on: Readonly<Record<AirspaceFilterGroup, boolean>>,
): boolean {
	const g = airspaceFilterGroup(a);
	return g == null || on[g];
}

/** ICAO Annex 11 airspace class summaries (A–G). satisfies (not an
 *  annotation) keeps the keys literal so the FR mirror in $lib/i18n is
 *  key-checked against this canonical English table. */
// i18n-ignore-start: canonical English class notes, FR mirror in $lib/i18n/fr/data.ts
export const AIRSPACE_CLASS_DESC = {
	A: 'IFR only: all flights separated, ATC clearance required.',
	B: 'IFR & VFR: all flights separated, ATC clearance required.',
	C: 'IFR & VFR: IFR separated from all, VFR from IFR, clearance required.',
	D: 'IFR & VFR: IFR separated from IFR, traffic info to VFR, clearance required.',
	E: 'IFR & VFR: IFR separated from IFR, clearance for IFR only.',
	F: 'IFR & VFR: advisory separation for IFR where practicable.',
	G: 'Uncontrolled: no separation, traffic information on request.',
} satisfies Record<string, string>;
// i18n-ignore-end

/* The datum-blind altitudeToFeet / formatVerticalLimit helpers are gone:
 * every consumer reads the precomputed vLower / vUpper (VLimit) through
 * the vertical core's endpoint helpers and formatVLimit. */

/* RAI (Radiodiffusion Automatique d'Information): the auto-info broadcast a
 * military / activable controlled airspace cites in its OWN remark as the single
 * frequency to monitor for its activation status, e.g. Orléans TMA's "Activity
 * known on RAI 122.7", "Deactivation announced by RAI 129.925", "RAI FREQ
 * 122.400", "RAI frequency 118.125". The official VAC cites this one frequency;
 * the AIXM, by contrast, Sae-links the whole controlling military approach's
 * frequency set (civil + military VHF and the 225-400 MHz UHF band) onto every
 * part of the airspace, so the raw radio list carries a dozen frequencies. The
 * nav-log and the radio/airspace schedule narrow to the RAI; the detail panel
 * keeps the full list and flags it. */

/** The RAI frequency a remark cites, or null. Keyed on the literal "RAI" token
 *  so the value bound to it is taken and a neighbouring FIS frequency is not
 *  (Mont-de-Marsan: "RAI 119.7. Activity known on PYRENEES INFO 126.525, ..."
 *  yields 119.7, not 126.525). An optional FREQ / FREQUENCY / FRÉQUENCE word and
 *  a trailing "MHz" are tolerated. */
export function raiFrequency(rmk: string): string | null {
	const m = /\bRAI\b[\s:]*(?:FR[EÉ]Q(?:UENCE|UENCY)?\.?\s*)?(\d{3}\.\d{1,3})/i.exec(rmk);
	return m ? m[1] : null;
}

/** Index in the airspace's radio list of its RAI frequency, or null when the
 *  remark cites none or the cited value isn't among the (AIXM-lumped) radios.
 *  Taken from the published `radio` order, which resolveAirspaceRadios
 *  preserves, so the index stays valid after a frequency-change override. */
export function raiRadioIndex(airspace: Pick<Airspace, 'rmk' | 'radio'>): number | null {
	const rai = raiFrequency(airspace.rmk);
	if (!rai) {
		return null;
	}
	const want = formatFreqMHz(rai);
	const i = airspace.radio.findIndex((r) => formatFreqMHz(r.freq) === want);
	return i >= 0 ? i : null;
}

/** Narrow a radio list to its single RAI entry by the index from raiRadioIndex,
 *  or return it unchanged when idx is null (no RAI cited / not present). The
 *  nav-log and radio/airspace schedule show only the RAI; the detail panel keeps
 *  the full list. Generic so it composes with the override-resolved
 *  EffectiveAirspaceRadio. */
export function narrowToRai<R>(radio: R[], idx: number | null): R[] {
	if (idx === null || idx < 0 || idx >= radio.length) {
		return radio;
	}
	return [radio[idx]];
}

/** The channels an airspace offers a light aircraft: its RAI channel when the
 *  remark cites one, else its published list, then the civil VHF band with
 *  guard out (workableRadios, unchanged when nothing survives). The ONE recipe
 *  for every surface that says what to set in an airspace: the schedule's
 *  events, their NOTAM-resolved copies and the alert banner, so none of them
 *  names a channel another has filtered out. `radio` is the published list or
 *  its override-resolved copy, which keeps the published order; the RAI index
 *  is read from `a` and points into that order, hence narrowing FIRST. */
export function workableAirspaceRadios<R extends { freq: string }>(
	a: Pick<Airspace, 'rmk' | 'radio'>,
	radio: R[],
): R[] {
	return workableRadios(narrowToRai(radio, raiRadioIndex(a)));
}

/** Relative polygon area (shoelace, degree²); for smallest-on-top ordering. */
function ringArea(ring: [number, number][]): number {
	let a = 0;
	for (let i = 0, n = ring.length; i < n; i++) {
		const [lat1, lon1] = ring[i];
		const [lat2, lon2] = ring[(i + 1) % n];
		a += lon1 * lat2 - lon2 * lat1;
	}
	return Math.abs(a) / 2;
}

/** Axis-aligned bounding box of a ring (single pass min/max). Inlined here
 *  rather than imported from notam/geometry.ts to keep that module's
 *  pointInRing import one-directional. */
function ringBbox(
	ring: [number, number][],
): { minLat: number; minLon: number; maxLat: number; maxLon: number } {
	let minLat = Infinity;
	let minLon = Infinity;
	let maxLat = -Infinity;
	let maxLon = -Infinity;
	for (const [lat, lon] of ring) {
		if (lat < minLat) minLat = lat;
		if (lat > maxLat) maxLat = lat;
		if (lon < minLon) minLon = lon;
		if (lon > maxLon) maxLon = lon;
	}
	return { minLat, minLon, maxLat, maxLon };
}

// Row layout (see cmd/airspaces/build.go outputFields):
/** FAA "value not provided" sentinels (`-9998`, `-9999`) sometimes survive
 *  into faa-airspaces.json as `['STD', '-9998', '']` triples. cmd/faa
 *  now drops them at build time, but read-time defence keeps stale data
 *  from rendering "Limits -9998 - -9998". The check matches only the exact
 *  sentinel values so genuine sub-sea-level MSL altitudes (Dead Sea airfields)
 *  survive. */
function cleanVerticalLimit(triple: unknown): VerticalLimit | null {
	if (!triple || !Array.isArray(triple) || triple.length < 3) {
		return null;
	}
	const t = triple as VerticalLimit;
	const n = parseFloat(t[1]);
	if (n === -9998 || n === -9999) {
		return null;
	}
	return t;
}

/** Coerce a raw dataset row cell (JSON string / number / null) to a string. */
function cell(v: unknown): string {
	return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
}

// [id, type, name, class, upper, lower, max, mnm, workHr, rmkWorkHr, rmk, radio, ring, subtype]
/** Positional row -> Airspace (exported for tests/airspacesLoader.spec.ts;
 *  the loaders below are the runtime callers). */
export function rowToAirspace(r: unknown[], source: Publisher): Airspace | null {
	const ring = r[12] as [number, number][] | undefined;
	if (!ring || ring.length < 3) {
		return null;
	}
	const type = cell(r[1]);
	const rawRadio = (r[11] as unknown[][] | undefined) ?? [];
	const id = cell(r[0]);
	const name = cell(r[2]);
	const upper = cleanVerticalLimit(r[4]);
	const lower = cleanVerticalLimit(r[5]);
	// fr / faa / pruatlas datasets encode "unlimited" as the legacy FL999
	// (fr also has one FL9999 row); uk / es encode it as null in legacy
	// data (unknowable at load) and all pipelines emit the explicit UNL
	// triple going forward.
	const vOpts = {
		legacyFl999Unl: source === 'fr' || source === 'faa' || source === 'pruatlas',
	};
	return {
		id,
		// `id` alone isn't unique; see Airspace.key. Names differ even when
		// ids collide, so `id|name` is a stable per-row identifier.
		key: `${id}|${name}`,
		type,
		name,
		airClass: cell(r[3]),
		upper,
		lower,
		vUpper: withAlt(fromTriple(upper, vOpts), fromTriple(cleanVerticalLimit(r[6]), vOpts)),
		vLower: withAlt(fromTriple(lower, vOpts), fromTriple(cleanVerticalLimit(r[7]), vOpts)),
		workHr: cell(r[8]),
		rmkWorkHr: cell(r[9]),
		rmk: cell(r[10]),
		entry: type === 'R' ? parseEntryConditions(cell(r[10]), cell(r[8]), cell(r[9])) : NO_ENTRY,
		radio: rawRadio.map((x) => ({
			freq: cell(x[0]),
			unit: cell(x[1]),
			call: cell(x[2]),
		})),
		ring,
		// r[13] only exists on rows from cmd/airspaces (which always emits
		// it, possibly empty); older overlay artefacts use a 13-field
		// schema so r[13] is undefined for those rows.
		subtype: cell(r[13]),
		// r[14] (arcs): FIR-family rows with same-state same-type
		// siblings, any publisher. An EMPTY array is meaningful (every
		// run internal: a fully-surrounded ring like a US interior
		// centre renders entirely in the de-emphasized form), so only
		// null / absent map to "no arcs" (exactOptionalPropertyTypes:
		// omit, never assign undefined).
		...(Array.isArray(r[14])
			? { arcs: r[14] as [number, number][][] }
			: {}),
		category: airspaceCategory(type),
		source,
		area: ringArea(ring),
		bbox: ringBbox(ring),
	};
}

/** Default URL; the caller may override to fetch the pre-release
 *  fr-airspaces.next.json once it becomes active. */
export const AIRSPACES_URL = '/data/fr-airspaces.json';

export async function loadAirspaces(url: string = AIRSPACES_URL): Promise<Airspace[]> {
	// Absolute path; same shared /data/ location as airports.json. Throws on
	// any failure, a transient one saying so (src/lib/data/fetchData.ts).
	const data = await readDataJson<RawAirspaces>(url);
	const out: Airspace[] = [];
	for (const row of data.rows) {
		const a = rowToAirspace(row, 'fr');
		if (a) {
			out.push(a);
		}
	}
	return out;
}

/** Fail-soft sibling loader, used by every overlay loader below: what the
 *  deployment does not hold (an absent file, including Vite dev's
 *  index.html fallback) returns [] so the rest of the overlay still
 *  renders; every other failure REJECTS (readDataJsonSoft), a refusal to be
 *  asked again and a document that does not parse a fact, never an empty
 *  list the store would keep as the country's rows for the session. */
export async function loadAirspaceOverlay(url: string, source: Publisher): Promise<Airspace[]> {
	const data = await readDataJsonSoft<RawAirspaces>(url);
	if (!data) {
		return [];
	}
	const out: Airspace[] = [];
	for (const row of data.rows) {
		const a = rowToAirspace(row, source);
		if (a) {
			out.push(a);
		}
	}
	return out;
}

/** Worldwide FIR/UIR overlay from cmd/pruatlas (EUROCONTROL pruatlas
 *  upstream). Same row schema as airspaces.json. */
export function loadPruatlasFirs(): Promise<Airspace[]> {
	return loadAirspaceOverlay('/data/pruatlas-firs.json', 'pruatlas');
}

/** US airspace overlay from cmd/faa (FAA Boundary + Special_Use + Class).
 *  Same row schema as airspaces.json, its exclusion sub-areas tied to their
 *  parents (attachExclusionHoles). */
export async function loadFaaAirspaces(): Promise<Airspace[]> {
	const rows = await loadAirspaceOverlay('/data/faa-airspaces.json', 'faa');
	attachExclusionHoles(rows);
	return rows;
}

/** An FAA exclusion row's name: its parent's, then " - EXCLUSION" and a
 *  number ("TYNDALL F MOA - EXCLUSION1 EXCLUDES 1500 FT AGL AND BELOW"). */
const EXCLUSION_RE = /^(.+?) - EXCLUSION\d+\b/;

/** Tie the FAA's exclusion rows to their parents. Such a row carries its
 *  parent's volume over a sub-area, where the parent's own limits do not
 *  hold: a floor raised, a top lowered, the slabs around another area. The
 *  FAA cuts most sub-areas out of the parent's ring; one lying inside it,
 *  wholly or in part (58 of the 212 rows, among them TYNDALL F MOA's
 *  EXCLUSION1 and W-174B's over TORTUGAS MOA), becomes a hole in each ring
 *  of the parent, the row of its id named as its name begins, that it
 *  overlaps. */
export function attachExclusionHoles(rows: Airspace[]): void {
	const byId = new Map<string, Airspace[]>();
	for (const a of rows) {
		const list = byId.get(a.id);
		if (list) {
			list.push(a);
		} else {
			byId.set(a.id, [a]);
		}
	}
	for (const a of rows) {
		const m = EXCLUSION_RE.exec(a.name);
		if (!m) {
			continue;
		}
		for (const p of byId.get(a.id) ?? []) {
			if (p !== a && p.name === m[1] && interiorMeets(a.ring, p.ring)) {
				p.holes = [...(p.holes ?? []), a.ring];
			}
		}
	}
}

/** Does any point of a grid over `inner`'s interior lie in `outer`? A sub-area
 *  cut out of its parent shares at most an edge with it. */
function interiorMeets(inner: [number, number][], outer: [number, number][]): boolean {
	const b = ringBbox(inner);
	const n = 8;
	for (let i = 0; i < n; i++) {
		for (let j = 0; j < n; j++) {
			const lat = b.minLat + ((b.maxLat - b.minLat) * (i + 0.5)) / n;
			const lon = b.minLon + ((b.maxLon - b.minLon) * (j + 0.5)) / n;
			if (pointInRing(lat, lon, inner) && pointInRing(lat, lon, outer)) {
				return true;
			}
		}
	}
	return false;
}

/** Is the point in the airspace's footprint: in its ring and out of its
 *  holes. Every lateral test of an airspace row goes through here. */
export function inAirspace(a: Pick<Airspace, 'ring' | 'holes'>, lat: number, lon: number): boolean {
	return pointInRing(lat, lon, a.ring) && !a.holes?.some((h) => pointInRing(lat, lon, h));
}

/** The rings bounding an airspace's footprint, its holes' included: what a
 *  crossing of its boundary reads. */
export function airspaceRings(a: Pick<Airspace, 'ring' | 'holes'>): [number, number][][] {
	return a.holes ? [a.ring, ...a.holes] : [a.ring];
}

/** Ray-casting point-in-polygon test; ring is [[lat, lon], ...]. */
export function pointInRing(
	lat: number,
	lon: number,
	ring: [number, number][],
): boolean {
	let inside = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const yi = ring[i][0];
		const xi = ring[i][1];
		const yj = ring[j][0];
		const xj = ring[j][1];
		if (
			yi > lat !== yj > lat &&
			lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi
		) {
			inside = !inside;
		}
	}
	return inside;
}

/** Order airspaces highest-band first, breaking ties by smaller area.
 *  Datum-aware: UNL ceilings sort above any flight level and metre limits
 *  compare converted; a missing limit sorts as 0 (surface-ish), keeping
 *  today's tie behaviour for limit-less rows. */
export function compareAirspaceByBand(a: Airspace, b: Airspace): number {
	const aLower = a.vLower ? floorMinFt(a.vLower) : 0;
	const bLower = b.vLower ? floorMinFt(b.vLower) : 0;
	if (aLower !== bLower) {
		return bLower - aLower;
	}
	const aUpper = a.vUpper ? ceilingMaxFt(a.vUpper) : 0;
	const bUpper = b.vUpper ? ceilingMaxFt(b.vUpper) : 0;
	if (aUpper !== bUpper) {
		return bUpper - aUpper;
	}
	return a.area - b.area;
}

/** All airspaces whose ring contains the point, ordered highest-band first
 *  (the same vertical-stack order the map uses). Pure: it scans the list it
 *  is given, so a caller can drive it reactively from getAirspaces() without
 *  depending on the map layer's zoom or category visibility. The bbox is a
 *  cheap pre-filter, so only the handful of overlapping rings run the
 *  point-in-polygon test. */
export function airspacesOver(
	airspaces: Airspace[],
	lat: number,
	lon: number,
): Airspace[] {
	const out: Airspace[] = [];
	for (const a of airspaces) {
		const b = a.bbox;
		if (lat < b.minLat || lat > b.maxLat || lon < b.minLon || lon > b.maxLon) {
			continue;
		}
		if (inAirspace(a, lat, lon)) {
			out.push(a);
		}
	}
	return out.sort(compareAirspaceByBand);
}
