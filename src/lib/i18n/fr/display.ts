/* Miroir français de ../en/display.ts. "Objet" est le mot des SUP AIP du SIA
 * pour le sujet du supplément; la ligne Q et les codes FR / EN restent
 * invariants. */

import type { Messages } from '../en';

export const display = {
	aipRemarkLang: 'Langue des remarques AIP',
	aipRemarkLangTip:
		'Langue des remarques en texte libre de l’AIP du SIA dans les panneaux des espaces et des obstacles, quand une remarque est publiée en anglais et en français. Auto suit la langue de l’application. Une remarque monolingue est affichée telle que publiée.',
	autoNotams: 'Récupérer les NOTAM du vol prévu',
	autoNotamsTip:
		'Activé\u202f: l’application récupère d’elle-même le briefing NOTAM du vol prévu, au sol, depuis la source choisie dans l’onglet NOTAM\u202f: quand il n’y en a pas, quand la route ou la date du vol change, quand il vieillit, et pour les aérodromes récupérés par leur nom et ceux qu’ajoute la page Performances. Un bulletin collé, une récupération sur la vue de la carte et une période saisie restent jusqu’à ce que vous les remplaciez. Sous Android, une notification vous prévient aussi quand l’activité réelle du RTBA que le briefing attend est diffusée. Désactivé\u202f: le briefing est récupéré quand vous appuyez sur un bouton de récupération, imprimez la préparation du vol ou le dossier, ou appuyez sur Voler. Mémorisé d’une session à l’autre.',
	cursorCoords: 'Afficher les coordonnées du curseur sur la carte',
	gpsAltAuto: 'Auto',
	gpsAltDatum: 'Référence de l’altitude GPS',
	gpsAltDatumTip:
		'La référence à partir de laquelle cet appareil mesure son altitude GNSS. Auto suit la plateforme\u202f: les appareils Apple fournissent une altitude au-dessus du niveau moyen de la mer, les autres une hauteur au-dessus de l’ellipsoïde WGS84, que l’ondulation du géoïde corrige alors (environ 150 ft sur la France). Fixez-la si l’altitude affichée ne correspond pas à l’altitude du terrain au sol.',
	gpsAltEllipsoid: 'Ellipsoïde',
	gpsAltEllipsoidTip:
		'L’appareil fournit une hauteur au-dessus de l’ellipsoïde WGS84 (valeur par défaut du W3C).',
	gpsAltMsl: 'MSL',
	gpsAltMslTip:
		'L’appareil fournit déjà une altitude au-dessus du niveau moyen de la mer (plateformes Apple).',
	langAuto: 'Auto',
	liveWeather: 'Météo en direct',
	liveWeatherTip:
		'Récupère les METAR et TAF courants (NOAA Aviation Weather Center) pour la section Météo du panneau d’aérodrome, et toutes les autres sources météo en direct que propose cette application. Désactivé, aucune récupération météo n’a lieu, et le choix est mémorisé entre les sessions.',
	nightDim: 'Atténuation de nuit',
	nightDimTip:
		'Luminosité du fond de carte dans le thème nuit. La symbologie garde son contraste. En enregistrement, passé le crépuscule civil, le thème nuit s’active de lui-même et prend fin à l’aube ou à l’arrêt de l’enregistrement.',
	profileAllAirspaces: 'Les profils verticaux montrent tous les espaces',
	profileAllAirspacesTip:
		'Désactivé\u202f: ne trace que les espaces actuellement affichés sur la carte (Couches)',
	reset: 'Réinitialiser l’application…',
	resetConfirm: 'Effacer et recharger',
	resetFinePrint:
		'Les caches hors ligne (tuiles de carte, données aéronautiques) sont conservés\u202f: les cartes déjà téléchargées survivent à la réinitialisation.',
	resetGroupAircraft: 'Mes avions et mes informations de pilote',
	resetGroupBriefing: 'Briefing, routes et traces',
	resetGroupFlights: 'Vols classés (bibliothèque des vols)',
	resetGroupSettings: 'Réglages et préférences',
	resetIntro:
		'Efface les données sélectionnées stockées sur cet appareil, puis recharge l’application.',
	resetTitle: 'Réinitialiser l’application',
	restoreConfirm:
		'Rétablir tous les réglages par défaut\u202f? Les couches et surcouches de la carte, les filtres NOTAM, la source des NOTAM, l’anticipation et la bande de niveaux, les langues et le thème, l’atténuation de nuit, la météo en direct, la zone des cartes météo, les profils verticaux, la lecture de l’abaque de performances, les réglages de position, les alertes, les options en vol et la disposition des panneaux reprennent leur valeur par défaut. Vos routes, votre briefing, vos aéronefs, vos vols enregistrés et votre compte sont conservés.',
	restoreConfirmAction: 'Rétablir',
	restoreDefaults: 'Rétablir les réglages par défaut',
	restoreDone: 'Réglages par défaut rétablis.',
	restoreRecording: 'Disponible une fois l’enregistrement arrêté.',
	restoreTip:
		'Remet chaque réglage à sa valeur par défaut, sans rechargement. Rien de ce que vous avez préparé, enregistré ou conservé n’est effacé.',
	sectionAppearance: 'Apparence',
	/* Réglages > Interface (téléphones)\u202f: la place de la commande des
	   couches, la barre d’outils en vol, le plein écran. */
	sectionInterface: 'Interface',
	layersControl: 'Commande des couches',
	layersControlToolbar: 'Barre d’outils',
	layersControlMap: 'Sur la carte',
	toolbarInFlight: 'Barre d’outils en vol',
	toolbarKept: 'Conservée',
	toolbarFolded: 'Repliée',
	flightFullscreen: 'Plein écran pendant l’enregistrement',
	flightFullscreenTip:
		'Masque la barre du navigateur, ou les barres système dans l’application, le temps d’un enregistrement. Un glissement depuis le bord de l’écran les fait réapparaître.',
	lockRouteInFlight: 'Verrouiller la route sur la carte pendant l’enregistrement',
	lockRouteInFlightTip:
		'Pendant l’enregistrement d’un vol, les points et les segments de la route ne se déplacent pas sur la carte, et un glissement qui commence sur eux déplace la carte. Pour déplacer un point, faites un appui long ou un clic droit dessus et choisissez Déplacer le point.',
	sectionLanguages: 'Langues',
	sectionPosition: 'Position',
	sectionLiveData: 'Données en direct',
	sofiaLang: 'Langue des NOTAM SOFIA',
	sofiaLangTip:
		'Langue du texte des NOTAM téléchargés depuis SOFIA-Briefing, quand une forme anglaise et une forme française sont fournies. Auto suit la langue de l’application.',
	supaipLang: 'Langue des SUP AIP',
	supaipLangTip:
		'Langue de l’objet des SUP AIP affiché dans le panneau de détail et les vignettes NOTAM (quand une version anglaise existe). Français sélectionne la langue de publication du supplément, soit l’espagnol pour un supplément espagnol. Auto suit la langue de l’application. Les deux éditions restent proposées.',
	theme: 'Thème',
	themeAuto: 'Auto',
	themeAutoNight:
		'Le thème nuit s’est activé de lui-même\u202f: ce vol a lieu après le crépuscule civil. Il prend fin à l’aube, ou quand l’enregistrement est arrêté ou effacé.',
	themeDay: 'Jour',
	themeNight: 'Nuit',
	themeTip:
		'Auto suit l’apparence claire ou sombre de l’appareil. Le bouton soleil et lune fixe Jour ou Nuit.',
	title: 'Réglages',
	traceExportFormat: 'Format des traces enregistrées',
	traceExportFormatTip:
		'Le fichier écrit pour une trace ENREGISTRÉE par cette application, depuis l’onglet Navigation, la ligne d’un vol ou l’ensemble de la bibliothèque.',
	traceExportImported: 'Une trace importée est exportée telle quelle.',
	traceConvertImported: 'Convertir les traces importées dans ce format',
	traceConvertImportedTip:
		'Réécrire les traces importées dans le format ci-dessus au lieu de restituer le fichier d’origine. Désactivé par défaut\u202f: cette application n’enregistre pas tout ce qu’un autre enregistreur a écrit, et le fichier réécrit ne serait donc plus celui qui a été importé.',
	traceExportGpxTip: 'Format de trace universel, lu par tous les outils de cartographie et de carnet.',
	traceExportIgcTip:
		'Format du vol à voile et de l’OLC. Écrit comme un enregistreur non homologué, sans enregistrement de sécurité\u202f: bon pour un débriefing, jamais pour un insigne ou un record.',
	traceExportKmlTip:
		'Google Earth\u202f: le vol se rejoue sur la frise temporelle, avec son profil d’altitude.',
	uiLang: 'Langue de l’application',
	uiLangTip:
		'La langue de l’application elle-même. Auto suit le navigateur\u202f: le français s’il place le français avant l’anglais, l’anglais sinon. Le bouton EN / FR la fixe.',
} satisfies Messages['display'];
