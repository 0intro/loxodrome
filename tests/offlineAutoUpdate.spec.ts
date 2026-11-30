/* Held packs that update themselves (state/offlineAutoUpdate.svelte.ts,
 * docs/offline-maps.md "Automatic updates"): with the preference on, a held
 * pack's new edition joins the queue on an unmetered network, between
 * flights, while the page shows or the download service runs. Asked after
 * the start's check, on a return once that check is six hours old (the
 * held editions asked anew), on a move to an unmetered network, and when
 * the preference is turned on.
 *
 * The families, the check and the flight are fakes, and every case takes
 * fresh modules. */
import { afterEach, describe, expect, it, vi } from 'vitest';

interface Pack {
	status: string;
	updateAvailable: boolean;
	error?: string | null;
}

interface Fake {
	queued: string[];
	/** Each ask's `auto`, in order. */
	autos: (boolean | undefined)[];
	checks: boolean[];
	/** Whether a check is answered, as a server online answers it. */
	answer: boolean;
	/** The next check's answer, held by the case. */
	next: Promise<boolean> | null;
	/** How many times the automatic updates were stood down. */
	stoodDown: number;
	flight: boolean;
	service: { running: boolean };
	inQueue: Set<string>;
	declined: Set<string>;
	charts: Record<string, Pack>;
	docs: Record<string, Pack>;
	basemaps: Record<string, Pack>;
	terrainPacks: Record<string, Pack>;
}

async function fresh(o: { visible?: boolean; online?: boolean } = {}) {
	vi.resetModules();
	const doc = Object.assign(new EventTarget(), {
		visibilityState: o.visible === false ? 'hidden' : 'visible',
		documentElement: { lang: 'en' },
	});
	const win = new EventTarget();
	vi.stubGlobal('document', doc);
	vi.stubGlobal('window', win);
	vi.stubGlobal('navigator', { onLine: o.online !== false });
	vi.stubGlobal('localStorage', new Map());
	const fake: Fake = {
		queued: [],
		autos: [],
		checks: [],
		answer: true,
		next: null,
		stoodDown: 0,
		flight: false,
		service: { running: false },
		inQueue: new Set(),
		declined: new Set(),
		charts: {
			fr500: { status: 'ready', updateAvailable: true },
			fr250: { status: 'ready', updateAvailable: false },
			es500: { status: 'none', updateAvailable: false },
		},
		docs: { 'fr-vac': { status: 'ready', updateAvailable: true } },
		basemaps: { planign: { status: 'ready', updateAvailable: true } },
		terrainPacks: { fr: { status: 'ready', updateAvailable: true } },
	};
	vi.doMock('$lib/state/offlineCharts.svelte', () => ({
		offlineCharts: { packs: fake.charts },
		packableCharts: () => Object.keys(fake.charts).map((id) => ({ id, archive: '' })),
		downloadPack: (id: string, o?: { auto?: boolean }) => {
			fake.queued.push(`chart/${id}`);
			fake.autos.push(o?.auto);
		},
	}));
	vi.doMock('$lib/state/offlineDocs.svelte', () => ({
		offlineDocs: { packs: fake.docs },
		downloadDocPack: (id: string, o?: { auto?: boolean }) => {
			fake.queued.push(`doc/${id}`);
			fake.autos.push(o?.auto);
		},
	}));
	vi.doMock('$lib/state/offlineBasemaps.svelte', () => ({
		offlineBasemaps: { packs: fake.basemaps },
		downloadBasemapPack: (id: string, o?: { auto?: boolean }) => {
			fake.queued.push(`basemap/${id}`);
			fake.autos.push(o?.auto);
		},
	}));
	vi.doMock('$lib/offline/docPacks', () => ({ DOC_PACKS: [{ id: 'fr-vac' }] }));
	vi.doMock('$lib/state/offlineTerrainPacks.svelte', () => ({
		offlineTerrainPacks: { packs: fake.terrainPacks },
		downloadTerrainPack: (id: string, o?: { auto?: boolean }) => {
			fake.queued.push(`terrainpack/${id}`);
			fake.autos.push(o?.auto);
		},
	}));
	vi.doMock('$lib/offline/basemapPacks', () => ({ BASEMAP_PACKS: [{ id: 'planign' }] }));
	vi.doMock('$lib/offline/terrainPacks', () => ({ TERRAIN_PACKS: [{ id: 'fr' }] }));
	vi.doMock('$lib/state/offlineModal.svelte', () => ({
		checkPackEditions: (again = false) => {
			fake.checks.push(again);
			const next = fake.next;
			fake.next = null;
			return next ?? Promise.resolve(fake.answer);
		},
	}));
	vi.doMock('$lib/state/offlineQueue.svelte', () => ({
		isQueued: (r: { kind: string; id: string }) => fake.inQueue.has(`${r.kind}/${r.id}`),
		isRunning: () => false,
		autoDeclined: (r: { kind: string; id: string }) => fake.declined.has(`${r.kind}/${r.id}`),
		standDownAutoJobs: () => void fake.stoodDown++,
	}));
	vi.doMock('$lib/state/offlineService.svelte', () => ({ offlineService: fake.service }));
	vi.doMock('$lib/state/navRecording.svelte', () => ({ flightUnderWay: () => fake.flight }));
	vi.doMock('$lib/state/dataUpdate.svelte', () => ({ CHECK_EVERY_MS: 6 * 3_600_000 }));
	const net = await import('$lib/net/connection.svelte');
	const display = await import('$lib/state/display.svelte');
	const a = await import('../src/lib/state/offlineAutoUpdate.svelte');
	a.installOfflineAutoUpdate();
	const show = (v: boolean): void => {
		doc.visibilityState = v ? 'visible' : 'hidden';
		doc.dispatchEvent(new Event('visibilitychange'));
	};
	return { a, net, display, fake, show, win };
}

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe('the conditions', () => {
	it('hold an update back while the preference is off, metered, offline, in flight, or hidden with no service', async () => {
		const { a, net, display, fake } = await fresh();
		expect(a.autoUpdateAllowed()).toBe(false);
		display.setDisplayFlag('offlineAutoUpdate', true);
		expect(a.autoUpdateAllowed()).toBe(true);
		net.setMetered(true);
		expect(a.autoUpdateAllowed()).toBe(false);
		net.setMetered(false);
		fake.flight = true;
		expect(a.autoUpdateAllowed()).toBe(false);
	});

	it('let a hidden page update while the download service runs, and none offline', async () => {
		const hidden = await fresh({ visible: false });
		hidden.display.setDisplayFlag('offlineAutoUpdate', true);
		expect(hidden.a.autoUpdateAllowed()).toBe(false);
		hidden.fake.service.running = true;
		expect(hidden.a.autoUpdateAllowed()).toBe(true);
		const offline = await fresh({ online: false });
		offline.display.setDisplayFlag('offlineAutoUpdate', true);
		expect(offline.a.autoUpdateAllowed()).toBe(false);
	});
});

describe('what is queued', () => {
	it('is every held pack with a new edition, of every family, but one already in the queue', async () => {
		const { a, display, fake } = await fresh();
		display.setDisplayFlag('offlineAutoUpdate', true);
		fake.inQueue.add('doc/fr-vac');
		a.updateHeldPacks();
		expect(fake.queued).toEqual(['chart/fr500', 'basemap/planign', 'terrainpack/fr']);
		expect(fake.autos).toEqual([true, true, true]);
	});

	it('leaves to the pilot an update that failed, or that the pilot paused, stopped or discarded', async () => {
		const { a, display, fake } = await fresh();
		display.setDisplayFlag('offlineAutoUpdate', true);
		fake.charts.fr500.error = 'quota';
		fake.declined.add('basemap/planign');
		fake.declined.add('terrainpack/fr');
		a.updateHeldPacks();
		expect(fake.queued).toEqual(['doc/fr-vac']);
	});
});

describe('the triggers', () => {
	it('follow the start\'s check, then a return six hours on asks the held editions anew', async () => {
		vi.useFakeTimers({ now: 0 });
		const { a, display, fake, show } = await fresh();
		display.setDisplayFlag('offlineAutoUpdate', true);
		await a.checkThenUpdate();
		expect(fake.checks).toEqual([false]);
		expect(fake.queued).toEqual(['chart/fr500', 'basemap/planign', 'doc/fr-vac', 'terrainpack/fr']);
		vi.setSystemTime(5 * 3_600_000);
		show(false);
		show(true);
		await Promise.resolve();
		expect(fake.checks).toEqual([false]);
		vi.setSystemTime(6 * 3_600_000);
		show(false);
		show(true);
		await vi.waitFor(() => expect(fake.checks).toEqual([false, true]));
	});

	it('ask again on `online`, on Wi-Fi and on a return until a check is answered', async () => {
		vi.useFakeTimers({ now: 0 });
		const { a, net, display, fake, show, win } = await fresh();
		display.setDisplayFlag('offlineAutoUpdate', true);
		// The start, offline: no server answered.
		fake.answer = false;
		await a.checkThenUpdate();
		expect(fake.checks).toEqual([false]);
		win.dispatchEvent(new Event('online'));
		await vi.waitFor(() => expect(fake.checks).toEqual([false, false]));
		net.setMetered(true);
		net.setMetered(false);
		await vi.waitFor(() => expect(fake.checks).toEqual([false, false, false]));
		fake.answer = true;
		vi.setSystemTime(60_000);
		show(false);
		show(true);
		await vi.waitFor(() => expect(fake.checks).toEqual([false, false, false, false]));
		// Answered: a return within six hours asks nothing more.
		vi.setSystemTime(120_000);
		show(false);
		show(true);
		win.dispatchEvent(new Event('online'));
		await Promise.resolve();
		expect(fake.checks).toEqual([false, false, false, false]);
	});

	it('asks once more when the network comes back during a check that goes unanswered', async () => {
		const { a, display, fake, win } = await fresh();
		display.setDisplayFlag('offlineAutoUpdate', true);
		let answer!: (v: boolean) => void;
		fake.next = new Promise((r) => (answer = r));
		const start = a.checkThenUpdate();
		win.dispatchEvent(new Event('online'));
		answer(false);
		await start;
		expect(fake.checks).toEqual([false, false]);
	});

	it('start what is due on a return to the screen, and on `online`, the check made', async () => {
		vi.useFakeTimers({ now: 0 });
		const { a, display, fake, show, win } = await fresh();
		display.setDisplayFlag('offlineAutoUpdate', true);
		fake.charts.fr500.updateAvailable = false;
		fake.docs['fr-vac'].updateAvailable = false;
		fake.basemaps.planign.updateAvailable = false;
		fake.terrainPacks.fr.updateAvailable = false;
		await a.checkThenUpdate();
		expect(fake.queued).toEqual([]);
		// Wi-Fi came while hidden with no service: nothing could start then.
		fake.charts.fr500.updateAvailable = true;
		vi.setSystemTime(3_600_000);
		show(false);
		show(true);
		expect(fake.queued).toEqual(['chart/fr500']);
		expect(fake.checks).toEqual([false]);
		fake.docs['fr-vac'].updateAvailable = true;
		win.dispatchEvent(new Event('online'));
		expect(fake.queued).toEqual(['chart/fr500', 'chart/fr500', 'doc/fr-vac']);
	});

	it('start what is due on a move to an unmetered network, and when the preference is turned on', async () => {
		const { a, net, fake } = await fresh();
		net.setMetered(true);
		a.setOfflineAutoUpdate(true);
		expect(fake.queued).toEqual([]);
		net.setMetered(false);
		expect(fake.queued).toEqual(['chart/fr500', 'basemap/planign', 'doc/fr-vac', 'terrainpack/fr']);
		fake.queued.length = 0;
		a.setOfflineAutoUpdate(false);
		a.setOfflineAutoUpdate(true);
		expect(fake.queued).toEqual(['chart/fr500', 'basemap/planign', 'doc/fr-vac', 'terrainpack/fr']);
	});

	it('stand down when the preference is turned off, a running update and the queued ones', async () => {
		const { a, fake } = await fresh();
		a.setOfflineAutoUpdate(true);
		expect(fake.stoodDown).toBe(0);
		a.setOfflineAutoUpdate(false);
		expect(fake.stoodDown).toBe(1);
	});
});
