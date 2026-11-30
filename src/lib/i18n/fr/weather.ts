/* Miroir français de ../en/weather.ts. Les codes météorologiques (VRB, FEW,
 * SCT, BKN, OVC, catégories VFR/IFR, ISA) et les noms de modèles et de
 * produits (AROME, ICON, GFS, UKMO, Open-Meteo, Météo-France, TEMSI, WINTEM,
 * SOFIA) restent invariants; le cycle d’un modèle est le "réseau"
 * (vocabulaire Météo-France). */

import type { Messages } from '../en';
import type { WeatherGroup } from '$lib/weather/metar';
import { WIND_MODELS, type WindModelId } from '$lib/weather/openMeteo';
import { plural } from './plural';

/* Libellé canonique du registre des modèles (le motif de ../en/weather.ts):
 * des noms de produits invariants, lus dans le registre pour ne jamais en
 * diverger; seul le choix automatique d'Open-Meteo ('Best match') se
 * traduit. */
const windModelLabel = (id: WindModelId): string =>
	WIND_MODELS.find((m) => m.id === id)?.label ?? id;

export const weather = {
	advisoriesBy:
		'Avis du NOAA Aviation Weather Center, monde entier. Cliquer sur une ligne ouvre son panneau de détail et cadre la zone sur la carte.',
	advisoriesWorldwide: (n: number) => `${n} avis dans le monde`,
	altitudesNote:
		'Les altitudes sont AMSL, interpolées entre les niveaux de pression. Les barbules s’estompent là où le niveau passe sous le relief (le vent à 10 m s’affiche alors) ou au-dessus du plafond de la prévision (le vent du niveau le plus haut s’affiche).',
	anchorAria: 'Heure suivie par la carte',
	animateAria: 'Animer l’heure de prévision',
	autoModel: 'Auto',
	barb: {
		calm: 'Calme',
		degTrue: (ddd: string) => `${ddd}° vrai`,
		fadedNote: 'vent à 10 m (niveau sous le relief)',
		aboveTopNote: 'au-dessus du plafond de la prévision, vent du niveau le plus haut affiché',
	},
	barbLegendAria: 'Légende des barbules',
	catalogFetched: (age: string) => `Catalogue récupéré ${age}, les liens expirent avec lui.`,
	catalogProductFailed: (p: { product: string; cause: string }) =>
		`${p.product} indisponible. ${p.cause}`,
	chartLabel: (p: { chart: string; deadline: string }) => `${p.chart}, validité ${p.deadline}`,
	chartZoneAria: 'Zone de la carte',
	custom: 'Personnalisé',
	dateTimeLegend: 'Date et heure (UTC)',
	departure: 'Départ',
	downloadPdfTip: 'Télécharger le PDF depuis aviation.meteo.fr',
	feet: 'Pieds',
	fetchFailed: 'Échec de récupération\u202f:',
	/* Les cartes des fronts du Deutscher Wetterdienst ($lib/weather/frontCharts) :
	 * la section de l'onglet Météo et les feuilles de l'annexe imprimée. */
	fronts: {
		analysis: (when: string) => `Analyse ${when}`,
		analysesUnavailable: (cause: string) => `Analyses du DWD indisponibles. ${cause}`,
		beyond: (last: string, dated: boolean) =>
			`Aucune carte du DWD n’atteint encore la période du vol. Les prévisions du DWD vont jusqu’${dated ? 'au' : 'à'} ${last}.`,
		cause: {
			busy: 'Le service est saturé pour le moment.',
			dwd: 'Le Deutscher Wetterdienst a renvoyé une erreur.',
			empty: 'Le Deutscher Wetterdienst ne liste aucune carte.',
			malformed: 'La réponse est illisible.',
			notDeployed: 'Le proxy ne transmet pas encore les cartes du DWD.',
			notImage: 'La réponse n’était pas une carte.',
			proxy: 'Le proxy a renvoyé une erreur.',
			timeout: 'Le délai de la requête a été dépassé.',
			undated: 'Sa validité n’a pas pu être établie.',
			unreachable: 'Le service n’a pas pu être joint.',
			upstream: 'Le Deutscher Wetterdienst n’a pas répondu.',
		},
		creditPre: 'Cartes du',
		dwdName: 'Deutscher Wetterdienst (DWD)',
		failed: (p: { chart: string; cause: string }) => `${p.chart} non récupérée. ${p.cause}`,
		forecast: (p: { when: string; leadH: number }) => `Prévision ${p.when} (+${p.leadH} h)`,
		forecastsUnavailable: (cause: string) => `Prévisions du DWD indisponibles. ${cause}`,
		legend: 'Cartes des fronts (DWD)',
		listed: (age: string) => `Cartes listées ${age}.`,
		loading: 'Chargement des cartes du DWD.',
		meteoFrancePre: 'La carte des fronts de Météo-France\u202f:',
		meteoFranceSource: '(source\u202f: Météo-France)',
		none: 'Aucune carte du DWD listée.',
		noneNear: (valid: string | null) =>
			valid
				? `Aucune carte du DWD n’est valable à moins de 6 h de la période du vol. La plus proche est valable ${valid}.`
				: 'Aucune carte du DWD n’est valable à moins de 6 h de la période du vol.',
		notesTitle: 'Cartes des fronts (DWD)',
		openTip: 'Ouvrir la carte sur le site du Deutscher Wetterdienst',
		produced: (when: string) => `Élaborée ${when}`,
		progress: 'Téléchargement des cartes des fronts du DWD',
		sheetAnalysis: 'Carte des fronts, analyse',
		sheetCredit:
			'Source Deutscher Wetterdienst (DWD), opendata.dwd.de et www.dwd.de, licence CC BY 4.0.',
		sheetForecast: 'Carte des fronts, prévision',
		situationOld: (valid: string) => `La dernière analyse du DWD est valable ${valid}.`,
		undated: (n: number) =>
			`${n} ${plural(n, 'carte prévue', 'cartes prévues')} du DWD sans validité établie, ${plural(n, 'écartée', 'écartées')}.`,
	},
	hazards: {
		ICE: 'Givrage',
		MTW: 'Ondes orographiques',
		OTHER: 'Autre',
		TC: 'Cyclone tropical',
		TS: 'Orages',
		TURB: 'Turbulence',
		VA: 'Cendres volcaniques',
	},
	isobars: 'Isobares de la pression au niveau de la mer (4 hPa)',
	isobarsTip:
		'Isobares de la pression au niveau de la mer toutes les 4 hPa, tracées sous les barbules. Activer l’option ajoute le champ de pression à la récupération.',
	isothermAtLevel: 'Isotherme au niveau choisi',
	isothermTempAria: 'Température de l’isotherme (degrés Celsius)',
	level: 'Niveau',
	liveWeatherDisabled:
		'La météo en direct est désactivée dans l’onglet Réglages, aucune donnée de vent n’est donc récupérée.',
	liveWeatherOff: 'Météo en direct désactivée.',
	loadingAdvisories: 'Chargement des avis.',
	loadingCatalog: 'Chargement du catalogue de cartes.',
	loadingStations: 'Chargement des stations.',
	loadingWx: 'Chargement de la météo.',
	metar: {
		agoHM: (h: number, mm: string) => `il y a ${h} h ${mm}`,
		agoMin: (min: number) => `il y a ${min} min`,
		calm: 'calme',
		gustingKt: (kt: number) => `rafales ${kt} kt`,
		orMore: (text: string) => `${text} ou plus`,
	},
	metarStationsLegend: 'Stations METAR',
	model: 'Modèle',
	modelLine: (p: { model: string; days: number }) =>
		`${p.model}, prévisions jusqu’à ${p.days} ${plural(p.days, 'jour', 'jours')}`,
	modelRun: (run: string) => `réseau ${run}`,
	modelRuns: (runs: string) => `réseaux ${runs}`,
	modelViaOpenMeteo: 'via Open-Meteo',
	nearestMetar: (p: { id: string; dist: string }) =>
		`METAR le plus proche, ${p.id}, à ${p.dist}`,
	nearestUnavailable: 'Recherche de la station la plus proche indisponible.',
	noAdvisories: 'Aucun avis actif dans la fenêtre du filtre.',
	noCharts: 'Aucune carte publiée pour cette zone.',
	noStation50: 'Aucune station METAR à moins de 50 NM.',
	noStationAt: (id: string) => `Aucune station METAR à ${id}.`,
	now: 'Maintenant',
	nwpCredit: {
		pre: 'Données de prévision de ',
		and: ' et de l’',
		or: ', ou d’',
		post: 'quand le service de prévision ne peut pas répondre.',
	},
	openMeteoCredit: 'Données météo fournies par Open-Meteo.com',
	pauseAnimation: 'Suspendre l’animation',
	playAnimation: 'Lancer l’animation',
	printBrief: 'Imprimer le briefing météo',
	printBriefEmpty: 'Rien à imprimer pour le vol prévu.',
	printBriefTip:
		'Imprimer la partie météo du dossier de vol\u202f: METAR / TAF, puis les cartes des fronts du DWD et les cartes TEMSI et WINTEM pertinentes pour le vol prévu (nécessite la météo en direct et une route)',
	radar: {
		caution:
			'Les images radar ne sont jamais actuelles\u202f: la plus récente a déjà plusieurs minutes à l’affichage, et la boucle remonte plus loin encore. Elles montrent où étaient les précipitations, pas où elles sont. Servez-vous-en pour éviter une zone, jamais pour vous y frayer un chemin, ni à la place du briefing.',
		caveat: {
			DBZH: 'Réflectivité observée par le composite EUMETNET OPERA de plus de 160 radars au sol européens, rafraîchi toutes les 5 min et en général vieux de 5 à 10 min à l’affichage, les mesures qu’il contient l’étant davantage. Pour la préparation du vol et la planification à longue échéance seulement\u202f: ne jamais s’en servir pour se frayer un chemin dans les précipitations ou à proximité, ni à la place du briefing réglementaire. Les alertes ne le lisent jamais.',
			RATE: 'Intensité de pluie instantanée du composite EUMETNET OPERA, convertie de la réflectivité par la relation de Marshall-Palmer (une incertitude d’un facteur deux), rafraîchie toutes les 15 min et en général vieille de 12 à 27 min à l’affichage, sur une grille de 2 km. Pour la préparation du vol et la planification à longue échéance seulement\u202f: ne jamais s’en servir pour se frayer un chemin dans les précipitations ou à proximité, ni à la place du briefing réglementaire. Les alertes ne le lisent jamais.',
		},
		coverageLimits: 'Afficher les limites de couverture',
		credit: {
			DBZH: 'Composite radar EUMETNET OPERA (CC BY 4.0), produit par Météo-France.',
			RATE: 'Composite radar EUMETNET OPERA (CC BY 4.0), produit par GeoSphere Austria.',
		},
		expired: (p: { time: string; min: number }) =>
			`Radar périmé\u202f: dernière image ${p.time}, plus de ${p.min} min, échos retirés.`,
		frameAge: (p: { time: string; age: string }) => `${p.time}, ${p.age}`,
		framesHeld: (p: { loaded: number; wanted: number }) => `${p.loaded} images sur ${p.wanted} chargées`,
		hidden: 'La couche radar est masquée.',
		hideStrip: 'Masquer les commandes du radar',
		legend: 'Radar de précipitations',
		loading: 'Chargement des images radar.',
		frameLoading: 'chargement',
		tierTitle: {
			fresh: 'Image récente',
			aging: 'Image vieillissante',
			stale: 'Image ancienne',
			expired: 'Image périmée',
		},
		loopAria: 'Durée de l’animation radar',
		loopCapped: (n: number) => `Animation limitée à ${n} images à ce zoom.`,
		loopLabel: 'Animation',
		loopLabels: { 30: '30 min', 60: '1 h', 120: '2 h' },
		newestFrame: (p: { time: string; published: string; age: string }) =>
			`Dernière image ${p.time}, publiée ${p.published}, ${p.age}`,
		newestFrameNoPub: (p: { time: string; age: string }) => `Dernière image ${p.time}, ${p.age}`,
		noCoverage: 'Pas de couverture radar',
		noFrames: (hours: number) => `Radar indisponible\u202f: aucune image au cours des ${hours} dernières heures.`,
		now: 'maintenant',
		opacity: 'Opacité',
		outside: 'La carte est hors du composite européen.',
		productAria: 'Produit radar',
		productLabel: 'Produit',
		productLabels: { DBZH: 'dBZ', RATE: 'mm/h' },
		publishedAt: (time: string) => `publiée ${time}`,
		radar: 'Radar',
		relAge: (min: number) => `-${min} min`,
		scaleUnits: {
			DBZH: 'Réflectivité en dBZ, avec l’intensité de pluie selon Marshall-Palmer en mm/h.',
			RATE: 'Intensité de pluie en mm/h, avec la réflectivité selon Marshall-Palmer en dBZ.',
		},
		scrubAria: 'Image radar',
		showRadar: 'Afficher le radar de précipitations sur la carte',
		showStrip: 'Afficher les commandes du radar',
		stepBack: 'Image précédente',
		stepForward: 'Image suivante',
		unavailable: 'indisponible',
		words: { light: 'faible', moderate: 'modérée', heavy: 'forte', extreme: 'extrême' },
	},
	rangeStart: 'Début',
	refresh: 'Actualiser',
	refreshWxTip: 'Actualiser le METAR et le TAF maintenant',
	refreshedAgo: (age: string) => `actualisation ${age}`,
	searchingNearest: 'Recherche de la station la plus proche.',
	showSigmets: 'Afficher les zones SIGMET sur la carte',
	showStations: 'Afficher les stations METAR sur la carte',
	showWindBarbs: 'Afficher les barbules de vent sur la carte',
	showing: (time: string) => `Heure affichée\u202f: ${time}.`,
	sigmet: {
		above: (level: string) => `au-dessus du ${level}`,
		below: (level: string) => `sous le ${level}`,
	},
	sigmetUntil: (hhmm: string) => `jusqu’à ${hhmm} UTC`,
	sigmetsNotRefreshed: {
		intl: 'SIGMET internationaux non actualisés\u202f:',
		us: 'SIGMET des États-Unis non actualisés\u202f:',
		both: 'SIGMET non actualisés\u202f:',
	},
	sigmetsOutage: {
		all: {
			since: (p: { time: string; dated: boolean }) => `SIGMET non actualisés depuis ${p.dated ? 'le ' : ''}${p.time}`,
			unavailable: 'SIGMET indisponibles',
		},
		intl: {
			since: (p: { time: string; dated: boolean }) =>
				`SIGMET internationaux non actualisés depuis ${p.dated ? 'le ' : ''}${p.time}`,
			unavailable: 'SIGMET internationaux indisponibles',
		},
		us: {
			since: (p: { time: string; dated: boolean }) =>
				`SIGMET des États-Unis non actualisés depuis ${p.dated ? 'le ' : ''}${p.time}`,
			unavailable: 'SIGMET des États-Unis indisponibles',
		},
	},
	sigmetsRefreshed: 'SIGMET actualisés',
	sofiaCreditAnd: 'et',
	sofiaCreditPre: 'Cartes de Météo-France via',
	station: {
		noCategory: 'Sans catégorie',
		visibility: (v: string) => `Visibilité ${v}`,
		wind: (v: string) => `Vent ${v}`,
	},
	stationCount: (n: number) => `${n} ${plural(n, 'station', 'stations')}`,
	stationsHidden: 'Stations masquées.',
	stationsNote:
		'Les points de station portent le vent OBSERVÉ en barbules plus petites, sous les grandes barbules de prévision. Cliquer sur une station ouvre son propre panneau, avec le METAR et le TAF décodés.',
	surface10m: 'Surface (10 m)',
	tafValid: (span: string) => `TAF, validité ${span}`,
	title: 'Météo',
	updating: 'Mise à jour.',
	valid: 'Validité',
	validBeyondReach: (reach: string) => `Prévision jusqu’à ${reach}, rien n’est tracé au-delà.`,
	validClamped: (briefed: string) =>
		`La prévision ne va pas jusqu’à ${briefed}, sa dernière heure est donc affichée.`,
	validDateAria: 'Date de validité (UTC)',
	validFromCustom: 'Elle suit votre période, son début.',
	validFromFlight: 'Elle suit votre période, le départ de votre vol.',
	validFromFlightDay: 'Elle suit votre période, le jour de votre vol.',
	validFromNow: 'Elle suit votre période, l’heure courante.',
	validPinned: 'Heure réglée manuellement, elle ne suit plus votre période.',
	validTimeAria: 'Heure de validité (UTC)',
	windModels: {
		arome_france: windModelLabel('arome_france'),
		auto_chain: windModelLabel('auto_chain'),
		arpege_europe: windModelLabel('arpege_europe'),
		best_match: 'Meilleur modèle (Open-Meteo)',
		ecmwf_ifs025: windModelLabel('ecmwf_ifs025'),
		gfs_seamless: windModelLabel('gfs_seamless'),
		icon_seamless: windModelLabel('icon_seamless'),
		meteofrance_seamless: windModelLabel('meteofrance_seamless'),
		ukmo_seamless: windModelLabel('ukmo_seamless'),
	},
	windsAloftLegend: 'Vents en altitude',
	wx: (g: WeatherGroup): string => {
		if (!g.descriptor && g.phenomena.length === 0) {
			return g.raw;
		}
		// +FC est le code OMM de la tornade / trombe marine (contact avec la
		// surface); FC seul reste le nuage en entonnoir (en altitude).
		if (g.intensity === '+' && !g.descriptor && g.phenomena.length === 1 && g.phenomena[0] === 'FC') {
			return 'tornade ou trombe marine';
		}
		const PH: Record<string, string> = {
			DZ: 'bruine', RA: 'pluie', SN: 'neige', SG: 'neige en grains', IC: 'cristaux de glace',
			PL: 'granules de glace', GR: 'grêle', GS: 'grésil', UP: 'précipitation inconnue',
			BR: 'brume', FG: 'brouillard', FU: 'fumée', VA: 'cendres volcaniques', DU: 'poussières généralisées',
			SA: 'sable', HZ: 'brume sèche', PY: 'embruns', PO: 'tourbillons de poussière', SQ: 'grains',
			FC: 'nuage en entonnoir', SS: 'tempête de sable', DS: 'tempête de poussière',
		};
		const CHASSE: Record<string, string> = {
			SN: 'chasse-neige',
			SA: 'chasse-sable',
			DU: 'chasse-poussière',
		};
		const phenom = g.phenomena.map((p) => PH[p] ?? p).join(' et ');
		// Adjectifs postposés et épicènes ("pluie faible", "grésil intense"):
		// "forte" antéposée fausserait l'accord des phénomènes masculins.
		const withInt = (s: string): string =>
			g.intensity === '-' ? `${s} faible` : g.intensity === '+' ? `${s} intense` : s;
		let phrase: string;
		switch (g.descriptor) {
			case 'TS':
				phrase = phenom ? `orage avec ${withInt(phenom)}` : withInt('orage');
				break;
			case 'SH':
				phrase = phenom ? `${withInt('averse')} de ${phenom}` : withInt('averses');
				break;
			case 'FZ':
				phrase =
					g.phenomena.length === 1 && g.phenomena[0] === 'FG'
						? 'brouillard givrant'
						: `${withInt(phenom)} se congelant`;
				break;
			case 'MI':
				phrase = `${phenom} mince`;
				break;
			case 'PR':
				phrase = `${phenom} partiel`;
				break;
			case 'BC':
				phrase = `bancs de ${phenom}`;
				break;
			case 'DR':
				phrase =
					g.phenomena.length === 1 && g.phenomena[0] in CHASSE
						? `${CHASSE[g.phenomena[0]]} basse`
						: `${phenom} basse`;
				break;
			case 'BL':
				phrase =
					g.phenomena.length === 1 && g.phenomena[0] in CHASSE
						? `${CHASSE[g.phenomena[0]]} élevée`
						: `${phenom} élevée`;
				break;
			default:
				phrase = withInt(phenom);
		}
		return g.intensity === 'VC' ? `${phrase} à proximité` : phrase;
	},
	wxUnavailable: 'Météo indisponible (voir le bouton Actualiser).',
	zone: 'Zone',
	zoomInStations: 'Zoomez pour charger les stations (la vue couvre trop de tuiles de récupération).',
} satisfies Messages['weather'];
