<script lang="ts">
	/* The NOTAMs tab's fetch view: three always-visible sections, one per
	 * way in (the autorouter viewport fetch, the route-corridor fetch
	 * through SOFIA or autorouter, and paste / open a file). Flat by
	 * decision: an accordion of sub-forms inside a popover was two levels
	 * of indirection for one screen of controls. Every fetch reports a
	 * successful load through onLoaded, so the tab can return to the list
	 * the briefing was fetched for; Clear lives at the foot beside the
	 * plotted count, never in the tab chrome. */
	import { notamState, parseInput, clearNotams, displayPasteBox } from '$lib/state/notam.svelte';
	import { KEYBOARD_PASTE_MAX, type PasteCut } from '$lib/notam/cutShort';
	import { autorouter } from '$lib/autorouter/state.svelte';
	import { fetchNotamsForRoute, fetchNotamsForViewport } from '$lib/autorouter/fetch';
	import { retryDataNow } from '$lib/state/dataRetry.svelte';
	import {
		routeCoverage,
		viewportCoverage,
		MAX_ICAOS_PER_FETCH,
		MAX_VIEWPORT_DEG_PER_SIDE,
	} from '$lib/autorouter/viewport';
	import { sofia } from '$lib/sofia/state.svelte';
	import { holdBriefingRuns } from '$lib/state/briefingFetch';
	import { stopSofiaFetch } from '$lib/sofia/fetch';
	import { fetchRouteNotamsFromSofia } from '$lib/state/routeNotamFetch';
	import { addPlanAlternate, planAlternates, type AlternateAdd } from '$lib/state/planAerodromes';
	import { removeManualAerodrome } from '$lib/state/flightPrep.svelte';
	import { airportByIdent } from '$lib/state/data.svelte';
	import { notamFetchBusy, notamSource, setNotamSource } from '$lib/state/notamSource.svelte';
	import {
		activeRoute,
		routes,
		routeSettings,
		setAerodromeRadiusNM,
		setCorridorRadiusNM,
	} from '$lib/state/route.svelte';
	import { formatZulu } from '$lib/format/datetime';
	import { fetchedAerodromesList, notamSourceName } from '$lib/format/aerodromeFetch';
	import { aerodromeRefresh } from '$lib/state/aerodromeRefresh.svelte';
	import { fmtInt, t } from '$lib/state/i18n.svelte';
	import { selectTab } from '$lib/state/ui.svelte';
	import { pickerAccept } from '$lib/ui/filePicker';
	import { keepInView } from '$lib/ui/keepInView';
	import { isNativeApp } from '$lib/native/platform';
	import { pickFileNatively } from '$lib/state/openFile.svelte';

	const native = isNativeApp();
	import Icon from './Icon.svelte';
	import NumberRow from './NumberRow.svelte';
	import Segmented from './Segmented.svelte';
	import SofiaOptions from './SofiaOptions.svelte';

	let {
		onLoaded,
		onGaps,
	}: {
		/** Called after a fetch or a parse that produced a whole briefing, so
		 *  the tab can show the list it landed in. */
		onLoaded?: (() => void) | undefined;
		/** Called instead when the briefing landed short of a route, so the
		 *  tab holds this view: what is missing and why is stated here, and
		 *  the panel would otherwise flip to the list the moment any NOTAM
		 *  arrived. */
		onGaps?: (() => void) | undefined;
	} = $props();

	const count = $derived(notamState.notams.length);
	const gaps = $derived(notamState.gaps);
	/** Raw upstream message from a file the picker handed us but the platform
	 *  could not read (untranslated detail line, docs/i18n.md rule 7). */
	let uploadError = $state<string | null>(null);
	/** The paste Display on map refused as cut short, with the text it
	 *  refused: its error stands while the box still holds that text. */
	let refused = $state<{ cut: PasteCut; text: string } | null>(null);
	const pasteCut = $derived(refused !== null && refused.text === notamState.rawText ? refused.cut : null);
	/** The paste box's buttons, kept in view over the keyboard. */
	let actions = $state<HTMLDivElement>();
	// One briefing at a time, whichever source: every button here is out while
	// any fetch runs, since they all replace the same parsed briefing.
	const busy = $derived(notamFetchBusy());

	// The route fetch covers every drawable route, so the button is live as
	// soon as any route qualifies (moved verbatim from the Route tab).
	const fetchableRoutes = $derived(routes.list.filter((r) => r.waypoints.length >= 2).length);
	// The briefing's own provenance: which fetch landed what is on the map.
	// One record, because one briefing is loaded at a time.
	const lastFetch = $derived(notamState.lastFetch);
	const lastFetchedTime = $derived(lastFetch ? formatZulu(new Date(lastFetch.at)) : '');
	// The aerodromes fetched since from their panel, whose NOTAMs are younger
	// than the briefing's: their own line, each with its time and source. The
	// minute tick turns a time of today into a full stamp after midnight.
	const byAerodrome = $derived.by(() => {
		void notamState.tick;
		return fetchedAerodromesList(notamState.aerodromeFetches, Date.now());
	});
	const routeEnough = $derived(activeRoute().waypoints.length >= 2);
	// What SOFIA asks whole beside the routes' ends: their overflown
	// aerodromes and the performance page's added ones, one list with it.
	const alternates = $derived(planAlternates());

	/** Add an aerodrome to the performance page's list, which the route
	 *  briefing asks whole, refused for an ident no airport has, as that page
	 *  refuses it. */
	function addAlternate(icao: string): AlternateAdd {
		return addPlanAlternate(icao, (id) => airportByIdent(id) !== null);
	}
	const routeCov = $derived(
		routeCoverage(activeRoute().waypoints, routeSettings.corridorRadiusNM),
	);

	const routeCoverageLine = $derived.by(() => {
		if (fetchableRoutes === 0) {
			return '';
		}
		if (!routeCov.dataReady) {
			return t.route.loadingDatasets;
		}
		// The figures describe the active route; the fetch covers all of them.
		const others = fetchableRoutes > 1 ? ` ${t.route.fetchCoversAll(fetchableRoutes)}` : '';
		if (!routeEnough) {
			return t.route.noCorridorYet + others;
		}
		let line = t.route.coverageWithin({
			a: routeCov.airports,
			f: routeCov.firs,
			nm: routeSettings.corridorRadiusNM,
		});
		if (routeCov.overCap) {
			line += ` ${t.route.onlyClosest(MAX_ICAOS_PER_FETCH)}`;
		}
		return line + others;
	});

	// The read is the step that fails on Android (the chooser hands back a
	// content URI a provider can refuse), and an unguarded one rejects into
	// nowhere, which reads as the app ignoring the file. The input clears only
	// once the file has been read, so the clearing cannot race the read.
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

	/** Display on map, which refuses a paste cut short. */
	function onDisplay(): void {
		const text = notamState.rawText;
		const cut = displayPasteBox();
		refused = cut ? { cut, text } : null;
	}

	function onClear(): void {
		// clearNotams() drops the fetch provenance along with the briefing it
		// describes. What would otherwise linger is each source's own
		// complaint, still read as being about the NOTAMs now cleared. The
		// Clear stands: the automatic runs wait for another plan or day.
		clearNotams();
		holdBriefingRuns();
		autorouter.error = null;
		sofia.error = null;
		sofia.errorDetail = null;
	}

	function goRoute(): void {
		selectTab('route');
	}

	/** Run a fetch / parse and, when it produced a whole briefing, hand the
	 *  panel back to the list. A failure keeps the view, so the error line
	 *  stays under the button that raised it; a briefing that landed short of
	 *  a route asks to keep it too, since the routes it missed and why are
	 *  stated right here and the pilot has to be able to read them. The head
	 *  chip leads back once they move on. */
	async function run(action: () => unknown): Promise<void> {
		// Every parse stamps parsedAt (parseInput), so an UNCHANGED stamp means
		// the action produced no briefing at all: a fetch its own pre-flight
		// guard declined, which leaves the previous briefing standing. Reading
		// the count alone would then see THAT briefing and hand the panel to
		// the list, carrying off screen the error line this click just raised.
		// The stamp and not the array, because it is a plain number: comparing
		// `notamState.notams` would rest on a $state proxy handing back the
		// same reference on two reads, which is not a documented guarantee.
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

	// Guards the already-fetching case here too, not only through `disabled`
	// and the fetch modules' own guards: a second click costs nothing but a
	// declined call, and run()'s identity test (not the count) is what stops
	// it settling the panel on a briefing this click did not produce.
	// autorouter needs no account: the shared credential lives in the proxy,
	// so the fetch is always available.
	// A fetch is a gesture: the airport and airspace datasets it resolves
	// the briefing against are asked now if a read of theirs is waiting for
	// its retry (state/dataRetry.svelte.ts). The fetch starts at once: its
	// ensures join a first load, and a missing part of a published dataset
	// lands on its own.
	function onFetchView(): void {
		if (!busy) {
			void retryDataNow();
			void run(fetchNotamsForViewport);
		}
	}

	function onFetchRoute(): void {
		if (busy) {
			return;
		}
		void retryDataNow();
		void run(
			notamSource.source === 'sofia' ? fetchRouteNotamsFromSofia : fetchNotamsForRoute,
		);
	}

	const coverage = $derived(viewportCoverage());

	/* Single-line summary of what fetching for the current view would
	 * actually request and skip. Lets the user know they're in a
	 * placeholder-ICAO region (Africa, parts of Asia) or a FIR-only one
	 * (most of the world outside France + the US) before pressing Fetch. */
	const coverageLine = $derived.by(() => {
		const c = coverage;
		if (!c.dataReady) {
			return t.input.covLoading;
		}
		if (c.viewportTooLarge) {
			return t.input.covViewportTooLarge(MAX_VIEWPORT_DEG_PER_SIDE);
		}
		if (c.airports === 0 && c.firs === 0 && c.skippedAirports === 0) {
			return t.input.covEmpty;
		}
		const parts = [t.input.covInView({ a: c.airports, f: c.firs })];
		if (c.overCap) {
			parts.push(t.input.covOverCap(MAX_ICAOS_PER_FETCH));
		}
		if (c.skippedAirports > 0) {
			parts.push(t.input.covSkipped(c.skippedAirports));
		}
		if (c.richAirspaces === 0 && c.firs > 0) {
			parts.push(t.input.covFirOnly);
		}
		return parts.join(' ');
	});
</script>

<div class="loader">
	{#if aerodromeRefresh.fetching}
		<!-- Why every fetch button here is out: an airport panel's fetch runs. -->
		<p class="muted small">
			{t.detail.adNotamsFetching({
				ident: aerodromeRefresh.fetching,
				source: notamSourceName(notamSource.source),
			})}
		</p>
	{/if}
	<fieldset class="group">
		<legend>{t.input.launchFetch}</legend>
		<p class="coverage" class:coverage-warn={coverage.viewportTooLarge}>
			{coverageLine}
		</p>
		<div class="actions">
			<button
				class="btn primary"
				disabled={busy}
				title={t.input.fetchTipReady}
				onclick={onFetchView}
			>
				{autorouter.fetching === 'viewport' ? t.input.fetching : t.input.launchFetch}
			</button>
		</div>
		<!-- Only this button's own outcome: the route fetch below writes the
		     same fields, and its error reported here for want of a kind. -->
		{#if autorouter.error && autorouter.lastKind === 'viewport'}
			<p class="error" role="alert">{autorouter.error()}</p>
		{:else if lastFetch?.source === 'autorouter' && lastFetch.kind === 'viewport' && count === 0}
			<p class="muted small">
				{t.input.fetched({ n: lastFetch.count, time: lastFetchedTime })}
			</p>
		{/if}
	</fieldset>

	<fieldset class="group">
		<legend>{t.route.notamsForRoute}</legend>
		{#if fetchableRoutes > 0}
			<!-- Source picker: SOFIA-Briefing (French SIA) or autorouter
			     (Eurocontrol EAD, Europe-wide). Both anonymous to the user;
			     both fetch paths end at the same notamState seam. -->
			<Segmented
				options={[
					{ value: 'sofia', label: t.route.sourceSofia },
					{ value: 'autorouter', label: t.route.sourceAutorouter },
				]}
				value={notamSource.source}
				onSelect={(v) => setNotamSource(v as 'sofia' | 'autorouter')}
				ariaLabel={t.route.sourceAria}
			/>
			<p class="source-hint">
				{notamSource.source === 'sofia' ? t.route.sourceSofiaHint : t.route.sourceAutorouterHint}
			</p>
			<!-- What each source is actually asked for. autorouter takes an
			     ICAO LIST derived from the corridor, whose box stands over
			     the list's count and cap. SOFIA takes the route itself with a
			     corridor half-width, a radius around its ends and the
			     aerodromes it asks whole, and scans server-side: its options
			     fold here. Both boxes set the one corridor, the Route tab's
			     NOTAM corridor. -->
			{#if notamSource.source === 'autorouter'}
				<NumberRow
					label={t.route.notamCorridor}
					title={t.route.corridorTip}
					value={routeSettings.corridorRadiusNM}
					min={1}
					step={1}
					unit="NM"
					onTyped={setCorridorRadiusNM}
					onFocusChange={(on: boolean) => {
						routeSettings.corridorPreview = on;
					}}
				/>
				{#if routeCoverageLine}
					<p class="coverage">{routeCoverageLine}</p>
				{/if}
			{:else}
				<SofiaOptions
					corridorNM={routeSettings.corridorRadiusNM}
					radiusNM={routeSettings.aerodromeRadiusNM}
					onCorridor={setCorridorRadiusNM}
					onRadius={setAerodromeRadiusNM}
					onCorridorFocus={(on: boolean) => {
						routeSettings.corridorPreview = on;
					}}
					corridorTip={t.route.corridorTip}
					{alternates}
					onAddAlternate={addAlternate}
					onRemoveAlternate={removeManualAerodrome}
				/>
				{#if fetchableRoutes > 1}
					<p class="coverage">{t.route.fetchCoversAll(fetchableRoutes)}</p>
				{/if}
			{/if}
			<div class="actions">
				<button
					class="btn primary"
					disabled={busy}
					title={notamSource.source === 'sofia' ? t.route.sofiaFetchTip : t.route.fetchTipReady}
					onclick={onFetchRoute}
				>
					{#if sofia.fetching}
						<!-- SOFIA briefs one route per request against a service that
						     can take tens of seconds, so it counts them off; the
						     autorouter fetch is one call and has nothing to count.
						     Both branches read the fetch RUNNING, not the picker, so
						     flipping the source mid-briefing can't hide it. -->
						{sofia.progress ? t.route.fetchingProgress(sofia.progress) : t.route.fetching}
					{:else if autorouter.fetching === 'route'}
						{t.route.fetching}
					{:else}
						{fetchableRoutes > 1 ? t.route.getNotamsMany : t.route.getNotamsOne}
					{/if}
				</button>
				<!-- A briefing that has to wait out a slow route can run for
				     minutes; whatever has already landed is kept. Gated on the
				     briefing, never on the picker: flipping the source mid-fetch
				     must not strand a running briefing with no way to end it. -->
				{#if sofia.fetching}
					<button class="btn" onclick={stopSofiaFetch} title={t.route.stopFetchTip}>
						{t.route.stopFetch}
					</button>
				{/if}
			</div>
			<!-- The outcome of the picked source's last route fetch, nested so a
			     source with nothing to report says nothing rather than falling
			     through to the other's. The autorouter branch takes only what
			     THIS button ran (lastKind), never the viewport fetch's. -->
			{#if notamSource.source === 'sofia'}
				{#if sofia.error}
					<p class="error" role="alert" title={sofia.errorDetail ?? undefined}>{sofia.error()}</p>
				{:else if lastFetch?.source === 'sofia' && count === 0}
					<p class="muted small">
						{t.route.sofiaFetchedAt({ n: lastFetch.count, time: lastFetchedTime })}
					</p>
				{/if}
			{:else if autorouter.error && autorouter.lastKind === 'route'}
				<p class="error" role="alert">{autorouter.error()}</p>
			{:else if lastFetch?.source === 'autorouter' && lastFetch.kind === 'route' && count === 0}
				<p class="muted small">
					{t.input.fetched({ n: lastFetch.count, time: lastFetchedTime })}
				</p>
			{/if}
			<!-- What the briefing that landed does NOT cover, one row per
			     route, beside the count it did fetch: a briefing missing a
			     corridor is still worth flying with, once the pilot knows
			     which corridor. The wire line rides the tooltip. The gap
			     belongs to the briefing, not to this view (docs/sofia-
			     briefing.md), so the picker doesn't gate it. -->
			{#if gaps}
				<div class="gaps">
					<p class="gaps-head">
						<Icon name="alert-triangle" size={13} />
						{t.notam.routesNotCovered({ missing: gaps.routes.length, total: gaps.total, list: true })}
					</p>
					<ul>
						<!-- By position: two routes can share their endpoints (or both end
						     on an unnamed point), and every failed route is its own line. -->
						{#each gaps.routes as gap, i (i)}
							<li title={gap.detail}>
								<span class="gap-route">{gap.label}</span>
								{t.errors.sofiaCause[gap.cause]}
							</li>
						{/each}
					</ul>
				</div>
			{/if}
		{:else}
			<p class="muted small">{t.input.launchRouteDesc}</p>
			<div class="actions">
				<button class="btn" onclick={goRoute}>{t.input.launchRoute}</button>
			</div>
		{/if}
	</fieldset>

	<fieldset class="group paste">
		<legend>{t.input.launchPaste}</legend>
		<!-- Both briefing sites, side by side: the paste box is where a
		     copied SOFIA or autorouter briefing lands. -->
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
			{#if native}
				<!-- The Android picker, not the WebView's own chooser, which hands
				     the page a file it cannot always read back (docs/android.md). -->
				<button class="btn" onclick={() => void pickFileNatively()}>{t.input.openFile}</button>
			{:else}
				<label class="btn file">
					{t.input.openFile}
					<input type="file" accept={pickerAccept('.txt')} onchange={onUpload} />
				</label>
			{/if}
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
	{#if count > 0}
		<div class="status">
			<p class="muted small">
				{t.input.plotted(count)}
				{#if lastFetch}
					{lastFetch.source === 'sofia'
						? t.route.sofiaFetchedAt({ n: lastFetch.count, time: lastFetchedTime })
						: t.input.fetched({ n: lastFetch.count, time: lastFetchedTime })}
				{/if}
				{#if byAerodrome}
					{t.notam.byAerodrome(byAerodrome)}
				{/if}
			</p>
			<button class="btn" onclick={onClear}>{t.input.clear}</button>
		</div>
	{/if}
</div>

<style>
	.loader {
		display: flex;
		flex-direction: column;
		gap: 10px;

		/* The card may SHRINK to the panel it is given. A flex item's automatic
		   minimum is its own content, so without this the card keeps its full
		   height and the panel simply scrolls, which is the whole bug. */
		min-block-size: 0;
	}

	/* The one section that gives. The other fieldsets keep their automatic
	   minimum, so the shrink lands here rather than squashing the buttons
	   above; inside, the only child with a floor low enough to absorb it is
	   the paste box. */
	.loader .group.paste {
		min-block-size: 0;
	}

	/* The sections stack their own children: a fieldset lays out as blocks,
	   and the coverage / hint paragraphs carry no margin, so without this
	   the status lines sit flush against the button rows. The 12px is the
	   .tab-panel rhythm the controls had when they were its direct
	   children (the retired Input tab). */
	.loader .group {
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	/* The source pill hugs its options: a flex child stretches by default,
	   and a full-width segmented control reads as a tab bar. */
	.loader .group :global(.seg) {
		align-self: flex-start;
	}

	/* The routes the briefing that landed does not cover. A caution, not an
	   error: the briefing is usable, it is just short of a corridor. Same
	   tinted-pill grammar as NavigationTab's position-quality chip, in the
	   workbook amber the app already uses for text-weight cautions. */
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

	/* Source/status line + Clear, shown once a briefing is loaded (the
	   overlay posture). */
	.status {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
	}

	.status p {
		min-width: 0;
	}

	/* Sub-block under a launcher row (coverage / status / expanded paste). */

	/* The box's look is app.css's (`.notam-input`, shared with the NOTAM
	   Viewer's loader); this loader states only its size. */
	.notam-input {
		/* THE BOX TAKES WHAT IS LEFT, between a cap and a floor.

		   440px is the SIZE and so the CAP: on a screen with room to spare the
		   box stops here rather than growing to fill, which is what keeps a
		   very large window from showing a paste box the size of a page. It
		   was a `min-height`, which is precisely the thing a layout may not
		   shrink, so the card grew instead of the box giving way: measured on
		   the device at 392x735, the page's scroller held 827px of content in
		   627 and the whole actions row, Display on map included, sat 121px
		   below the fold.

		   140px is the floor, about seven lines of the mono face, so a very
		   small screen gets a paste box still worth the name and scrolls for
		   the rest rather than a usable card with a useless box in it.

		   Between the two the box simply SHRINKS, which it can do because
		   NotamsTab hands the card a definite height while the loader is up.
		   Nothing here is measured against the rest of the card, which is what
		   a hand-fitted constant did until a loaded route grew the route
		   section by 125px and put the actions back off the screen. */
		height: 440px;
		min-height: 140px;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}

	.btn.file {
		position: relative;
		overflow: hidden;
	}

	.btn.file input {
		position: absolute;
		inset: 0;
		opacity: 0;
		cursor: pointer;
	}

	.source-hint {
		margin: 0;
		font-size: 11px;
		line-height: 1.4;
		color: var(--text-muted);
	}

	.coverage {
		margin: 0;
		font-size: 11px;
		line-height: 1.4;
		color: var(--text-muted);
	}

	.coverage-warn {
		color: var(--text);
	}

	.small {
		font-size: 11px;
	}
</style>
