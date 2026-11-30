/* Map overlay that hatches the special-use airspaces active over the viewed
 * time, and outlines dashed those activated later in the viewing period
 * (state/zoneStates.svelte.ts airspaceActivations). Sits between the
 * airspaces canvas (z 350) and the airports canvas (z 400) on its own SVG
 * pane, whose <pattern> fills draw the diagonal hatching.
 *
 * The layer is reconciled from the two sets by renderActivations(), one
 * polygon for each row a zone draws (the rows of its id the map's filters
 * pass): a polygon is added for a row newly drawn, rebuilt for one passing
 * from later to active or republished, removed for one no longer drawn, and
 * left alone for one that hasn't changed. The polygons are NON-INTERACTIVE,
 * like every other filled overlay: a fill that took its own click would
 * shadow whatever it covers whatever its size. Clicks fall through to the
 * map and are resolved by featureAt, where airspaceAt keeps a drawn row
 * hit-testable with its category toggled off (isActivationDrawn, by the
 * row's key) and the area tier ranks it by size against everything else
 * under the point (docs/map-hit-testing.md). That also ends an old coin
 * flip: which answer you got used to depend on whether the pointer landed
 * on a painted stripe or in the gap between two. */

import L from 'leaflet';
import { airspaceIdOfKey, type Airspace } from '$lib/data/airspaces';
import type { AirspaceCategory } from '$lib/state/layers.svelte';
import { isRtba, RTBA_DASH } from './airspaceSymbology';
import { setPathStrokeWidth } from './emphasisClones';
import { ACTIVATION_STROKE } from './palette';

/** Stroke colour per category (the palette's dark companion of the
 *  category ink): matches the underlying airspace's outline so the hatch
 *  reads as "this same airspace, just activated". Slightly bolder than
 *  the default 1.5 weight so the overlay reads as a distinct signal
 *  without competing with the selected-state's 3-weight highlight. The
 *  annotation is the compile-time completeness check. */
const STROKES: Record<AirspaceCategory, string> = ACTIVATION_STROKE;

const PANE = 'airspaces-activated';

let renderer: L.SVG | null = null;
// The drawn polygons by row key, each with its row and whether it is the
// dashed outline of a later activation. Activation is a property of the id,
// and several rows share one (a MOA parent and its exclusion rows, EIR16's
// seven): the zone draws each row of its id the filters pass, and the
// selected row's key is resolved back to its id, so every drawn row of the
// zone bolds its stripes.
const drawnByKey = new Map<string, { poly: L.Polygon; row: Airspace; later: boolean }>();
let highlightedId: string | null = null;

/** The dash of an activation later in the viewing period. */
const LATER_DASH = '6 4';

function ensurePane(map: L.Map): void {
	if (!map.getPane(PANE)) {
		// 370 sits between airspaces (350) and airports (400); above the
		// underlying polygon but below airport markers / NOTAM features.
		map.createPane(PANE).style.zIndex = '370';
	}
	if (!renderer) {
		renderer = L.svg({ pane: PANE });
	}
}

/** Reconcile the overlay: a hatch on each row `rows` names for an
 *  airspace id in `active`, a dashed outline on each row of one in `later`
 *  and not in `active`, a polygon whose kind or row changed rebuilt, the
 *  others removed. */
export function renderActivations(
	map: L.Map,
	active: ReadonlySet<string>,
	later: ReadonlySet<string>,
	rows: ReadonlyMap<string, readonly Airspace[]>,
): void {
	ensurePane(map);
	const want = new Map<string, { row: Airspace; later: boolean }>();
	for (const id of active) {
		for (const row of rows.get(id) ?? []) {
			want.set(row.key, { row, later: false });
		}
	}
	for (const id of later) {
		if (!active.has(id)) {
			for (const row of rows.get(id) ?? []) {
				want.set(row.key, { row, later: true });
			}
		}
	}
	// Remove polygons no longer drawn, drawn as the other kind, or drawn
	// from a row a republished dataset replaced. highlightedId is the
	// REQUESTED highlight and deliberately survives the removal: a
	// still-selected zone whose activation ends and returns (the
	// minute-tick re-render) gets its bold stroke back in the add path
	// below, since the ui.detail highlight effect never re-fires on an
	// unchanged selection.
	for (const [key, d] of drawnByKey) {
		const w = want.get(key);
		if (!w || w.row !== d.row || w.later !== d.later) {
			map.removeLayer(d.poly);
			drawnByKey.delete(key);
		}
	}
	for (const [key, w] of want) {
		if (!drawnByKey.has(key)) {
			addPolygon(map, key, w.row, w.later);
		}
	}
}

function addPolygon(map: L.Map, key: string, airspace: Airspace, isLater: boolean): void {
	if (airspace.ring.length < 3) {
		return;
	}
	const poly = L.polygon(airspace.ring, {
		pane: PANE,
		renderer: renderer ?? undefined,
		interactive: false,
		color: STROKES[airspace.category],
		...(isLater
			? { weight: 1.5, fill: false, dashArray: LATER_DASH }
			: {
					weight: 2,
					fillOpacity: 1, // the pattern carries its own opacity via the stripe colour
					// The stroke echoes the zone's own line language, not just
					// its colour: an RTBA zone keeps its GEN 2.3 pecked dash
					// while activated (identity above state). Every other
					// activatable zone's base line is solid, so solid stays
					// faithful there.
					...(isRtba(airspace.id) ? { dashArray: RTBA_DASH.join(' ') } : {}),
				}),
	});
	poly.addTo(map);
	// Leaflet's SVG renderer paints fill via the path element's fill
	// attribute. Override it to point at the inline <pattern> HatchDefs
	// defines. Done after addTo so getElement() returns the real SVG path.
	// Leaflet rewrites only `d` on a pan or a zoom, so the fill holds.
	const el = poly.getElement() as SVGElement | null;
	if (el) {
		if (!isLater) {
			el.setAttribute('fill', `url(#hatch-${airspace.category})`);
		}
		// Re-apply the selected bold on re-add (see the removal comment).
		if (airspace.id === highlightedId) {
			el.setAttribute('stroke-width', '3');
		}
	}
	drawnByKey.set(key, { poly, row: airspace, later: isLater });
}

/** Is the activation hatch, or the later outline, DRAWN on the row `key`?
 *
 *  airspaceLayer's hit-test keeps an activated airspace clickable even with
 *  its category toggled off, and this is the question it actually means: the
 *  exception exists because the user can SEE the stripes and expects to reach
 *  them, on the rows they cover. Answering from the drawn polygons rather
 *  than re-deriving the activation set is what keeps the hit-test off that
 *  derivation, which was re-scanning every filtered NOTAM (and re-parsing
 *  their text) on every pointer move. MapView already computes the set once
 *  per change and feeds it to renderActivations, so this is a read of work
 *  already done.
 *
 *  A predicate rather than the sibling layers' keys() set: the membership
 *  here is a Map keyed by the row key, so `has` is the whole answer and no
 *  set has to be built per call. */
export function isActivationDrawn(key: string): boolean {
	return drawnByKey.has(key);
}

/** Drop every polygon. Called when the map is torn down. */
export function clearActivations(map: L.Map): void {
	for (const d of drawnByKey.values()) {
		map.removeLayer(d.poly);
	}
	drawnByKey.clear();
	highlightedId = null;
}

/** Bold the hatch of the selected airspace, restoring the previously
 *  highlighted one. The hatch already uses the highlight stroke colour, so
 *  widening it (from the default weight 2 to 3) is the selected signal. This
 *  is what makes a NOTAM-activated airspace read as selected even when its
 *  category layer is toggled off: only the stripe overlay is on screen, not
 *  the base polygon highlightAirspace restyles. No-op when the selected
 *  airspace isn't activated.
 *
 *  Takes the selected ROW key and matches on the id behind it, bolding
 *  every drawn row of the zone: a selection names one row, the one
 *  airspaceAt answers or a panel names, while the hatch draws each row of
 *  the id the filters pass, a MOA parent and its exclusion rows alike. */
export function highlightActivation(key: string | null): void {
	const id = key == null ? null : airspaceIdOfKey(key);
	if (id === highlightedId) {
		return;
	}
	setActivationWeight(highlightedId, false);
	highlightedId = id;
	setActivationWeight(id, true);
}

// setActivationWeight sets the SVG stroke-width of every drawn row of the id,
// the selected weight bringing each to the front. The poke itself is the
// shared setPathStrokeWidth (element attribute, never setStyle, so Leaflet's
// _updateStyle can't overwrite the <pattern> fill with a solid colour).
function setActivationWeight(id: string | null, selected: boolean): void {
	if (id === null) {
		return;
	}
	for (const d of drawnByKey.values()) {
		if (d.row.id !== id) {
			continue;
		}
		setPathStrokeWidth(d.poly, selected ? '3' : d.later ? '1.5' : '2');
		if (selected) {
			d.poly.bringToFront();
		}
	}
}
