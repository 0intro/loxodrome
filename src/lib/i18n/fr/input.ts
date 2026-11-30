/* Miroir français de ../en/input.ts. "NOTAM" est invariable au pluriel;
 * SOFIA-Briefing et autorouter sont des noms de produits, invariants. */

import type { Messages } from '../en';
import { plural } from './plural';

export const input = {
	backToList: 'Retour à la liste des NOTAM',
	autorouterLink: 'autorouter ↗',
	autorouterLinkTip: 'Ouvrir autorouter.aero dans un nouvel onglet',
	clear: 'Effacer',
	covEmpty: 'Aucun aérodrome ni FIR en vue. Déplacez la carte vers une région qui en compte.',
	covFirOnly:
		'Couverture limitée aux FIR\u202f: pas de CTR, SUA ni polygones de classe pour cette région.',
	covInView: (p: { a: number; f: number }) =>
		`${p.a} ${plural(p.a, 'aérodrome', 'aérodromes')} + ${p.f} FIR en vue.`,
	covLoading: 'Chargement des données…',
	covOverCap: (max: number) =>
		`Seuls les ${max} aérodromes les plus proches seront interrogés (chacun peut renvoyer plusieurs NOTAM, et les FIR sont toujours incluses).`,
	covSkipped: (n: number) =>
		`${n} ${plural(n, 'aérodrome ignoré', 'aérodromes ignorés')} (sans indicateur OACI).`,
	covViewportTooLarge: (max: number) =>
		`Vue trop étendue. Zoomez à ${max}° ou moins de côté.`,
	displayOnMap: 'Afficher sur la carte',
	fetchTipReady: 'Récupérer les NOTAM des aérodromes et FIR actuellement en vue',
	fetched: (p: { n: number; time: string }) =>
		`${p.n} NOTAM ${plural(p.n, 'récupéré', 'récupérés')} à ${p.time}.`,
	fetching: 'Récupération…',
	launchFetch: 'Récupérer cette vue',
	launchFetchDesc: 'Demander à autorouter les NOTAM des aérodromes et FIR en vue.',
	launchPaste: 'Coller ou ouvrir un fichier',
	launchRoute: 'NOTAM de la route',
	launchRouteDesc:
		'Tracez une route dans l’onglet Route et récupérez les NOTAM situés dans son couloir NOTAM.',
	load: 'Charger des NOTAM',
	openFile: 'Ouvrir un fichier…',
	pasteCutKeyboard: (p: { max: string }) =>
		`Ce bulletin s’arrête à ${p.max} caractères, le maximum que colle la suggestion du presse-papiers du clavier, et il reste hors de la carte. Appui long dans la zone, Tout sélectionner, puis Coller.`,
	pasteCutTail: (p: { id: string }) =>
		`Ce bulletin s’arrête dans son dernier NOTAM, ${p.id}, avant son texte, et il reste hors de la carte. Copiez le bulletin en entier et collez-le à nouveau.`,
	pastePlaceholder: 'Collez des NOTAM ici, directement depuis SOFIA-Briefing ou autorouter.',
	plotted: (n: number) => `${n} NOTAM ${plural(n, 'affiché', 'affichés')}.`,
	sofiaLink: 'SOFIA-Briefing ↗',
	sofiaLinkTip:
		'Ouvrir SOFIA-Briefing (SIA) dans un nouvel onglet. Copiez-y un briefing, puis collez-le dans la zone ci-dessous.',
} satisfies Messages['input'];
