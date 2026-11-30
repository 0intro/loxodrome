/* Miroir français de ../en/filter.ts. Du / Au suivent la convention SIA
 * (DU:/AU:); les codes VFR / IFR / IV, F/G, ASFC et la ligne Q restent
 * invariants. */

import type { Messages } from '../en';
import { plural } from './plural';

export const filter = {
	checklistsHidden: (n: number) =>
		`${n} NOTAM ${plural(n, 'récapitulatif masqué', 'récapitulatifs masqués')} (Filtres, Afficher les récapitulatifs).`,
	checklistsLegend: 'Récapitulatifs',
	checklistsNote:
		'Les NOTAM récapitulatifs listent les NOTAM en vigueur, un par série. Le panneau d’une FIR affiche les siens quels que soient les filtres.',
	chipClearAria: (name: string) => `Effacer le filtre\u202f: ${name}`,
	chipEditTip: 'Régler ce filtre',
	flightRulesLegend: 'Règles de vol',
	flightRulesNote:
		'Le VFR masque les NOTAM uniquement IFR, l’IFR masque les NOTAM uniquement VFR. S’appuie sur le qualificatif trafic de la ligne Q. Les NOTAM concernant les deux régimes (IV) et les NOTAM non classés restent toujours affichés.',
	hiddenByFilters: (n: number) =>
		`${n} NOTAM ${plural(n, 'masqué', 'masqués')} par les filtres.`,
	modeAll: 'Toutes',
	modeRoute: 'Route',
	modeRouteTip: 'Suivre les règles de vol de votre route. Choisir Toutes, VFR ou IFR les fixe.',
	noneInPeriod: (n: number) => `Aucun NOTAM dans la période. ${n} hors période.`,
	obstaclesAll: 'Tous',
	obstaclesChipNone: 'Sans obstacles',
	obstaclesExcept: (list: string) => `sauf à ${list}`,
	obstaclesLegend: 'Obstacles',
	obstaclesNone: 'Aucun',
	obstaclesNote: (ft: number) =>
		`NOTAM d’obstacles. ≥\u202f${ft}\u202fft garde ceux de ${ft} ft et plus au-dessus du sol, comme la carte au 1:500 000 les représente, et ceux dont la hauteur n’est pas indiquée. Un aérodrome récupéré depuis son panneau garde tous les siens.`,
	obstaclesNoteRoutes: (ft: number) =>
		`NOTAM d’obstacles. ≥\u202f${ft}\u202fft garde ceux de ${ft} ft et plus au-dessus du sol, comme la carte au 1:500 000 les représente, et ceux dont la hauteur n’est pas indiquée. Les aérodromes de vos routes, et celui récupéré depuis son panneau, gardent tous les leurs.`,
	obstaclesTall: (ft: number) => `≥\u202f${ft}\u202fft`,
	open: 'Filtres',
	outsideFetch: (n: number) => `${n} NOTAM hors de la région interrogée.`,
	outsidePeriod: (n: number) => `Hors période (${n})`,
	outsidePeriodNote:
		'Conservés dans la liste et consultables. La carte ne trace que la période.',
	routeChipTip:
		'Uniquement les NOTAM situés dans le couloir NOTAM de vos routes. Se règle ici ou dans l’onglet Route.',
	routeOnlyTip:
		'Ne garder que les NOTAM situés dans le couloir NOTAM d’une route, dont la largeur se règle dans l’onglet Route\u202f: zones, positions et rayons sont confrontés à la trajectoire, les NOTAM valables pour toute une FIR gardés pour les FIR traversées. L’onglet Route porte la même option.',
	scopeNote:
		'Ces filtres ne concernent que le briefing NOTAM. La période et les niveaux, dans la barre d’outils, valent pour toute la carte.',
	setByRoute: 'Définies par votre route',
	showAll: 'Tout afficher',
	showAllTip:
		'Lève tous les filtres qui masquent des NOTAM dans la liste et sur la carte, bande de niveaux comprise. La période et les récapitulatifs restent inchangés.',
	showChecklists: 'Afficher les récapitulatifs',
	showOutside: (n: number) => plural(n, 'L’afficher', 'Les afficher'),
	showing: (p: { shown: number; total: number }) =>
		`${p.shown} NOTAM ${plural(p.shown, 'affiché', 'affichés')} sur ${p.total}.`,
} satisfies Messages['filter'];
