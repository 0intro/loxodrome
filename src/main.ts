import { bootSweepGate } from '$lib/sync/bootSweep';
import { setDataSource } from '$lib/data/dataSource';
import { isNativeApp } from '$lib/native/platform';
import './app.css';
import { installNumberDecimalComma } from '$lib/ui/numberDecimalComma';
import { installNumberStepAnchor } from '$lib/ui/numberStepAnchor';
import { installNumberWheelGuard } from '$lib/ui/numberWheelGuard';
// Register the service worker (offline cache + new-version prompt). A no-op in
// dev and in the Android shell; in the production build registerSW waits for
// the window load event, so this side-effect import sits with the others
// without delaying first paint.
import '$lib/state/pwa.svelte';

const target = document.getElementById('app');
if (!target) {
	throw new Error('Loxodrome: missing #app mount point');
}

// Stop a stray mouse wheel from silently stepping any focused number input or
// select (it would commit a value the user never typed; see the module).
installNumberWheelGuard();

// Step an empty number input from the value its placeholder shows (the
// automatic one in force) rather than from zero; see the module.
installNumberStepAnchor();

// A typed or pasted decimal comma in a number input becomes a dot: Chromium
// under an English locale dropped it, reading "2,25" as 225; see the module.
installNumberDecimalComma();

// App is imported DYNAMICALLY on purpose: the state modules read their
// storage at module evaluation, so the shared-mode boot sweep
// (docs/accounts-sync.md, Device modes) must have settled before that
// tree loads or the swept keys would already be in memory and painted.
// The common non-suspect boot pays one preloaded chunk hop, which the
// PWA precache absorbs; the suspect shared-mode boot defers mount behind
// the presence-lock query (single-digit milliseconds). Nothing imported
// STATICALLY above may reach a state module that does (the native init
// below restores the recorded trace through navRecording):
// tests/bootSweep.spec.ts walks this file's static imports.
async function boot(): Promise<void> {
	// The Android shell reads /data/ from the store it fills from the site
	// (docs/data-updates.md), installed before the App's modules evaluate:
	// one of them reads /data/ at once (the aircraft library, with a plane
	// stored). The store's module loads with the first read, which waits
	// for the session's generation.
	if (isNativeApp()) {
		setDataSource((url) => import('$lib/offline/dataStore').then((m) => m.readStored(url)));
	}
	const [
		{ mount },
		{ default: App },
		{ installFlightScope },
		{ initNativeApp },
		{ installBriefingKeep, restoreKeptBriefing },
		{ installOfflineNetwork },
	] = await Promise.all([
		import('svelte'),
		import('./App.svelte'),
		import('$lib/state/flightScope'),
		import('$lib/native/init'),
		import('$lib/state/briefingKeep'),
		import('$lib/state/offlineNetwork.svelte'),
	]);
	// The NOTAM briefing kept across a restart, before the native init's
	// boot reconcile, so a relaunch in flight grades its first alert with it.
	// Half a second at most: a slower read lands when it can.
	await restoreKeptBriefing(500);
	installBriefingKeep();
	// The download queue's network rules, in the Android shell, which alone
	// downloads: a download the network interrupted never resumes in
	// flight, and on mobile data a large one asks first.
	if (isNativeApp()) {
		installOfflineNetwork();
	}
	// Capacitor Android shell only (a web no-op): hardware Back, and the
	// recorder's boot reconcile, which drains the journal into the trace
	// and so must follow the sweep like every other storage reader
	// (docs/android.md).
	initNativeApp();
	// Hand the route workspace to the surfaces that read a plan without
	// importing one (state/planScope.svelte.ts). It rides the same dynamic
	// window as the App import for the same reason, and lands before mount
	// so nothing paints against an unregistered scope.
	installFlightScope();
	mount(App, { target: target as HTMLElement });
}

const gate = bootSweepGate();
if (gate) {
	void gate.then(boot);
} else {
	void boot();
}
