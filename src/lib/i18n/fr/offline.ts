/* Miroir français de ../en/offline.ts : le gestionnaire hors ligne
 * (docs/offline-maps.md). Vocabulaire SIA / OACI ; les noms de produits
 * cartographiques, le cycle AIRAC et les unités de formatPackBytes (GB / MB)
 * restent invariants. */

import type { Messages } from '../en';

import { plural, sizePlural } from './plural';

export const offline = {
	// La surface, et les portes d’entrée
	title: 'Données hors ligne',
	manage: 'Gérer les données hors ligne',
	heldSummary: (p: { packs: number; size: string }) =>
		`${p.packs} ${plural(p.packs, 'téléchargement enregistré', 'téléchargements enregistrés')}, ${p.size}`,
	nothingHeld: 'Aucun téléchargement',
	webOnly:
		'Les téléchargements se font dans l’application Android, seule à pouvoir garantir que les fichiers seront encore là sur le terrain. Une copie déjà téléchargée reste utilisable ici.',
	heldChip: 'Hors ligne',
	heldChipTip: (date: string) => `Tracée d’après la copie hors ligne du ${date}`,

	dataLegend: 'Données aéronautiques',
	dataName: 'Jeux de données aéronautiques',
	dataNote: 'Les aérodromes, espaces aériens, obstacles et SUP AIP que dessine la carte, fournis par loxodrome.fr',
	dataHeld: (p: { date: string; size: string }) => `Publiés le ${p.date}, ${p.size}`,
	dataSize: (size: string) => `Environ ${size}`,
	dataNew: (p: { what: string; size: string }) => `Nouveau\u202f: ${p.what}, environ ${p.size}`,
	dataLost: (p: { what: string; size: string }) => `Manquant\u202f: ${p.what}, environ ${p.size}`,
	dataAiracInForce: 'AIRAC en vigueur',
	dataAiracNext: 'Cycle suivant',
	dataInForce: (p: { cycle: string; date: string }) => `${p.cycle}, depuis le ${p.date}`,
	dataNextHeld: (p: { cycle: string; date: string }) => `${p.cycle}, en vigueur le ${p.date}, sur cet appareil`,
	dataSupaip: 'Liste des SUP AIP',
	dataZsm: 'Zones de sensibilité majeure',
	dataCharts: 'Cartes d’aérodrome',
	dataChecked: (p: { time: string; dated: boolean }) => (p.dated ? `Vérifié le ${p.time}.` : `Vérifié à ${p.time}.`),
	dataCheckNow: 'Vérifier maintenant',
	dataChecking: 'Vérification…',

	// Le bandeau : le stockage au repos, la progression de la file
	onDevice: (size: string) => `${size} sur cet appareil`,
	inBrowser: (size: string) => `${size} dans ce navigateur`,
	free: (size: string) => `${size} ${sizePlural(size, 'libre', 'libres')}`,
	nothingHint: 'Les cartes, fonds, documents et reliefs téléchargés ici fonctionnent sans réseau.',
	family: {
		charts: 'Cartes',
		basemap: 'Fond de carte',
		docs: 'Documents',
		terrain: 'Relief',
		data: 'Données',
		tiles: 'Tuiles consultées',
	},
	outcome: (p: { n: number; size: string }) =>
		`${p.n} ${plural(p.n, 'téléchargement terminé', 'téléchargements terminés')}, ${p.size}`,
	downloadingOf: (p: { index: number; count: number }) => `Téléchargement ${p.index} sur ${p.count}`,
	waitingWifiLead: 'En pause sur les données mobiles',
	left: (size: string) => `${size} ${sizePlural(size, 'restant', 'restants')}`,
	leftUnknown: (p: { size: string; unknown: number }) =>
		`${p.size} ${sizePlural(p.size, 'restant', 'restants')} et ${p.unknown} de taille inconnue`,
	leftUnknownOnly: (n: number) => `${n} ${plural(n, 'téléchargement', 'téléchargements')} de taille inconnue`,
	resumesNetwork: 'Reprend tout seul au retour du réseau.',
	resumesWifi: 'Reprend en Wi-Fi.',
	resumesScreen: 'Reprend quand Loxodrome est à l’écran.',
	waitingScreenLead: 'En pause en arrière-plan',
	screenOffNote: 'Se poursuit écran éteint.',

	// La notification du service de téléchargement
	serviceChannel: 'Téléchargements',
	servicePaused: 'Téléchargements en pause',
	serviceResume: 'Ouvrez Loxodrome pour reprendre.',
	doneChannel: 'Téléchargements terminés',
	doneFailedTitle: (n: number) =>
		`${n} ${plural(n, 'téléchargement a échoué', 'téléchargements ont échoué')}`,
	doneFailedNames: (names: string) => `Échec\u202f: ${names}.`,
	percent: (pct: number) => `${pct}\u202f%`,

	// La ligne de préparation : ce que le vol prévu garde hors ligne
	readyLegend: 'Ce plan hors ligne',
	readyAll: 'Prêt à voler hors ligne.',
	readyAllViewed: 'Prêt à voler hors ligne, la carte limitée aux tuiles consultées.',
	readyAllMapOnline: 'Prêt à voler hors ligne, la carte en ligne seulement.',
	readyNeeds: 'Nécessite une connexion\u202f:',
	readyNeedsSpoken: 'Nécessite une connexion.',
	readyChecking: 'Vérification de ce que ce plan garde hors ligne…',
	readyLive: 'La météo, les SIGMET et les vents nécessitent toujours une connexion.',
	readyDetails: 'Détails',
	readyHeld: (name: string) => `${name}, sur cet appareil`,
	readyMissing: (name: string) => `${name}, nécessite une connexion`,
	readyOnline: (name: string) => `${name}, en ligne seulement`,
	readyViewed: (name: string) => `${name}, les tuiles consultées`,
	readyBasemapHeld: (p: { name: string; zoom: number }) => `${p.name}, jusqu’au niveau de zoom ${p.zoom}`,
	readyTerrain: (p: { held: number; total: number }) =>
		`Relief, ${p.held} ${plural(p.held, 'tuile', 'tuiles')} sur ${p.total}`,
	readyTerrainShort: (p: { held: number; total: number }) =>
		`relief (${p.held} ${plural(p.held, 'tuile', 'tuiles')} sur ${p.total})`,
	readyVac: (p: { held: number; total: number }) =>
		`Cartes VAC, ${p.held} ${plural(p.held, 'aérodrome', 'aérodromes')} sur ${p.total}`,
	readyVacShort: (p: { held: number; total: number }) =>
		`cartes VAC (${p.held} ${plural(p.held, 'aérodrome', 'aérodromes')} sur ${p.total})`,
	readyData: (cycle: string) => `Données aéronautiques, AIRAC ${cycle}`,
	readyDataExpired: (cycle: string) => `Données aéronautiques, AIRAC ${cycle}, périmées`,
	readyDataMissing: 'Données aéronautiques, à télécharger',
	readyDataShort: 'données aéronautiques',
	readyBriefing: (age: string) => `Briefing NOTAM conservé, chargé ${age}`,
	readyBriefingShortOf: (age: string) => `Briefing NOTAM conservé, chargé ${age}, incomplet pour le vol`,
	readyBriefingNone: 'Briefing NOTAM, nécessite une connexion',
	readyBriefingShort: 'briefing NOTAM',
	readyWeather: 'Météo, SIGMET et vents, en ligne seulement',

	// Les éditions en attente
	notice: (p: { n: number; size: string }) =>
		`${p.n} ${plural(p.n, 'nouvelle édition', 'nouvelles éditions')}, ${p.size}`,
	updateAllShort: 'Tout mettre à jour',
	updating: 'Mise à jour…',

	// L’état d’une ligne, son action et son menu
	chipNew: 'Nouvelle édition',
	chipFailed: 'Échec',
	chipSuperseded: 'Périmé',
	failed: (detail: string) => `Échec du téléchargement\u202f: ${detail}.`,
	act: {
		download: (name: string, size: string) => (size ? `Télécharger ${name}, ${size}` : `Télécharger ${name}`),
		remove: (name: string) => `Retirer ${name} de la file d’attente`,
		pause: (name: string) => `Suspendre ${name}`,
		cancel: (name: string) => `Annuler ${name}`,
		resume: (name: string) => `Reprendre ${name}`,
		update: (name: string, size: string) => (size ? `Mettre à jour ${name}, ${size}` : `Mettre à jour ${name}`),
		retry: (name: string) => `Réessayer ${name}`,
		more: (name: string) => `Plus d’options pour ${name}`,
	},
	menuDiscardPart: (size: string) => `Abandonner la partie téléchargée (${size})`,
	menuDiscardUpdate: (size: string) => `Abandonner la mise à jour (${size})`,
	menuDelete: (size: string) => `Supprimer la copie hors ligne (${size})`,
	menuDeletePins: (size: string) => `Supprimer le relief enregistré (${size})`,
	menuRepin: 'Enregistrer de nouveau le relief de ce plan',
	menuClear: 'Vider les tuiles consultées',

	// Les régions des cartes
	groupHeld: (p: { held: number; total: number }) => `${p.held} sur ${p.total} sur cet appareil`,
	groupNone: (p: { total: number; size: string }) => `${p.total} ${plural(p.total, 'carte', 'cartes')}, ${p.size}`,
	groupHeldOnly: (n: number) => `${n} sur cet appareil`,
	groupCount: (n: number) => `${n} ${plural(n, 'carte', 'cartes')}`,
	terrainPinned: (p: { tiles: number; size: string | null; date: string }) =>
		`${p.tiles} ${plural(p.tiles, 'tuile enregistrée', 'tuiles enregistrées')}, ${p.size === null ? '' : `${p.size}, `}${p.date}`,
	terrainPinnedOf: (p: { held: number; total: number; size: string | null; date: string }) =>
		`${p.held} ${plural(p.held, 'tuile enregistrée', 'tuiles enregistrées')} sur ${p.total}, ${p.size === null ? '' : `${p.size}, `}${p.date}`,

	// Le cache de la carte
	cacheLegend: 'Cache de la carte',
	cacheName: 'Tuiles consultées',
	cacheFacts: (p: { tiles: number; size: string }) => `${p.tiles} ${plural(p.tiles, 'tuile', 'tuiles')}, ${p.size}`,
	cacheEmpty: 'Aucune tuile pour l’instant',

	// La file d’attente
	queueOverflow: (free: string) =>
		`La file d’attente ne tient pas\u202f: ${free} ${sizePlural(free, 'libre', 'libres')} seulement sur cet appareil.`,
	queued: 'En attente',
	queuedAt: (n: number) => `En attente, ${n} devant`,
	stopAll: 'Arrêter tous les téléchargements',
	stopAllShort: 'Tout arrêter',
	stopAllConfirm:
		'Arrêter tous les téléchargements et vider la file d’attente\u202f? Ce qui est déjà téléchargé est conservé, et un téléchargement suspendu reprendra où il s’est arrêté.',
	wakeNote:
		'Gardez l’écran allumé\u202f: un téléchargement est suspendu lorsque l’écran est éteint.',
	continueMetered: 'Continuer sur les données mobiles',
	mobileDataAsk: (size: string) => `Le téléphone est sur les données mobiles. Télécharger ${size} quand même\u202f?`,
	mobileDataAskUnsized: 'Le téléphone est sur les données mobiles. Télécharger quand même\u202f?',
	timeLeft: (seconds: number) => {
		const m = Math.round(seconds / 60);
		if (seconds < 60) {
			return 'moins d’une minute';
		}
		if (m < 60) {
			return `environ ${m}\u202fmin`;
		}
		return m % 60 === 0 ? `environ ${m / 60}\u202fh` : `environ ${Math.floor(m / 60)}\u202fh ${m % 60}\u202fmin`;
	},
	figuresLeft: (p: { pct: number; done: string; total: string; time: string }) =>
		`${p.pct}\u202f%, ${p.done} sur ${p.total}, il reste ${p.time}`,

	// Actions et états d’une ligne
	download: 'Télécharger',
	delete: 'Supprimer',
	discard: 'Abandonner',
	held: (p: { date: string; size: string }) => `Copie hors ligne du ${p.date}, ${p.size}`,
	paused: (p: { pct: number; done: string; total: string }) =>
		`Suspendu à ${p.pct}\u202f%, ${p.done} sur ${p.total} ${sizePlural(p.done, 'conservé', 'conservés')}`,
	waitingNetwork: (p: { pct: number; done: string; total: string }) =>
		`En attente du réseau, ${p.pct}\u202f%, ${p.done} sur ${p.total} ${sizePlural(p.done, 'conservé', 'conservés')}`,
	waitingNetworkShort: 'En attente du réseau',
	waitingWifi: (p: { pct: number; done: string; total: string }) =>
		`En attente du Wi-Fi, ${p.pct}\u202f%, ${p.done} sur ${p.total} ${sizePlural(p.done, 'conservé', 'conservés')}`,
	waitingWifiShort: 'En attente du Wi-Fi',
	updatePaused: (p: { pct: number; done: string; total: string }) =>
		`Mise à jour suspendue à ${p.pct}\u202f%, ${p.done} sur ${p.total} ${sizePlural(p.done, 'conservé', 'conservés')}`,
	figures: (p: { pct: number; done: string; total: string }) =>
		`${p.pct}\u202f%, ${p.done} sur ${p.total}`,
	updatesAvailable: (n: number) =>
		`${n} ${plural(n, 'mise à jour disponible', 'mises à jour disponibles')}`,
	deleteConfirm: (p: { name: string; size: string }) =>
		`Supprimer la copie hors ligne de ${p.name} (${p.size})\u202f? Elle pourra être téléchargée de nouveau.`,
	discardConfirm: (p: { name: string; size: string }) =>
		`Abandonner la partie déjà téléchargée de ${p.name} (${p.size})\u202f? Le téléchargement reprendrait depuis le début.`,
	errors: {
		download: 'Échec du téléchargement.',
		quota: 'Espace de stockage insuffisant sur cet appareil.',
		unpublished: 'Pas encore publié sur le serveur.',
		unsupported: 'Le stockage hors ligne n’est pas pris en charge par ce navigateur.',
	},

	// Cartes aéronautiques
	chartsLegend: 'Cartes aéronautiques',

	// Fonds de carte
	basemapsLegend: 'Fonds de carte',
	planignNote: (zoom: number) =>
		`France et territoires d’outre-mer, jusqu’au niveau de zoom ${zoom}. Plus près, la carte agrandit ces tuiles hors ligne et charge celles de l’IGN en ligne.`,
	basemapEdition: (date: string) => `Édition IGN du ${date}`,
	basemapChipTip: (p: { date: string; zoom: number }) =>
		`Tracé d’après la copie hors ligne du ${p.date}, jusqu’au niveau de zoom ${p.zoom}. Les niveaux de zoom supérieurs nécessitent une connexion.`,

	// Documents AIP
	docsLegend: 'Documents AIP',
	docsVac: 'Cartes VAC',
	docsVacNote:
		'Cartes d’approche à vue de tous les aérodromes et hélistations français.',
	docsSup: 'Suppléments AIP en vigueur',
	docsSupLang: (lang: string) => `en ${lang}`,
	docsNextCycle: (cycle: string) => `Cycle AIRAC suivant, ${cycle}`,
	docsStored: (p: { files: number; size: string; date: string }) =>
		`${p.files} ${plural(p.files, 'document', 'documents')}, ${p.size}, ${p.date}`,
	docsMissing: (n: number) =>
		`${n} ${plural(n, 'document non publié', 'documents non publiés')} par le SIA.`,

	// Relief
	terrainLegend: 'Relief',
	terrainPacks: {
		fr: {
			name: 'Relief de la France',
			note: 'France métropolitaine et Corse, avec au moins 20 NM au-delà des frontières et des côtes.',
		},
		'fr-overseas': {
			name: 'Relief de l’outre-mer',
			note: 'Guadeloupe, Martinique, Saint-Martin, Saint-Barthélemy, Guyane, La Réunion, Mayotte, Nouvelle-Calédonie, Polynésie française, Wallis-et-Futuna, Saint-Pierre-et-Miquelon.',
		},
	},
	terrainSubject: 'Couloirs des routes',
	terrainScope: (p: { routes: number; radius: number }) =>
		`${p.routes} ${plural(p.routes, 'route', 'routes')}, couloir de ${p.radius}\u202fNM`,
	terrainScopePacked: (p: { routes: number; radius: number; packed: number }) =>
		`${p.routes} ${plural(p.routes, 'route', 'routes')}, couloir de ${p.radius}\u202fNM, ${p.packed} ${plural(p.packed, 'tuile', 'tuiles')} dans le relief téléchargé`,
	terrainInPacks: 'Dans le relief téléchargé',
	terrainEstimate: (p: { tiles: number; size: string }) => `${p.tiles} ${plural(p.tiles, 'tuile', 'tuiles')}, environ ${p.size}`,
	terrainNoRoute:
		'Préparez une route d’au moins deux points de cheminement pour enregistrer son relief.',
	terrainRemoveConfirm:
		'Supprimer tout le relief enregistré\u202f? Les altitudes minimales, le profil vertical et les alertes de relief nécessiteraient de nouveau une connexion.',
	terrainRemoveConfirmPacked:
		'Supprimer tout le relief enregistré\u202f? Hors du relief téléchargé, les altitudes minimales, le profil vertical et les alertes de relief nécessiteraient de nouveau une connexion.',

	// Réglages
	settingsLegend: 'Réglages',
	autoUpdate: 'Mettre à jour automatiquement en Wi-Fi',
	autoUpdateNote:
		'Une nouvelle édition de ce que garde cet appareil se télécharge toute seule en Wi-Fi, entre deux vols.',
	mobileData: 'Télécharger sur les données mobiles sans demander',
	mobileDataNote:
		'Sinon l’application demande avant un téléchargement important, et se met en pause quand le téléphone quitte le Wi-Fi.',

	// Stockage
	storageTilesNote:
		'Ce que vous avez consulté reste disponible hors ligne. Il s’efface tout seul quand le cache est plein.',
	clear: 'Vider',
	clearTilesConfirm:
		'Vider les tuiles de carte en cache\u202f? Les téléchargements ne sont pas affectés.',
} satisfies Messages['offline'];
