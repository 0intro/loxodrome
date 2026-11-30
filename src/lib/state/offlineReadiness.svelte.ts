/* The readiness line's facts (offline/readiness.ts): what the shown charts,
 * the base layer, the plan's terrain and VAC plates, the datasets and the
 * kept briefing hold on this device. Two of them are read asynchronously,
 * the terrain pins and the plates, by refreshReadiness, which Offline data
 * calls when it opens and when the plan, the pins or the document packs
 * move. The rest follow their own state. */

import { orderedTrips, orphanAlternates } from '$lib/aircraft/trips';
import { tripWxStops } from '$lib/aircraft/aerodromes';
import { baseLayerDef } from '$lib/map/baseLayers';
import { CHART_LAYERS } from '$lib/map/chartOverlays';
import { basemapPackDef } from '$lib/offline/basemapPacks';
import { dataStatus } from '$lib/format/dataUpdate';
import { vacDocNameFor } from '$lib/offline/docNames';
import { readinessItems, type ReadinessFacts, type ReadyItem } from '$lib/offline/readiness';
import { frVacForIdent, ensureFrAdCharts } from './adCharts.svelte';
import { storedDoc } from './aipDocOpen';
import { briefingVerdictNow } from './briefing.svelte';
import { dataUpdate } from './dataUpdate.svelte';
import { layers } from './layers.svelte';
import { offlineBasemaps } from './offlineBasemaps.svelte';
import { offlineCharts } from './offlineCharts.svelte';
import { dataState } from './data.svelte';
import { ensureOfflineDocs, offlineDocs } from './offlineDocs.svelte';
import { planCoverage, refreshPlanCoverage } from './offlineTerrain.svelte';
import { routes } from './route.svelte';

type Share = { held: number; total: number } | null;

/** The plates' share, and whether a reading of them is still to land. */
export const offlineReadiness = $state<{ vac: Share; reading: boolean }>({ vac: null, reading: true });

/** The plan's French aerodromes whose VAC plate a held pack carries. A
 *  superseded atlas carries none worth flying with: its plates count for
 *  nothing, as its row's Superseded chip says. */
async function planVacCoverage(): Promise<Share> {
	await Promise.all([ensureFrAdCharts(), ensureOfflineDocs()]);
	const list = routes.list.filter((r) => r.waypoints.length >= 2);
	const superseded = offlineDocs.packs['fr-vac']?.stale === true;
	let held = 0;
	let total = 0;
	for (const s of tripWxStops(orderedTrips(list), orphanAlternates(list))) {
		const name = vacDocNameFor(s.icao, frVacForIdent(s.icao), false);
		if (name === null) {
			continue;
		}
		total++;
		if (!superseded && storedDoc(name, false, 'fr') !== null) {
			held++;
		}
	}
	return total > 0 ? { held, total } : null;
}

let readSeq = 0;

/** Read the terrain pins and the plates again, each on its own: with no
 *  datasets on the device the plates' atlas fails to load, and the
 *  terrain's reading stands (the terrain row's own, planCoverage). A
 *  reading an older call started lands only if no newer one began. */
export async function refreshReadiness(): Promise<void> {
	const seq = ++readSeq;
	offlineReadiness.reading = true;
	const [, vac] = await Promise.all([refreshPlanCoverage(), planVacCoverage().catch(() => null)]);
	if (seq === readSeq) {
		offlineReadiness.vac = vac;
		offlineReadiness.reading = false;
	}
}

/** Whether a reading of this plan's terrain or plates is still to land. */
export function readinessReading(): boolean {
	return offlineReadiness.reading || planCoverage() === 'unread';
}

/** Whether the plan has a route to fly. */
export function planHasRoute(): boolean {
	return routes.list.some((r) => r.waypoints.length >= 2);
}

export function readinessFacts(): ReadinessFacts {
	const base = layers.baseLayer;
	const pack = basemapPackDef(base);
	const verdict = briefingVerdictNow();
	const session = dataUpdate.session;
	return {
		charts: layers.chartStack.map((id) => ({
			id,
			packable: CHART_LAYERS.find((d) => d.id === id)?.archive !== undefined,
			held: offlineCharts.packs[id]?.status === 'ready',
		})),
		basemap: {
			id: base,
			pack: pack !== undefined,
			held: pack !== undefined && offlineBasemaps.packs[pack.id]?.status === 'ready',
			viewed: baseLayerDef(base).cached,
		},
		terrain: terrainShare(),
		vac: offlineReadiness.vac,
		data: {
			held: session !== null,
			cycle: session ? (dataStatus(session, Date.now())?.airac?.cycle ?? null) : null,
			expired: dataState.dataExpired,
		},
		briefing: { kept: verdict.source !== 'none', at: verdict.at, covers: verdict.reasons.length === 0 },
	};
}

/** This plan's terrain share, null with no route or until it is read. */
function terrainShare(): Share {
	const c = planCoverage();
	return c === 'unread' ? null : c;
}

/** The line's items, read in a $derived. */
export function readiness(): ReadyItem[] {
	return readinessItems(readinessFacts());
}
