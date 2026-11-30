/* The plan's terrain pins as one row (OfflineRow): many small fetches,
 * replaced on success. A stop keeps what landed and the next run asks about
 * every tile again, so its press reads Cancel. Offline data and the Route
 * tab's Planning options draw the same row, each asking its own confirm,
 * the Route tab adding the way to Offline data to the menu. The download
 * offer is the Android shell's, as every pack's: a browser keeps the row
 * only while it holds pins, to say what they hold and to delete them. The
 * pins hold what no held terrain pack covers, and a plan a pack covers
 * whole reads as held, with nothing to press. */

import { jobKey, TERRAIN_JOB_ID, type JobRef } from '$lib/offline/downloadQueue';
import { rowServed, terrainRowState } from '$lib/offline/managerRows';
import { formatPackBytes } from '$lib/offline/packStore';
import { estimateBytes, isoDay } from '$lib/offline/terrainPin';
import { t } from '$lib/state/i18n.svelte';
import { askBeforeMobileData } from '$lib/state/mobileDataAsk.svelte';
import { offlineManagerAvailable, openOffline } from '$lib/state/offlineModal.svelte';
import {
	cancelTerrainPins,
	downloadTerrainPins,
	offlineTerrain,
	pinRadiusNM,
	planCoverage,
	planRoutePoints,
	plannedTileCount,
	removeTerrainPins,
	terrainOwedBytes,
} from '$lib/state/offlineTerrain.svelte';
import { press, queuedLine, sizeText, waitShort, word } from './rowParts';
import type { MenuItem, RowView } from './rowView';

const TERRAIN: JobRef = { kind: 'terrain', id: TERRAIN_JOB_ID };

/** The Route tab's way to Offline data, where the surface can serve. */
export function manageExtra(): MenuItem[] {
	return offlineManagerAvailable()
		? [{ label: t.offline.manage, icon: 'download', danger: false, run: () => openOffline('terrain') }]
		: [];
}

/** Whether the row has anything to show: always where pins can be taken,
 *  else only while some are held. */
export function terrainRowServed(row: RowView, canDownload: boolean): boolean {
	return rowServed({ canDownload, canDelete: offlineTerrain.count > 0, canDiscard: false, state: row.state });
}

/** The row, read in a $derived. `ask` puts a destructive menu row behind
 *  its confirm, `canDownload` is the download offer's gate (the Android
 *  shell's), and `extra` ends the menu. */
export function terrainRowView(
	ask: (message: string, label: string, run: () => void) => void,
	canDownload: boolean,
	extra: readonly MenuItem[] = [],
): RowView {
	const tiles = plannedTileCount();
	const cov = planCoverage();
	// The pins' own share: the plan's tiles no held terrain pack covers.
	const pins = cov === null || cov === 'unread' ? cov : { held: cov.held - cov.packed, total: cov.total - cov.packed };
	// Every tile of the plan in a held pack: the pins have nothing to add,
	// and a run that failed before the pack came had nothing to fetch.
	const packed = pins !== null && pins !== 'unread' && pins.total === 0;
	let state = terrainRowState(
		{ status: offlineTerrain.status, count: offlineTerrain.count, plan: pins === 'unread' ? undefined : pins },
		word(TERRAIN),
	);
	if (packed && (state === 'none' || state === 'error')) {
		state = 'ready';
	}
	const name = t.offline.terrainSubject;
	// What a press fetches, as its words, its question and its job say.
	const owed = tiles > 0 ? terrainOwedBytes() : null;
	const pin = (): void => askBeforeMobileData([TERRAIN], owed, downloadTerrainPins);
	const pct = (): number => Math.round(offlineTerrain.progress * 100);
	const routed = planRoutePoints().length;
	let note = '';
	if (routed > 0) {
		const scope = { routes: routed, radius: pinRadiusNM() };
		note =
			cov !== null && cov !== 'unread' && cov.packed > 0 && !packed
				? t.offline.terrainScopePacked({ ...scope, packed: cov.packed })
				: t.offline.terrainScope(scope);
	} else if (canDownload) {
		note = t.offline.terrainNoRoute;
	}
	let status: string;
	let action: RowView['action'];
	let tone: RowView['tone'] = 'muted';
	switch (state) {
		case 'running':
			status = t.offline.percent(pct());
			tone = 'live';
			action = press('cancel', t.offline.act.cancel(name), cancelTerrainPins, 'arc', 'accent', pct() / 100);
			break;
		case 'waiting':
			status = waitShort();
			action = press('cancel', t.offline.act.cancel(name), cancelTerrainPins, 'arc', 'muted', pct() / 100);
			break;
		case 'queued':
			status = queuedLine(TERRAIN, sizeText(owed));
			action = press('remove', t.offline.act.remove(name), cancelTerrainPins, 'dash', 'muted');
			break;
		case 'ready': {
			if (packed) {
				status = t.offline.terrainInPacks;
				action = 'held';
				break;
			}
			const share = pins !== null && pins !== 'unread' && tiles > 0 ? pins : null;
			const held = share?.held ?? offlineTerrain.count;
			// The pins' size, said only where every pin is in the count.
			const size = held === offlineTerrain.count ? formatPackBytes(offlineTerrain.bytes) : null;
			const date = isoDay(offlineTerrain.newestTs);
			if (share !== null && share.held < share.total) {
				// The plan grew past its pins, or they are partly another plan's.
				status = t.offline.terrainPinnedOf({ held, total: share.total, size, date });
				action = canDownload ? press('update', t.offline.act.update(name, sizeText(owed)), pin, 'thin', 'accent') : null;
			} else {
				status = t.offline.terrainPinned({ tiles: held, size, date });
				// Until this plan's share is read, the row claims nothing.
				action = cov === 'unread' && tiles > 0 ? null : 'held';
			}
			break;
		}
		case 'error':
			status = offlineTerrain.error ? t.offline.errors[offlineTerrain.error] : '';
			tone = 'fail';
			action = canDownload && tiles > 0 ? press('retry', t.offline.act.retry(name), pin, 'thin', 'danger') : null;
			break;
		default:
			if (canDownload) {
				// The estimate, where a pack says its size.
				status = tiles > 0 ? t.offline.terrainEstimate({ tiles, size: formatPackBytes(estimateBytes(tiles)) }) : '';
				action = tiles > 0 ? press('download', t.offline.act.download(name, sizeText(owed)), pin, 'thin', 'accent') : null;
			} else {
				// Another plan's pins: 0 of this plan's tiles.
				status =
					pins !== null && pins !== 'unread' && offlineTerrain.count > 0
						? t.offline.terrainPinnedOf({ held: 0, total: pins.total, size: null, date: isoDay(offlineTerrain.newestTs) })
						: '';
				action = null;
			}
	}
	const menu: MenuItem[] = [];
	if (canDownload && state === 'ready' && tiles > 0) {
		menu.push({ label: t.offline.menuRepin, icon: 'refresh-cw', danger: false, run: pin });
	}
	// The pins may be another plan's: Delete stands whenever some are held.
	if ((state === 'ready' || state === 'error' || state === 'none') && offlineTerrain.count > 0) {
		menu.push({
			label: t.offline.menuDeletePins(formatPackBytes(offlineTerrain.bytes)),
			icon: 'trash',
			danger: true,
			run: () =>
				ask(
					cov !== null && cov !== 'unread' && cov.packed > 0 ? t.offline.terrainRemoveConfirmPacked : t.offline.terrainRemoveConfirm,
					t.offline.delete,
					() => void removeTerrainPins(),
				),
		});
	}
	menu.push(...extra);
	return {
		key: jobKey(TERRAIN),
		name,
		note,
		status,
		tone,
		extra: null,
		chip: state === 'error' ? { text: t.offline.chipFailed, tone: 'danger' } : null,
		state,
		action,
		menu,
		moreLabel: t.offline.act.more(name),
	};
}
