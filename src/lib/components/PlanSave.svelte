<script lang="ts">
	/* The flight plan's Save as a pill that says where the plan stands
	 * (state/planDocument.svelte.ts): Save on the accent's tint, the amber dot
	 * beside it while the plan holds unsaved work, a spinner in the dot's
	 * place while the save runs, then a flat check and Saved over a saved plan
	 * as it stands. With nothing to save its words are flat and grey. The
	 * Plan page's line carries it, and so does the phone's app menu.
	 *
	 * Save and Saved share one cell, so the pill keeps its width from the
	 * press to the outcome. The spinner is the running form: the running
	 * words ("Saving the plan…") would make the pill twice as wide on a
	 * phone. A press is absorbed through aria-disabled, which keeps the
	 * focus where disabled would drop it. */
	import { onDestroy } from 'svelte';
	import Icon from './Icon.svelte';
	import { canSavePlan, planUnsaved } from '$lib/state/activePlan.svelte';
	import { t } from '$lib/state/i18n.svelte';
	import { openPlanMenuOnError, planDocument, planState, saveAndAnswer } from '$lib/state/planDocument.svelte';

	/** The host shows a failed save's words itself while it stands (the
	 *  app menu's first level), so a failure there opens nothing. */
	let { errorHere = false }: { errorHere?: boolean } = $props();

	// Whether the pill is still on screen when its save fails.
	let shown = true;
	onDestroy(() => {
		shown = false;
	});

	type Look = 'save' | 'saving' | 'saved' | 'idle';

	/** A save running, then Save while saving would change the saved plans
	 *  (a lossy copy, unchanged, included), Saved over a saved plan as it
	 *  stands (planState's, the state line's own), and idle words
	 *  otherwise. */
	function lookOf(saving: boolean, canSave: boolean, saved: boolean): Look {
		if (saving) {
			return 'saving';
		}
		if (canSave) {
			return 'save';
		}
		return saved ? 'saved' : 'idle';
	}

	const unsaved = $derived(planUnsaved());
	const look = $derived(lookOf(planDocument.saving, canSavePlan(), planState() === 'saved'));

	/* A failure opens the plan menu on its error line, unless the pill's
	 * host says it itself and is still on screen (the app menu's state
	 * line). saveAndAnswer opens nothing once a user Back or another push
	 * has spent the press's activation. */
	function save(): void {
		if (look === 'save') {
			void saveAndAnswer(() => {
				if (errorHere && shown) {
					return;
				}
				openPlanMenuOnError();
			});
		}
	}
</script>

<button
	type="button"
	class="btn save-pill"
	class:done={look === 'saved'}
	class:idle={look === 'idle'}
	aria-disabled={look !== 'save' || undefined}
	aria-busy={look === 'saving' || undefined}
	onclick={save}
>
	{#if look === 'saving'}
		<span class="mark" aria-hidden="true"><span class="spin"></span></span>
	{:else if look === 'saved'}
		<span class="mark" aria-hidden="true"><Icon name="check" size={15} /></span>
	{:else if unsaved}
		<span class="mark" aria-hidden="true"><span class="dot"></span></span>
	{:else if look === 'save'}
		<!-- A lossy copy's Save, which has no dot: the slot keeps the width
		     the spinner takes on the press. -->
		<span class="mark" aria-hidden="true"></span>
	{/if}
	<!-- The running words are read, never shown: on screen they would make
	     the pill twice as wide. -->
	<span class="words">
		<span class:off={look === 'saved'} aria-hidden={look === 'saving' || undefined}>{t.plan.saveShort}</span>
		<span class="saved" class:off={look !== 'saved'}>{t.plan.savedShort}</span>
		{#if look === 'saving'}
			<span class="sr-only">{t.plan.savingPlan}</span>
		{/if}
	</span>
</button>

<style>
	/* The state chip's pair (app.css): the accent on its own 13 % tint, which
	   tests/contrast.spec.ts holds at AA in both themes. */
	.save-pill {
		flex: none;
		gap: 6px;
		padding: 5px 14px;
		font-weight: 600;
		color: var(--accent);
		background: color-mix(in srgb, var(--accent) 13%, var(--surface));
		border-color: transparent;
		border-radius: 999px;
	}

	.save-pill[aria-busy='true'] {
		cursor: progress;
	}

	.save-pill.done,
	.save-pill.idle {
		color: var(--text-muted);
		background: transparent;
		cursor: default;
	}

	/* The .btn hover edge stays after a tap until the next tap elsewhere:
	   the pill keeps a clear edge, and takes the accent's only where hover
	   exists. */
	.save-pill:hover:not(:disabled) {
		border-color: transparent;
	}

	@media (hover: hover) {
		.save-pill:not([aria-disabled='true']):hover {
			border-color: var(--accent);
		}
	}

	.mark {
		display: grid;
		place-items: center;
		width: 15px;
		height: 15px;
	}

	.words {
		display: grid;
	}

	.words > span {
		grid-area: 1 / 1;
	}

	.saved {
		font-weight: 400;
	}

	.off {
		visibility: hidden;
	}

	.dot {
		width: 8px;
		height: 8px;
		background: var(--workbook-orange);
		border-radius: 50%;
	}

	.spin {
		width: 12px;
		height: 12px;
		border: 2px solid var(--border-strong);
		border-top-color: var(--accent);
		border-radius: 50%;
		animation: spin 0.8s linear infinite;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}
</style>
