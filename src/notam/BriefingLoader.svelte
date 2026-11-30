<script lang="ts">
	/* How this app gets a briefing: paste it, open it, or ask for one by
	 * aerodrome.
	 *
	 * Loxodrome's own loader offers a viewport fetch and a route fetch, and
	 * needs a map viewport and a route workspace to do it. This app has
	 * neither, so it asks the question a NOTAM viewer's user can answer: which
	 * aerodromes. The briefing then covers those and the FIRs they sit in.
	 *
	 * Both sources are offered, on the app's own persisted choice
	 * (state/notamSource.svelte.ts, shared with Loxodrome). SOFIA is anonymous
	 * and French; autorouter covers Europe. Neither needs credentials here:
	 * the proxy holds them.
	 */
	import Icon from '$lib/components/Icon.svelte';
	import Segmented from '$lib/components/Segmented.svelte';
	import { fetchNotamsForIdents } from '$lib/autorouter/fetch';
	import { retryDataNow } from '$lib/state/dataRetry.svelte';
	import { autorouter } from '$lib/autorouter/state.svelte';
	import { briefFromSofia } from '$lib/sofia/fetch';
	import { sofia } from '$lib/sofia/state.svelte';
	import { fmtInt, i18n, t } from '$lib/state/i18n.svelte';
	import {
		activeEvalWindow,
		clearNotams,
		displayPasteBox,
		notamState,
		parseInput,
	} from '$lib/state/notam.svelte';
	import { KEYBOARD_PASTE_MAX, type PasteCut } from '$lib/notam/cutShort';
	import {
		notamFetchBusy,
		notamSource,
		setNotamSource,
		setViewerCorridorNM,
		setViewerRadiusNM,
	} from '$lib/state/notamSource.svelte';
	import SofiaOptions from '$lib/components/SofiaOptions.svelte';
	import { SOFIA_MAX_WIDTH_NM } from '$lib/sofia/client';
	import { pickerAccept } from '$lib/ui/filePicker';
	import { keepInView } from '$lib/ui/keepInView';
	import { parseIdentList, sofiaTracks } from './identList';
	import { fetchedAerodromesList, notamSourceName } from '$lib/format/aerodromeFetch';
	import { aerodromeRefresh } from '$lib/state/aerodromeRefresh.svelte';
	import { airportByIdent, ensureAirports } from '$lib/state/data.svelte';

	let { onLoaded, onGaps }: { onLoaded?: () => void; onGaps?: () => void } = $props();

	let idents = $state('');
	let uploadError = $state<string | null>(null);
	/** The paste Display on map refused as cut short, with the text it
	 *  refused: its error stands while the box still holds that text. */
	let refused = $state<{ cut: PasteCut; text: string } | null>(null);
	const pasteCut = $derived(refused !== null && refused.text === notamState.rawText ? refused.cut : null);
	/** The paste box's buttons, kept in view over the keyboard. */
	let actions = $state<HTMLDivElement>();

	const parsed = $derived(parseIdentList(idents));
	// The aerodromes fetched since from their panel, whose NOTAMs are younger
	// than the briefing's (Loxodrome's loader says the same).
	const byAerodrome = $derived.by(() => {
		void notamState.tick;
		return fetchedAerodromesList(notamState.aerodromeFetches, Date.now());
	});
	const busy = $derived(notamFetchBusy());
	// The pairs a SOFIA briefing could not fetch, said under the button that
	// asked for them (run keeps this view open for exactly that).
	const gaps = $derived(notamState.gaps);
	const count = $derived(notamState.notams.length);
	const fetchError = $derived(
		notamSource.source === 'sofia' ? sofia.error : autorouter.error,
	);
	// The E-item language a SOFIA briefing comes back in follows the UI, which
	// is what makes a French-language reader's bulletin French.
	void i18n.locale;

	/** Run a load and, when it produced a whole briefing, hand the panel to the
	 *  list. A failure keeps this view so the error stays under the control
	 *  that raised it; a briefing short of what was asked keeps it too, since
	 *  what it missed is stated right here. Loxodrome's own rule, and the
	 *  parsedAt identity test is why: an UNCHANGED stamp means the action
	 *  produced no briefing at all, where the count alone would see the
	 *  PREVIOUS one and carry this click's error off screen. */
	async function run(action: () => void | Promise<void>): Promise<void> {
		const parsedBefore = notamState.parsedAt;
		await action();
		if (notamState.parsedAt === parsedBefore || notamState.notams.length === 0) {
			return;
		}
		if (notamState.gaps) {
			onGaps?.();
		} else {
			onLoaded?.();
		}
	}

	async function fetchBriefing(): Promise<void> {
		if (busy) {
			return;
		}
		// A gesture: the datasets the briefing resolves against are asked now
		// if a read of theirs is waiting for its retry. The fetch starts at
		// once: its ensures join a first load, and a missing part of a
		// published dataset lands on its own.
		void retryDataNow();
		await run(async () => {
			if (notamSource.source === 'autorouter') {
				await fetchNotamsForIdents(parsed.idents);
				return;
			}
			if (parsed.idents.length === 0) {
				sofia.error = () => t.errors.needAerodrome;
				return;
			}
			// One PIB per consecutive pair, so every named aerodrome is an end
			// of one, the only place SOFIA briefs an aerodrome fully. The
			// airports place the pairs for the record of what was asked. Their
			// failure is the fetch's own to report.
			await ensureAirports().catch(() => null);
			const place = (id: string) => {
				const a = airportByIdent(id);
				return a ? { lat: a.lat, lon: a.lon } : null;
			};
			await briefFromSofia(sofiaTracks(parsed.idents, place), {
				// The reader's own corridor and radius (SOFIA's options),
				// 15 and 30 NM by default as the flight app's: SOFIA
				// corridors this half-width along each pair's leg. The pairs
				// carry idents, never coordinate tokens, so the width goes
				// out as set, to the whole mile the request carries.
				widthNM: notamSource.viewerCorridorNM,
				radiusNM: notamSource.viewerRadiusNM,
				window: activeEvalWindow(),
				kind: 'aerodromes',
				aim: 'period',
			});
		});
	}

	// The read is the step that fails on Android (the chooser hands back a
	// content URI a provider can refuse), and an unguarded one rejects into
	// nowhere, which reads as the app ignoring the file.
	async function onUpload(event: Event): Promise<void> {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) {
			return;
		}
		uploadError = null;
		try {
			notamState.rawText = await file.text();
			parseInput();
		} catch (err) {
			uploadError = err instanceof Error ? err.message : String(err);
		}
		input.value = '';
	}

	/** Display on map, which refuses a paste cut short (Loxodrome's loader
	 *  does the same). */
	function onDisplay(): void {
		const text = notamState.rawText;
		const cut = displayPasteBox();
		refused = cut ? { cut, text } : null;
	}

	function onClear(): void {
		clearNotams();
		autorouter.error = null;
		sofia.error = null;
		sofia.errorDetail = null;
		uploadError = null;
	}
</script>

<div class="loader">
	<fieldset class="group">
		<legend>{t.viewer.aerodromes}</legend>
		<Segmented
			options={[
				{ value: 'sofia', label: 'SOFIA-Briefing' },
				{ value: 'autorouter', label: 'autorouter' },
			]}
			value={notamSource.source}
			onSelect={(v) => setNotamSource(v as 'sofia' | 'autorouter')}
			ariaLabel={t.viewer.sourceLegend}
		/>
		<input
			class="search ident-field"
			type="text"
			autocapitalize="characters"
			autocomplete="off"
			spellcheck="false"
			enterkeyhint="go"
			aria-label={t.viewer.aerodromes}
			placeholder="LFPL LFPK LFFZ LFQB"
			bind:value={idents}
			onkeydown={(e) => {
				if (e.key === 'Enter') {
					void fetchBriefing();
				}
			}}
		/>
		{#if notamSource.source === 'sofia'}
			<SofiaOptions
				corridorNM={notamSource.viewerCorridorNM}
				radiusNM={notamSource.viewerRadiusNM}
				onCorridor={setViewerCorridorNM}
				onRadius={setViewerRadiusNM}
				corridorTip={t.viewer.sofiaCorridorTip}
				corridorMaxNM={SOFIA_MAX_WIDTH_NM}
			/>
		{/if}
		<button
			class="btn primary fetch-btn"
			disabled={busy || parsed.idents.length === 0}
			title={t.viewer.fetchBriefingTip}
			onclick={() => void fetchBriefing()}
		>
			{busy ? t.input.fetching : t.viewer.fetchBriefing}
		</button>
		{#if parsed.rejected.length > 0}
			<p class="warn" role="alert">
				{t.viewer.unknownIdents({ words: parsed.rejected.join(', ') })}
			</p>
		{/if}
		{#if fetchError}
			<p class="error" role="alert">{fetchError()}</p>
		{/if}
		{#if notamSource.source === 'sofia' && sofia.errorDetail}
			<p class="muted small" lang="en">{sofia.errorDetail}</p>
		{/if}
		{#if gaps}
			<div class="gaps">
				<p class="gaps-head">
					<Icon name="alert-triangle" size={13} />
					{t.notam.routesNotCovered({ missing: gaps.routes.length, total: gaps.total, list: true })}
				</p>
				<ul>
					<!-- By position, as Loxodrome's loader lists them: every
					     failed pair is its own line. -->
					{#each gaps.routes as gap, i (i)}
						<li title={gap.detail}>
							<span class="gap-route">{gap.label}</span>
							{t.errors.sofiaCause[gap.cause]}
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	</fieldset>

	<fieldset class="group paste">
		<legend>{t.input.launchPaste}</legend>
		<div class="ext-links">
			<a
				class="ext-link"
				href="https://sofia-briefing.aviation-civile.gouv.fr/"
				target="_blank"
				rel="noopener noreferrer"
				title={t.input.sofiaLinkTip}
			>{t.input.sofiaLink}</a>
			<a
				class="ext-link"
				href="https://www.autorouter.aero/"
				target="_blank"
				rel="noopener noreferrer"
				title={t.input.autorouterLinkTip}
			>{t.input.autorouterLink}</a>
		</div>
		<textarea
			class="notam-input"
			bind:value={notamState.rawText}
			placeholder={t.input.pastePlaceholder}
			spellcheck="false"
			use:keepInView={() => actions}
		></textarea>
		<div class="actions" bind:this={actions}>
			<button class="btn primary" onclick={() => void run(onDisplay)}>
				{t.input.displayOnMap}
			</button>
			<label class="btn file">
				{t.input.openFile}
				<input type="file" accept={pickerAccept('.txt')} onchange={onUpload} />
			</label>
		</div>
		{#if pasteCut}
			<p class="error" role="alert">
				{pasteCut.reason === 'keyboard'
					? t.input.pasteCutKeyboard({ max: fmtInt(KEYBOARD_PASTE_MAX) })
					: t.input.pasteCutTail({ id: pasteCut.id })}
			</p>
		{/if}
		{#if uploadError}
			<p class="error" role="alert" lang="en">{uploadError}</p>
		{/if}
	</fieldset>

	{#if aerodromeRefresh.fetching}
		<!-- Why the fetch button is out: an airport panel's fetch runs. -->
		<p class="muted small">
			{t.detail.adNotamsFetching({
				ident: aerodromeRefresh.fetching,
				source: notamSourceName(notamSource.source),
			})}
		</p>
	{/if}

	{#if count > 0}
		<div class="status">
			<p class="muted small">
				{t.input.plotted(count)}
				{#if byAerodrome}
					{t.notam.byAerodrome(byAerodrome)}
				{/if}
			</p>
			<button class="btn" onclick={onClear}>{t.input.clear}</button>
		</div>
	{/if}

</div>

<style>
	/* No padding and no scroller of its own: the panel body owns both, so the
	 * loader and the list get the same air and the same scrollbar. */
	.loader {
		display: flex;
		flex-direction: column;
		gap: 12px;

		/* The card may SHRINK to the panel it is given. A flex item's automatic
		   minimum is its own content, so without this the card keeps its full
		   height and the panel simply scrolls, which is the whole bug. */
		min-block-size: 0;
	}

	/* The one section that gives. The aerodromes fieldset keeps its automatic
	   minimum, so the shrink lands here rather than squashing the idents field
	   and its button; inside, the only child with a floor low enough to absorb
	   it is the paste box. */
	.loader .group.paste {
		min-block-size: 0;
	}

	/* The sections stack their own children: a fieldset lays out as blocks and
	   the hint paragraphs carry no margin, so without this the field sits flush
	   against the source pill above it and the button flush against the box.
	   Loxodrome's own loader carries the same rule. */
	.loader .group {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	/* The source pill hugs its options: a flex child stretches by default, and
	   a full-width segmented control reads as a tab bar. */
	.loader .group :global(.seg) {
		align-self: flex-start;
	}

	/* Full width, because the idents are what the reader is looking at; the
	   button takes its own line under it rather than eating the box. */
	.ident-field {
		inline-size: 100%;
		min-inline-size: 0;
		text-transform: uppercase;
	}

	.fetch-btn {
		align-self: flex-start;
	}

	/* Words the idents field left out: a caution, since the fetch goes ahead
	   without them, in the amber Loxodrome's loader gives its own (its gap
	   notes); the period popover's refused input takes the danger ink. */
	.warn {
		margin: 0;
		font-size: 12px;
		color: var(--workbook-orange);
	}

	/* A section's notes (an upstream's own words, the fetch in progress, the
	   plotted count), at the size Loxodrome's loader gives its own. */
	.small {
		font-size: 11px;
	}

	/* The pairs a briefing missed, in the box Loxodrome's loader gives its
	   own route gaps. */
	.gaps {
		padding: 6px 9px;
		color: var(--workbook-orange);
		background: color-mix(in srgb, var(--workbook-orange) 10%, transparent);
		border: 1px solid color-mix(in srgb, var(--workbook-orange) 40%, transparent);
		border-radius: var(--radius);
	}

	.gaps-head {
		display: flex;
		align-items: center;
		gap: 6px;
		margin: 0;
		font-size: 12px;
		font-weight: 600;
	}

	.gaps ul {
		margin: 4px 0 0;
		padding: 0;
		font-size: 12px;
		line-height: 1.45;
		list-style: none;
	}

	.gap-route {
		font-weight: 600;
	}

	/* The box's look is app.css's (`.notam-input`, shared with Loxodrome's
	   loader); this loader states only its size. */
	.notam-input {
		/* THE BOX TAKES WHAT IS LEFT, between a cap and a floor.

		   420px is the SIZE and so the CAP: on a screen with room to spare the
		   box stops here rather than growing to fill, which keeps a very large
		   window from showing a paste box the size of a page. It was a fixed
		   FLOOR, which is precisely the thing a layout may not shrink, so the
		   card grew instead of the box giving way: measured on the device at
		   392x766, the card ran 97px past the panel's scroller and the whole
		   actions row, Display on map included, sat 43px below the fold.

		   140px is the floor, about seven lines of the mono face, so a very
		   small screen keeps a paste box worth the name and scrolls for the
		   rest rather than a fitting card with a useless box in it.

		   Between the two the box simply SHRINKS, which it can do because
		   NotamsTab hands the card a definite height while the loader is up.
		   Nothing here is measured against the rest of the card: a share of
		   the screen and a hand-fitted offset were both tried and are the same
		   mistake in different clothes, a number standing in for a height the
		   layout can work out for itself. `resize` stays the reader's to
		   drag. */
		block-size: 420px;
		min-block-size: 140px;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}

	.file input {
		display: none;
	}

	.status {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}
</style>
