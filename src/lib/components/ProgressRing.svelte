<script lang="ts">
	/* The ring a download's action sits in (docs/offline-maps.md, "The
	 * manager UI"): a thin circle to start or redo one, a track and an arc
	 * while it runs or waits, a dashed circle while it is queued. The arc is
	 * the progressbar, the others decoration, and so is an arc inside a
	 * button (`decorative`: a button's children are presentational). One
	 * definition for Offline data's rows, the toolbar and the phone's app
	 * menu and logo. */
	interface Props {
		kind: 'thin' | 'arc' | 'dash';
		/** 0..1, how far the arc goes, null when it is not known (a size
		 *  not yet given): the progressbar then says no value. */
		fraction?: number | null;
		tone?: 'accent' | 'muted' | 'danger';
		size?: number;
		/** The arc's accessible name and words: the row's name and status. */
		label?: string | undefined;
		valuetext?: string | undefined;
		decorative?: boolean;
	}

	let { kind, fraction = 0, tone = 'accent', size = 32, label, valuetext, decorative = false }: Props = $props();

	const C = 2 * Math.PI * 14;
	const pct = $derived(fraction === null ? null : Math.round(Math.min(1, Math.max(0, fraction)) * 100));
</script>

{#if kind === 'arc' && decorative}
	<svg class="ring {tone}" viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
		<circle class="track" cx="16" cy="16" r="14" />
		{#if pct !== null && pct > 0}
			<circle class="arc" cx="16" cy="16" r="14" stroke-dasharray="{((C * pct) / 100).toFixed(2)} {C.toFixed(2)}" />
		{/if}
	</svg>
{:else if kind === 'arc'}
	<svg
		class="ring {tone}"
		viewBox="0 0 32 32"
		width={size}
		height={size}
		role="progressbar"
		aria-label={label}
		aria-valuemin={0}
		aria-valuemax={100}
		aria-valuenow={pct ?? undefined}
		aria-valuetext={valuetext}
	>
		<circle class="track" cx="16" cy="16" r="14" />
		{#if pct !== null && pct > 0}
			<circle class="arc" cx="16" cy="16" r="14" stroke-dasharray="{((C * pct) / 100).toFixed(2)} {C.toFixed(2)}" />
		{/if}
	</svg>
{:else}
	<svg class="ring {tone}" viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
		<circle class={kind} cx="16" cy="16" r="14" />
	</svg>
{/if}

<style>
	.ring {
		--tone: var(--accent);

		display: block;
		pointer-events: none;
		transform: rotate(-90deg);
	}

	.ring.muted {
		--tone: var(--text-muted);
	}

	.ring.danger {
		--tone: var(--danger);
	}

	circle {
		fill: none;
		stroke-width: 2.5;
	}

	.track {
		stroke: var(--surface-3);
	}

	.arc {
		stroke: var(--tone);
		stroke-linecap: round;
	}

	.thin {
		stroke: var(--tone);
		stroke-width: 1.5;
		opacity: 0.55;
	}

	.dash {
		stroke: var(--text-muted);
		stroke-width: 1.5;
		stroke-dasharray: 3 3.9;
	}
</style>
