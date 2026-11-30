/* Miroir français de ../en/flights.ts.
 *
 * Trois actions distinctes, à ne pas confondre. Le GPS ENREGISTRE une
 * trace (Recording). Un vol se CLASSE dans la bibliothèque (add). Un plan
 * de vol s'ENREGISTRE dans vos plans (Save), toujours avec son objet, pour
 * ne jamais se lire comme l'enregistrement de la trace. */

import type { Messages } from '../en';

export const flights = {
	title: 'Vols',
	datumBatchNote: (count: number): string =>
		`S’applique à tous les fichiers de cet import qui ne l’indiquent pas (${count}).`,
	empty: 'Aucun vol classé pour l’instant. Un enregistrement arrêté ou une trace importée comportant un décollage est classé ici automatiquement.',
	loading: 'Chargement des vols…',
	colDate: 'Date',
	colDeparture: 'Départ',
	colArrival: 'Arrivée',
	colTotal: 'Total',
	colTotalTip: 'De cale à cale (temps de vol FCL.010), tel que la trace GPS le montre.',
	colLandings: 'LDG',
	colLandingsTip:
		'Atterrissages du vol, ceux de nuit entre parenthèses\u202f: l’atterrissage final plus les posés-décollés détectés en route.',
	colNight: 'Nuit',
	colRoute: 'Route',
	touchedTip: 'Posé ici',
	sameOuting: 'Même trace que le vol ci-dessus',
	inFlight: 'En vol',
	inFlightTip:
		'Enregistrement en cours. Le vol sera classé ici à la fin de l’enregistrement.',
	recordingChip: 'Enregistrement',
	recordingChipTip: 'Enregistrement en cours, pas encore en vol.',
	scopeLabel: 'Période',
	scopeAll: 'Tous les vols',
	scopeAllShort: 'tous les vols',
	totalsLabel: (scope: string): string => `Totaux, ${scope}`,
	load: 'Ouvrir en rejeu',
	unloadTrace: 'Retirer la trace chargée du rejeu',
	unloadTraceWithPlan: 'Retirer la trace et son plan de l’espace de travail',
	openWithPlan: 'Ouvrir en rejeu avec son plan',
	openWithPlanFailed: (detail: string): string =>
		`Le plan du vol n’a pas pu être chargé\u202f: ${detail}`,
	loadBusy: 'Arrêtez d’abord l’enregistrement',
	pointsMissing: 'La trace de ce vol n’est plus sur cet équipement.',
	deleteRow: 'Supprimer',
	deleteConfirm: 'Supprimer ce vol\u202f? Sa trace est retirée de cet équipement.',
	deleteConfirmAction: 'Supprimer',
	addTrace: 'Ajouter la trace chargée à la bibliothèque',
	addTraceTip:
		'Ajoute la trace chargée à la bibliothèque des vols. Les imports et les enregistrements arrêtés s’y classent d’eux-mêmes. Utilisez ce bouton s’il en manque un.',
	addTraceDone: 'Trace ajoutée à la bibliothèque.',
	addTraceNoFlight: 'Aucun vol à ajouter\u202f: cette trace ne comporte aucun décollage détecté.',
	archiveFailed: (detail: string): string =>
		`Le vol n’a pas pu être stocké sur cet équipement\u202f: ${detail}. La trace reste chargée\u202f: libérez de l’espace puis ajoutez-la de nouveau pour la conserver.`,
	exportMenu: 'Exporter et imprimer',
	exportBundle: 'Tout exporter (ZIP)',
	exportBundleTip:
		'Toute la bibliothèque en un seul fichier\u202f: chaque trace dans son propre format, le carnet CSV, vos plans de vol enregistrés et vos propres avions. Ouvrez-le sur un autre appareil pour tout y retrouver.',
	exportTracesZip: (format: string): string => `Exporter toutes les traces (ZIP, ${format})`,
	exportTracesZipTip: (format: string): string =>
		`Chaque trace de la bibliothèque en fichier ${format}, dans une archive ZIP.`,
	exportTracesZipOwn: 'Exporter toutes les traces (ZIP)',
	exportTracesZipTipOwn:
		'Chaque trace de la bibliothèque dans une archive ZIP. Chacune garde son propre format\u202f: une trace importée est exportée telle quelle, une trace enregistrée dans le format indiqué dans les Réglages.',
	exportPlansZip: 'Exporter tous les plans (ZIP)',
	exportPlansZipTip: 'Chaque plan enregistré, en fichier de routes, dans une archive ZIP.',
	exportCsvAll: 'Tout exporter en CSV de carnet de vol',
	exportCsvAllTip:
		'Tous les vols de la bibliothèque en lignes au format AMC1 FCL.050, du plus ancien au plus récent (en-têtes en anglais, heures UTC). Vérifiez et corrigez avant report au carnet de vol.',
	exportFailed: (detail: string): string => `L’export a échoué\u202f: ${detail}`,
	exportNothing: 'Rien à exporter dans cette vue.',
	importAll: 'Importer des vols…',
	importAllTip:
		'Sélectionnez des traces GPX, des fichiers de routes et des CSV de carnet de vol, ensemble ou dans n’importe quel ordre\u202f: chaque trace comportant un décollage est classée, appariée automatiquement au plan qu’elle a suivi. Les fichiers de routes rejoignent vos plans enregistrés pour les imports suivants, et les lignes du carnet complètent les vols sans trace.',
	importProgress: (done: string, total: string): string => `Import en cours… ${done}/${total}`,
	importNoTakeoff: (file: string): string => `${file}\u202f: aucun décollage détecté, non classé`,
	importNoClock: (file: string): string => `${file}\u202f: aucune heure dans ce fichier, non classé`,
	importInvalid: (file: string, detail: string): string => `${file}\u202f: ${detail}`,
	importStoreFailed: (file: string, detail: string): string =>
		`${file}\u202f: n’a pas pu être stocké sur cet équipement\u202f: ${detail}`,
	importDatumDeclined: (file: string): string =>
		`${file}\u202f: rien n’a été classé, la référence des altitudes n’a pas été indiquée`,
	importUnsupported: (file: string): string =>
		`${file}\u202f: ni trace, ni fichier de routes, ni CSV de carnet de vol`,
	importAircraftAdded: (n: string, kept: string): string =>
		Number(kept) > 0
			? `${n} avion${Number(n) > 1 ? 's ajoutés' : ' ajouté'} à votre flotte. ${kept} que vous aviez déjà ${Number(kept) > 1 ? 'ont' : 'a'} été conservé${Number(kept) > 1 ? 's' : ''}.`
			: `${n} avion${Number(n) > 1 ? 's ajoutés' : ' ajouté'} à votre flotte.`,
	importAircraftKept: (n: string): string =>
		`${n} avion${Number(n) > 1 ? 's étaient déjà' : ' était déjà'} dans votre flotte et ${Number(n) > 1 ? 'ont' : 'a'} été conservé${Number(n) > 1 ? 's' : ''}.`,
	importAircraftNotSaved: (n: string): string =>
		`${n} avion${Number(n) > 1 ? 's n’ont' : ' n’a'} pas pu être enregistré${Number(n) > 1 ? 's' : ''}\u202f: ce navigateur a refusé le stockage, ${Number(n) > 1 ? 'ils seront perdus' : 'il sera perdu'} au prochain rechargement.`,
	importPilotRestored: 'Informations de pilote restaurées.',
	importPilotKept: 'Les informations de pilote de cet appareil ont été conservées.',
	importTankedFuelRestored: (n: string, kept: string): string =>
		Number(kept) > 0
			? `Grade de carburant restauré pour ${n} avion${Number(n) > 1 ? 's' : ''}. ${kept} avion${Number(kept) > 1 ? 's ont' : ' a'} conservé le grade choisi sur cet appareil.`
			: `Grade de carburant restauré pour ${n} avion${Number(n) > 1 ? 's' : ''}.`,
	importTankedFuelKept: (n: string): string =>
		`${n} avion${Number(n) > 1 ? 's ont' : ' a'} conservé le grade de carburant choisi sur cet appareil.`,
	importPlansSaved: (count: string): string =>
		`Fichiers de routes ajoutés à vos plans enregistrés\u202f: ${count} (listés dans la vue Plans)`,
	importPlanUnusable: (file: string): string =>
		`${file}\u202f: aucune route exploitable dans ce fichier`,
	importLogbook: (file: string, added: string, total: string): string =>
		`${file}\u202f: ${added} vols du carnet sur ${total} ajoutés, le reste déjà couvert ou illisible`,
	viewsAria: 'Vues de la bibliothèque des vols',
	viewFlights: 'Vols',
	viewPlans: 'Plans',
	plansLoading: 'Chargement de vos plans enregistrés…',
	plansEmpty:
		'Aucun plan de vol enregistré pour l’instant. Pour ajouter le plan de vol à l’écran, utilisez Enregistrer comme nouveau plan, ci-dessus ou dans le menu du plan de vol. Le plan d’un vol effectué avec l’application, et les fichiers de routes que vous importez, s’ajoutent ici automatiquement.',
	colPlan: 'Plan',
	colPlanTip:
		'Le nom donné à ce plan, au-dessus de la route telle que l’appariement lit le fichier aujourd’hui, sur les données actuelles.',
	planRename: 'Renommer le plan',
	planNameLabel: 'Nom du plan',
	colPlanSaved: 'Enregistré',
	colPlanUsed: 'Vols',
	colPlanUsedTip:
		'Vols dont la trace correspond actuellement à ce plan. Le lien est dynamique\u202f: il se recalcule à chaque modification d’un plan enregistré.',
	planParseFailed: (detail: string): string => `Illisible\u202f: ${detail}`,
	planNoRoutes: 'Aucune route exploitable sur les données actuelles.',
	planDropped: (idents: string): string => `Non résolus\u202f: ${idents}`,
	planActivate: 'Ouvrir le plan de vol',
	planActivateTip:
		'Ouvre ce plan comme plan de vol à l’écran, qu’il remplace. La copie enregistrée ne change que lorsque vous enregistrez.',
	planActiveDirtyTip:
		'Le plan de vol à l’écran, avec des modifications non enregistrées. Enregistrez-le ici ou depuis le menu du plan de vol.',
	planActiveLossyTip:
		'Cette copie a perdu des points à son ouverture, elle diffère donc du plan enregistré. L’enregistrer remplace l’original plus complet.',
	planDeactivate: 'Fermer le plan de vol',
	planDeactivateTip:
		'Ferme ce plan et repart d’un plan vide. L’entrée enregistrée est conservée, et une seule annulation rétablit les routes.',
	planStoreRow: 'Enregistrer le plan de vol',
	storeFailed: (detail: string): string => `Échec de l’enregistrement du plan\u202f: ${detail}`,
	plansLoadFailed: (detail: string): string => `Le plan n’a pas pu être chargé\u202f: ${detail}`,
	plansDownload: 'Télécharger le fichier',
	plansDelete: 'Supprimer le plan de vol',
	plansDeleteConfirm:
		'Supprimer ce plan de vol\u202f? Les vols qui y sont liés se détachent (le lien est dynamique). Leurs traces restent dans la bibliothèque.',
} satisfies Messages['flights'];
