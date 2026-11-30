/* Miroir français de ../en/errors.ts. Les diagnostics de transport (HTTP,
 * err.message amont) ne passent jamais ici (docs/i18n.md règle 10). */

import type { Messages } from '../en';

export const errors = {
	autorouterRateLimit: 'Trop de requêtes NOTAM pour le moment. Patientez quelques secondes et réessayez.',
	briefingEmpty: 'La réponse ne contenait aucun NOTAM, le briefing chargé est conservé.',
	corridorEmpty: 'Aucun aérodrome ni FIR dans le couloir NOTAM. Élargissez-le ou prolongez la route.',
	datasetLoading: (p: { file: string; bbox: string }) =>
		`${p.file} non chargé. Attendez la fin du chargement des données avant une récupération. (vue ${p.bbox})`,
	filterFloorAboveCeiling: 'Le plancher ne doit pas dépasser le plafond.',
	filterFloorCeilingNumbers: 'Le plancher et le plafond doivent être des nombres.',
	filterFloorNegative: 'Le plancher ne doit pas être inférieur à 0 ft.',
	filterFromAfterTo: 'La date de début ne doit pas dépasser la date de fin.',
	filterInvalidDateTime: 'Date ou heure invalide.',
	filterPickBothDates: 'Choisissez une date de début et une date de fin.',
	filterPickFromDate: 'Choisissez une date de début.',
	filterPickToDate: 'Choisissez une date de fin.',
	firRingsMissing:
		'Les limites des FIR ne sont pas chargées, et le briefing omettrait les NOTAM publiés sous certaines des FIR qu’il atteint. Patientez un instant et réessayez.',
	mapNotReady: 'La carte n’est pas encore prête. Patientez un instant et réessayez.',
	needAerodrome:
		'Saisissez au moins un code OACI d’aérodrome, par exemple LFPL LFPK LFFZ LFQB.',
	needTwoWaypoints: 'Ajoutez au moins deux points de cheminement pour récupérer les NOTAM d’une route.',
	openMeteoRateLimit: (min: number) =>
		`Limite de débit Open-Meteo atteinte, nouvel essai dans ${min} min.`,
	forecastServiceRateLimit: (min: number) =>
		`Limite de débit du service de prévision atteinte, nouvel essai dans ${min} min.`,
	proxyBusy: (sec: number) => `Service saturé pour le moment, réessayez dans ${sec} s.`,
	proxyNotConfigured: 'Configurez d’abord l’URL du proxy.',
	sofiaCause: {
		busy: 'Le service est saturé pour le moment.',
		cancelled: 'Arrêt avant la récupération de cette route.',
		expired: 'Météo-France n’a pas fourni la carte.',
		malformed: 'SOFIA-Briefing a renvoyé une réponse que cette version ne sait pas lire.',
		noAerodrome:
			'SOFIA-Briefing ne traite qu’une route entre aérodromes. Celle-ci n’en comporte aucun.',
		notDeployed: 'Le proxy ne dessert pas encore les briefings SOFIA.',
		proxy: 'Le proxy a renvoyé une erreur.',
		refused: 'SOFIA-Briefing a rejeté la requête.',
		timeout: 'Le délai de la requête a été dépassé.',
		unreachable: 'Le proxy n’a pas pu être joint.',
		upstream: 'SOFIA-Briefing n’a pas répondu.',
	},
	sofiaPeriodPast: 'SOFIA-Briefing ne traite que la période à venir, et celle-ci est déjà passée.',
	viewportEmpty: (p: { bbox: string; airports: number; airspaces: number }) =>
		`Aucun aérodrome ni FIR dans cette vue. Déplacez la carte vers une région avec des aérodromes. (vue ${p.bbox}, avec ${p.airports} aérodromes / ${p.airspaces} espaces chargés)`,
	viewportTooLarge: (p: { hDeg: string; wDeg: string; maxDeg: number }) =>
		`Vue trop étendue (${p.hDeg}° × ${p.wDeg}°). Maximum ${p.maxDeg}° de côté. Zoomez sur une région.`,
} satisfies Messages['errors'];
