<script lang="ts">
	/* The datasets' notice (docs/data-updates.md, "What the pilot sees"): the
	   Android application's one strip about its data, under the toolbar
	   beside the other notices, one state at a time: a format this
	   application cannot read, the download waiting or under way, no data,
	   a failure, the reload a committed generation waits for, an update the
	   site serves, data past its cycle, then new editions of the offline
	   packs held.
	   Hidden while a flight is recorded. A dismissal holds for the session
	   until the strip has something else to say. The first launch with no
	   data asks once, as soon as the site answers with the size. The web and
	   the NOTAM Viewer have none: their data is the site's own. */
	import { t } from '$lib/state/i18n.svelte';
	import { dataBusy, dataUpdate, downloadData } from '$lib/state/dataUpdate.svelte';
	import { flightUnderWay } from '$lib/state/navRecording.svelte';
	import { isNativeApp } from '$lib/native/platform';
	import { DATA_SITE } from '$lib/net/endpoints';
	import { formatPackBytes } from '$lib/offline/packStore';
	import Banner from './Banner.svelte';
	import ConfirmDialog from './ConfirmDialog.svelte';
	import { dataNotice } from './dataUpdateText';

	const native = isNativeApp();
	const site = ((): string => {
		try {
			return new URL(DATA_SITE || location.origin).host;
		} catch {
			return DATA_SITE;
		}
	})();

	let dismissed = $state<string | null>(null);
	let answered = $state(false);

	const size = $derived(dataUpdate.offer ? formatPackBytes(dataUpdate.offer.changes.wire) : null);

	const notice = $derived(dataNotice(downloadData));

	/* Asked once: Later answers it, and so does a download asked from
	   anywhere, one paused since included. */
	const question = $derived(
		native &&
			dataUpdate.phase === 'none' &&
			size !== null &&
			!answered &&
			dataUpdate.downloads === 0 &&
			!flightUnderWay() &&
			!dataBusy(),
	);
</script>

{#if native && notice && !flightUnderWay() && dismissed !== notice.key}
	<Banner
		text={notice.text}
		actionLabel={notice.action?.label}
		busyLabel={notice.action?.busyLabel}
		busy={notice.action?.busy}
		onAction={notice.action?.run}
		dismissLabel={t.common.dismiss}
		onDismiss={() => (dismissed = notice.key)}
	/>
{/if}
{#if question && size}
	<ConfirmDialog
		message={t.common.dataFirstQuestion({ site, size })}
		confirmLabel={t.common.dataDownload}
		cancelLabel={t.common.dataLater}
		onConfirm={downloadData}
		onCancel={() => (answered = true)}
	/>
{/if}
