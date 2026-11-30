/* featureHover.svelte.ts: the row / column interactions that point at the map,
 * shared by the point profile's columns (MapProfileModal,
 * detail/AltitudeProfile), the nav log's two tables (NavLogSheet's waypoint
 * idents, NavLogSchedule's crossing rows) and the lists whose rows come and
 * go under the pointer (the Airports tab, the search palette, the route
 * field's suggestions, a NOTAM id in a panel's list): pointing at one
 * flashes its feature on the map (the
 * rule the airspace lists and the map context menu follow,
 * map/selectionHighlight.ts), and clicking a column opens its panel. */

import type { Airspace } from '$lib/data/airspaces';
import { clearHover, hoverFeature, hoverFeatures, hoverMark, hoverPlace, type HoverKind } from '$lib/map/selectionHighlight';
import { enrouteLineId, type EnrouteFreqLine } from '$lib/route/airspaces';
import { t } from '$lib/state/i18n.svelte';
import type { Waypoint } from '$lib/state/route.svelte';
import { markDetailReturn, navigateToAirspace } from '$lib/state/ui.svelte';
import { surfaceSurvivesDetail } from '$lib/state/workspace.svelte';
import type { SurfaceId } from '$lib/surfaces';

/** What a hovered row points at: features of one kind, a NOTAM by its
 *  index, or a town, which is no map feature and shows as the place panel's
 *  ring. */
export type HoverTarget =
	| { kind: HoverKind; ids: readonly string[] }
	| { kind: 'notam'; index: number }
	| { kind: 'place'; at: { lat: number; lon: number } };

/** The hover machine every flavour shares, and the lists use whole, their
 *  rows mixing kinds. Call during component init (the
 *  $effect needs the component's own context). The hovered row is held as a
 *  KEY in state and resolved by an effect rather than highlighted straight
 *  through: the drawn set can move under a still pointer (the map marker
 *  dragged, a route or altitude edit and a landing terrain sample recomputing
 *  the schedule) and a chart keys its columns by index, so the column or row
 *  under the cursor can come to hold another feature with no leave event; the
 *  surface can also close mid-hover, and an element removed under the pointer
 *  fires no pointerleave at all. Either would strand the highlight on a feature
 *  nobody is pointing at. `resolve` reads the drawn set reactively and returns
 *  null for a key that is gone (or never had a feature: a free waypoint),
 *  which drops the hover. Letting go re-applies the panel's own selection
 *  whatever ended the hover, a microtask after the flush: Svelte runs every
 *  effect cleanup reading the state from before its flush, where a pick
 *  made in that same flush still reads as the selection it replaced. It
 *  lets go only while no row has hovered or cleared since, the pointer
 *  having perhaps moved on to another. A list feeds it from
 *  pointerenter and pointerleave: a finger makes its leave at the lift, where
 *  its compatibility mouseenter is never followed by a mouseleave, and the
 *  key it held would come back with the next change to the rows. A row that
 *  points while it holds the focus points on a focus it shows alone
 *  (`ui/focus.ts focusVisible`): a tap focuses its control after the
 *  finger's pointerleave. */
export function useHover(resolve: (key: string) => HoverTarget | null): {
	set: (key: string | null) => void;
} {
	let hoverKey = $state<string | null>(null);
	$effect(() => {
		const key = hoverKey;
		if (key === null) {
			return;
		}
		const target = resolve(key);
		if (!target) {
			hoverKey = null;
			return;
		}
		if (target.kind === 'place') {
			hoverPlace(target.at);
		} else if (target.kind === 'notam') {
			hoverFeature('notam', target.index);
		} else {
			hoverFeatures(target.kind, target.ids);
		}
		const mine = hoverMark();
		return () => {
			queueMicrotask(() => {
				if (hoverMark() === mine) {
					clearHover();
				}
			});
		};
	});
	return {
		set: (key: string | null): void => {
			hoverKey = key;
		},
	};
}

/** Hovering an airspace column / schedule row flashes that zone. `list` is the
 *  set the caller draws; only the keys are read, so a chart passes its
 *  airspaces and the schedule its crossing events (both carry Airspace.key). */
export function useAirspaceHover(list: () => readonly Pick<Airspace, 'key'>[]): {
	set: (key: string | null) => void;
} {
	return useHover((key) =>
		list().some((a) => a.key === key) ? { kind: 'airspace', ids: [key] } : null,
	);
}

/** Hovering a nav-log enroute frequency line flashes EVERY airspace that line
 *  covers: a line is one channel, and one channel commonly serves several of
 *  the sectors a leg crosses (SEINE - INFORMATION 134.300 over SIV SEINE 1 / 2
 *  / 3), so EnrouteFreqLine.keys names them all and flashing the first would
 *  point at the wrong sector two times in three.
 *
 *  The line is found on ITS leg, named by the waypoint the leg leaves (the
 *  legHover convention: waypoint ids are never reused), and by its identity on
 *  that leg (enrouteLineId). Its text is no identity: "SEINE - INFORMATION:
 *  134.300" prints on leg after leg over different sectors, and matching the
 *  text over every leg flashed the first row's sectors wherever the pointer
 *  was. `linesByFromId` maps a from-waypoint id to its leg's lines. */
export function useEnrouteFreqHover(
	linesByFromId: () => ReadonlyMap<string, readonly EnrouteFreqLine[]>,
): {
	set: (hit: { fromId: string; line: EnrouteFreqLine } | null) => void;
} {
	const hover = useHover((key) => {
		// Waypoint ids ("wp-N") carry no '|', so the first one ends the leg.
		const cut = key.indexOf('|');
		const id = key.slice(cut + 1);
		const line = linesByFromId()
			.get(key.slice(0, cut))
			?.find((l) => enrouteLineId(l) === id);
		return line ? { kind: 'airspace', ids: line.keys } : null;
	});
	return {
		set: (hit): void => {
			hover.set(hit ? `${hit.fromId}|${enrouteLineId(hit.line)}` : null);
		},
	};
}

/** Hovering a row that names one navaid (the nav log's VOR radial line). The
 *  pin rule in hoverFeature swaps to the waypoint's pin when the station IS
 *  that waypoint; an on-field VOR keeps its own symbol. `list` is the set of
 *  station ids the caller draws. */
export function useNavaidHover(list: () => readonly string[]): {
	set: (id: string | null) => void;
} {
	return useHover((id) => (list().includes(id) ? { kind: 'navaid', ids: [id] } : null));
}

/** Hovering a row that names one aerodrome (the place panel's list), by
 *  ident: the pin rule applies as for a navaid. `list` is the set of idents
 *  the caller draws. */
export function useAirportHover(list: () => readonly string[]): {
	set: (ident: string | null) => void;
} {
	return useHover((ident) => (list().includes(ident) ? { kind: 'airport', ids: [ident] } : null));
}

/** Hovering a waypoint row (a nav-log ident, a Route-tab row) flashes that
 *  waypoint's own PIN, not the aerodrome / navaid it is anchored to: the two
 *  are concentric and the pin is drawn far above, so a feature highlight there
 *  is invisible (see highlightWaypoint in map/routeLayer.ts). Free points get
 *  the same flash, having a pin like any other waypoint. `list` is the set the
 *  caller draws. */
export function useWaypointHover(list: () => readonly Waypoint[]): {
	set: (wp: Waypoint | null) => void;
} {
	const hover = useHover((id) =>
		list().some((w) => w.id === id) ? { kind: 'waypoint', ids: [id] } : null,
	);
	return {
		set: (wp: Waypoint | null): void => {
			hover.set(wp?.id ?? null);
		},
	};
}

/** A column profile's column click: open the airspace panel. Docked on a
 *  desktop, the chart, the map and the panel are all on screen at once,
 *  which is what docking is for. A chart the detail does not let stay (a
 *  page or full screen, and every placement on a phone, where the detail
 *  takes the pane) steps aside and leaves the panel its way back,
 *  `reopener` capturing the chart as it stands: the route and trace
 *  charts' leaveForDetail rule (docs/map-profile.md). */
export function airspaceNavigator(
	surface: SurfaceId,
	close: () => void,
	reopener: () => () => void,
): (key: string) => void {
	return (key: string): void => {
		const reopen = reopener();
		navigateToAirspace(key);
		if (surfaceSurvivesDetail(surface)) {
			return;
		}
		markDetailReturn({ label: () => t.detail.backToAltitudeProfile, reopen });
		close();
	};
}
