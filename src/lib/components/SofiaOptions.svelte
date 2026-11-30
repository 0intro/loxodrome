<script lang="ts">
	/* What a SOFIA-Briefing route request asks, as SOFIA's own form asks it:
	 * the corridor's half-width, the radius around each route's departure
	 * and destination, and the alternate or overflown aerodromes it asks
	 * whole beside them. Folded to one line naming them by default, the
	 * choice remembered (notamSource.sofiaOptionsOpen). A value off its
	 * default reads in the manual ink, as the Route tab's Flight parameters
	 * do. Each app hands its own values and setters: the flight app's are the
	 * plan's (routeSettings), the NOTAM Viewer's its own preferences
	 * (notamSource), with no list of aerodromes, each one it names being a
	 * pair's end. */
	import Icon from './Icon.svelte';
	import NumberRow from './NumberRow.svelte';
	import { DEFAULT_AERODROME_RADIUS_NM, DEFAULT_CORRIDOR_RADIUS_NM } from '$lib/route/notamCorridor';
	import { SOFIA_MAX_RADIUS_NM, sofiaRadiusNM } from '$lib/sofia/client';
	import type { AlternateAdd } from '$lib/state/planAerodromes';
	import { t } from '$lib/state/i18n.svelte';
	import { notamSource, setSofiaOptionsOpen } from '$lib/state/notamSource.svelte';

	let {
		corridorNM,
		radiusNM,
		onCorridor,
		onRadius,
		corridorTip,
		corridorMaxNM,
		onCorridorFocus,
		alternates,
		onAddAlternate,
		onRemoveAlternate,
	}: {
		corridorNM: number;
		radiusNM: number;
		onCorridor: (nm: number) => void;
		onRadius: (nm: number) => void;
		/** What the corridor box sets, in the app's words. */
		corridorTip: string;
		/** Where the corridor feeds SOFIA alone (the viewer), the widest it
		 *  takes: a typed figure is held to 1 to it. Left out, the setter
		 *  judges it. */
		corridorMaxNM?: number | undefined;
		/** The corridor box takes or leaves the focus: the flight app previews
		 *  the corridor's band on the map meanwhile. */
		onCorridorFocus?: ((focused: boolean) => void) | undefined;
		/** The alternate or overflown aerodromes asked whole beside each
		 *  route's ends (`alt[]`): the routes' own, then the ones added, which
		 *  the pilot can take back. Left out, the fold lists none. */
		alternates?: readonly { ident: string; added: boolean }[] | undefined;
		/** Add an aerodrome to the list, or say why not. */
		onAddAlternate?: ((icao: string) => AlternateAdd) | undefined;
		onRemoveAlternate?: ((icao: string) => void) | undefined;
	} = $props();

	const bodyId = $props.id();
	const open = $derived(notamSource.sofiaOptionsOpen);
	const parts = $derived([
		{ text: t.route.sofiaPartCorridor(corridorNM), set: corridorNM !== DEFAULT_CORRIDOR_RADIUS_NM },
		{ text: t.route.sofiaPartRadius(radiusNM), set: radiusNM !== DEFAULT_AERODROME_RADIUS_NM },
		...(alternates && alternates.length > 0
			? [
					{
						text: t.route.sofiaPartAlternates(alternates.map((a) => a.ident).join(', ')),
						set: alternates.some((a) => a.added),
					},
				]
			: []),
	]);

	let newIcao = $state('');
	/** The ident the last Add refused, and why. */
	let refused = $state<{ icao: string; why: Exclude<AlternateAdd, 'added'> } | null>(null);

	function addAlternate(): void {
		const icao = newIcao.trim().toUpperCase();
		refused = null;
		if (!icao || !onAddAlternate) {
			return;
		}
		const outcome = onAddAlternate(icao);
		if (outcome !== 'added') {
			refused = { icao, why: outcome };
			return;
		}
		newIcao = '';
	}

	/** A typed corridor, held to 1 to corridorMaxNM where the app sets one. */
	function corridorTyped(v: number): void {
		onCorridor(corridorMaxNM === undefined ? v : Math.min(corridorMaxNM, Math.max(1, v)));
	}
</script>

<button
	type="button"
	class="fold-line"
	aria-expanded={open}
	aria-controls={bodyId}
	title={t.route.sofiaOptionsTip}
	onclick={() => setSofiaOptionsOpen(!open)}
>
	<span class="chev"><Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} /></span>
	<span
		>{#each parts as part, i (i)}{i > 0 ? ', ' : ''}<span class:stands-out={part.set}>{part.text}</span
			>{/each}</span
	>
</button>
{#if open}
	<div class="options" id={bodyId}>
		<NumberRow
			label={t.route.notamCorridor}
			title={corridorTip}
			value={corridorNM}
			min={1}
			max={corridorMaxNM}
			step={1}
			unit="NM"
			onTyped={corridorTyped}
			onFocusChange={onCorridorFocus}
		/>
		<NumberRow
			label={t.route.sofiaRadius}
			title={t.route.sofiaRadiusTip}
			value={radiusNM}
			min={1}
			max={SOFIA_MAX_RADIUS_NM}
			step={1}
			unit="NM"
			onTyped={(v: number) => onRadius(sofiaRadiusNM(v))}
		/>
		{#if alternates}
			<div class="alts">
				<span class="alts-head">{t.route.sofiaAlternates}</span>
				{#if alternates.length > 0}
					<ul class="alts-list">
						{#each alternates as a (a.ident)}
							<li>
								{a.ident}
								{#if a.added && onRemoveAlternate}
									<button
										type="button"
										class="alt-x"
										aria-label={t.route.sofiaRemoveAlternate(a.ident)}
										title={t.route.sofiaRemoveAlternate(a.ident)}
										onclick={() => onRemoveAlternate(a.ident)}
									>
										<Icon name="x" size={11} />
									</button>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
				{#if onAddAlternate}
					<div class="alts-add">
						<input
							type="text"
							autocapitalize="characters"
							spellcheck="false"
							enterkeyhint="done"
							placeholder={t.route.sofiaIcaoPlaceholder}
							maxlength="4"
							aria-label={t.route.sofiaAddAlternateAria}
							bind:value={newIcao}
							onkeydown={(e) => {
								if (e.key === 'Enter') {
									addAlternate();
								}
							}}
						/>
						<button type="button" class="btn" onclick={addAlternate}>{t.flightprep.addAerodrome}</button>
					</div>
					{#if refused}
						<p class="error" role="alert">
							{refused.why === 'end'
								? t.route.sofiaAlternateIsEnd(refused.icao)
								: refused.why === 'noIcao'
									? t.route.sofiaAlternateNoIcao(refused.icao)
									: t.flightprep.unknownIdent(refused.icao)}
						</p>
					{/if}
					<p class="muted small">{t.route.sofiaAlternatesNote}</p>
				{/if}
			</div>
		{/if}
	</div>
{/if}

<style>
	/* The alternate or overflown aerodromes: a heading, their idents in a
	 * wrapping row (an added one with its remove button), then the box that
	 * adds one. */
	.alts {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 4px 0;
	}

	.alts-head {
		font-size: 13px;
	}

	.alts-list {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.alts-list li {
		display: inline-flex;
		align-items: center;
		gap: 2px;
		padding: 2px 8px;
		font-size: 12px;
		font-variant-numeric: tabular-nums;
		background: var(--surface-2);
		border: 1px solid var(--border);
		border-radius: var(--radius);
	}

	.alt-x {
		display: inline-flex;
		padding: 2px;
		color: var(--text-muted);
		cursor: pointer;
		background: transparent;
		border: 0;
	}

	.alt-x:hover {
		color: var(--text);
	}

	/* Touch: the remove button grows to the hit area, as the NOTAMs tab's
	   chips do (keyed off touch-ui, the app.css doctrine). */
	:global(:root.touch-ui) .alt-x {
		justify-content: center;
		min-width: 40px;
		min-height: 44px;
	}

	.alts-add {
		display: flex;
		gap: 6px;
	}

	.alts-add input {
		flex: 0 1 7em;
		min-width: 0;
		padding: 5px 7px;
		font: inherit;
		text-transform: uppercase;
		color: var(--text);
		background: var(--surface-2);
		border: 1px solid var(--border);
		border-radius: 4px;
	}

	.alts-add input:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: -1px;
	}

	.alts p {
		margin: 0;
	}
</style>
