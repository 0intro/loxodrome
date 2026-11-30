/* Miroir français de ../en/route.ts. "NOTAM" est invariable au pluriel, tout
 * comme FIR; les abréviations OACI Doc 8400 (ETE, TAS, W/V, FL, QDR, QDM),
 * VFR / IFR, les unités (ft, NM, kt) et les noms de produits (Open-Meteo,
 * SOFIA-Briefing, autorouter, YAML) restent invariants. Vocabulaire: leg =
 * segment, waypoint = point (compact) / point de cheminement (prose). */

import type { Messages } from '../en';
import { andList, plural } from './plural';

/** « segment 3 », « segments 3 et 4 », « segments 2, 3 et 5 »: les segments
 *  sans prévision. */
function segmentsList(legs: readonly number[]): string {
	return `${plural(legs.length, 'segment', 'segments')} ${andList(legs)}`;
}

/* Le niveau vient de fmtLevel / levelLabel: "FL 065" au-dessus de l'altitude
 * de transition, "3500 ft" en dessous; la préposition s'accorde à la forme
 * ("au FL 065", "à 3500 ft"). */
const auNiveau = (level: string): string => (level.startsWith('FL') ? `au ${level}` : `à ${level}`);

export const route = {
	actionsMenu: 'Actions sur les routes',
	activeWord: 'ACTIVE',
	zsmOverfly: (height: string) => `survoler au-dessus de ${height}`,
	activityUnknownShort: 'activité inconnue',
	mayBeActiveShort: 'activable',
	crossesTimed: (lead: number, tail: number) =>
		`Chaque traversée est jugée à son heure prévue, de ${lead} min avant son entrée à ${tail} min après sa sortie.`,
	crossesDay: 'Chaque traversée est jugée sur la journée du vol. Indiquez une heure de départ pour juger chacune à son heure.',
	crossesNow: 'Chaque traversée est jugée à partir de maintenant, sur la durée du vol.',
	addFieldPlaceholder: 'Indicateurs ou coordonnées, p. ex. LFPL N48,8200/E2,62000 LFQB',
	addAlternate: 'Ajouter un dégagement',
	addAlternateTip: 'Une nouvelle route de dégagement au départ de la destination de cette navigation',
	addRoute: 'Ajouter une route',
	airspaceMargin: 'Marge',
	airspaceMarginFtAria: 'Marge verticale, ft',
	airspaceMarginNMAria: 'Marge latérale, NM',
	airspaceMarginTip:
		'Jusqu’à quelle distance d’une route, et au-dessus ou au-dessous de sa trajectoire prévue, un espace aérien ou une zone reste affiché\u202f: 2 NM et 200 ft par défaut, la marge de préparation de l’AIP Royaume-Uni ENR 1.4-1. Les 2 NM couvrent aussi l’écart entre un segment tracé droit et l’orthodromie que suit un GPS, sur des segments jusqu’à environ 200 NM. Avec les deux à 0, seul ce que la trajectoire traverse s’affiche.',
	airspacesOnRouteOnly: 'Afficher uniquement les espaces aériens de la route',
	airspacesOnRouteOnlyTip:
		'Afficher uniquement les espaces aériens, les zones SUP AIP et les zones de sensibilité majeure traversés par l’une des routes le long de sa trajectoire prévue, montée et descente comprises, ou qu’elle longe dans la marge ci-dessous, en masquant tous les autres et en ignorant leurs commutateurs de catégorie et de couche.',
	alternateOf: (p: { n: number; route: string }) => `Dégagement de la navigation ${p.n}, ${p.route}`,
	alternateOrphan: 'Route de dégagement, non rattachée à une navigation',
	/** The order view's word on an alternate row. */
	alternateOrphanTag: 'dégagement ignoré',
	alternateRoute: 'Route de dégagement',
	alternateRouteTip:
		'Marquer cette route comme dégagement (déroutement)\u202f: elle se place juste après la navigation qui arrive à son départ, et le bilan carburant la compte dans les réserves de cette navigation.',
	alternateTag: 'dégagement',
	/** Add alternate's one word, beside a plus, in the order view. */
	alternateWord: 'Dégagement',
	applyAll: 'Tout appliquer',
	bandActivatedBy: 'Activé par NOTAM',
	clearRoute: 'Vider la route active',
	clearRouteTip: 'Supprimer tous les points de la route active',
	clearWindAria: 'Effacer le forçage du vent',
	clearWindTip: 'Effacer le forçage (retour au vent prévu ou global)',
	closeRoute: 'Fermer la route',
	clouds: 'Nuages',
	cloudsNone: 'Aucun prévu',
	cloudsTip:
		'Afficher la nébulosité prévue en couches grises le long de la route (FEW à OVC)\u202f: la fraction nuageuse du modèle à ses niveaux de pression, celle d’AROME, d’AROME-OM et d’ARPEGE eux-mêmes, déduite de l’humidité relative pour IFS et pour tout modèle fourni par Open-Meteo',
	corridorTip:
		'Demi-largeur du couloir NOTAM des routes (NM de part et d’autre). La récupération des NOTAM de la route demande ce couloir à SOFIA comme à autorouter, et le briefing doit le couvrir, avec l’activité réelle du RTBA du jour là où il croise une zone du RTBA. L’option Afficher uniquement les NOTAM de la route garde les NOTAM qui s’y trouvent, le Dossier liste les SIGMET qui le touchent, et l’enregistrement du relief de ce plan le couvre.',
	couldNotFind: (list: string) => `Introuvable\u202f: ${list}`,
	coverageWithin: (p: { a: number; f: number; nm: number }) =>
		`${p.a} ${plural(p.a, 'aérodrome', 'aérodromes')} + ${p.f} FIR à moins de ${p.nm} NM de la route active.`,
	crossesForbidden: 'La route traverse un espace aérien interdit ou actif',
	crossesForbiddenShort: 'Pénétration interdite',
	crossesLabel: 'Traverse',
	crossingsCount: (n: number): string => (n === 1 ? '1 traversée' : `${n} traversées`),
	crossingsOpenAria: 'Ouvrir la liste des espaces traversés',
	cruise: 'Croisière',
	cruiseCustom: 'Personnalisé\u202f: vos propres valeurs',
	cruiseFromSheet: (plane: string) => `Fiche ${plane}`,
	cruiseLphAria: 'Consommation (L/h)',
	cruiseNoAircraft: 'Par défaut, aucun aéronef choisi',
	cruiseSettingAria: 'Régime de croisière',
	cruiseSettingLost: (name: string) => `${name} n’est pas dans la fiche de cet aéronef\u202f: son régime par défaut s’applique.`,
	cruiseSettingOption: (p: { name: string; kt: number; lph: string | null }) =>
		`${p.name}, ${p.kt} kt${p.lph !== null ? `, ${p.lph} L/h` : ''}`,
	cruiseSettingTip: 'Les régimes de croisière de l’aéronef tirés de son manuel de vol, chacun une vitesse et sa consommation. Remplissez les cases ci-dessous pour planifier les vôtres.',
	cruiseSheetDefault: 'Croisière de la fiche',
	cruiseSpeedAria: 'Vitesse de croisière (kt)',
	cruiseTip:
		'La vitesse et la consommation avec lesquelles ce plan de vol est calculé. En gris, celles du régime de l’aéronef (100 kt sans aéronef)\u202f: saisissez les vôtres, videz une case pour y revenir. Les régimes de l’aéronef se règlent dans l’onglet Aéronefs.',
	cruisingLevelAdvisory: 'Avis de niveau de croisière',
	ctxAirspaces: (n: number) => `Espaces aériens (${n})`,
	ctxClassG: 'Classe G (non cartographié)',
	ctxHidden: 'Espace aérien masqué ici par un filtre',
	ctxHiddenTip:
		'Un filtre masque l’espace aérien en ce point\u202f: le filtre d’espaces dans l’en-tête du profil, ou la bande de niveaux à côté de la période dans la barre d’outils.',
	ctxNoAirspace: 'Aucun espace aérien ici',
	ctxNotams: (n: number) => `NOTAM (${n})`,
	customPoint: 'Point personnalisé',
	datasetsLoading: 'Jeux de données en cours de chargement…',
	defaultAlt: 'Alt. par défaut',
	exportFpl: 'FPL, plan de vol Garmin',
	exportFplTip: 'Lu par ForeFlight, Garmin Pilot et les GPS Garmin de bord',
	exportGpx: 'GPX, route et points',
	exportGpxTip: 'Lu par la plupart des logiciels de navigation et de cartographie',
	exportKml: 'KML, Google Earth',
	exportKmlTip: 'La route trac\u00e9e dans l\u2019espace, pour Google Earth',
	exportPlan: 'Exporter tout le plan\u2026',
	exportPlanTip:
		'\u00c9crire toutes les navigations, encha\u00een\u00e9es en une seule route, dans un fichier pour une autre application',
	exportPlanTitle: 'Exporter le plan',
	exportPln: 'PLN, simulateur de vol',
	exportPlnTip: 'Lu par Flight Simulator et Prepar3D',
	exportRoute: 'Exporter la route\u2026',
	exportRouteTip: '\u00c9crire la route active dans un fichier pour une autre application',
	exportRouteTitle: 'Exporter la route',
	extentUnknownShort: '\u00e9tendue non publi\u00e9e',
	fasterLevels: (min: number) =>
		`Niveaux plus rapides disponibles, -${min} min au total (temps de croisière seul).`,
	fetchCoversAll: (n: number) => `La récupération couvre les ${n} routes.`,
	fetchTipReady: 'Récupérer les NOTAM d’aérodrome et en route dans le couloir NOTAM de chaque route',
	fetching: 'Récupération…',
	fetchingProgress: (p: { done: number; total: number }) =>
		`Récupération ${p.done} sur ${p.total}…`,
	fitAria: 'Ajuster',
	fitTip: 'Ajuster à la fenêtre',
	flightParams: 'Paramètres de vol',
	flightPreparation: 'Préparation du vol',
	flightRules: 'Règles de vol',
	flownKeepPlaces: 'Les routes parcourues pendant ce vol gardent leur place.',
	forecastInstead: (p: { dur: string; note: string | null }) =>
		`Avec la prévision\u202f: ${p.dur}${p.note ? `, ${p.note}` : ''}`,
	freezingLevel: 'Isotherme 0 °C',
	freezingLevelTip: 'Afficher l’isotherme 0 °C prévue en ligne tiretée sur le profil',
	getNotamsMany: 'Récupérer les NOTAM des routes',
	getNotamsOne: 'Récupérer les NOTAM de la route',
	hintStart:
		'Saisissez ci-dessus des indicateurs ou des coordonnées (p. ex. N48492E002372 ou N48,8200/E2,62000), ou faites un clic droit sur la carte (appui long sur un écran tactile) et ajoutez un point. Faites ensuite glisser un point pour le déplacer, ou un segment pour en insérer un.',
	kindAirport: 'Aérodrome',
	kindNavaid: 'Aide de radionavigation',
	legAltAria: (n: number) => `Altitude du segment ${n}`,
	legAltTip:
		'Altitude du segment (ft). En gris, l’altitude automatique\u202f: saisissez la vôtre, videz la case pour y revenir.',
	legFlTip:
		'Niveau de vol du segment. En gris, le niveau automatique\u202f: saisissez le vôtre, videz la case pour y revenir.',
	legWindAria: 'Vent du segment',
	legWindChipAria: (p: { n: number; wind: string | null }) =>
		p.wind ? `Vent du segment ${p.n}, ${p.wind}` : `Vent du segment ${p.n}, aucun planifié`,
	liveWeatherOffNote:
		'Les vents prévus et la TAS corrigée par la température nécessitent la météo en direct. Activez-la dans l’onglet Réglages.',
	loadedFirstN: (n: number) => `Seules les ${n} premières routes ont été chargées.`,
	loadingDatasets: 'Chargement des jeux de données…',
	magneticTrackTip: 'Route magnétique',
	minAlt: 'Couloir d’alt. min',
	minAltAria: 'Demi-largeur du couloir d’altitude minimale (NM de chaque côté)',
	minAltDanger: 'Mettre en évidence le relief au-dessus de la route',
	minAltDangerTip:
		'Met en évidence les portions du couloir d’altitude minimale (largeur ci-dessus) où l’altitude minimale de sécurité du relief ou des obstacles, marge selon les règles de vol comprise (500 ft en VFR, 1000 ft en IFR, 2000 ft en IFR en zone montagneuse), dépasse l’altitude de segment planifiée de la route active\u202f: exactement là où voler au niveau planifié enfreint le plancher de franchissement.',
	minAltTip:
		'Distance à la route (NM) dans laquelle le relief et les obstacles sont pris en compte pour l’altitude minimale de sécurité de chaque segment\u202f: de part et d’autre de celle-ci, et autour de chaque point tournant',
	moveDown: 'Descendre',
	moveRouteDown: (route: string) => `Descendre ${route}`,
	moveRouteUp: (route: string) => `Monter ${route}`,
	moveUp: 'Monter',
	msaTip:
		'Altitude minimale de sécurité par segment\u202f: sol ou obstacle le plus haut dans le couloir d’altitude minimale plus la marge selon les règles de vol (500 ft en VFR, 1000 ft en IFR, 2000 ft en IFR en zone montagneuse), arrondie aux 100 ft supérieurs (colonne MSA du log de navigation)',
	navigationLog: 'Log de navigation',
	newRoute: 'Nouvelle route',
	nextRoute: 'Route suivante',
	noCorridorYet: 'La route active n’a pas encore de couloir NOTAM.',
	noFasterLevel: 'Aucun niveau plus rapide',
	noMatch: (q: string) => `Aucun aérodrome ni aide de radionavigation ne correspond à "${q}".`,
	noWindPlanned: 'Aucun vent planifié',
	notamCorridor: 'Couloir NOTAM',
	notams: 'NOTAM',
	notamsForRoute: 'NOTAM de la route',
	notamsOnRouteOnly: 'Afficher uniquement les NOTAM de la route',
	notamsOnRouteOnlyTip:
		'Afficher uniquement les NOTAM situés dans le couloir NOTAM d’une route (sa largeur ci-dessus)\u202f: zones, positions et rayons sont confrontés à la trajectoire, les NOTAM à l’échelle d’une FIR gardés pour les FIR traversées. S’applique à la carte et à toutes les listes, quel que soit le briefing chargé, récupéré ou collé.',
	notamsTip:
		'Dessiner en bandes hachurées orange les zones NOTAM traversées par la trajectoire (restrictions, avertissements, obstacles) entre leurs limites publiées, et hachurer les espaces aériens activés par NOTAM dans la fenêtre d’évaluation',
	obstacles: 'Obstacles',
	obstaclesTip:
		'Afficher les obstacles situés dans le couloir d’altitude minimale (la largeur du log de nav) à leur altitude sommitale publiée',
	oeiAirForecast: (dev: string) => `prévision ISA ${dev}`,
	oeiAirIsa: 'ISA, sans température prévue',
	oeiCeilingLayer: 'Plafond un moteur en panne',
	oeiCeilingLayerTip:
		'Le plafond net un moteur en panne au-dessus de chaque segment, à la masse au décollage de la navigation dans l’atmosphère prévue (ISA sans prévision), à comparer à la MSA',
	oeiMassMax: (kg: number) => `masse maximale au décollage, ${kg} kg, celle de la navigation étant inconnue`,
	oeiMassTrip: (kg: number) => `masse au décollage de la navigation, ${kg} kg`,
	oeiOpenProfile: 'Cliquer pour ouvrir le profil.',
	onBoardDropped: (date: string) =>
		`Le carburant à bord relevé le ${date} n’a pas été repris\u202f: relevez à nouveau le carnet de route pour ce vol.`,
	onlyClosest: (max: number) => `Seuls les ${max} aérodromes les plus proches seront interrogés.`,
	orderTitle: 'Ordre des routes',
	pastFlightDateDropped: (date: string) =>
		`La date du vol du plan, ${date}, était déjà passée\u202f: le dossier est désormais établi pour aujourd’hui.`,
	paramCruise: (p: { kt: number; from: string }) => `Croisière ${p.kt} kt (${p.from})`,
	paramCruiseLost: (name: string) => `régime ${name} absent de la fiche`,
	paramCruiseDefault: (kt: number) => `Croisière ${kt} kt (par défaut)`,
	paramCruiseManual: (p: { kt: number; lph: string | null }) =>
		`Croisière ${p.kt} kt${p.lph !== null ? `, ${p.lph} L/h` : ''} (saisie)`,
	paramCruiseSetting: (p: { setting: string; kt: number; from: string }) => `Croisière ${p.setting}, ${p.kt} kt (${p.from})`,
	paramLegWinds: (n: number) => `${n} ${plural(n, 'segment', 'segments')} à vent manuel`,
	paramSemicircularOff: 'niveaux semi-circulaires désactivés',
	paramSemicircularOn: 'niveaux semi-circulaires',
	paramTa: (ft: string) => `TA ${ft} ft`,
	paramTaManual: (ft: string) => `TA ${ft} ft (saisie)`,
	paramTempTas: 'TAS corrigée par la température',
	paramWindForecast: 'vents prévus',
	paramWindManual: (wv: string) => `vent manuel ${wv}`,
	paramWindMissed: (legs: readonly number[]) => `pas de prévision pour le${legs.length > 1 ? 's' : ''} ${segmentsList(legs)}`,
	paramWindNone: 'sans vent',
	paramsFoldTip: 'Ce avec quoi le plan est calculé. Déplier pour le modifier.',
	placedApprox: (list: string) => `Placés approximativement\u202f: ${list}.`,
	placedFar: (list: string) =>
		`Placés loin de la route (un autre point de ce nom n’est peut-être pas encore chargé)\u202f: ${list}.`,
	planningOptions: 'Options de planification',
	prevRoute: 'Route précédente',
	print: 'Imprimer',
	printProfiles: 'Imprimer le profil de chaque route',
	profileAddWaypoints: 'Ajoutez au moins deux points pour tracer un profil vertical.',
	profileOnePlace: 'Tous les points de la route sont au même endroit. Ajoutez-en un autre pour tracer un profil vertical.',
	profileEteTip: 'Durée totale estimée en route, corrigée du vent là où les vents sont connus',
	readoutGround: 'Sol',
	readoutHint: 'Clic droit ou appui long\u202f: espaces aériens',
	readoutHintClouds: 'Clic droit ou appui long\u202f: espaces aériens et nuages',
	readoutLevel: 'Niveau',
	redo: 'Rétablir',
	redoTip: 'Rétablir (Ctrl+Y)',
	remove: 'Supprimer',
	renameAria: 'Nom de la route',
	reorderRoutes: 'Réordonner les routes',
	reorderRoutesTip: 'Avancer ou reculer les routes du plan. Une navigation emmène son dégagement.',
	restoreFailed: 'Le plan de vol de votre dernière session n’a pas pu être restauré\u202f: les données d’aérodromes et de radiobalises ne se sont pas chargées.',
	restoreLossy: 'Le plan de vol de votre dernière session n’a été restauré qu’en partie\u202f: certains points n’ont pas encore pu être résolus.',
	restoreParse: 'Le plan de vol de votre dernière session n’a pas pu être lu.',
	restoreRescued: 'Votre plan de vol précédent a été conservé dans vos plans enregistrés, dans la bibliothèque Vols.',
	restoreRetry: 'Le restaurer',
	restoreRetryTip: 'Réessayer de restaurer le plan de vol de votre dernière session',
	restoreSheltered: 'Votre plan de vol précédent a été mis de côté. Il sera conservé dans vos plans enregistrés au prochain démarrage.',
	routeProfileAria: 'Profil vertical de la route',
	routesAria: 'Routes',
	scrollLeft: 'Faire défiler les routes vers la gauche',
	scrollRight: 'Faire défiler les routes vers la droite',
	semicircular: 'Niveaux de croisière semi-circulaires',
	semicircularTip:
		'Cale les altitudes automatiques des segments sur les niveaux de croisière semi-circulaires selon la route magnétique de chaque segment, à plus de 3000 ft au-dessus de la surface en VFR, dès le plus bas niveau utilisable en IFR (SERA appendice 3). Les segments réglés manuellement sont signalés, jamais réécrits.',
	sendFpl: 'Envoyer cette route vers SendFPL',
	sendFplCopied: 'Route copiée dans le presse-papiers, prête à coller dans SendFPL.',
	sendFplCopy: 'Copier cette route pour SendFPL',
	sendFplCopyTip:
		'Copier la route dans le presse-papiers, prête à coller dans la zone de route de SendFPL',
	sendFplFailed: 'Transmission de la route impossible.',
	sendFplPlan: 'Envoyer tout le plan vers SendFPL',
	sendFplPlanCopy: 'Copier tout le plan pour SendFPL',
	sendFplPlanCopyTip:
		'Copier toutes les navigations enchaînées en une seule route, dégagements exclus, prête à coller dans la zone de route de SendFPL',
	sendFplPlanTip:
		'Ouvrir SendFPL avec toutes les navigations enchaînées en une seule route, dégagements exclus, pour la charger dans le GPS',
	sendFplTip: 'Ouvrir SendFPL avec la route active, pour la charger dans le GPS',
	sizing: 'Dimensionnement…',
	skippedMore: (n: number) => `et ${n} ${n > 1 ? 'autres' : 'autre'}`,
	skippedUnresolved: (list: string) => `Ignorés (non résolus)\u202f: ${list}.`,
	sliderAltBottomAria: 'Bas de la fenêtre d’altitude (ft)',
	sliderAltTopAria: 'Haut de la fenêtre d’altitude (ft)',
	sliderDistEndAria: 'Fin de la fenêtre de distance (NM)',
	sliderDistStartAria: 'Début de la fenêtre de distance (NM)',
	sofiaAddAlternateAria: 'Aérodrome à ajouter, par son indicateur OACI',
	sofiaAlternateIsEnd: (icao: string) =>
		`${icao} est le départ ou la destination d’une route, que SOFIA-Briefing renvoie déjà en entier.`,
	sofiaAlternateNoIcao: (icao: string) =>
		`${icao} n’a pas d’indicateur d’emplacement OACI, dont SOFIA-Briefing a besoin pour interroger un aérodrome.`,
	sofiaAlternates: 'Aérodromes de dégagement ou survolés',
	sofiaAlternatesNote:
		'SOFIA-Briefing renvoie les NOTAM de chacun en entier. Un aérodrome ajouté ici a aussi sa colonne dans la page Performances.',
	sofiaFetchTip: 'Récupérer les NOTAM de route directement depuis SOFIA-Briefing, le service du SIA français (sans compte)',
	sofiaFetchedAt: (p: { n: number; time: string }) =>
		`${p.n} NOTAM ${plural(p.n, 'récupéré', 'récupérés')} depuis SOFIA à ${p.time}.`,
	sofiaIcaoPlaceholder: 'OACI',
	sofiaOptionsTip: 'Ce que l’on demande à SOFIA-Briefing. Déplier pour le modifier.',
	sofiaPartAlternates: (list: string) => `aérodromes de dégagement ou survolés ${list}`,
	sofiaPartCorridor: (nm: number) => `Couloir NOTAM de ${nm} NM de part et d’autre de la route`,
	sofiaPartRadius: (nm: number) => `rayon de ${nm} NM autour du départ et de la destination`,
	sofiaRadius: 'Rayon',
	sofiaRadiusTip:
		'Rayon autour du départ et de la destination de chaque route dans lequel SOFIA-Briefing recherche les NOTAM, de 1 à 45 NM (30 par défaut sur SOFIA)',
	sofiaRemoveAlternate: (icao: string) => `Retirer ${icao}`,
	sourceAria: 'Source des NOTAM',
	stopFetch: 'Arrêter',
	stopFetchTip: 'Arrêter le briefing. Les routes déjà récupérées sont conservées.',
	sourceAutorouter: 'autorouter',
	sourceAutorouterHint: 'Eurocontrol EAD',
	sourceSofia: 'SOFIA',
	sourceSofiaHint: 'SIA français (DSNA)',
	suggestionApplyAria: (p: { level: string; min: number }) =>
		`Régler le segment ${auNiveau(p.level)}, gain de ${p.min} minutes`,
	suggestionTip: (p: { bestEte: number; bestLevel: string; curEte: number; curLevel: string }) =>
		`Niveau le plus rapide pour ce segment selon le vent prévu, temps de croisière seul (montée non comptée)\u202f: ETE ${p.bestEte} min ${auNiveau(p.bestLevel)} au lieu de ${p.curEte} min ${auNiveau(p.curLevel)}.\nCliquer pour appliquer (le segment garde ensuite ce niveau jusqu’à réinitialisation).`,
	summaryCruise: (p: { dur: string; kt: number }) => `${p.dur} à ${p.kt} kt`,
	summaryTotal: (nm: string) => `Total ${nm} NM`,
	switchRoute: 'Changer de route',
	taBlanketRegion: { uk: 'du Royaume-Uni', be: 'de la Belgique', es: 'de l’Espagne', us: 'des États-Unis' },
	taTipAip: (ident: string) =>
		`Automatique\u202f: la plus basse altitude de transition AIP parmi les aérodromes de la route (${ident}).`,
	taTipBase:
		'Altitude de transition (ft), les altitudes de segment au-dessus s’affichent et se saisissent en niveaux de vol.',
	taTipBlanket: (region: string) => `Automatique\u202f: altitude de transition générale ${region}.`,
	taTipDefault:
		'Automatique\u202f: 5000 ft par défaut (aucune altitude de transition d’aérodrome sur les routes).',
	taTipManual: 'Réglage manuel, vider le champ pour utiliser la valeur AIP.',
	tabTip: 'Double-clic pour renommer, glisser pour réordonner, clic molette pour fermer',
	tempTas: 'TAS corrigée par la température',
	tempTasTip:
		'Corrige la TAS de croisière selon la température prévue au niveau de chaque segment (environ 2 % par 10 °C d’écart à l’ISA). Sans cette correction, la vitesse de croisière saisie s’applique à chaque segment.',
	terrainLoading: 'Chargement du relief…',
	terrainTint: 'Proximité du relief',
	terrainTintTip: 'Relief en rouge quand la hauteur de survol est inférieure à 500 ft AGL',
	terrainUnavailable: 'Relief indisponible',
	terrainUnknownShort: 'relief inconnu',
	transition: 'Transition',
	twoWaypointsHint: 'Ajoutez au moins deux points.',
	undo: 'Annuler',
	undoTip: 'Annuler (Ctrl+Z)',
	unknownAircraft: (key: string) =>
		`L’aéronef ${key} n’est pas dans votre flotte. Importez-le dans l’onglet Aéronefs.`,
	verticalProfile: 'Profil vertical',
	vfrTip:
		'Règles de vol VFR/IFR. Pilote aussi le filtre Règles de vol des NOTAM (VFR masque les NOTAM uniquement IFR, IFR masque les NOTAM uniquement VFR). Modifiable dans les filtres de l’onglet NOTAM.',
	warnNoLevelFits: 'Aucun niveau de croisière semi-circulaire ne convient à ce segment',
	warnNotSemicircular: (p: { track: string; fix: string }) =>
		`Niveau non conforme à la règle semi-circulaire pour une route magnétique de ${p.track}, cliquer pour appliquer ${p.fix}`,
	warnOei: (p: { ceiling: string; msa: string; basis: string }) =>
		`Un moteur en panne, le plafond net est de ${p.ceiling} ft, sous la MSA de ce segment, ${p.msa} ft (${p.basis}).`,
	warnOeiNoClimb: (p: { msa: string; basis: string }) =>
		`Un moteur en panne, aucune montée nette même au niveau de la mer, sous la MSA de ce segment, ${p.msa} ft (${p.basis}).`,
	warnOeiTableTop: (p: { ceiling: string; msa: string; basis: string }) =>
		`Un moteur en panne, la table de montée s’arrête à ${p.ceiling} ft, sous la MSA de ce segment, ${p.msa} ft (${p.basis}).`,
	warnTransitionLayer: (p: { ta: string; tl: string }) =>
		`Dans la couche de transition, entre l’altitude de transition ${p.ta} ft et le niveau de transition ${p.tl}`,
	waypointNameAria: 'Nom du point',
	weatherDropped:
		'La météo saisie pour le vol d’origine de ce plan (ses vents, les QNH, températures et vents de la page Performances) a été retirée\u202f: il suit la prévision du jour.',
	wind: 'Vent',
	windBrief: (p: { source: string; mean: string }) => `${p.source}, ${p.mean}`,
	windBriefLight: 'vent faible et variable',
	windBriefMean: (wv: string) => `vent moyen ${wv}`,
	windBriefVaries: 'vent variable le long de la route',
	windBarbs: 'Barbules',
	windBarbsTip: 'Afficher le vent de chaque segment en barbule (orientation en plan, nord en haut)',
	windChipTip:
		'Cliquer pour saisir un vent manuel sur ce segment. Dans l’éditeur, le vent en vigueur s’affiche en gris\u202f: videz les deux cases pour y revenir.',
	windDegTrue: '° vrai',
	windDirAria: 'Direction du vent du segment (degrés vrais)',
	windDirGlobalAria: 'Direction du vent (degrés vrais)',
	windFetching: 'Récupération de la prévision...',
	windManualNone: 'Aucun vent saisi\u202f: les segments sont planifiés sans vent.',
	windMissedDirAria: 'Direction du vent là où il n’y a pas de prévision (degrés vrais)',
	windMissedNote: (legs: readonly number[]) =>
		`Pas de prévision pour le${legs.length > 1 ? 's' : ''} ${segmentsList(legs)}. Calculé${legs.length > 1 ? 's' : ''} avec ce vent\u202f:`,
	windMissedSpeedAria: 'Vitesse du vent là où il n’y a pas de prévision (nœuds)',
	windMissedTip: 'Le vent des segments sans prévision (° vrais, kt). Si les cases restent vides, ils sont planifiés sans vent.',
	windUnusedNote: 'Pour les segments sans prévision, aucun pour l’instant\u202f:',
	windSource: 'Source du vent',
	windSourceForecast: 'Prévision',
	windSourceForecastTip: 'Chaque segment est calculé avec le vent prévu à sa propre altitude et à son heure (onglet Météo). La pastille W/V d’un segment le remplace.',
	windSourceManual: 'Manuel',
	windSourceManualTip: 'Chaque segment est calculé avec le vent saisi ici (° vrais, kt). La pastille W/V d’un segment le remplace toujours.',
	windSpeedAria: 'Vitesse du vent du segment (nœuds)',
	windSpeedGlobalAria: 'Vitesse du vent (nœuds)',
	wpNumTip: 'Glisser pour réordonner, cliquer pour centrer la carte',
} satisfies Messages['route'];
