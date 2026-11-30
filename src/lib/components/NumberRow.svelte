<script lang="ts">
	/* A labelled number box and its unit, on the row the Route tab's
	 * Planning options draw: the SOFIA options' corridor and radius, and the
	 * autorouter route fetch's corridor. A figure goes to its setter as
	 * typed, an empty box or one holding no number sends nothing, and a box
	 * left on a figure the setter refused shows the value in force. */
	import { onDestroy } from 'svelte';
	import { inputValue } from '$lib/ui/dom';

	let {
		label,
		title,
		value,
		min,
		max,
		step,
		unit,
		onTyped,
		onFocusChange,
	}: {
		label: string;
		title: string;
		/** The value in force, which the box shows. */
		value: number;
		min: number;
		max?: number | undefined;
		step: number;
		unit: string;
		/** A typed figure, which the caller's setter judges. */
		onTyped: (v: number) => void;
		/** The box takes or leaves the focus: the flight app previews the
		 *  corridor's band on the map meanwhile. */
		onFocusChange?: ((focused: boolean) => void) | undefined;
	} = $props();

	function typed(e: Event): void {
		const raw = inputValue(e).trim();
		const v = Number(raw);
		if (raw !== '' && Number.isFinite(v)) {
			onTyped(v);
		}
	}

	function settle(e: Event): void {
		const box = e.currentTarget as HTMLInputElement;
		if (Number(box.value) !== value) {
			box.value = String(value);
		}
	}

	let focused = false;

	function focusChange(on: boolean): void {
		focused = on;
		onFocusChange?.(on);
	}

	// A row torn down under a focused box fires no blur, and a preview the
	// focus started would stay.
	onDestroy(() => {
		if (focused) {
			onFocusChange?.(false);
		}
	});
</script>

<label class="row" {title}>
	<span>{label}</span>
	<input
		type="number"
		lang="en"
		{min}
		{max}
		{step}
		{value}
		oninput={typed}
		onchange={settle}
		onfocus={() => focusChange(true)}
		onblur={() => focusChange(false)}
	/>
	<span class="unit">{unit}</span>
</label>

<style>
	/* The rows the Route tab's Planning options draw: a label column sized
	 * in em, the box, its unit. */
	.row {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 4px 0;
	}

	.row > span:first-child {
		flex: 0 0 6.5em;
		font-size: 13px;
	}

	.row input {
		flex: 1;
		min-width: 0;
		padding: 5px 7px;
		font: inherit;
		color: var(--text);
		background: var(--surface-2);
		border: 1px solid var(--border);
		border-radius: 4px;
	}

	.row input:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: -1px;
	}

	.unit {
		flex: 0 0 auto;
		font-size: 11px;
		color: var(--text-muted);
	}
</style>
