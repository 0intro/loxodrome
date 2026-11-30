/* Filters popover + active-filter chips: the NOTAM-only data filters (flight
 * rules, the route corridor), opened from the funnel in the NOTAMs tab head,
 * and the list's empty states. The period and the level band
 * govern the whole map and live in ./conditions. The validation error thunks
 * live in ./errors; the NOTAM search placeholder lives with the list in
 * ./notam. */

import { plural } from './plural';

export const filter = {
	checklistsHidden: (n: number) =>
		`${n} checklist ${plural(n, 'NOTAM', 'NOTAMs')} hidden (Filters, Show checklists).`,
	checklistsLegend: 'Checklists',
	checklistsNote:
		'Checklist NOTAMs list the NOTAMs in force, one per series. A FIR’s panel lists its own whatever the filters say.',
	chipClearAria: (name: string) => `Clear filter: ${name}`,
	chipEditTip: 'Adjust this filter',
	flightRulesLegend: 'Flight rules',
	flightRulesNote:
		'VFR hides IFR-only NOTAMs, IFR hides VFR-only. Keys on the Q-line traffic qualifier. NOTAMs relevant to both (IV) and unclassified NOTAMs always show.',
	hiddenByFilters: (n: number) =>
		`${n} ${plural(n, 'NOTAM', 'NOTAMs')} hidden by filters.`,
	modeAll: 'All',
	modeRoute: 'Route',
	modeRouteTip: 'Follow the flight rules of your route. Picking All, VFR or IFR pins them.',
	noneInPeriod: (n: number) => `No NOTAMs in the period. ${n} outside it.`,
	obstaclesAll: 'All',
	obstaclesChipNone: 'No obstacles',
	obstaclesExcept: (list: string) => `except at ${list}`,
	obstaclesLegend: 'Obstacles',
	obstaclesNone: 'None',
	obstaclesNote: (ft: number) =>
		`Obstacle NOTAMs. ≥\u202f${ft}\u202fft keeps those ${ft} ft above the ground and taller, as the 1:500 000 chart shows them, and those that state no height. An aerodrome fetched from its panel keeps all of its own.`,
	obstaclesNoteRoutes: (ft: number) =>
		`Obstacle NOTAMs. ≥\u202f${ft}\u202fft keeps those ${ft} ft above the ground and taller, as the 1:500 000 chart shows them, and those that state no height. The aerodromes of your routes, and one fetched from its panel, keep all of their own.`,
	obstaclesTall: (ft: number) => `≥\u202f${ft}\u202fft`,
	open: 'Filters',
	outsideFetch: (n: number) =>
		`${n} ${plural(n, 'NOTAM', 'NOTAMs')} outside the region that was fetched.`,
	outsidePeriod: (n: number) => `Outside the period (${n})`,
	outsidePeriodNote:
		'Kept in the list and readable. The map draws the period only.',
	routeChipTip:
		'Only the NOTAMs within your routes’ NOTAM corridor. Set here or in the Route tab.',
	routeOnlyTip:
		'Keep only the NOTAMs within any route’s NOTAM corridor, its width set in the Route tab: areas, positions and radii are tested against the track, FIR-wide NOTAMs kept for the FIRs crossed. The Route tab carries the same switch.',
	scopeNote:
		'These filters apply to the NOTAM briefing only. The period and levels, in the toolbar, apply to the whole map.',
	setByRoute: 'Set by your route',
	showAll: 'Show all',
	showAllTip:
		'Clears every filter hiding NOTAMs from the list and the map, the level band included. The period and the checklists stay as they are.',
	showChecklists: 'Show checklists',
	showOutside: (n: number) => plural(n, 'Show it', 'Show them'),
	showing: (p: { shown: number; total: number }) =>
		`Showing ${p.shown} of ${p.total} NOTAMs.`,
};
