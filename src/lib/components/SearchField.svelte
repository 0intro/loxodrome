<script lang="ts">
	/* The tabs' search box (Airports, NOTAMs, the fleet): the shared .search
	 * box, and at its end a ✕ that empties it while it holds text (app.css
	 * .search-clear). A text box with the searchbox role, where a
	 * type=search box would add the engine's own ✕ beside this one:
	 * Chromium's while the box is focused or hovered, and Firefox's under
	 * layout.forms.input-type-search.enabled, which ignores the page's
	 * styles. */
	import Icon from './Icon.svelte';
	import { t } from '$lib/state/i18n.svelte';

	let {
		value = $bindable(''),
		placeholder,
		label,
		autocapitalize = 'none',
	}: {
		value?: string | undefined;
		placeholder: string;
		/** The box's accessible name: a screen reader loses the placeholder
		 *  once text is typed. */
		label: string;
		autocapitalize?: 'none' | 'characters' | undefined;
	} = $props();

	let input: HTMLInputElement | undefined;

	/** The ✕: the box empties and keeps the focus, ready for the next
	 *  search, a phone's keyboard opening or staying up. */
	function clear(): void {
		value = '';
		input?.focus();
	}

	/** Escape empties a box holding text and is spent there, and in an empty
	 *  box it passes on. While an input method composes, the key cancels
	 *  the composition alone: it goes no further, and the text stays. */
	function onkeydown(e: KeyboardEvent): void {
		if (e.key !== 'Escape') {
			return;
		}
		if (e.isComposing) {
			e.stopPropagation();
			return;
		}
		if (value === '') {
			return;
		}
		e.preventDefault();
		e.stopPropagation();
		value = '';
	}
</script>

<div class="search-field">
	<input
		bind:this={input}
		class="search"
		type="text"
		role="searchbox"
		{autocapitalize}
		autocomplete="off"
		spellcheck="false"
		enterkeyhint="search"
		{placeholder}
		aria-label={label}
		bind:value
		{onkeydown}
	/>
	{#if value !== ''}
		<!-- Out of the Tab order like the engines' own ✕, Escape being the
		     keyboard's clear. Its mousedown would take the focus from the
		     box, and a phone's keyboard with it. -->
		<button
			type="button"
			class="search-clear"
			tabindex="-1"
			aria-label={t.common.clearSearch}
			title={t.common.clearSearch}
			onmousedown={(e: MouseEvent) => e.preventDefault()}
			onclick={clear}
		>
			<Icon name="x" size={14} />
		</button>
	{/if}
</div>
