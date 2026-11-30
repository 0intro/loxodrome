/* The flight plan as a DOCUMENT (docs/flights-library.md, "The plan-editing
 * loop"): saving it, opening another, naming it, downloading its file, and
 * the question asked before unsaved work, or a plan being flown, is
 * replaced. Every door that saves (the plan menu, the plan line, the Plans
 * view's row, the Flights header) and every one that replaces the plan on
 * screen (Open, an opened file, New, a flight opened with its plan) comes
 * through here, so the plan answers for itself the same way wherever it is
 * asked.
 *
 * The plan menu and the questions are PlanHost's to show: this module holds
 * them as data and codes, resolves them, and imports no component. A
 * question asked while another stands takes its place, the one it replaced
 * answering Cancel. */

import { fileName } from '$lib/files/fileName';
import { planFileSubject, routeEndpointLabel } from '$lib/route/routeLabel';
import { activationKept } from '$lib/ui/backClose';
import { downloadBlob } from '$lib/ui/dom';
import {
	activePlan,
	activePlanDirty,
	buildWorkspaceFileYaml,
	canStorePlan,
	hasStorableWorkspace,
	planStoringDone,
	planUnsaved,
	renamePlan,
	storePlan,
	storePlanAs,
	type StoreOutcome,
} from './activePlan.svelte';
import { ensureLinks } from './flightLinks.svelte';
import { openFlights } from './flightsModal.svelte';
import { flightUnderWay } from './navRecording.svelte';
import { tripLegs } from './planRows';
import { routes, setPlanName } from './route.svelte';
import { loadEmptyPlan } from './routeLoad.svelte';
import { restoreInFlight } from './routePersist';

/** What PlanHost asks: `replace` before unsaved work goes (Save and
 *  continue, Discard, Cancel), `flying` before a saved plan goes while a
 *  recording runs (Replace, Cancel), `lossy` before a copy that lost
 *  waypoints is saved over its fuller original, `conflict` before an entry
 *  that changed since it was opened is overwritten. */
export type PlanQuestion = 'replace' | 'flying' | 'lossy' | 'conflict';

/** `confirm` is the dialog's own action (Discard for `replace`, Replace for
 *  `flying`), `alt` the second answer (Save and continue). */
export type PlanAnswer = 'confirm' | 'alt' | 'cancel';

export type SaveOutcome =
	| { kind: 'saved'; asNew: boolean }
	/** Nothing to write: the saved entry already holds this plan, or there
	 *  is no route worth saving. */
	| { kind: 'unchanged' }
	| { kind: 'cancelled' }
	/** Cut short on every try (`tried`), or the plan on screen replaced
	 *  meanwhile: nothing written. */
	| { kind: 'aborted' }
	| { kind: 'failed'; detail: string };

/** A refusal the plan menu words: which action, and the raw upstream detail
 *  (docs/i18n.md rule 7). */
export interface PlanError {
	op: 'save' | 'download' | 'open';
	detail: string;
}

export const planDocument = $state<{
	question: PlanQuestion | null;
	/** A save is writing: its rows read busy. */
	saving: boolean;
	/** The download is building its file. */
	downloading: boolean;
	/** The receipt of the save just made, for about two seconds. */
	receipt: 'saved' | 'savedAs' | null;
	error: PlanError | null;
	/** The plan menu: a popup under its control on desktop, a sheet on
	 *  phones (HeadOverlay). */
	menuOpen: boolean;
	anchor: { x: number; y: number };
}>({
	question: null,
	saving: false,
	downloading: false,
	receipt: null,
	error: null,
	menuOpen: false,
	anchor: { x: 0, y: 0 },
});

/** How long a receipt stands. */
const RECEIPT_MS = 2000;

/** Stores a save tries while each is cut short (`tried`). */
const SAVE_TRIES = 3;

// Plain lets: nothing renders them (the openFile datumResolve idiom).
let answer: ((a: PlanAnswer) => void) | null = null;
let receiptTimer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<SaveOutcome> | null = null;
let renaming: Promise<void> | null = null;
let replaceSerial = 0;
let picker: (() => void) | null = null;
let pickKept: (() => boolean) | null = null;
let anchorOf: (() => { x: number; y: number }) | null = null;

function ask(q: PlanQuestion): Promise<PlanAnswer> {
	answer?.('cancel');
	planDocument.question = q;
	return new Promise((resolve) => {
		answer = resolve;
	});
}

/** PlanHost's buttons, Escape and the backdrop answer here. */
export function answerPlanQuestion(a: PlanAnswer): void {
	const resolve = answer;
	answer = null;
	planDocument.question = null;
	resolve?.(a);
}

/** The plan's route as the Plans row prints it, its trips alone
 *  ("LFPN → LFOZ / LFOZ → LFPN"), '' for a plan with no route. */
export function planChain(): string {
	const chain = routes.list
		.map((r) => ({ label: routeEndpointLabel(r, ''), alternate: r.alternate === true }))
		.filter((c) => c.label !== '');
	return tripLegs(chain)
		.map((c) => c.label)
		.join(' / ');
}

/** The plan's identity: its name, else its route. */
export function planIdentity(): string {
	return routes.planName ?? planChain();
}

/** Where the plan on screen stands, a code worded at render: no route to
 *  save, never saved, saved with edits, saved from a copy that lost
 *  waypoints, saved as it stands. */
export type PlanState = 'empty' | 'new' | 'dirty' | 'lossy' | 'saved';

export function planState(): PlanState {
	const src = activePlan.source;
	if (src == null) {
		return hasStorableWorkspace() ? 'new' : 'empty';
	}
	if (activePlanDirty()) {
		return 'dirty';
	}
	return src.lossy ? 'lossy' : 'saved';
}

/** Open the plan menu, anchored under the control that asked. */
export function openPlanMenu(anchor: { x: number; y: number }): void {
	planDocument.anchor = anchor;
	planDocument.menuOpen = true;
}

export function closePlanMenu(): void {
	planDocument.menuOpen = false;
}

function showReceipt(r: 'saved' | 'savedAs'): void {
	if (receiptTimer != null) {
		clearTimeout(receiptTimer);
	}
	planDocument.receipt = r;
	receiptTimer = setTimeout(() => {
		receiptTimer = null;
		planDocument.receipt = null;
	}, RECEIPT_MS);
}

async function store(run: () => Promise<StoreOutcome>): Promise<StoreOutcome> {
	planDocument.saving = true;
	try {
		return await run();
	} finally {
		planDocument.saving = false;
	}
}

/** A store, tried again while it is cut short and the plan on screen is
 *  still the one asked: another writer held the store a moment (the sync
 *  applier's put), or the plan changed in place under the rich build, which
 *  then builds the plan as it now stands. A replaced plan stops it. */
async function tried(run: () => Promise<StoreOutcome>): Promise<StoreOutcome> {
	const list = routes.list;
	const src = activePlan.source;
	let out = await run();
	for (let n = 1; n < SAVE_TRIES; n++) {
		if (out.kind === 'busy') {
			await planStoringDone();
		} else if (out.kind !== 'aborted' || routes.list !== list || activePlan.source !== src) {
			return out;
		}
		out = await run();
	}
	return out;
}

async function runSave(asNew: boolean): Promise<SaveOutcome> {
	// A rename in flight holds the catalog's store guard: let it land first.
	await renaming;
	planDocument.error = null;
	// The entry a save writes back over; none for a fork or a plan never
	// saved, which become a new entry.
	const back = asNew ? null : activePlan.source;
	const fork = back == null;
	if (fork ? !hasStorableWorkspace() : !canStorePlan()) {
		return { kind: 'unchanged' };
	}
	if (back?.lossy && (await ask('lossy')) !== 'confirm') {
		return { kind: 'cancelled' };
	}
	let out = await store(() => tried(fork ? storePlanAs : () => storePlan()));
	if (out.kind === 'conflict') {
		if ((await ask('conflict')) !== 'confirm') {
			return { kind: 'cancelled' };
		}
		out = await store(() => tried(() => storePlan({ force: true })));
	}
	switch (out.kind) {
		case 'stored':
			// The catalog changed: every trace's dynamic link recomputes.
			void ensureLinks();
			showReceipt(fork ? 'savedAs' : 'saved');
			return { kind: 'saved', asNew: fork };
		case 'failed':
			planDocument.error = { op: 'save', detail: out.detail };
			return out;
		case 'aborted':
		case 'busy':
			return { kind: 'aborted' };
		case 'conflict':
			// A forced store answers no conflict.
			// i18n-ignore: a broken invariant's diagnostic, never shown
			throw new Error('planDocument: conflict after a forced store');
		default: {
			const never: never = out;
			return never;
		}
	}
}

function join(run: () => Promise<SaveOutcome>): Promise<SaveOutcome> {
	running ??= run().finally(() => {
		running = null;
	});
	return running;
}

/** Save the plan on screen: over the entry it was opened from, or as a new
 *  entry when it was never saved. A save already running is joined. */
export function savePlan(): Promise<SaveOutcome> {
	return join(() => runSave(false));
}

/** PlanHost registers where the menu opens when no click placed it: under
 *  the chip, or over the phone's page. */
export function setPlanMenuAnchor(find: (() => { x: number; y: number }) | null): void {
	anchorOf = find;
}

/** The plan menu opened on its error line where no click placed it: under
 *  the chip, or over the phone's page (PlanHost's anchor). */
export function openPlanMenuOnError(): void {
	openPlanMenu(anchorOf?.() ?? { x: 12, y: 56 });
}

/** Save, answering where no menu row was clicked (Ctrl+S, the palette, the
 *  phone's plan line and app menu): a plan its entry already holds reads
 *  saved, as an editor's Save answers, and a failure calls `onFailure`, by
 *  default the plan menu opened on its error line, while the press's
 *  activation holds (ui/backClose.ts activationKept). A user Back or
 *  another push since the press spent it, and a menu opened then would make
 *  Chrome for Android's next Back skip the app's entries: the error waits
 *  on the menu's line for its next opening. */
export async function saveAndAnswer(onFailure: () => void = openPlanMenuOnError): Promise<void> {
	const kept = activationKept();
	const out = await savePlan();
	// Unchanged answers saved only over the plan its entry holds: a saved
	// plan emptied of its routes is unchanged too, nothing being storable.
	if (out.kind === 'unchanged' && planState() === 'saved') {
		showReceipt('saved');
	} else if (out.kind === 'failed' && kept()) {
		onFailure();
	}
}

/** Save the plan on screen as a new entry, whatever it was opened from. */
export function savePlanAsNew(): Promise<SaveOutcome> {
	return join(() => runSave(true));
}

/** Name the plan on screen (null hands it back to its route). A saved plan's
 *  name lives in its stored file, so the row is written with the workspace
 *  (renamePlan, the naming doctrine); a plan never saved keeps it in the
 *  workspace until its first save. The rename and the save share the
 *  catalog's store guard, so each waits for the other ALREADY in flight
 *  when it is asked, never for one asked after it, which would wait back. */
export function renameActivePlan(name: string | null): Promise<void> {
	const priorRename = renaming;
	const priorSave = running;
	const run = async (): Promise<void> => {
		await priorRename;
		await priorSave?.catch(() => undefined);
		const src = activePlan.source;
		if (src == null) {
			setPlanName(name);
			return;
		}
		const out = await renamePlan(src.id, name);
		if (out.kind === 'failed') {
			planDocument.error = { op: 'save', detail: out.detail };
		}
	};
	const p = run().finally(() => {
		if (renaming === p) {
			renaming = null;
		}
	});
	renaming = p;
	return p;
}

/** Download the whole plan as its YAML file, named after the plan
 *  (docs/file-names.md). The rich build alone: the file is read outside
 *  this application, nav-log snapshot included. */
export async function downloadPlanFile(): Promise<boolean> {
	if (planDocument.downloading) {
		return false;
	}
	planDocument.downloading = true;
	planDocument.error = null;
	try {
		await downloadBlob(
			await buildWorkspaceFileYaml(),
			fileName([planFileSubject(routes.planName, routes.list), 'plan'], 'yaml'),
			'text/yaml',
		);
		return true;
	} catch (err) {
		planDocument.error = { op: 'download', detail: err instanceof Error ? err.message : String(err) };
		return false;
	} finally {
		planDocument.downloading = false;
	}
}

/** The saved plans, in the Flights library (a menu row opens, never toggles). */
export function openSavedPlan(): void {
	planDocument.menuOpen = false;
	openFlights('plans');
}

/** PlanHost registers the file picker: the web input, or the Android one. */
export function setPlanFilePicker(open: (() => void) | null): void {
	picker = open;
}

/** Pick a plan file. Called inside the click, which the web picker needs. */
export function pickPlanFile(): void {
	planDocument.menuOpen = false;
	planDocument.error = null;
	pickKept = activationKept();
	picker?.();
}

/** A picked file that could not be read: the menu reopens on its line while
 *  the pick's press allows it, as a failed save's does (saveAndAnswer). */
export function planFileReadFailed(detail: string): void {
	planDocument.error = { op: 'open', detail };
	if (pickKept?.()) {
		planDocument.menuOpen = true;
	}
}

/** Replace the plan on screen with `apply`, asking first when it holds
 *  unsaved work, or when a recording flies it. A boot restore in flight
 *  lands first, so the question is about the plan it brings back
 *  (routePersist restoreInFlight). Save and continue saves, then applies
 *  only on success and while no newer request has come. True when `apply`
 *  ran. */
export async function replacePlan(apply: () => unknown): Promise<boolean> {
	// Awaited only while the restore runs. Otherwise the question opens in
	// the tick of the gesture, where a menu closing beside it hands its
	// history entry over to the dialog (ui/backClose).
	const restore = restoreInFlight();
	if (restore) {
		await restore;
	}
	const unsaved = planUnsaved();
	// A saved plan in flight asks too: the band and the nav log follow its
	// route, which a replacement would empty under the flight. In flight
	// is flightUnderWay's: a recording, or a flight the app went away in
	// the middle of, which a cold start or a reload resumes.
	const flying = !unsaved && flightUnderWay() && activePlan.source != null;
	if (!unsaved && !flying) {
		await apply();
		return true;
	}
	const serial = ++replaceSerial;
	const a = await ask(unsaved ? 'replace' : 'flying');
	if (serial !== replaceSerial || a === 'cancel') {
		return false;
	}
	if (a === 'alt') {
		const out = await savePlan();
		if (serial !== replaceSerial || (out.kind !== 'saved' && out.kind !== 'unchanged')) {
			return false;
		}
	}
	await apply();
	return true;
}

/** Start a new flight plan (routeLoad.loadEmptyPlan), asking first. */
export function newPlan(): Promise<boolean> {
	return replacePlan(loadEmptyPlan);
}
