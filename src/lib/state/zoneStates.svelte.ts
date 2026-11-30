/* The states the map draws its zones in (docs/zone-activity.md, "The map"):
 * a verdict, read from the RAW briefing as the alerts and the panels read it
 * (state/activity.svelte.ts), at the viewed time (drawnStateAt), a zone
 * activated later in the viewing period (activeEvalWindow) told apart from
 * one active now.
 *
 * The airspaces' activation hatch marks a zone active over the viewed time
 * on a NOTAM, the RTBA programme, a firm published timetable or the pilot's
 * note, a zone in force at all times keeping its chart symbol, and a dashed
 * outline marks one a NOTAM or the RTBA programme activates later in the
 * period, both through the map's filters (the level band, the publisher
 * boxes, the route filter). A zone inactive over the viewed time draws
 * faint: the resolver
 * answers inactive only on an authority (hours read whole, a briefing that
 * speaks within the notice, the RTBA programme, the pilot's note).
 *
 * A supplement's zone takes the hatch when active, a band inside its
 * boundary when it may be active, a dashed outline when it becomes either
 * later in the period, and is hidden when inactive (supStates, the level
 * band and the layer's toggle being state/supaip.svelte.ts's).
 *
 * A zone whose layer is off draws in the states "Always show zones" names
 * (filter.svelte.ts zoneShow, each level holding the ones before it): those
 * active over the viewed time, then those an activation dated by a NOTAM,
 * the RTBA programme or a supplement reaches within hiddenReach, then those
 * that may be active, each among the zones its choice holds (zoneScope):
 * the temporary ones by default, a supplement's zones and the AIP zones
 * whose state a NOTAM, the RTBA programme or the pilot's note makes
 * (TEMPORARY_REASONS), or all of them, the zones in force at all times
 * then drawn from Active. A layer on draws its zones in every state over
 * the whole period. */

import { nextConfirmedStart, nextDatedStart, nextRuleStart, resolveActivity, type ConfirmedPeriod } from '$lib/data/activity';
import type { Airspace } from '$lib/data/airspaces';
import type { SupAip } from '$lib/data/supaip';
import { airspaceVolumes, notamVolumes, supaipVolumes, type AlertVolume } from '$lib/nav/alertVolumes';
import type { Notam } from '$lib/notam/types';
import { bandIntersects } from '$lib/vertical/limits';
import { activationPeriods, amendedPeriods, zoneInput } from './activity.svelte';
import { zoneNotamState } from './zoneNotams.svelte';
import { dataState, getAirspaces, getSupaips } from './data.svelte';
import { activeAltitudeBand, filter, zoneShowAtLeast, type ZoneShowLevel, type ZoneShowScope } from './filter.svelte';
import { layers } from './layers.svelte';
import { activeEvalWindow, drawnStateAt, joinedRtbaUnread, joinNotams, notamState } from './notam.svelte';
import { planScope } from './planScope.svelte';
import { routeOnlyAirspaces } from './routeAirspaces.svelte';
import { supZoneActivationsRaw } from './supaipLinks.svelte';
import type { ZoneNote } from './zoneNotes.svelte';

/** The zones a hatch draws, by airspace id or supplement zone key. */
export interface DrawnActivations {
	/** Active over the viewed time: the hatch. */
	active: ReadonlySet<string>;
	/** Activated by a NOTAM or the RTBA programme later in the viewing
	 *  period, and not active now: a dashed outline. A zone its toggle
	 *  hides takes it within hiddenReach, from the level Coming of "Always
	 *  show zones". */
	later: ReadonlySet<string>;
	/** The rows each zone of `active` and `later` draws, by airspace id:
	 *  those of its id the map's filters pass, in dataset order, its parent
	 *  first where it passes. The hatch and the outline draw each, and the
	 *  caption goes under the first. */
	rows: ReadonlyMap<string, readonly Airspace[]>;
}

const HOUR_MS = 3_600_000;

/** The instant an activation to come reaches for a zone its category's or
 *  its layer's toggle hides: the shorter of the viewing period and the
 *  pilot's reach past the viewed time (filter.svelte.ts setZoneReach, a
 *  day by default, the whole period for 'all'). */
function hiddenReach(at: { toMs: number }, untilMs: number): number {
	const h = filter.window.reachH;
	return h === null ? untilMs : Math.min(untilMs, at.toMs + h * HOUR_MS);
}


/** The restricted and transit rows' volumes, by dataset: the zones whose
 *  activity the map reads, and the row each volume reads, by its key. */
let volumeCache: { airspaces: Airspace[]; volumes: AlertVolume[]; rowOf: ReadonlyMap<string, Airspace> } | null = null;

function zoneVolumes(airspaces: Airspace[]): { volumes: AlertVolume[]; rowOf: ReadonlyMap<string, Airspace> } {
	if (volumeCache?.airspaces !== airspaces) {
		const rows = airspaces.filter((a) => a.category === 'restricted' || a.category === 'transit');
		volumeCache = { airspaces, volumes: airspaceVolumes(rows), rowOf: new Map(rows.map((a) => [a.key, a])) };
	}
	return volumeCache;
}

/** `next`, or `prev` where both hold the same members: a consumer keyed on
 *  the reference stays put across a tick that changes nothing. */
function steady(prev: AirspaceSets | null, next: AirspaceSets): AirspaceSets {
	const same = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
		a.size === b.size && [...a].every((k) => b.has(k));
	return prev && same(prev.active, next.active) && same(prev.later, next.later) ? prev : next;
}

/** The hatch's two sets, by airspace id. */
type AirspaceSets = Pick<DrawnActivations, 'active' | 'later'>;

/** The airspaces' states the map draws, by airspace id: the hatch's
 *  active and later sets and their rows, the faint set, and the zones
 *  drawn in their chart look whatever their toggle. */
interface AirspaceStates extends DrawnActivations {
	faint: ReadonlySet<string>;
	shown: ReadonlySet<string>;
	/** When each zone of `later` is activated, epoch ms: the caption under
	 *  its label. */
	laterAt: ReadonlyMap<string, number>;
}

const NO_STATES: AirspaceStates = { active: new Set(), later: new Set(), rows: new Map(), faint: new Set(), shown: new Set(), laterAt: new Map() };

let airspaceMemo: {
	airspaces: Airspace[];
	confirmed: Map<string, ConfirmedPeriod[]>;
	amended: unknown;
	briefing: readonly unknown[];
	notes: Readonly<Record<string, ZoneNote>> | null;
	toggles: string;
	route: ReadonlySet<string> | null;
	band: string;
	publishersOff: string;
	level: ZoneShowLevel;
	scope: ZoneShowScope;
	reachH: number | null;
	fromMs: number;
	toMs: number;
	untilMs: number;
	out: AirspaceStates;
} | null = null;

/** Where a zone's state comes from a NOTAM, the RTBA programme or the
 *  pilot's note of what a unit said (user-decided): what "Always show
 *  zones" shows of an AIP zone while it shows the temporary zones (an
 *  activation to come being one by nextConfirmedStart). */
const TEMPORARY_REASONS: ReadonlySet<string> = new Set(['notam', 'notam-unread', 'rtba', 'amended', 'noted']);

/** Every restricted and transit zone read once over the viewed time, as its
 *  panel reads it (zoneInput), memoised on what the reading reads. */
function airspaceStates(): AirspaceStates {
	void dataState.revision.airspaces;
	const airspaces = dataState.airspacesLoaded ? getAirspaces() : null;
	if (!airspaces) {
		return NO_STATES;
	}
	const notams = joinNotams();
	const confirmed = activationPeriods(notams, supZoneActivationsRaw(), airspaces);
	const amended = amendedPeriods(notams, airspaces);
	const briefing = [notamState.lastFetch, notamState.byHand, joinedRtbaUnread(), zoneNotamState.at];
	const notes = planScope.zoneNotes?.all() ?? null;
	const at = drawnStateAt();
	const untilMs = activeEvalWindow().to;
	const restricted = layers.airspace.restricted;
	const transit = layers.airspace.transit;
	const toggles = `${restricted}/${transit}`;
	const route = routeOnlyAirspaces();
	const altitude = activeAltitudeBand();
	const band = altitude ? `${altitude.floor},${altitude.ceiling}` : '';
	const publishersOff = Object.entries(layers.publisher)
		.filter(([, on]) => !on)
		.map(([p]) => p)
		.join(',');
	const level = filter.zoneShow;
	const scope = filter.zoneScope;
	const reachH = filter.window.reachH;
	const m = airspaceMemo;
	if (
		m &&
		m.airspaces === airspaces &&
		m.confirmed === confirmed &&
		m.amended === amended &&
		m.briefing.every((x, i) => x === briefing[i]) &&
		m.notes === notes &&
		m.toggles === toggles &&
		m.route === route &&
		m.band === band &&
		m.publishersOff === publishersOff &&
		m.level === level &&
		m.scope === scope &&
		m.reachH === reachH &&
		m.fromMs === at.fromMs &&
		m.toMs === at.toMs &&
		m.untilMs === untilMs
	) {
		return m.out;
	}
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a memo's output, rebuilt whole
	const active = new Set<string>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a memo's output, rebuilt whole
	const later = new Set<string>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a memo's output, rebuilt whole
	const faint = new Set<string>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a memo's output, rebuilt whole
	const shown = new Set<string>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a memo's output, rebuilt whole
	const laterAt = new Map<string, number>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a memo's output, rebuilt whole
	const rows = new Map<string, readonly Airspace[]>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- build-local dedup
	const seen = new Set<string>();
	const reach = hiddenReach(at, untilMs);
	const showActive = zoneShowAtLeast('active');
	const showComing = zoneShowAtLeast('coming');
	const showActivable = zoneShowAtLeast('activable');
	const all = scope === 'all';
	const { volumes, rowOf } = zoneVolumes(airspaces);
	// The hatch and the outline pass the painting's filters (map/airspaceLayer.ts
	// entryPasses): a zone draws each row of its id that passes the level
	// band and its publisher's box, or, while "Show only route airspaces"
	// applies, the route alone, which then decides what the layer draws in
	// place of the categories, the level band and the publishers.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- build-local index
	const passing = new Map<string, Airspace[]>();
	for (const v of volumes) {
		const row = rowOf.get(v.key);
		const passes = route
			? route.has(v.key)
			: (v.publisher === null || layers.publisher[v.publisher]) &&
				(!altitude || bandIntersects(v.vLower, v.vUpper, altitude));
		if (row && passes) {
			const list = passing.get(v.id);
			if (list) {
				list.push(row);
			} else {
				passing.set(v.id, [row]);
			}
		}
	}
	for (const v of volumes) {
		if (seen.has(v.id)) {
			continue;
		}
		seen.add(v.id);
		const drawn = passing.get(v.id);
		const on = route !== null || (v.category === 'restricted' ? restricted : transit);
		const answer = resolveActivity(zoneInput(v, at), at.fromMs, at.toMs);
		// Shown whatever its layer: every zone, or the temporary ones.
		const any = all || TEMPORARY_REASONS.has(answer.reason);
		if (answer.state === 'active') {
			if (answer.reason === 'permanent') {
				if (showActive && all) {
					shown.add(v.id);
				}
			} else if (drawn && (on || (showActive && any))) {
				active.add(v.id);
				rows.set(v.id, drawn);
			}
			continue;
		}
		const next = nextConfirmedStart(confirmed.get(v.id), at.toMs, untilMs);
		const coming = next !== null && showComing && next <= reach;
		if (answer.state === 'inactive') {
			faint.add(v.id);
			if (drawn && next !== null && (on || coming)) {
				later.add(v.id);
				laterAt.set(v.id, next);
				rows.set(v.id, drawn);
			}
		} else if ((showActivable && any) || coming) {
			shown.add(v.id);
		}
	}
	const kept = steady(m?.out ?? null, { active, later });
	const held = (prev: ReadonlySet<string> | undefined, next: ReadonlySet<string>): ReadonlySet<string> =>
		prev && prev.size === next.size && [...next].every((k) => prev.has(k)) ? prev : next;
	const prevAt = m?.out.laterAt;
	const prevRows = m?.out.rows;
	const out: AirspaceStates = {
		active: kept.active,
		later: kept.later,
		rows:
			prevRows &&
			prevRows.size === rows.size &&
			[...rows].every(([id, r]) => {
				const p = prevRows.get(id);
				return p !== undefined && p.length === r.length && r.every((row, i) => row === p[i]);
			})
				? prevRows
				: rows,
		faint: held(m?.out.faint, faint),
		shown: held(m?.out.shown, shown),
		laterAt: prevAt && prevAt.size === laterAt.size && [...laterAt].every(([k, t]) => prevAt.get(k) === t) ? prevAt : laterAt,
	};
	airspaceMemo = {
		airspaces,
		confirmed,
		amended,
		briefing,
		notes,
		toggles,
		route,
		band,
		publishersOff,
		level,
		scope,
		reachH,
		fromMs: at.fromMs,
		toMs: at.toMs,
		untilMs,
		out:
			m &&
			out.active === m.out.active &&
			out.later === m.out.later &&
			out.rows === m.out.rows &&
			out.faint === m.out.faint &&
			out.shown === m.out.shown &&
			out.laterAt === m.out.laterAt
				? m.out
				: out,
	};
	return airspaceMemo.out;
}

/** The airspaces the activation hatch draws: active over the viewed time on
 *  a NOTAM, the RTBA programme, a firm published timetable or the pilot's
 *  note, and later in the period on a NOTAM or the RTBA programme, each
 *  with its category's toggle on or at the level "Always show zones"
 *  names, a firm timetable's under its choice All zones alone, with the
 *  rows each draws. */
export function airspaceActivations(): DrawnActivations {
	return airspaceStates();
}

/** The airspaces inactive over the viewed time, on an authority: the
 *  painting draws them faint, a highlighted or linked one too. */
export function airspaceFaint(): ReadonlySet<string> {
	return airspaceStates().faint;
}

/** When each airspace the dashed outline draws is activated, epoch ms: the
 *  painting prints it under the zone's label (components/zoneStateText.ts
 *  laterCaptions, map/airspaceLayer.ts setAirspaceCaptions). */
export function airspaceLaterStarts(): ReadonlyMap<string, number> {
	return airspaceStates().laterAt;
}

/** The airspaces the painting draws in their chart look whatever their
 *  category's toggle, as "Always show zones" names them: those that may be
 *  active over the viewed time, from its level Coming those a NOTAM or the
 *  RTBA programme activates within hiddenReach, at its level Activable
 *  those its choice holds (the ones a NOTAM amends among the temporary
 *  zones, every one under All zones), and under All zones those in force
 *  at all times, from its level Active. */
export function airspaceShown(): ReadonlySet<string> {
	return airspaceStates().shown;
}

/** A temporary zone's state as the map draws it: the hatch when active, the
 *  band inside its boundary when it may be active, a dashed outline when a
 *  period of it or a NOTAM begins later in the viewing period, hidden when
 *  inactive. */
export type ZoneDrawState = 'active' | 'may' | 'later' | 'inactive';

/** A supplement zone's, 'activated' on a NOTAM or the pilot's note, 'active'
 *  on its own published period. */
export type SupDrawState = 'activated' | ZoneDrawState;

/** A temporary zone read over the viewed time, `answer` its resolver's: the
 *  later state where a period of its own or a NOTAM begins in the rest of
 *  the viewing period, else inactive. */
function drawState(v: AlertVolume, at: { fromMs: number; toMs: number }, untilMs: number): {
	state: ZoneDrawState;
	confirmed: boolean;
	/** When a NOTAM activates it later in the viewing period, else null. */
	next: number | null;
} {
	const input = zoneInput(v, at);
	const answer = resolveActivity(input, at.fromMs, at.toMs);
	if (answer.state === 'active') {
		const confirmed = answer.reason === 'notam' || answer.reason === 'notam-unread' || answer.reason === 'noted';
		return { state: 'active', confirmed, next: null };
	}
	const next = nextConfirmedStart(input.confirmed, at.toMs, untilMs);
	if (answer.state === 'activable') {
		return { state: 'may', confirmed: false, next };
	}
	const later = next !== null || nextRuleStart(v.activity, at.toMs, untilMs) !== null;
	return { state: later ? 'later' : 'inactive', confirmed: false, next };
}

/** Is `next` the same states as `prev`, key for key? */
function sameStates<S>(prev: ReadonlyMap<string, S> | undefined, next: ReadonlyMap<string, S>): boolean {
	return prev !== undefined && prev.size === next.size && [...next].every(([k, s]) => prev.get(k) === s);
}

const NO_SUP_STATES: ReadonlyMap<string, SupDrawState> = new Map();

/** The supplements' zone volumes, by dataset. */
let supVolumeCache: { sups: readonly SupAip[]; volumes: AlertVolume[] } | null = null;

let supMemo: {
	volumes: AlertVolume[];
	confirmed: Map<string, ConfirmedPeriod[]>;
	briefing: readonly unknown[];
	notes: Readonly<Record<string, ZoneNote>> | null;
	reachH: number | null;
	fromMs: number;
	toMs: number;
	untilMs: number;
	out: ReadonlyMap<string, SupDrawState>;
	coming: ReadonlySet<string>;
} | null = null;

/** Every supplement zone's state over the viewed time, by zone key, read
 *  as its panel reads it (zoneInput), whatever the level band and the
 *  layer's toggle (state/supaip.svelte.ts applies them). */
export function supStates(): ReadonlyMap<string, SupDrawState> {
	void dataState.supaipLoaded;
	const sups = getSupaips();
	if (!sups) {
		return NO_SUP_STATES;
	}
	if (supVolumeCache?.sups !== sups) {
		supVolumeCache = { sups, volumes: supaipVolumes([...sups]) };
	}
	const volumes = supVolumeCache.volumes;
	const airspaces = dataState.airspacesLoaded ? getAirspaces() : null;
	const confirmed = activationPeriods(joinNotams(), supZoneActivationsRaw(), airspaces);
	const briefing = [notamState.lastFetch, notamState.byHand, zoneNotamState.at];
	const notes = planScope.zoneNotes?.all() ?? null;
	const at = drawnStateAt();
	const untilMs = activeEvalWindow().to;
	const reachH = filter.window.reachH;
	const m = supMemo;
	if (
		m &&
		m.volumes === volumes &&
		m.confirmed === confirmed &&
		m.briefing.every((x, i) => x === briefing[i]) &&
		m.notes === notes &&
		m.reachH === reachH &&
		m.fromMs === at.fromMs &&
		m.toMs === at.toMs &&
		m.untilMs === untilMs
	) {
		return m.out;
	}
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a memo's output, rebuilt whole
	const out = new Map<string, SupDrawState>();
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a memo's output, rebuilt whole
	const coming = new Set<string>();
	const reach = hiddenReach(at, untilMs);
	for (const v of volumes) {
		const d = drawState(v, at, untilMs);
		out.set(v.id, d.state === 'active' && d.confirmed ? 'activated' : d.state);
		if (d.state !== 'may' && d.state !== 'later') {
			continue;
		}
		const dated = nextDatedStart(v.activity, at.toMs, untilMs);
		if ((d.next !== null && d.next <= reach) || (dated !== null && dated <= reach)) {
			coming.add(v.id);
		}
	}
	const held = m?.coming;
	supMemo = {
		volumes,
		confirmed,
		briefing,
		notes,
		reachH,
		fromMs: at.fromMs,
		toMs: at.toMs,
		untilMs,
		out: m && sameStates(m.out, out) ? m.out : out,
		coming: held && held.size === coming.size && [...coming].every((k) => held.has(k)) ? held : coming,
	};
	return supMemo.out;
}

/** The supplements' zones that may be active or are inactive over the
 *  viewed time and that a NOTAM activates, or a period their supplement
 *  dates begins, later in the viewing period within hiddenReach: "Always
 *  show zones" draws them from its level Coming whatever the layer's
 *  toggle, as it draws the airspaces a NOTAM activates (airspaceShown, the
 *  later outline). A standing rule's window comes round again, and never
 *  counts. */
export function supComing(): ReadonlySet<string> {
	supStates();
	return supMemo?.coming ?? NO_KEYS;
}

const NO_KEYS: ReadonlySet<string> = new Set();

const NO_NOTAM_STATES: ReadonlyMap<string, ZoneDrawState> = new Map();

let notamVolumeCache: { notams: readonly Notam[]; volumes: AlertVolume[] } | null = null;

let notamMemo: {
	volumes: AlertVolume[];
	briefing: readonly unknown[];
	notes: Readonly<Record<string, ZoneNote>> | null;
	fromMs: number;
	toMs: number;
	untilMs: number;
	out: ReadonlyMap<string, ZoneDrawState>;
} | null = null;

/** The state of every zone a loaded NOTAM creates (its restricted or
 *  warning area, nav/alertVolumes.ts notamVolumes), by NOTAM id, read as its
 *  panel reads it (zoneInput) over the viewed time. A NOTAM that creates
 *  none has no entry: the NOTAM layer draws it as an area. */
export function notamStates(): ReadonlyMap<string, ZoneDrawState> {
	const notams = joinNotams();
	if (notams.length === 0) {
		return NO_NOTAM_STATES;
	}
	if (notamVolumeCache?.notams !== notams) {
		notamVolumeCache = { notams, volumes: notamVolumes(notams) };
	}
	const volumes = notamVolumeCache.volumes;
	const briefing = [notamState.lastFetch, notamState.byHand, zoneNotamState.at];
	const notes = planScope.zoneNotes?.all() ?? null;
	const at = drawnStateAt();
	const untilMs = activeEvalWindow().to;
	const m = notamMemo;
	if (
		m &&
		m.volumes === volumes &&
		m.briefing.every((x, i) => x === briefing[i]) &&
		m.notes === notes &&
		m.fromMs === at.fromMs &&
		m.toMs === at.toMs &&
		m.untilMs === untilMs
	) {
		return m.out;
	}
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a memo's output, rebuilt whole
	const out = new Map<string, ZoneDrawState>();
	for (const v of volumes) {
		out.set(v.id, drawState(v, at, untilMs).state);
	}
	notamMemo = {
		volumes,
		briefing,
		notes,
		fromMs: at.fromMs,
		toMs: at.toMs,
		untilMs,
		out: m && sameStates(m.out, out) ? m.out : out,
	};
	return notamMemo.out;
}
