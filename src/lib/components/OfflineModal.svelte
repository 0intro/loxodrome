<script lang="ts">
	/* Offline data (docs/offline-maps.md, "The manager UI"): every download
	 * the app can make, in one place, over the one queue. At the top the
	 * band, the storage at rest and the queue's progress while it works,
	 * then the editions waiting, then one section per family, each row
	 * drawn by OfflineRow: its state folded by offline/managerRows.ts and
	 * worded here. */
	import SurfaceShell from './SurfaceShell.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import HeadOverlay from './HeadOverlay.svelte';
	import Icon from './Icon.svelte';
	import OfflineRow from './offline/OfflineRow.svelte';
	import { doneText, press, queuedLine, sizeText, waitLine, waitShort, word } from './offline/rowParts';
	import { terrainRowServed, terrainRowView } from './offline/terrainRow';
	import { confirmOrigins, stillOffered, type Asked } from './offline/confirmOrigin';
	import { tick } from 'svelte';
	import StorageBand from './offline/StorageBand.svelte';
	import ReadinessLine from './offline/ReadinessLine.svelte';
	import type { ReadyItem } from '$lib/offline/readiness';
	import { planHasRoute, readiness, readinessReading, refreshReadiness } from '$lib/state/offlineReadiness.svelte';
	import { STORE_FAMILIES, type StoreFamily } from './offline/storeFamily';
	import type { MenuItem, RowView } from './offline/rowView';
	import { t } from '$lib/state/i18n.svelte';
	import {
		closeOffline,
		offlineModal,
		settleChartGroups,
		toggleChartGroup,
		type OfflineSection,
	} from '$lib/state/offlineModal.svelte';
	import { CHART_GROUP_ORDER, CHART_LAYERS, type ChartGroup } from '$lib/map/chartOverlays';
	import { formatPackBytes } from '$lib/offline/packStore';
	import { askBeforeMobileData } from '$lib/state/mobileDataAsk.svelte';
	import { continueOnMobileData, setOfflineMobileData } from '$lib/state/offlineNetwork.svelte';
	import { setOfflineAutoUpdate } from '$lib/state/offlineAutoUpdate.svelte';
	import { offlineService } from '$lib/state/offlineService.svelte';
	import { queueLead, queueLine, queueResumes, runEnd } from '$lib/state/offlineQueueText';
	import { docPackName } from '$lib/state/offlineJobName';
	import { secondsLeft } from '$lib/offline/transferRate';
	import { freeBytes, storageSpace } from '$lib/offline/quota';
	import { declineAuto, offlineQueue, queueFigures, stopOfflineQueue } from '$lib/state/offlineQueue.svelte';
	import {
		cancelDataDownload,
		checkForUpdate,
		DATA_JOB,
		dataBusy,
		dataUpdate,
		dataUpdateWaiting,
		downloadData,
		reloadPending,
	} from '$lib/state/dataUpdate.svelte';
	import { notamState } from '$lib/state/notam.svelte';
	import { dataStatus } from '$lib/format/dataUpdate';
	import { freshnessClass } from '$lib/format/about';
	import { formatZuluNear, zuluNearDated } from '$lib/format/datetime';
	import { flightUnderWay } from '$lib/state/navRecording.svelte';
	import { changesText, checkOutcomeText, failureText } from './dataUpdateText';
	import { pwa, reloadApp } from '$lib/state/pwa.svelte';
	import { jobKey, type JobRef } from '$lib/offline/downloadQueue';
	import { dataRowState, owedBytes, packRowState, rowServed } from '$lib/offline/managerRows';
	import {
		cancelPack,
		discardPackPart,
		downloadPack,
		ensureOfflineCharts,
		ensurePackSizes,
		offlineCharts,
		packableCharts,
		removePack,
	} from '$lib/state/offlineCharts.svelte';
	import {
		cancelDocPack,
		discardDocPackPart,
		docPackPublished,
		docPackQueued,
		docPackRunning,
		downloadDocPack,
		ensureDocPackSizes,
		offlineDocs,
		removeDocPack,
	} from '$lib/state/offlineDocs.svelte';
	import { DOC_PACKS, supPackId, type DocPackId } from '$lib/offline/docPacks';
	import {
		ensureTerrainPinStats,
		offlineTerrain,
		plannedTileCount,
		refreshPlanCoverage,
	} from '$lib/state/offlineTerrain.svelte';
	import { passiveClear, passiveStats } from '$lib/offline/passiveStore';
	import { display } from '$lib/state/display.svelte';
	import { resolveLangPref } from '$lib/i18n/locale';
	import { i18n } from '$lib/state/i18n.svelte';
	import { isNativeApp } from '$lib/native/platform';
	import { baseLayerDef } from '$lib/map/baseLayers';
	import { BASEMAP_PACKS } from '$lib/offline/basemapPacks';
	import {
		cancelBasemapPack,
		discardBasemapPackPart,
		downloadBasemapPack,
		ensureBasemapPackSizes,
		ensureOfflineBasemaps,
		offlineBasemaps,
		removeBasemapPack,
	} from '$lib/state/offlineBasemaps.svelte';
	import { TERRAIN_PACKS } from '$lib/offline/terrainPacks';
	import {
		cancelTerrainPack,
		discardTerrainPackPart,
		downloadTerrainPack,
		ensureOfflineTerrainPacks,
		ensureTerrainPackSizes,
		offlineTerrainPacks,
		removeTerrainPack,
	} from '$lib/state/offlineTerrainPacks.svelte';

	/* The download OFFER is the Android shell's alone (docs/offline-maps.md):
	 * a pack is the promise that a chart will be there at the aerodrome, and
	 * only the shell can keep it. SERVING and an already-held pack's Delete
	 * stay platform-blind, which is why this gates each row's offer, the
	 * plan's terrain pins' included, rather than the surface. */
	const offlineManager = isNativeApp();

	// The sizes ride the offer, so the HEADs are made here and wherever a new
	// edition is announced (the Layers tab, the shell's start).
	if (offlineManager) {
		void ensurePackSizes();
		void ensureDocPackSizes();
		void ensureBasemapPackSizes();
		void ensureTerrainPackSizes();
	}
	void ensureOfflineCharts();
	void ensureOfflineBasemaps();
	void ensureOfflineTerrainPacks();
	void ensureTerrainPinStats();

	const day = (iso: string | null): string => (iso ?? '').slice(0, 10);
	const percentOf = (part: number, whole: number | null): number =>
		whole ? Math.min(100, Math.round((part / whole) * 100)) : 0;

	// The minute tick carries the cycle in force across an AIRAC date while
	// the surface stays open.
	const now = $derived.by(() => {
		void notamState.tick;
		return Date.now();
	});

	/** A pack row's view, with what the band, the queue and Update all read
	 *  beside it. */
	interface PackRow extends RowView {
		ref: JobRef;
		sizeBytes: number | null;
		heldBytes: number;
		partBytes: number;
		updateAvailable: boolean;
		canDownload: boolean;
		/** The plain download, for Update all, which asks the mobile-data
		 *  question once for the lot. */
		start: () => void;
	}

	interface PackLike {
		status: 'none' | 'downloading' | 'ready' | 'error';
		progress: number;
		sizeBytes: number | null;
		heldBytes: number;
		partBytes: number;
		downloadedAt: string | null;
		updateAvailable: boolean;
		error: 'quota' | 'download' | 'unpublished' | 'unsupported' | null;
		errorStatus: number | null;
	}

	/** One pack's row, chart, document or base map: they differ in their
	 *  facts (the held line, a superseded cycle) and share one shape. The
	 *  archive and the transfer are read apart: a held pack reads 'ready'
	 *  through its update, whose part is a fact on the row. */
	function packRow(p: {
		ref: JobRef;
		name: string;
		note: string;
		v: PackLike | undefined;
		published: boolean;
		acts: { download: () => void; stop: () => void; remove: () => void; discard: () => void };
		heldLine?: string | undefined;
		chip?: RowView['chip'] | undefined;
	}): PackRow {
		const v = p.v;
		const size = v?.sizeBytes ?? null;
		const heldBytes = v?.heldBytes ?? 0;
		const partBytes = v?.partBytes ?? 0;
		const state = packRowState(v, word(p.ref));
		const canDownload = offlineManager && p.published;
		const remaining = size !== null ? Math.max(0, size - partBytes) : null;
		const kept = { pct: percentOf(partBytes, size), done: doneText(partBytes), total: sizeText(size) || '?' };
		// A held pack whose update failed reads as the failure, its edition
		// still serving: the row would otherwise offer the same Update again.
		const failed = state === 'error' || (state === 'ready' && !!v?.error);
		const failure = v?.errorStatus ? t.offline.failed(`HTTP ${v.errorStatus}`) : v?.error ? t.offline.errors[v.error] : '';
		const download = (): void => askBeforeMobileData([p.ref], remaining, p.acts.download);

		let status: string;
		let tone: RowView['tone'] = 'muted';
		let action: RowView['action'];
		switch (state) {
			case 'running': {
				const pct = Math.round((v?.progress ?? 0) * 100);
				const figures = { pct, done: doneText(partBytes), total: sizeText(size) || '?' };
				const seconds = remaining !== null ? secondsLeft(remaining, offlineQueue.rate) : null;
				status =
					seconds === null
						? t.offline.figures(figures)
						: t.offline.figuresLeft({ ...figures, time: t.offline.timeLeft(seconds) });
				tone = 'live';
				action = press('pause', t.offline.act.pause(p.name), p.acts.stop, 'arc', 'accent', size === null ? null : pct / 100);
				break;
			}
			case 'waiting':
				status = waitLine(kept);
				action = press('pause', t.offline.act.pause(p.name), p.acts.stop, 'arc', 'muted', kept.pct / 100);
				break;
			case 'queued':
				status = queuedLine(p.ref, sizeText(remaining));
				action = press('remove', t.offline.act.remove(p.name), p.acts.stop, 'dash', 'muted');
				break;
			case 'paused':
				status = t.offline.paused(kept);
				action = canDownload ? press('resume', t.offline.act.resume(p.name), download, 'arc', 'muted', kept.pct / 100) : null;
				break;
			case 'ready':
				if (failed) {
					status = failure;
					tone = 'fail';
					action = canDownload ? press('retry', t.offline.act.retry(p.name), download, 'thin', 'danger') : 'held';
					break;
				}
				if (partBytes > 0) {
					status = t.offline.updatePaused(kept);
				} else {
					status = p.heldLine ?? (v?.downloadedAt ? t.offline.held({ date: day(v.downloadedAt), size: sizeText(heldBytes) }) : '');
				}
				if (canDownload && partBytes > 0) {
					action = press('resume', t.offline.act.resume(p.name), download, 'arc', 'muted', kept.pct / 100);
				} else if (canDownload && v?.updateAvailable) {
					action = press('update', t.offline.act.update(p.name, sizeText(remaining)), download, 'thin', 'accent');
				} else {
					action = 'held';
				}
				break;
			case 'error':
				status = failure;
				tone = 'fail';
				action = canDownload ? press('retry', t.offline.act.retry(p.name), download, 'thin', 'danger') : null;
				break;
			default:
				status = sizeText(size);
				action = canDownload ? press('download', t.offline.act.download(p.name, sizeText(remaining)), download, 'thin', 'accent') : null;
		}

		const chip: RowView['chip'] =
			failed
				? { text: t.offline.chipFailed, tone: 'danger' }
				: (p.chip ?? (heldBytes > 0 && v?.updateAvailable ? { text: t.offline.chipNew, tone: 'accent' } : null));

		// The menu holds what is rare or destructive, at rest only: a row
		// running, queued or waiting has its press alone.
		const menu: MenuItem[] = [];
		if (state !== 'running' && state !== 'queued' && state !== 'waiting') {
			if (partBytes > 0) {
				const label = heldBytes > 0 ? t.offline.menuDiscardUpdate(sizeText(partBytes)) : t.offline.menuDiscardPart(sizeText(partBytes));
				menu.push({
					label,
					icon: 'x',
					danger: false,
					run: () =>
						ask(t.offline.discardConfirm({ name: p.name, size: formatPackBytes(partBytes) }), t.offline.discard, () => {
							// The pilot's word on this edition: no automatic update
							// asks it again this session.
							declineAuto(p.ref);
							p.acts.discard();
						}),
				});
			}
			if (heldBytes > 0) {
				menu.push({
					label: t.offline.menuDelete(sizeText(heldBytes)),
					icon: 'trash',
					danger: true,
					run: () =>
						ask(t.offline.deleteConfirm({ name: p.name, size: formatPackBytes(heldBytes) }), t.offline.delete, p.acts.remove),
				});
			}
		}

		return {
			key: jobKey(p.ref),
			ref: p.ref,
			name: p.name,
			note: p.note,
			status,
			tone,
			extra: null,
			chip,
			state,
			action,
			menu,
			moreLabel: t.offline.act.more(p.name),
			sizeBytes: size,
			heldBytes,
			partBytes,
			updateAvailable: v?.updateAvailable ?? false,
			canDownload,
			start: p.acts.download,
		};
	}

	/** Whether the surface serves a row: one it cannot is ABSENT, never
	 *  rendered dead (the FlightsModal doctrine). */
	const served = (r: PackRow): boolean =>
		rowServed({ canDownload: r.canDownload, canDelete: r.heldBytes > 0, canDiscard: r.partBytes > 0, state: r.state });

	/* The charts, in the Layers tab's regions. */
	const chartRows = $derived(
		packableCharts().map((c) => {
			const def = CHART_LAYERS.find((d) => d.id === c.id);
			return {
				group: def?.group ?? 'europe',
				row: packRow({
					ref: { kind: 'chart', id: c.id },
					name: def?.label ?? c.id,
					note: def ? t.layers[def.coverageKey] : '',
					v: offlineCharts.packs[c.id],
					published: true,
					acts: {
						download: () => downloadPack(c.id),
						stop: () => cancelPack(c.id),
						remove: () => void removePack(c.id),
						discard: () => void discardPackPart(c.id),
					},
				}),
			};
		}),
	);

	const GROUP_TITLE: Record<ChartGroup, 'chartsFrance' | 'chartsEurope' | 'chartsUs'> = {
		france: 'chartsFrance',
		europe: 'chartsEurope',
		us: 'chartsUs',
	};

	/** Which regions hold, queue or run anything: what decides their folds. */
	const activeGroups = $derived(
		Object.fromEntries(
			CHART_GROUP_ORDER.map((g) => [
				g,
				chartRows.some((c) => c.group === g && (c.row.state !== 'none' || c.row.heldBytes > 0)),
			]),
		) as Record<ChartGroup, boolean>,
	);

	$effect(() => {
		if (offlineCharts.ready) {
			settleChartGroups(activeGroups);
		}
	});

	const chartGroups = $derived(
		CHART_GROUP_ORDER.map((g) => {
			const rows = chartRows.filter((c) => c.group === g && served(c.row)).map((c) => c.row);
			const held = rows.filter((r) => r.heldBytes > 0).length;
			// A region's size is said once every chart's is known: the HEADs
			// fail offline, and a partial sum would read as the whole.
			const sized = rows.every((r) => r.sizeBytes !== null);
			const total = rows.reduce((n, r) => n + (r.sizeBytes ?? 0), 0);
			const decided = offlineModal.groupsOpen;
			const open = decided
				? decided[g]
				: activeGroups[g] || (g === 'france' && !Object.values(activeGroups).some(Boolean));
			return {
				group: g,
				title: t.layers[GROUP_TITLE[g]],
				summary: !offlineManager
					? t.offline.groupHeldOnly(held)
					: held > 0
						? t.offline.groupHeld({ held, total: rows.length })
						: sized
							? t.offline.groupNone({ total: rows.length, size: formatPackBytes(total) })
							: t.offline.groupCount(rows.length),
				open,
				rows,
			};
		}).filter((g) => g.rows.length > 0),
	);

	function toggleGroup(g: ChartGroup): void {
		if (offlineModal.groupsOpen === null) {
			settleChartGroups(activeGroups);
		}
		toggleChartGroup(g);
	}

	/* The base map: Plan IGN today, named by its base layer. Its edition
	 * (the date IGN's tiles were harvested) rides the held line once the
	 * archive's metadata has been read: the Licence Ouverte asks for it. */
	const basemapRows = $derived(
		BASEMAP_PACKS.map((d) => {
			const v = offlineBasemaps.packs[d.id];
			return packRow({
				ref: { kind: 'basemap', id: d.id },
				name: baseLayerDef(d.id).label,
				note: t.offline.planignNote(d.maxNativeZoom),
				v,
				published: true,
				acts: {
					download: () => downloadBasemapPack(d.id),
					stop: () => cancelBasemapPack(d.id),
					remove: () => void removeBasemapPack(d.id),
					discard: () => void discardBasemapPackPart(d.id),
				},
				heldLine:
					v?.status === 'ready' && v.edition
						? `${t.offline.basemapEdition(v.edition)}, ${sizeText(v.heldBytes)}`
						: undefined,
			});
		}),
	);

	const supLang = $derived(resolveLangPref(display.supaipLang, i18n.locale));

	/* Every HELD document pack is listed, and only the OFFER follows the
	 * language preference: listing the preferred language alone made a set
	 * held in the other language invisible AND undeletable the moment the
	 * preference changed. */
	const docIds = $derived.by(() => {
		// docPackPublished consults a non-reactive Map, so this derived has to
		// track the signal that says it changed.
		void offlineDocs.gen;
		const ids: DocPackId[] = ['fr-vac', supPackId(supLang)];
		if (docPackPublished('fr-vac-next') || offlineDocs.packs['fr-vac-next']?.status === 'ready') {
			ids.push('fr-vac-next');
		}
		for (const d of DOC_PACKS) {
			// Held, or in the queue: a set queued in one language and then
			// demoted by a change of preference would otherwise keep
			// downloading with no row anywhere.
			if (
				!ids.includes(d.id) &&
				((offlineDocs.packs[d.id]?.heldBytes ?? 0) > 0 ||
					(offlineDocs.packs[d.id]?.partBytes ?? 0) > 0 ||
					docPackQueued(d.id) ||
					docPackRunning(d.id))
			) {
				ids.push(d.id);
			}
		}
		return ids;
	});

	const docRows = $derived(
		docIds.map((id) => {
			const v = offlineDocs.packs[id];
			const held =
				v?.status === 'ready'
					? t.offline.docsStored({ files: v.files, size: formatPackBytes(v.heldBytes), date: day(v.downloadedAt) })
					: undefined;
			// What the pack lacks rides the note, the status line keeping to
			// one line.
			const lacks = v?.status === 'ready' && v.missing > 0 ? t.offline.docsMissing(v.missing) : '';
			return packRow({
				ref: { kind: 'doc', id },
				name: docPackName(id),
				note: [id === 'fr-vac' || id === 'fr-vac-next' ? t.offline.docsVacNote : '', lacks].filter((s) => s !== '').join(' '),
				v,
				published: docPackPublished(id),
				acts: {
					download: () => downloadDocPack(id),
					stop: () => cancelDocPack(id),
					remove: () => void removeDocPack(id),
					discard: () => void discardDocPackPart(id),
				},
				heldLine: held,
				chip: v?.status === 'ready' && v.stale && v.cycle ? { text: t.offline.chipSuperseded, tone: 'warn' } : undefined,
			});
		}),
	);

	/* The regions' terrain packs, then the plan's pins below them in the one
	 * Terrain section: a pack answers anywhere in its region, the pins along
	 * the plan's routes. */
	const terrainPackRows = $derived(
		TERRAIN_PACKS.map((d) =>
			packRow({
				ref: { kind: 'terrainpack', id: d.id },
				name: t.offline.terrainPacks[d.id].name,
				note: t.offline.terrainPacks[d.id].note,
				v: offlineTerrainPacks.packs[d.id],
				published: true,
				acts: {
					download: () => downloadTerrainPack(d.id),
					stop: () => cancelTerrainPack(d.id),
					remove: () => void removeTerrainPack(d.id),
					discard: () => void discardTerrainPackPart(d.id),
				},
			}),
		),
	);

	const shownBasemapRows = $derived(basemapRows.filter(served));
	const shownDocRows = $derived(docRows.filter(served));
	const shownTerrainPackRows = $derived(terrainPackRows.filter(served));

	const terrainRow = $derived.by((): RowView => terrainRowView(ask, offlineManager));
	const terrainShown = $derived(terrainRowServed(terrainRow, offlineManager));

	/* The Android application's datasets (docs/data-updates.md): one row
	 * over the queue's data job, with Download, Update and Retry and no
	 * Delete, the datasets being what the map draws, then their cycles and
	 * the last check. Shown while the shell's updates run, so in the Android
	 * app alone. */
	const dataShown = $derived(dataUpdate.phase !== 'off');
	const status = $derived(dataUpdate.session ? dataStatus(dataUpdate.session, now) : null);

	const dataRow = $derived.by((): RowView => {
		const held = status !== null;
		const state = dataRowState({ failed: dataUpdate.phase === 'failed', held }, word(DATA_JOB));
		const offer = dataUpdate.offer;
		const p = dataUpdate.progress;
		const pct = p && p.total > 0 ? Math.floor((p.done / p.total) * 100) : 0;
		const canDownload = dataUpdate.phase !== 'too-old' && dataUpdate.phase !== 'unavailable';
		const name = t.offline.dataName;
		const wire = offer ? formatPackBytes(offer.changes.wire) : '';
		let line: string;
		let action: RowView['action'];
		let tone: RowView['tone'] = 'muted';
		switch (state) {
			case 'running':
				// The figures from the press, in what crosses the network as
				// the offer quoted it: the transfer's share of the wire size.
				if (dataUpdate.settling) {
					line = t.common.dataWaiting;
				} else {
					const total = offer?.changes.wire ?? p?.total ?? null;
					line = t.offline.figures({ pct, done: doneText(total === null ? 0 : (total * pct) / 100), total: sizeText(total) || '?' });
					tone = 'live';
				}
				action = press('pause', t.offline.act.pause(name), cancelDataDownload, 'arc', 'accent', pct / 100);
				break;
			case 'waiting':
				line = waitShort();
				action = press('pause', t.offline.act.pause(name), cancelDataDownload, 'arc', 'muted');
				break;
			case 'queued':
				line = queuedLine(DATA_JOB, '');
				action = press('remove', t.offline.act.remove(name), cancelDataDownload, 'dash', 'muted');
				break;
			case 'error':
				line = dataUpdate.failure ? t.offline.failed(failureText(dataUpdate.failure)) : '';
				tone = 'fail';
				action = canDownload ? press('retry', t.offline.act.retry(name), downloadData, 'thin', 'danger') : null;
				break;
			case 'ready':
				line = t.offline.dataHeld({ date: day(status?.asOf ?? null), size: formatPackBytes(status?.bytes ?? 0) });
				action =
					offer && canDownload && !reloadPending()
						? press('update', t.offline.act.update(name, wire), downloadData, 'thin', 'accent')
						: 'held';
				break;
			default:
				line = offer ? t.offline.dataSize(wire) : '';
				action = offer && canDownload ? press('download', t.offline.act.download(name, wire), downloadData, 'thin', 'accent') : null;
		}
		// A repair (the same generation, files missing) says what is missing.
		const repair = offer !== null && offer.builtAt === dataUpdate.stored?.builtAt;
		return {
			key: jobKey(DATA_JOB),
			name,
			note: reloadPending() ? t.common.dataReady : held ? '' : t.offline.dataNote,
			status: line,
			tone,
			extra:
				held && offer && !reloadPending()
					? (repair ? t.offline.dataLost : t.offline.dataNew)({ what: changesText(offer.changes.names), size: wire })
					: null,
			chip:
				state === 'error'
					? { text: t.offline.chipFailed, tone: 'danger' }
					: held && offer && !reloadPending()
						? { text: t.offline.chipNew, tone: 'accent' }
						: null,
			state,
			action,
			menu: [],
			moreLabel: t.offline.act.more(name),
		};
	});

	/* When the site was last asked, and what it said, where Check now was
	 * pressed: the newest, or no answer. What it found is the row's own
	 * update line. */
	const checkedLine = $derived.by(() => {
		const outcome = dataUpdate.checkOutcome;
		// An unanswered check is dated by its asking, an answer by its own.
		const at = outcome === 'unreachable' ? dataUpdate.askedAt : dataUpdate.checkedAt;
		const parts: string[] = [];
		if (at !== null) {
			parts.push(t.offline.dataChecked({ time: formatZuluNear(at, now), dated: zuluNearDated(at, now) }));
		}
		const said = checkOutcomeText();
		if (said !== null && !(outcome === 'current' && reloadPending())) {
			parts.push(said);
		}
		return parts.join(' ');
	});

	/* The editions waiting, every family's: the held packs' new editions and
	 * the datasets' update, which Update all starts together, the datasets
	 * first through downloadData. A pack whose update runs or waits is still
	 * PENDING, so the notice reads busy until every one has left the queue,
	 * rather than vanish at the press. The datasets are sized by what they
	 * cost on the wire, as the strip and their row quote them. */
	const pendingPacks = $derived(
		[...basemapRows, ...chartRows.map((c) => c.row), ...docRows, ...terrainPackRows].filter(
			(r) => r.updateAvailable && r.canDownload && r.heldBytes > 0,
		),
	);
	const duePacks = $derived(pendingPacks.filter((r) => r.state === 'ready'));
	// A generation waiting for Reload comes first, the strip's and the row's
	// rule: the newer one a later check found is offered after it.
	const dataPending = $derived(
		dataShown &&
			dataUpdate.session !== null &&
			dataUpdate.offer !== null &&
			!reloadPending() &&
			(dataUpdate.phase === 'available' || dataUpdate.phase === 'failed' || dataBusy()),
	);
	const owed = (r: PackRow): number => Math.max(0, (r.sizeBytes ?? 0) - r.partBytes);
	const noticeCount = $derived(pendingPacks.length + (dataPending ? 1 : 0));
	const noticeBytes = $derived(
		pendingPacks.reduce((n, r) => n + owed(r), 0) + (dataPending && dataUpdate.offer ? dataUpdate.offer.changes.wire : 0),
	);
	const noticeBusy = $derived(duePacks.length === 0 && !dataUpdateWaiting());
	const noticeShown = $derived(offlineManager && noticeCount > 0 && !flightUnderWay());

	function updateAll(): void {
		if (noticeBusy) {
			return;
		}
		if (dataUpdateWaiting()) {
			downloadData();
		}
		const due = duePacks;
		if (due.length > 0) {
			askBeforeMobileData(
				due.map((r) => r.ref),
				owedBytes(due),
				() => due.forEach((r) => r.start()),
			);
		}
	}

	/* The storage: what the downloads hold, family by family, and what the
	 * device has free, read when the surface opens and, while it is open,
	 * whenever the queue goes quiet or a pack comes or goes. */
	let free = $state<number | null>(null);
	let tiles = $state<{ count: number; bytes: number }>({ count: 0, bytes: 0 });

	async function readStorage(): Promise<void> {
		const s = await storageSpace();
		free = s === null ? await freeBytes() : Math.max(0, s.quota - s.usage);
		tiles = await passiveStats();
	}

	/* And again every STORAGE_READ_MS while the queue works with the
	 * surface open: the room the band weighs the bytes owed against shrinks
	 * as they land. */
	const STORAGE_READ_MS = 15_000;
	$effect(() => {
		if (!offlineModal.open || !offlineQueue.busy) {
			return;
		}
		const timer = setInterval(() => void readStorage(), STORAGE_READ_MS);
		return () => clearInterval(timer);
	});

	$effect(() => {
		if (!offlineModal.open) {
			return;
		}
		void offlineQueue.busy;
		void offlineCharts.gen;
		void offlineBasemaps.gen;
		void offlineDocs.gen;
		void offlineTerrainPacks.gen;
		void offlineTerrain.bytes;
		void dataUpdate.stored;
		void readStorage();
	});

	const familyBytes = $derived<Record<StoreFamily, number>>({
		charts: chartRows.reduce((n, c) => n + c.row.heldBytes, 0),
		basemap: basemapRows.reduce((n, r) => n + r.heldBytes, 0),
		docs: docRows.reduce((n, r) => n + r.heldBytes, 0),
		terrain: offlineTerrain.bytes + terrainPackRows.reduce((n, r) => n + r.heldBytes, 0),
		data: dataShown ? (status?.bytes ?? 0) : 0,
		tiles: offlineManager ? tiles.bytes : 0,
	});
	const segments = $derived(
		STORE_FAMILIES.filter((k) => familyBytes[k] > 0).map((k) => ({
			key: k,
			bytes: familyBytes[k],
			label: t.offline.family[k],
			size: formatPackBytes(familyBytes[k]),
		})),
	);
	const used = $derived(segments.reduce((n, s) => n + s.bytes, 0));

	/* The run's outcome in words for a few seconds once the queue is idle,
	 * where the press was made, and once to a screen reader, its failures
	 * named too (the rows say which). */
	const OUTCOME_MS = 5_000;
	let outcome = $state<string | null>(null);
	let announce = $state('');
	let wasBusy = offlineQueue.busy;
	let outcomeTimer: ReturnType<typeof setTimeout> | undefined;
	$effect(() => {
		const busy = offlineQueue.busy;
		if (busy) {
			announce = '';
		} else if (wasBusy) {
			const end = runEnd(offlineQueue.drain);
			if (end.shown !== null) {
				outcome = end.shown;
				clearTimeout(outcomeTimer);
				outcomeTimer = setTimeout(() => (outcome = null), OUTCOME_MS);
			}
			announce = end.said;
		}
		wasBusy = busy;
	});
	$effect(() => () => clearTimeout(outcomeTimer));

	const figures = $derived(queueFigures());
	const overQuota = $derived(free !== null && figures.left > free);

	const bandCondition = $derived(
		overQuota && free !== null
			? t.offline.queueOverflow(formatPackBytes(free))
			: (queueResumes() ?? (offlineService.running ? t.offline.screenOffNote : t.offline.wakeNote)),
	);

	const cacheRow = $derived<RowView>({
		key: 'cache/tiles',
		name: t.offline.cacheName,
		note: t.offline.storageTilesNote,
		status:
			tiles.count > 0 ? t.offline.cacheFacts({ tiles: tiles.count, size: formatPackBytes(tiles.bytes) }) : t.offline.cacheEmpty,
		tone: 'muted',
		extra: null,
		chip: null,
		state: tiles.count > 0 ? 'ready' : 'none',
		action: null,
		menu:
			tiles.count > 0
				? [
						{
							label: t.offline.menuClear,
							icon: 'trash',
							danger: true,
							run: () =>
								ask(t.offline.clearTilesConfirm, t.offline.clear, () => {
									void passiveClear().then(readStorage);
								}),
						},
					]
				: [],
		moreLabel: t.offline.act.more(t.offline.cacheName),
	});

	// A confirm carries where it was asked from (confirmOrigin.ts).
	let confirm = $state<Asked | null>(null);
	const origins = confirmOrigins();

	function ask(message: string, label: string, run: () => void): void {
		confirm = origins.asked(message, label, run);
	}

	function runConfirm(): void {
		const c = confirm;
		confirm = null;
		if (c !== null && stillOffered(c, liveRow)) {
			c.run();
		}
	}

	/* A row's ⋮: the anchored popup on a pointer, the bottom sheet on a
	 * phone (HeadOverlay), worded rows only, read from the LIVE row: one
	 * kept from the press would act on what the row was. */
	let menu = $state<{ key: string; x: number; y: number } | null>(null);
	const MENU_W = 260;

	function openMenu(row: RowView, anchor: DOMRect): void {
		menu = { key: row.key, x: Math.max(8, anchor.right - MENU_W), y: anchor.bottom + 4 };
	}

	/** The row of this key as it stands now. */
	function liveRow(key: string): RowView | undefined {
		return [...chartRows.map((c) => c.row), ...basemapRows, ...docRows, ...terrainPackRows, terrainRow, dataRow, cacheRow].find(
			(r) => r.key === key,
		);
	}

	const menuRow = $derived(menu === null ? null : (liveRow(menu.key) ?? null));
	// A row that has nothing left to offer (it started running) takes its
	// menu away.
	$effect(() => {
		if (menu !== null && (menuRow === null || menuRow.menu.length === 0)) {
			menu = null;
		}
	});

	/* What the planned flight keeps offline, in the shell while the plan has
	 * a route, and what of the plan the terrain pins hold, on every
	 * platform for the terrain row. Both are read again when the surface
	 * opens and whenever the plan (its corridors' every input, through the
	 * tile count), the pins or the document packs move. */
	const readyShown = $derived(offlineManager && planHasRoute());
	const readyItems = $derived(readyShown ? readiness() : []);
	$effect(() => {
		if (!offlineModal.open) {
			return;
		}
		void plannedTileCount();
		void offlineTerrain.count;
		void offlineTerrain.newestTs;
		if (readyShown) {
			void offlineDocs.gen;
			void refreshReadiness();
		} else {
			void refreshPlanCoverage();
		}
	});

	/** A verdict's link: the row or section that cures it, its region
	 *  unfolded first. */
	async function goTo(item: ReadyItem): Promise<void> {
		let target: Element | null | undefined;
		switch (item.kind) {
			case 'chart': {
				const group = CHART_LAYERS.find((d) => d.id === item.id)?.group;
				if (group !== undefined && !chartGroups.find((g) => g.group === group)?.open) {
					toggleGroup(group);
					await tick();
				}
				target = document.querySelector(`.offline-box [data-key="chart/${item.id}"]`);
				break;
			}
			case 'basemap':
				target = sections.basemaps;
				break;
			case 'terrain':
				target = sections.terrain;
				break;
			case 'vac':
				target = sections.documents;
				break;
			case 'data':
				target = sections.data;
				break;
			default:
				return;
		}
		target?.scrollIntoView({ block: 'start' });
	}

	/* Scroll to the section an entry point asked for. Keyed on focusSeq, so
	 * asking twice for the same one works (a same-value write notifies
	 * nobody). Never steals focus: the surface is not modal. */
	const sections: Partial<Record<OfflineSection, HTMLElement>> = $state({});
	$effect(() => {
		const want = offlineModal.focus;
		void offlineModal.focusSeq;
		if (!want) {
			return;
		}
		sections[want]?.scrollIntoView({ block: 'start' });
	});
</script>

<SurfaceShell id="offline" onClose={closeOffline} label={t.offline.title} closeLabel={t.common.close} boxClass="offline-box">
	{#snippet header()}
		<h2>{t.offline.title}</h2>
	{/snippet}

	<div class="body surface-panel">
		<div class="column">
			<StorageBand
				busy={offlineQueue.busy}
				lead={used > 0
					? offlineManager
						? t.offline.onDevice(formatPackBytes(used))
						: t.offline.inBrowser(formatPackBytes(used))
					: t.offline.nothingHeld}
				aside={free !== null ? t.offline.free(formatPackBytes(free)) : ''}
				{segments}
				scale={used + (free ?? 0)}
				meterLabel={segments.map((s) => `${s.label} ${s.size}`).join(', ') || t.offline.nothingHeld}
				restLine={outcome ?? (used === 0 ? t.offline.nothingHint : null)}
				restDone={outcome !== null}
				busyLead={queueLead(figures)}
				busyAside={figures.fraction !== null ? t.offline.percent(Math.round(figures.fraction * 100)) : ''}
				fraction={figures.fraction}
				waiting={offlineQueue.wait !== null}
				figures={queueLine(figures)}
				condition={bandCondition}
				conditionDanger={overQuota}
				stopAllLabel={t.offline.stopAll}
				stopAllShort={t.offline.stopAllShort}
				{announce}
				onStopAll={() => ask(t.offline.stopAllConfirm, t.offline.stopAll, stopOfflineQueue)}
				continueLabel={offlineQueue.wait === 'metered' ? t.offline.continueMetered : null}
				onContinue={offlineQueue.wait === 'metered' ? continueOnMobileData : null}
			/>

			{#if !offlineManager}
				<p class="notice info">
					<span class="ico"><Icon name="info" size={16} /></span>
					<span class="msg">{t.offline.webOnly}</span>
				</p>
			{/if}

			{#if noticeShown}
				<div class="notice">
					<span class="ico"><Icon name="refresh-cw" size={16} /></span>
					<p class="msg">{t.offline.notice({ n: noticeCount, size: formatPackBytes(noticeBytes) })}</p>
					<button type="button" class="btn primary stack" aria-disabled={noticeBusy || undefined} onclick={updateAll}>
						<span class:off={noticeBusy}>{t.offline.updateAllShort}</span>
						<span class:off={!noticeBusy}>{t.offline.updating}</span>
					</button>
				</div>
			{/if}

			{#if readyItems.length > 0}
				<fieldset class="group">
					<legend>{t.offline.readyLegend}</legend>
					<ReadinessLine
						items={readyItems}
						checking={readinessReading()}
						onGo={(item: ReadyItem) => void goTo(item)}
						canGo={(item: ReadyItem) => item.kind !== 'data' || dataShown}
					/>
				</fieldset>
			{/if}

			{#if dataShown}
				<fieldset class="group" bind:this={sections.data}>
					<legend>{t.offline.dataLegend}</legend>
					<OfflineRow row={dataRow} />
					{#if status}
						<dl class="cycles">
							{#if status.airac}
								<dt>{t.offline.dataAiracInForce}</dt>
								<dd class={freshnessClass(status.airac.effective)}>
									{t.offline.dataInForce({ cycle: status.airac.cycle, date: day(status.airac.effective) })}
								</dd>
							{/if}
							{#if status.next}
								<dt>{t.offline.dataAiracNext}</dt>
								<dd>{t.offline.dataNextHeld({ cycle: status.next.cycle, date: day(status.next.effective) })}</dd>
							{/if}
							{#if status.supaip}
								<dt>{t.offline.dataSupaip}</dt>
								<dd class={freshnessClass(status.supaip)}>{day(status.supaip)}</dd>
							{/if}
							{#if status.zsm}
								<dt>{t.offline.dataZsm}</dt>
								<dd class={freshnessClass(status.zsm)}>{day(status.zsm)}</dd>
							{/if}
							{#if status.charts}
								<dt>{t.offline.dataCharts}</dt>
								<dd class={freshnessClass(status.charts)}>{day(status.charts)}</dd>
							{/if}
						</dl>
					{/if}
					{#if !flightUnderWay()}
						<!-- Kept in place while the datasets download, so the
						     sections below stay put: it reads again after. -->
						<p class="checkline" class:off={dataBusy()} aria-hidden={dataBusy() || undefined}>
							<span class="text" role="status">{checkedLine}</span>
							{#if reloadPending()}
								<!-- The generation committed waits for this: the strip's
								     Reload, here too. -->
								<button
									type="button"
									class="text-btn stack"
									aria-disabled={pwa.busy || undefined}
									onclick={() => void reloadApp()}
								>
									<span class:off={pwa.busy}>{t.common.reload}</span>
									<span class:off={!pwa.busy}>{t.common.reloading}</span>
								</button>
							{/if}
							<button
								type="button"
								class="text-btn stack"
								aria-disabled={dataUpdate.checking || undefined}
								onclick={() => {
									if (!dataUpdate.checking) {
										void checkForUpdate();
									}
								}}
							>
								<span class:off={dataUpdate.checking}>{t.offline.dataCheckNow}</span>
								<span class:off={!dataUpdate.checking}>{t.offline.dataChecking}</span>
							</button>
						</p>
					{/if}
				</fieldset>
			{/if}

			{#if shownBasemapRows.length > 0}
				<fieldset class="group" bind:this={sections.basemaps}>
					<legend>{t.offline.basemapsLegend}</legend>
					{#each shownBasemapRows as r (r.key)}
						<OfflineRow row={r} menuOpen={menu?.key === r.key} onMenu={openMenu} />
					{/each}
				</fieldset>
			{/if}

			{#if chartGroups.length > 0}
				<fieldset class="group" bind:this={sections.charts}>
					<legend>{t.offline.chartsLegend}</legend>
					{#each chartGroups as g (g.group)}
						<button
							type="button"
							class="group-head"
							aria-expanded={g.open}
							aria-controls="offline-group-{g.group}"
							onclick={() => toggleGroup(g.group)}
						>
							<span class="title">{g.title}</span>
							<span class="summary">{g.summary}</span>
							<span class="chev"><Icon name="chevron-down" size={16} /></span>
						</button>
						<div class="group-rows" id="offline-group-{g.group}" hidden={!g.open}>
							{#each g.rows as r (r.key)}
								<OfflineRow row={r} menuOpen={menu?.key === r.key} onMenu={openMenu} />
							{/each}
						</div>
					{/each}
				</fieldset>
			{/if}

			{#if shownDocRows.length > 0}
				<fieldset class="group" bind:this={sections.documents}>
					<legend>{t.offline.docsLegend}</legend>
					{#each shownDocRows as r (r.key)}
						<OfflineRow row={r} menuOpen={menu?.key === r.key} onMenu={openMenu} />
					{/each}
				</fieldset>
			{/if}

			{#if shownTerrainPackRows.length > 0 || terrainShown}
				<fieldset class="group" bind:this={sections.terrain}>
					<legend>{t.offline.terrainLegend}</legend>
					{#each shownTerrainPackRows as r (r.key)}
						<OfflineRow row={r} menuOpen={menu?.key === r.key} onMenu={openMenu} />
					{/each}
					{#if terrainShown}
						<OfflineRow row={terrainRow} menuOpen={menu?.key === terrainRow.key} onMenu={openMenu} />
					{/if}
				</fieldset>
			{/if}

			{#if offlineManager}
				<fieldset class="group" bind:this={sections.storage}>
					<legend>{t.offline.cacheLegend}</legend>
					<OfflineRow row={cacheRow} menuOpen={menu?.key === cacheRow.key} onMenu={openMenu} />
				</fieldset>

				<fieldset class="group">
					<legend>{t.offline.settingsLegend}</legend>
					<label class="setting">
						<input
							type="checkbox"
							checked={display.offlineAutoUpdate}
							onchange={(e) => setOfflineAutoUpdate(e.currentTarget.checked)}
						/>
						<span class="words">
							<span>{t.offline.autoUpdate}</span>
							<span class="note">{t.offline.autoUpdateNote}</span>
						</span>
					</label>
					<label class="setting">
						<input
							type="checkbox"
							checked={display.offlineMobileData}
							onchange={(e) => setOfflineMobileData(e.currentTarget.checked)}
						/>
						<span class="words">
							<span>{t.offline.mobileData}</span>
							<span class="note">{t.offline.mobileDataNote}</span>
						</span>
					</label>
				</fieldset>
			{/if}
		</div>
	</div>
</SurfaceShell>

<HeadOverlay
	open={menu !== null}
	x={menu?.x ?? 0}
	y={menu?.y ?? 0}
	title={menuRow?.name ?? ''}
	minWidthPx={MENU_W}
	surface="offline"
	onClose={() => (menu = null)}
>
	{#if menu && menuRow}
		{#each menuRow.menu as item (item.label)}
			<button
				type="button"
				class="item"
				class:danger={item.danger}
				onclick={() => {
					const run = item.run;
					const from = { key: menuRow.key, label: item.label };
					menu = null;
					origins.during(from, run);
				}}
			>
				<Icon name={item.icon} size={14} />
				{item.label}
			</button>
		{/each}
	{/if}
</HeadOverlay>

{#if confirm}
	<ConfirmDialog
		message={confirm.message}
		confirmLabel={confirm.label}
		danger
		onConfirm={runConfirm}
		onCancel={() => (confirm = null)}
	/>
{/if}

<style>
	:global(.modal-box.offline-box) {
		--modal-width: min(680px, 94vw);
	}

	.body {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
		padding: 14px 16px 18px;
		font-size: 13px;
		line-height: 1.5;
	}

	/* The sections are flat (app.css, "A section is FLAT"): the body states
	   the inline padding they bleed back over, the 12 px every phone carrier
	   pads on a phone. Screen only. */
	@media screen {
		.body {
			--flat-bleed: 16px;
		}

		:global(:root.mobile-ui) .body {
			--flat-bleed: 12px;

			padding-inline: 12px;
		}

		/* One centred column on a wide page, its sections on the tabs' 12 px
		   rhythm: a name and its action stay close however wide the page. */
		.column {
			display: flex;
			flex-direction: column;
			gap: 12px;
			width: 100%;
			max-width: 720px;
			margin-inline: auto;
		}
	}

	/* A notice: the one box the column holds (boxed by kind). */
	.notice {
		display: flex;
		gap: 10px;
		align-items: center;
		margin: 0;
		padding: 8px 8px 8px 12px;
		background: color-mix(in srgb, var(--accent) 9%, var(--surface));
		border-radius: var(--radius);
	}

	.notice .ico {
		display: grid;
		flex: none;
		color: var(--accent);
	}

	.notice .msg {
		flex: 1;
		min-width: 0;
		margin: 0;
		font-size: var(--fs-md);
	}

	.notice .btn {
		flex: none;
	}

	.notice.info {
		align-items: flex-start;
		background: var(--surface-2);
	}

	.notice.info .ico {
		margin-top: 2px;
		color: var(--text-muted);
	}

	/* The charts' region groups: a disclosure row on a fill, the way a block
	   that must read apart inside a frame is set off (visual-language). */
	.group-head {
		display: flex;
		gap: 8px;
		align-items: center;
		width: calc(100% + 2 * var(--flat-inset, 0px));
		min-height: 36px;
		margin: 0 calc(-1 * var(--flat-inset, 0px));
		padding: 6px var(--flat-inset, 0);
		font: inherit;
		color: var(--text);
		text-align: left;
		cursor: pointer;
		background: var(--surface-2);
		border: none;
		border-top: 1px solid var(--border);
	}

	legend + .group-head {
		margin-top: 4px;
	}

	:global(:root.touch-ui) .group-head {
		min-height: 44px;
	}

	@media (hover: hover) {
		.group-head:hover {
			background: var(--surface-3);
		}
	}

	.group-head:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: -2px;
	}

	.group-head .title {
		font-size: var(--fs-md);
		font-weight: 600;
	}

	.group-head .summary {
		flex: 1;
		min-width: 0;
		font-size: var(--fs-sm);
		color: var(--text-muted);
	}

	.group-head .chev {
		display: grid;
		color: var(--text-muted);
		transition: transform 0.15s ease;
	}

	.group-head[aria-expanded='false'] .chev {
		transform: rotate(-90deg);
	}

	.group-rows {
		display: flex;
		flex-direction: column;
	}

	.group-rows[hidden] {
		display: none;
	}

	/* The datasets' cycles: a date's distance in AIRAC cycles in About's
	   classes (format/about.ts freshnessClass), one cycle behind amber, more
	   red. */
	.cycles {
		display: grid;
		grid-template-columns: minmax(0, auto) minmax(0, 1fr);
		gap: 1px 12px;
		margin: 2px 0 0;
		font-size: var(--fs-sm);
	}

	.cycles dt {
		color: var(--text-muted);
	}

	.cycles dd {
		margin: 0;
		text-align: right;
		font-variant-numeric: tabular-nums;
	}

	.cycles dd.stale {
		color: var(--workbook-orange);
	}

	.cycles dd.expired {
		font-weight: 600;
		color: var(--danger);
	}

	.checkline {
		display: flex;
		gap: 10px;
		align-items: center;
		margin: 8px 0 0;
		font-size: var(--fs-sm);
		color: var(--text-muted);
	}

	.checkline .text {
		flex: 1;
		min-width: 0;
	}

	.checkline.off {
		visibility: hidden;
	}

	/* A worded action keeps its line's height: its touch floor reaches into
	   the air around it rather than growing the line. */
	.checkline .text-btn {
		margin: -4px -8px;
	}

	:global(:root.touch-ui) .checkline .text-btn {
		margin-block: -12px;
	}

	/* Two labels in one cell, Banner's busy form: the button keeps the
	   longer one's width while it works. */
	.stack {
		display: inline-grid;
	}

	.stack > span {
		grid-area: 1 / 1;
	}

	.stack > .off {
		visibility: hidden;
	}

	.setting {
		display: flex;
		gap: 10px;
		align-items: flex-start;
		padding: 6px 0;
		cursor: pointer;
	}

	.setting input {
		flex: none;
		margin: 3px 0 0;
		accent-color: var(--accent);
	}

	:global(:root.touch-ui) .setting {
		min-height: 44px;
	}

	:global(:root.touch-ui) .setting input {
		width: 18px;
		height: 18px;
		margin-top: 1px;
	}

	.setting .words {
		display: flex;
		flex-direction: column;
		gap: 1px;
	}

	.setting .note {
		font-size: var(--fs-sm);
		color: var(--text-muted);
	}
</style>
