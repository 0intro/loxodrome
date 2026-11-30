<script module lang="ts">
	/** A number as a row shows it: its text, and the tel: URI it dials, null
	 *  for a number no link dials. */
	export interface ContactPhone {
		text: string;
		href: string | null;
	}

	export interface ContactRow {
		label: string;
		/** The source's own words beside the label, '' for none. */
		detail?: string;
		freq: string;
		phones: ContactPhone[];
		note: string;
	}
</script>

<script lang="ts">
	/* Whom to reach and how, one row each: a unit with its frequency, or a
	   party with the telephone numbers it is reached on, each a link a phone
	   dials, or a note. A supplement's coordination block, a zone's
	   "Activity known on" and an aerodrome's Telephone block all read it.
	   Off a touch screen a number also takes a copy button, since a desktop
	   may have no application for its tel: link. */
	import Icon from '$lib/components/Icon.svelte';
	import { t } from '$lib/state/i18n.svelte';
	import { copyText } from '$lib/ui/clipboard';

	interface Props {
		rows: ContactRow[];
		/** The language the details are written in, for the browser. */
		lang?: string | undefined;
	}

	let { rows, lang = undefined }: Props = $props();

	const hasDetail = $derived(rows.some((r) => r.detail));

	/** The number whose copy button last succeeded, for its moment of
	 *  feedback. */
	let copied = $state<string | null>(null);
	const COPIED_MS = 1500;

	async function copy(p: ContactPhone): Promise<void> {
		const dial = p.href?.replace(/^tel:/, '') ?? p.text;
		if (await copyText(dial)) {
			copied = p.text;
			setTimeout(() => {
				if (copied === p.text) {
					copied = null;
				}
			}, COPIED_MS);
		}
	}
</script>

<table class="freqs">
	<tbody>
		{#each rows as r, i (r.label + '|' + i)}
			<tr>
				<td class="svc">{r.label}</td>
				{#if hasDetail}
					<td class="detail" {lang}>{r.detail ?? ''}</td>
				{/if}
				<td class="freq">
					{#if r.freq}
						{r.freq}
					{:else if r.phones.length > 0}
						{#each r.phones as p, k (k)}
							{#if p.href}<a class="tel" href={p.href} title={t.detail.telTip(p.text)}>{p.text}</a
								><button
									type="button"
									class="copy"
									title={copied === p.text ? t.detail.numberCopied : t.detail.copyNumber(p.text)}
									aria-label={copied === p.text ? t.detail.numberCopied : t.detail.copyNumber(p.text)}
									onclick={() => copy(p)}
								><Icon name={copied === p.text ? 'check' : 'copy'} size={12} /></button
								>{:else}{p.text}{/if}{k < r.phones.length - 1 ? ' / ' : ''}
						{/each}
					{:else if r.note}
						<span class="muted">{r.note}</span>
					{/if}
				</td>
			</tr>
		{/each}
	</tbody>
</table>

<style>
	.freqs {
		width: 100%;
		font-size: 12px;
		border-collapse: collapse;
	}

	.freqs td {
		padding: 3px 4px;
		vertical-align: top;
		border-bottom: 1px solid var(--border);
	}

	.freqs .svc {
		font-weight: 600;
	}

	.freqs .detail {
		width: 100%;
		color: var(--text-muted);
	}

	/* The detail panel and the phone's detail sheet (DetailSurface): the
	   table runs edge to edge, its first and last cells insetting their text
	   by their own padding. Screen only: paper keeps the table inside its
	   margin. */
	@media screen {
		:global(.detail-box) .freqs,
		:global(aside.detail) .freqs {
			width: calc(100% + 2 * var(--detail-pad, 0px));
			margin-inline: calc(-1 * var(--detail-pad, 0px));
		}

		:global(.detail-box) .freqs td:first-child,
		:global(aside.detail) .freqs td:first-child {
			padding-left: var(--detail-pad, 4px);
		}

		:global(.detail-box) .freqs td:last-child,
		:global(aside.detail) .freqs td:last-child {
			padding-right: var(--detail-pad, 4px);
		}
	}

	.freqs .freq {
		text-align: right;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.tel {
		color: var(--accent);
	}

	/* A finger takes a number at the touch floor, its row's cells centred on
	   the line it makes. */
	:global(:root.touch-ui) .tel {
		display: inline-block;
		min-height: 44px;
		line-height: 44px;
	}

	:global(:root.touch-ui) .freqs td {
		vertical-align: middle;
	}

	.copy {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 18px;
		height: 18px;
		margin-left: 2px;
		padding: 0;
		vertical-align: middle;
		color: var(--text-muted);
		background: transparent;
		border: none;
		border-radius: var(--radius-sm);
		cursor: pointer;
	}

	.copy:hover {
		color: var(--accent);
	}

	.copy:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
	}

	:global(:root.touch-ui) .copy {
		display: none;
	}

	@media print {
		.copy {
			display: none;
		}
	}
</style>
