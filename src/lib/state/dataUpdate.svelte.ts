/* The Android application's datasets (docs/data-updates.md, "The check" and
 * "What the pilot sees"): the generation the store holds, whether the site
 * serves a newer one, and the download the pilot asks for. The shell's boot
 * reads the generation the store holds (holdDataSession), which asks no
 * network, and the native boot gate starts the rest once the recorder's
 * reconcile has settled (native/init.ts): the phase is off until then. The
 * web and the NOTAM Viewer start neither. Every check runs from that gate
 * or an event handler and reads flightUnderWay first: none runs in flight.
 *
 * Three things are read where they live rather than kept here: whether the
 * download waits or runs is the offline queue's (dataBusy), and whether a
 * generation waits for a reload is the store's (reloadPending), so neither
 * can be left behind by a path that forgot to say so. */

import { MAX_AHEAD_MS } from '$lib/data/airacValidity';
import { parseEffectiveMs } from '$lib/data/airac';
import {
	generationDate,
	isNewer,
	manifestChanges,
	manifestValidUntil,
	MANIFEST_NAME,
	parseManifest,
	type DataManifest,
	type ManifestChanges,
} from '$lib/data/dataManifest';
import { DATA_SITE } from '$lib/net/endpoints';
import { DataDownloadError, runDataDownload, sha256Hex, type DownloadDeps, type DownloadFailure } from '$lib/offline/dataDownload';
import {
	commitGeneration,
	committedGeneration,
	missingContent,
	putContent,
	sessionPin,
	storedContent,
	type Pin,
} from '$lib/offline/dataStore';
import { quotaAllows } from '$lib/offline/quota';
import { setDataValidity, setNoData } from './data.svelte';
import { retryDataNow } from './dataRetry.svelte';
import { flightUnderWay } from './navRecording.svelte';
import { cancelDownload, enqueueDownload, isQueued, isRunning } from './offlineQueue.svelte';

/** How long a successful check stands before a return to the foreground,
 *  or the network's, asks again. */
export const CHECK_EVERY_MS = 6 * 3_600_000;

/** How long a check waits for the site's manifest. */
export const CHECK_WAIT_MS = 30_000;

/** The download's place on the offline queue. */
export const DATA_JOB = { kind: 'data', id: 'datasets' } as const;

/** Where the datasets stand between downloads: no store, a store or a site
 *  too new for this application, no data yet, current, newer data on the
 *  site, or the last download failed. */
export type DataPhase = 'off' | 'unavailable' | 'too-old' | 'none' | 'current' | 'available' | 'failed';

/** What the site serves beyond the store. */
export interface DataOffer {
	changes: ManifestChanges;
	/** The site's generation, by its build. */
	builtAt: string;
	/** The site's generation's date: its newest sidecar build. */
	asOf: string | null;
	/** The next AIRAC cycle it brings, an ISO day, null for none. */
	cycle: string | null;
}

export const dataUpdate = $state<{
	phase: DataPhase;
	/** The generation this session reads, null for none. */
	session: DataManifest | null;
	/** The newest the store holds: the session's, or one committed since. */
	stored: DataManifest | null;
	offer: DataOffer | null;
	/** The running download's bytes, null before its files. */
	progress: { done: number; total: number } | null;
	/** The running download waits for the site to settle. */
	settling: boolean;
	/** Why the last download stopped, and the HTTP status the site
	 *  answered with when it did. */
	failure: { kind: DownloadFailure; status: number | null } | null;
	checking: boolean;
	/** When the site last answered, and when it was last asked. */
	checkedAt: number | null;
	askedAt: number | null;
	/** What the last check found: the site unreached, or answering with
	 *  no manifest it could read, its HTTP status in checkStatus. */
	checkOutcome: 'current' | 'found' | 'unreachable' | 'refused' | null;
	checkStatus: number | null;
	/** The pilot asked for a download, which a network failure resumes once
	 *  the network returns. */
	asked: boolean;
	/** Downloads asked this session: a check that one overtook only dates
	 *  itself, and the first start's question is answered by any. */
	downloads: number;
}>({
	phase: 'off',
	session: null,
	stored: null,
	offer: null,
	progress: null,
	settling: false,
	failure: null,
	checking: false,
	checkedAt: null,
	askedAt: null,
	checkOutcome: null,
	checkStatus: null,
	asked: false,
	downloads: 0,
});

/** The download is on the offline queue, waiting or running. */
export function dataBusy(): boolean {
	return isRunning(DATA_JOB) || isQueued(DATA_JOB);
}

/** The store holds a newer generation than this session reads: a reload
 *  away. */
export function reloadPending(): boolean {
	const { session, stored } = dataUpdate;
	return session !== null && stored !== null && stored.builtAt !== session.builtAt;
}

/** The phase a session rests in with no download and no failure. */
function resting(): DataPhase {
	return dataUpdate.session === null ? 'none' : dataUpdate.offer ? 'available' : 'current';
}

/** The AIRAC cycle an update brings: the latest effective date among its
 *  changed sidecars that moves its file to a cycle still to come, as its
 *  calendar day. Each file is weighed against its own stored date, so
 *  France's pre-release counts however late it lands after the others. */
function nextCycle(stored: DataManifest | null, site: DataManifest, names: readonly string[], nowMs: number): string | null {
	let best: number | null = null;
	for (const name of names) {
		const e = site.files[name]?.effective;
		const ms = e ? parseEffectiveMs(e) : null;
		if (ms === null || ms <= nowMs || ms > nowMs + MAX_AHEAD_MS) {
			continue;
		}
		const before = stored?.files[name]?.effective;
		if (before && parseEffectiveMs(before) === ms) {
			continue;
		}
		if (best === null || ms > best) {
			best = ms;
		}
	}
	return best === null ? null : new Date(best).toISOString().slice(0, 10);
}

/** What the session's generation tells the rest of the app: the data's
 *  date, and whether the retry banner stands aside, every read failing
 *  with no data. */
function holdSession(p: Pin): void {
	if (p.state === 'ready') {
		dataUpdate.session = p.manifest;
		dataUpdate.stored ??= p.manifest;
		setNoData(false);
		setDataValidity(manifestValidUntil(p.manifest));
		return;
	}
	setNoData(true);
	setDataValidity(null);
}

/** A slow store's answer, once it comes: the session's generation unless a
 *  download adopted one meanwhile, the reads having taken it as it landed.
 *  The phase moves only from none, a failure or a format verdict standing,
 *  and the retry banner stands aside until the reads that failed waiting
 *  for it, asked again, have landed. */
function holdLatePin(p: Pin): void {
	if (dataUpdate.session !== null || p.state !== 'ready') {
		return;
	}
	dataUpdate.session = p.manifest;
	dataUpdate.stored ??= p.manifest;
	setDataValidity(manifestValidUntil(p.manifest));
	if (dataUpdate.phase === 'none') {
		dataUpdate.phase = resting();
	}
	void retryDataNow().finally(() => setNoData(false));
}

let boot: Promise<Pin> | null = null;

/** Read the generation the store holds, at the shell's boot: a local read,
 *  whatever the flight, and the reads answer from that generation already.
 *  A store slower than PIN_WAIT_MS reads as none, its answer held once it
 *  comes (holdLatePin). The phase stays off until the gate. */
export function holdDataSession(): Promise<Pin> {
	boot ??= sessionPin()
		.catch((): Pin => {
			void sessionPin(Infinity).then(holdLatePin);
			return { state: 'none' };
		})
		.then((p) => {
			if (dataUpdate.session === null) {
				holdSession(p);
			}
			return p;
		});
	return boot;
}

let started = false;

/** The phase, a first check, and the handlers asking again. Called once,
 *  by the native boot gate. */
export async function startDataUpdates(): Promise<void> {
	if (started) {
		return;
	}
	started = true;
	const pin = await holdDataSession();
	if (dataUpdate.phase === 'off') {
		dataUpdate.phase = dataUpdate.session !== null ? resting() : pin.state === 'ready' ? 'none' : pin.state;
	}
	try {
		const committed = await committedGeneration();
		if (committed && (dataUpdate.stored === null || isNewer(dataUpdate.stored, committed))) {
			dataUpdate.stored = committed;
		}
	} catch {
		/* the session's stands */
	}
	if (typeof window !== 'undefined') {
		window.addEventListener('online', onOnline);
	}
	if (typeof document !== 'undefined') {
		document.addEventListener('visibilitychange', onVisible);
	}
	await checkForUpdate();
}

/** A site that answered a check with no manifest it could read: an HTTP
 *  status, else a body that does not parse. */
class CheckRefused extends Error {
	readonly status: number | null;

	constructor(message: string, status: number | null) {
		super(message);
		this.status = status;
	}
}

// i18n-ignore-start: wire diagnostics, stay EN (docs/i18n.md rule 7)
async function siteManifest(): Promise<DataManifest | 'too-new'> {
	const url = `${DATA_SITE}/data/${MANIFEST_NAME}`;
	const ctrl = new AbortController();
	// Raced as well as passed on, so a fetch that ignores its signal still
	// lets the check go.
	const late = new Promise<never>((_, reject) => {
		ctrl.signal.addEventListener(
			'abort',
			() => reject(ctrl.signal.reason instanceof Error ? ctrl.signal.reason : new TypeError(`${url}: aborted`)),
			{ once: true },
		);
	});
	late.catch(() => {});
	const timer = setTimeout(() => ctrl.abort(new TypeError(`${url}: no answer in ${CHECK_WAIT_MS / 1000} s`)), CHECK_WAIT_MS);
	try {
		const res = await Promise.race([fetch(url, { cache: 'no-cache', signal: ctrl.signal }), late]);
		if (!res.ok) {
			throw new CheckRefused(`${url}: HTTP ${res.status}`, res.status);
		}
		const text = await Promise.race([res.text(), late]);
		// A web page where the manifest was due is a captive portal's: the
		// site unreached, as the download reads it.
		if (/^\uFEFF?\s*</.test(text)) {
			throw new TypeError(`${url}: a web page where the manifest was due`);
		}
		let doc: unknown;
		try {
			doc = JSON.parse(text);
		} catch {
			throw new CheckRefused(`${url}: no JSON`, null);
		}
		const m = parseManifest(doc);
		if (m === null) {
			throw new CheckRefused(`${url}: not a manifest`, null);
		}
		return m;
	} finally {
		clearTimeout(timer);
	}
}
// i18n-ignore-end

/** What repairing the stored generation costs: the files whose content a
 *  read found missing, less what the store holds again. */
function repair(site: DataManifest, present: ReadonlySet<string>): ManifestChanges | null {
	const lost = missingContent();
	const names = Object.keys(site.files).filter((n) => lost.has(site.files[n].sha256));
	if (names.length === 0) {
		return null;
	}
	const left = new Map(names.map((n) => [site.files[n].sha256, site.files[n]] as const).filter(([sha]) => !present.has(sha)));
	const bytes = [...left.values()].reduce((b, e) => b + e.size, 0);
	const wire = [...left.values()].reduce((b, e) => b + e.wire, 0);
	return { names, bytes, wire };
}

/** The site's manifest the offer was weighed on, for weighing it again. */
let offerSite: DataManifest | null = null;

/** What the site's generation brings over the store's, its size less the
 *  content the store holds. */
async function changesFrom(site: DataManifest): Promise<ManifestChanges | null> {
	const stored = dataUpdate.stored;
	const present = await storedContent().catch((): ReadonlySet<string> => new Set());
	return manifestChanges(stored, site, present) ?? (stored && site.builtAt === stored.builtAt ? repair(site, present) : null);
}

/** The offer's size once a download stopped: what it kept is no longer
 *  to fetch. */
async function resizeOffer(): Promise<void> {
	const offer = dataUpdate.offer;
	const site = offerSite;
	if (offer === null || site === null || site.builtAt !== offer.builtAt) {
		return;
	}
	const changes = await changesFrom(site);
	if (dataUpdate.offer === offer && changes !== null) {
		dataUpdate.offer = { ...offer, changes };
	}
}

/** A download the pilot asked for, which the network stopped. */
const resumable = (): boolean => dataUpdate.asked && dataUpdate.phase === 'failed' && dataUpdate.failure?.kind === 'network';

/** Ask the site whether it serves newer data than the store holds, and
 *  keep what it said. Stands down in flight, while another check or the
 *  download runs, and before the boot gate started this module. */
export async function checkForUpdate(): Promise<void> {
	if (!started || flightUnderWay() || dataUpdate.checking || dataBusy()) {
		return;
	}
	dataUpdate.checking = true;
	const seq = dataUpdate.downloads;
	let resume = false;
	try {
		dataUpdate.askedAt = Date.now();
		const site = await siteManifest();
		dataUpdate.checkedAt = Date.now();
		if (seq !== dataUpdate.downloads) {
			// Overtaken by a download: the site answered, which an earlier
			// check that went unanswered no longer says otherwise.
			if (dataUpdate.checkOutcome === 'unreachable') {
				dataUpdate.checkOutcome = null;
			}
			return;
		}
		if (site === 'too-new') {
			dataUpdate.offer = null;
			dataUpdate.phase = 'too-old';
			dataUpdate.checkOutcome = 'found';
			return;
		}
		const offered = dataUpdate.offer;
		if (offered !== null && Date.parse(site.builtAt) < Date.parse(offered.builtAt)) {
			// An edge still serving an older build than one already found:
			// the offer stands.
			return;
		}
		if (dataUpdate.phase === 'too-old') {
			// The store's generation is of a newer format, the site's one
			// this application reads: it downloads like a first one.
			dataUpdate.phase = dataUpdate.session ? 'current' : 'none';
		}
		resume = resumable();
		const stored = dataUpdate.stored;
		const changes = await changesFrom(site);
		if (seq !== dataUpdate.downloads) {
			return;
		}
		if (!changes) {
			dataUpdate.offer = null;
			offerSite = null;
			dataUpdate.checkOutcome = 'current';
		} else {
			dataUpdate.offer = {
				changes,
				builtAt: site.builtAt,
				asOf: generationDate(site),
				cycle: nextCycle(stored, site, changes.names, Date.now()),
			};
			offerSite = site;
			dataUpdate.checkOutcome = 'found';
		}
		if (dataUpdate.phase === 'current' || dataUpdate.phase === 'available' || (dataUpdate.phase === 'failed' && !resume)) {
			dataUpdate.phase = resting();
		}
	} catch (e) {
		if (e instanceof CheckRefused) {
			// The site answered: the check is dated, and its answer said.
			dataUpdate.checkedAt = Date.now();
			dataUpdate.checkOutcome = 'refused';
			dataUpdate.checkStatus = e.status;
		} else {
			dataUpdate.checkOutcome = 'unreachable';
		}
	} finally {
		dataUpdate.checking = false;
	}
	if (resume && !flightUnderWay()) {
		// The site answered: the network is back for the download asked.
		downloadData();
	}
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(resolve, ms);
		signal.addEventListener(
			'abort',
			() => {
				clearTimeout(timer);
				reject(signal.reason instanceof Error ? signal.reason : new DOMException('aborted', 'AbortError'));
			},
			{ once: true },
		);
	});
}

function deps(): DownloadDeps {
	return {
		site: DATA_SITE,
		fetch: (url, init) => fetch(url, init),
		stored: storedContent,
		put: putContent,
		commit: commitGeneration,
		held: async () => (await committedGeneration()) ?? dataUpdate.session,
		quotaAllows: (bytes) => quotaAllows(bytes),
		digest: sha256Hex,
		sleep,
		now: () => Date.now(),
	};
}

async function run(signal: AbortSignal, onProgress: (fraction: number) => void): Promise<void> {
	dataUpdate.progress = null;
	dataUpdate.settling = false;
	try {
		// The build the check offered: an edge still serving an older one
		// is waited out, never taken for the data being current.
		const want = dataUpdate.offer?.builtAt ?? null;
		const result = await runDataDownload(
			deps(),
			signal,
			(p) => {
				if (p.phase === 'files' || p.phase === 'waiting') {
					dataUpdate.progress = { done: p.done, total: p.total };
				}
				dataUpdate.settling = p.phase === 'waiting';
				const at = dataUpdate.progress;
				onProgress(at && at.total > 0 ? at.done / at.total : 0);
			},
			want,
		);
		dataUpdate.asked = false;
		dataUpdate.failure = null;
		dataUpdate.offer = null;
		dataUpdate.checkedAt = dataUpdate.askedAt = Date.now();
		dataUpdate.checkOutcome = 'current';
		if (result === null) {
			dataUpdate.phase = resting();
			return;
		}
		if (dataUpdate.stored === null || !isNewer(result.manifest, dataUpdate.stored)) {
			dataUpdate.stored = result.manifest;
		}
		const own = dataUpdate.session?.builtAt === result.manifest.builtAt;
		if (!result.adopted && !own) {
			// A newer generation, a reload away (reloadPending).
			dataUpdate.phase = 'current';
			return;
		}
		// The session held no data, or this was its own generation made
		// whole: it reads it at once, and every read waiting on it is asked
		// again. The retry banner stands aside until those reads landed.
		dataUpdate.session = result.manifest;
		setDataValidity(manifestValidUntil(result.manifest));
		dataUpdate.phase = 'current';
		void retryDataNow().finally(() => setNoData(false));
	} catch (e) {
		void resizeOffer();
		if (signal.aborted) {
			dataUpdate.phase = resting();
			throw e;
		}
		const kind: DownloadFailure = e instanceof DataDownloadError ? e.failure : 'store';
		dataUpdate.failure = { kind, status: e instanceof DataDownloadError ? e.status : null };
		dataUpdate.phase = kind === 'too-new' ? 'too-old' : 'failed';
		throw e;
	} finally {
		dataUpdate.progress = null;
		dataUpdate.settling = false;
	}
}

/** The pilot's Update or Download: the download at the head of the
 *  offline queue, once. */
export function downloadData(): void {
	if (!started || dataBusy()) {
		return;
	}
	dataUpdate.downloads++;
	dataUpdate.asked = true;
	if (dataUpdate.phase === 'failed') {
		dataUpdate.failure = null;
		dataUpdate.phase = resting();
	}
	// Sized as the offer quotes it, what crosses the network: the band's
	// figures then follow the "about 3 MB" the row and the question said.
	enqueueDownload(DATA_JOB, { sizeBytes: dataUpdate.offer?.changes.wire ?? null, localBytes: 0, run }, { first: true });
}

/** Stop the download: what it kept stays for the next one. */
export function cancelDataDownload(): void {
	dataUpdate.asked = false;
	cancelDownload(DATA_JOB);
}

/** An update waiting: the site serves a newer generation than the one
 *  this session reads, and no download of it is under way. */
export function dataUpdateWaiting(): boolean {
	return (
		dataUpdate.session !== null &&
		dataUpdate.offer !== null &&
		!dataBusy() &&
		!reloadPending() &&
		(dataUpdate.phase === 'available' || dataUpdate.phase === 'failed')
	);
}

const SUPAIP_LIST = 'fr-supaip.json';

/** What cures a SUP AIP list the briefing finds short (the verdict's
 *  supaip reason): the generation committed with a newer French list, a
 *  reload away, or the waiting update carrying one. A generation waiting
 *  for Reload comes before the next offer, so with an offer carrying the
 *  list behind it, the cure starts with the reload. None in flight, and
 *  none wherever the shell's updates never started. */
export function supaipCure(): 'update' | 'reload' | null {
	if (flightUnderWay()) {
		return null;
	}
	const inUse = dataUpdate.session?.files[SUPAIP_LIST]?.sha256;
	const stored = dataUpdate.stored?.files[SUPAIP_LIST]?.sha256;
	const offered = dataUpdate.offer?.changes.names.includes(SUPAIP_LIST) === true;
	if (reloadPending() && !dataBusy()) {
		return (stored !== undefined && stored !== inUse) || offered ? 'reload' : null;
	}
	return dataUpdateWaiting() && offered ? 'update' : null;
}

/** A check worth making: none made, the last one unanswered, or the last
 *  answer CHECK_EVERY_MS old, or later than now on a clock set back since. */
function checkDue(): boolean {
	const at = dataUpdate.checkedAt;
	const now = Date.now();
	return at === null || dataUpdate.checkOutcome === 'unreachable' || now - at >= CHECK_EVERY_MS || now < at;
}

/** The network or the screen back: the download the network stopped
 *  resumes, else a check runs when one is due. None in flight. */
function askAgain(): void {
	if (flightUnderWay()) {
		return;
	}
	if (resumable()) {
		downloadData();
		return;
	}
	if (checkDue()) {
		void checkForUpdate();
	}
}

function onOnline(): void {
	askAgain();
}

function onVisible(): void {
	if (document.visibilityState === 'visible') {
		askAgain();
	}
}
