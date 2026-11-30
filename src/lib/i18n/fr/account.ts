/* Domaine compte et synchronisation\u202f; miroir de ../en/account.ts. */

import type { Messages } from '../en';
import type { Holdings } from '$lib/state/syncRegistry';
import { intFormat } from '../intl';
import { andList, plural } from './plural';

export const account = {
	title: 'Compte',

	emailLabel: 'Adresse e-mail',
	sendCode: 'Recevoir un code',
	sending: 'Envoi',
	codeLabel: 'Code de connexion',
	codeSent: (email: string) => `Un code à 6 chiffres a été envoyé à ${email}. Il expire dans 10 minutes.`,
	codeHint: 'La première connexion crée votre compte.',
	devCodeHint: 'Service local de développement\u202f: aucun courriel n’est envoyé, le code est 000000.',
	staySignedIn: 'Rester connecté sur cet appareil',
	staySignedInTip: 'Laissez la case décochée sur un ordinateur partagé\u202f: la session se termine alors d’elle-même, et vos données et vos réglages quittent la machine avec elle.',
	signInAction: 'Se connecter',
	turnstileFailed: 'Le défi Turnstile n’a pas pu se charger. Vérifiez votre connexion, puis fermez et rouvrez cette fenêtre.',
	back: 'Retour',
	verifying: 'Vérification',

	signedInAs: (email: string) => `Connecté en tant que ${email}`,
	sharedSession: 'Session sur ordinateur partagé',
	statusNever: 'Jamais synchronisé',
	statusSyncing: 'Synchronisation',
	statusSyncingProgress: (done: number, total: number) =>
		`Synchronisation (${done}/${total} téléversés)`,
	statusFetchingTraces: (done: number, total: number) =>
		`Téléchargement des traces (${done}/${total})`,
	statusSynced: (ago: string) => `Synchronisé ${ago}`,
	justNow: 'à l’instant',
	minutesAgo: (n: number) => `il y a ${n} ${plural(n, 'minute', 'minutes')}`,
	hoursAgo: (n: number) => `il y a ${n} ${plural(n, 'heure', 'heures')}`,
	syncNow: 'Synchroniser maintenant',
	storageLine: (used: string, quota: string) => `${used} sur ${quota} utilisés`,
	pendingLine: (n: number) => `${n} ${plural(n, 'modification', 'modifications')} à téléverser`,
	unadoptedLine: (n: number) =>
		`${n} ${plural(n, 'élément de cet appareil n’est pas', 'éléments de cet appareil ne sont pas')} dans votre compte.`,
	unadoptedAdd: 'Les ajouter à mon compte',

	mergeAsk: (n: number) =>
		`Cet appareil contient ${n} ${plural(n, 'élément', 'éléments')} (plans, vols, avions) absents de votre compte. Les ajouter à votre compte\u202f?`,
	mergeDifferentAccount:
		'Cet appareil a été utilisé en dernier par un autre compte\u202f: ces données peuvent appartenir à un autre pilote.',
	mergeAdd: 'Ajouter à mon compte',
	mergeNotNow: 'Pas maintenant',

	devices: 'Vos appareils',
	deviceCurrent: 'cet appareil',
	deviceRevoke: 'Déconnecter',
	deviceRevokeLabel: (name: string) => `Déconnecter ${name}`,
	renameDevice: 'Renommer cet appareil',
	modePersonal: 'personnel',
	modeShared: 'ordinateur partagé',
	deviceSeen: (date: string) => `vu le ${date}`,
	deviceSignedIn: (date: string) => `connecté le ${date}`,

	dataLegend: 'Vos données',
	deleteLegend: 'Supprimer le compte',
	holdings: (h: Holdings) => {
		const n = (x: number): string => intFormat('fr').format(x);
		const parts = [
			h.plans > 0 ? `${n(h.plans)} ${plural(h.plans, 'plan enregistré', 'plans enregistrés')}` : '',
			h.outings > 0 ? `${n(h.outings)} ${plural(h.outings, 'vol', 'vols')}` : '',
			h.aircraft > 0 ? `${n(h.aircraft)} ${plural(h.aircraft, 'avion', 'avions')}` : '',
			h.pilot ? 'vos informations de pilote' : '',
		].filter((p) => p !== '');
		if (parts.length > 0) {
			return `Votre compte contient ${andList(parts)}.`;
		}
		return h.grades ? 'Votre compte contient vos grades de carburant.' : 'Votre compte ne contient encore rien.';
	},
	openLibrary: 'Ouvrir la bibliothèque des vols',
	termsLink: 'Conditions d’utilisation',

	signOut: 'Se déconnecter',
	signOutKeep: 'Vos plans, vols, avions et informations de pilote restent sur cet appareil.',
	signOutRemoves:
		'Vos plans, vols, avions et informations de pilote quittent cet appareil. Votre compte conserve ce qui a été téléversé.',
	deleteRemoves: 'Vos plans, vols, avions et informations de pilote quittent cet appareil.',
	signOutWipeOption: 'Retirer mes données de cet appareil',
	signOutShared: 'La déconnexion retire vos données et vos réglages de cet ordinateur partagé.',
	signOutPending: (n: number) =>
		`${n} ${plural(n, 'modification non téléversée sera perdue', 'modifications non téléversées seront perdues')} sur cet appareil.`,
	pendingUnknown:
		'Impossible de vérifier que tout est envoyé. Les modifications non envoyées seraient perdues sur cet appareil.',
	signOutUnfiled: 'Un vol enregistré sur cet appareil n’est pas dans la bibliothèque des vols et sera perdu.',
	signOutAction: 'Se déconnecter',
	signingOut: 'Déconnexion',
	recordingBlocked: 'Indisponible pendant un enregistrement.',
	recordingElsewhere: 'Indisponible pendant un enregistrement dans un autre onglet.',
	expiredSharedPending: 'Cette session partagée est terminée avec des modifications non téléversées.',
	expiredSharedSignIn: 'Reconnectez-vous avec la même adresse pour les conserver.',
	authExpired: 'Session expirée. Reconnectez-vous pour continuer la synchronisation. Tout continue de fonctionner sur cet appareil en attendant.',

	manageAccount: 'Gérer votre compte',
	sessionEnds: (utc: string, local: string, dated: boolean) =>
		`Cette session se termine d’elle-même ${dated ? 'le' : 'à'} ${utc} (${local}).`,

	signOutEverywhere: 'Se déconnecter partout',
	deleteAccount: 'Supprimer mon compte',
	sudoIntro: (email: string) => `Pour confirmer, saisissez le code qui vient d’être envoyé à ${email}.`,
	sudoConfirm: 'Confirmer',
	confirming: 'Confirmation',
	sendingCode: 'Envoi d’un code',
	restoring: 'Annulation de la suppression',
	deleteExplain:
		'Votre compte et ses données sont effacés après 7 jours. D’ici là, vous pouvez le conserver\u202f: connectez-vous et choisissez "Annuler la suppression". Les copies sur vos appareils ne sont PAS retirées\u202f: chaque appareil conserve ses données et cesse simplement de se synchroniser.',
	deleteExplainShared:
		'Votre compte et ses données sont effacés après 7 jours. D’ici là, vous pouvez le conserver\u202f: connectez-vous et choisissez "Annuler la suppression". Cet ordinateur partagé oublie aussitôt les données de la session, comme à sa déconnexion. Vos autres appareils conservent leurs copies et cessent de se synchroniser.',
	deleteStaged: (date: string) =>
		`Suppression prévue le ${date}. Pour conserver le compte, connectez-vous avant cette date et choisissez "Annuler la suppression".`,
	deleteStagedSignedIn: (date: string | null) =>
		date !== null
			? `Suppression prévue le ${date}. Choisissez "Annuler la suppression" pour conserver le compte.`
			: 'Suppression prévue. Choisissez "Annuler la suppression" pour conserver le compte.',
	restoreAccount: 'Annuler la suppression',
	downloadAll: 'Télécharger une copie de mes données',
	downloadPreparing: 'Préparation de la copie',

	syncError: (code: string): string => {
		switch (code) {
			case 'quota-exceeded':
				return 'Quota de stockage dépassé. Supprimer des vols ou des plans libère de la place, la trace d’un vol environ 30 jours après la suppression.';
			case 'service-full':
				return 'Le service est complet et n’accepte pas de nouveau compte pour le moment.';
			case 'code-invalid':
				return 'Code erroné ou expiré.';
			case 'suspended':
				return 'Ce compte est suspendu.';
			case 'account-pending-delete':
				return 'Ce compte est en cours de suppression.';
			case 'rate-limited':
				return 'Trop de tentatives. Réessayez dans un instant.';
			case 'sudo-required':
				return 'Un code de confirmation récent est requis.';
			case 'blob-invalid':
				return 'Une trace n’a pas pu être téléchargée intacte.';
			case 'network':
				return 'Le service de compte est injoignable. Vérifiez votre connexion.';
			case 'internal':
				return 'Le service de compte a rencontré une erreur. Réessayez dans un instant.';
			case 'doc-too-large':
			case 'too-many-docs':
			case 'blob-too-large':
				return 'Un élément est trop volumineux pour être synchronisé.';
			default:
				return 'Erreur de synchronisation.';
		}
	},

	fetchTrace: 'Télécharger la trace',
	tracesToFetch: (n: number) =>
		`${n} ${plural(n, 'vol de votre compte a', 'vols de votre compte ont')} une trace qui n’est pas encore sur cet appareil.`,

	resetSignsOut: 'La réinitialisation déconnecte aussi cet appareil de son compte.',
	resetEndsShared:
		'La réinitialisation met aussi fin à cette session partagée\u202f: vos plans, vols, avions et informations de pilote quittent cet ordinateur, téléversés ou non, quels que soient les groupes conservés.',

	conflictCopy: (date: string) => `copie en conflit ${date}`,
} satisfies Messages['account'];
