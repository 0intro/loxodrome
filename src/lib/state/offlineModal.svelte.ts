/* State for the offline manager surface (docs/offline-maps.md).
 *
 * `focus` names the section an entry point wants the pilot to land on: the
 * Route tab's terrain row asks for 'terrain', the Layers tab's row asks for
 * nothing and lands at the top. `focusSeq` is what distinguishes a fresh
 * request from a repeat, since a same-value write notifies nobody
 * (docs/workspace-surfaces.md, Invariants).
 *
 * Open-ness is not stored here: it is the workspace slot the surface holds
 * (state/workspace.svelte.ts), read through a getter so callers keep writing
 * `offlineModal.open` and stay reactive. */

import { closeSurface, isOpen, openSurface, requestCloseSurface } from './workspace.svelte';
import { ensureOfflineCharts, ensurePackSizes, offlineCharts } from './offlineCharts.svelte';
import { ensureDocPackSizes, ensureOfflineDocs, offlineDocs } from './offlineDocs.svelte';
import { ensureBasemapPackSizes, ensureOfflineBasemaps, offlineBasemaps } from './offlineBasemaps.svelte';
import { ensureOfflineTerrainPacks, ensureTerrainPackSizes, offlineTerrainPacks } from './offlineTerrainPacks.svelte';
import { availableChartLayers, type ChartGroup } from '$lib/map/chartOverlays';
import { DOC_PACKS } from '$lib/offline/docPacks';
import { BASEMAP_PACKS } from '$lib/offline/basemapPacks';
import { TERRAIN_PACKS } from '$lib/offline/terrainPacks';
import { isNativeApp } from '$lib/native/platform';
import { dataUpdateWaiting } from './dataUpdate.svelte';
import { flightUnderWay } from './navRecording.svelte';
import { isQueued, isRunning } from './offlineQueue.svelte';
import type { JobKind } from '$lib/offline/downloadQueue';

/** Whether this device has any reason to open the manager, which is the ONE
 *  gate every door reads (the Layers tab's row, the toolbar and the search
 *  palette), so the three cannot drift apart.
 *
 *  Downloading is the Android shell's alone (docs/offline-maps.md: a pack is
 *  the promise a chart will be there at the aerodrome, and only the shell can
 *  keep it). Holding something opens the door anywhere, because a pack on
 *  disk keeps its Delete on every platform. With neither, there is nothing to
 *  manage and no door: a row the surface cannot serve is absent, never
 *  disabled. */
export function offlineManagerAvailable(): boolean {
	if (!offlineCharts.supported) {
		return false;
	}
	if (isNativeApp()) {
		return true;
	}
	return (
		availableChartLayers().some((d) => offlineCharts.packs[d.id]?.status === 'ready') ||
		DOC_PACKS.some((d) => offlineDocs.packs[d.id]?.status === 'ready') ||
		BASEMAP_PACKS.some((d) => offlineBasemaps.packs[d.id]?.status === 'ready') ||
		TERRAIN_PACKS.some((d) => offlineTerrainPacks.packs[d.id]?.status === 'ready')
	);
}

/** Whether a held pack's new edition waits for the pilot: its update is
 *  neither queued nor running. */
function waits(kind: JobKind, id: string, p: { status: string; updateAvailable: boolean } | undefined): boolean {
	const ref = { kind, id };
	return p?.status === 'ready' && p.updateAvailable && !isQueued(ref) && !isRunning(ref);
}

/** The held packs a newer edition waits for, of every family, those whose
 *  update the queue already holds left out. */
export function packUpdatesWaiting(): number {
	return (
		availableChartLayers().filter((d) => waits('chart', d.id, offlineCharts.packs[d.id])).length +
		DOC_PACKS.filter((d) => waits('doc', d.id, offlineDocs.packs[d.id])).length +
		BASEMAP_PACKS.filter((d) => waits('basemap', d.id, offlineBasemaps.packs[d.id])).length +
		TERRAIN_PACKS.filter((d) => waits('terrainpack', d.id, offlineTerrainPacks.packs[d.id])).length
	);
}

/** The new editions waiting for what this device holds: each held pack's,
 *  and the datasets' update the site serves the Android application. The
 *  Layers tab's door counts them. */
export function updatesWaiting(): number {
	return packUpdatesWaiting() + (dataUpdateWaiting() ? 1 : 0);
}

const holdsOne = (packs: Readonly<Record<string, { status: string } | undefined>>): boolean =>
	Object.values(packs).some((p) => p?.status === 'ready');

/** At the Android application's start (native/init.ts): the packs it holds,
 *  read off the device, then, for each family holding one, the chart
 *  server's editions, its size HEADs made once a session, so the data
 *  strip can say a held pack has a new one. `again` asks the held packs'
 *  editions anew (state/offlineAutoUpdate.svelte.ts). Stands down in
 *  flight. True when every family holding a pack was answered. */
export async function checkPackEditions(again = false): Promise<boolean> {
	await Promise.all([ensureOfflineCharts(), ensureOfflineDocs(), ensureOfflineBasemaps(), ensureOfflineTerrainPacks()]);
	if (flightUnderWay()) {
		return false;
	}
	const answered = await Promise.all([
		holdsOne(offlineCharts.packs) ? ensurePackSizes(again) : true,
		holdsOne(offlineDocs.packs) ? ensureDocPackSizes(again) : true,
		holdsOne(offlineBasemaps.packs) ? ensureBasemapPackSizes(again) : true,
		holdsOne(offlineTerrainPacks.packs) ? ensureTerrainPackSizes(again) : true,
	]);
	return answered.every(Boolean);
}

export type OfflineSection = 'queue' | 'data' | 'charts' | 'basemaps' | 'documents' | 'terrain' | 'storage';

const local = $state<{
	focus: OfflineSection | null;
	focusSeq: number;
	/** Which of the charts' region groups are open, decided once a session
	 *  (settleChartGroups), then the pilot's taps alone. */
	groupsOpen: Record<ChartGroup, boolean> | null;
}>({
	focus: null,
	focusSeq: 0,
	groupsOpen: null,
});

export const offlineModal = {
	get open(): boolean {
		return isOpen('offline');
	},
	get focus(): OfflineSection | null {
		return isOpen('offline') ? local.focus : null;
	},
	/** Bumped by every focused open, so the scroll effect fires again when
	 *  the SAME section is asked for twice. */
	get focusSeq(): number {
		return local.focusSeq;
	},
	get groupsOpen(): Readonly<Record<ChartGroup, boolean>> | null {
		return local.groupsOpen;
	},
};

/** Decide the charts' region groups the first time Offline data shows them
 *  this session, the packs read: a group opens when one of its charts is
 *  held or in the queue (`active`), France when none is. After that only
 *  the pilot's taps fold one, so the group under the finger stays as it is
 *  through a download or a delete. */
export function settleChartGroups(active: Readonly<Record<ChartGroup, boolean>>): void {
	if (local.groupsOpen !== null) {
		return;
	}
	const any = Object.values(active).some(Boolean);
	local.groupsOpen = { france: active.france || !any, europe: active.europe, us: active.us };
}

export function toggleChartGroup(group: ChartGroup): void {
	if (local.groupsOpen !== null) {
		local.groupsOpen = { ...local.groupsOpen, [group]: !local.groupsOpen[group] };
	}
}

/** Open the manager, optionally landing on one section. The focus request is
 *  kept only if the open took: a refused eviction must leave nothing behind. */
export function openOffline(section?: OfflineSection): void {
	const was = local.focus;
	if (section) {
		local.focus = section;
		local.focusSeq++;
	}
	openSurface('offline');
	if (!isOpen('offline')) {
		local.focus = was;
	}
}

/** The entry-point button: put the surface away when it already shows what
 *  is being asked for, else open it or re-aim it (the parameterised-toggle
 *  rule the flights library and flight prep follow). */
export function toggleOffline(section?: OfflineSection): void {
	if (isOpen('offline') && (section === undefined || section === local.focus)) {
		requestCloseSurface('offline');
		return;
	}
	openOffline(section);
}

export function closeOffline(): void {
	closeSurface('offline');
	local.focus = null;
}
