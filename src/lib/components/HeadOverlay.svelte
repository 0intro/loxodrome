<script lang="ts">
	/* Shared presentation for the NOTAMs-tab head overlays (the Filters
	 * popover and the loader): on desktop / tablet an anchored popup via
	 * PopupMenu at the invocation point (the head button's rect), on phones
	 * a backdropped full-width sheet pinned to the bottom. The branch is
	 * decided in state via ui.isMobile (the resolvePlacement doctrine),
	 * never by a media query; z levels follow PopupMenu's backdrop
	 * conventions (1095 / 1096, and 1101 / 1102 over a modal surface box,
	 * see `surface`). PopupMenu owns Escape and the system Back gesture on
	 * desktop; the sheet branch wires the same two here. */
	import type { Snippet } from 'svelte';
	import Icon from './Icon.svelte';
	import PopupMenu from './PopupMenu.svelte';
	import { type SurfaceId, isModalPlacement } from '$lib/surfaces';
	import { placementOf } from '$lib/state/workspace.svelte';
	import { t } from '$lib/state/i18n.svelte';
	import { ui } from '$lib/state/ui.svelte';
	import { registerBackClose } from '$lib/ui/backClose';
	import { portal } from '$lib/ui/portal';
	import { swipeDismiss } from '$lib/ui/sheet';

	let {
		open,
		x,
		y,
		title,
		minWidthPx = 320,
		maxWidthPx = 380,
		surface,
		onClose,
		onBack,
		children,
	}: {
		open: boolean;
		x: number;
		y: number;
		/** The sheet's head on phones. The desktop popup hangs under its
		 *  labelled head button and shows the title at a second level only. */
		title: string;
		minWidthPx?: number;
		/** Desktop popup width cap (PopupMenu's CSS default; the alert
		 *  panel widens it). The sheet branch is full-width regardless. */
		maxWidthPx?: number;
		/** The workspace surface this overlay is raised from, when it is
		 *  raised from inside one. Both renditions rest in the popup band
		 *  (1095 / 1096), which clears a docked or paged box (1090) but NOT a
		 *  full-screen or dialog one (1100), and on a phone every non-docking
		 *  surface collapses to full screen: unnamed, the flight-prep and
		 *  nav-log overflow sheets opened behind their own box and the head
		 *  button read as dead. Naming the surface lifts scrim and sheet over
		 *  it for exactly the placements that need it, and leaves the rest in
		 *  the band, where a modal opening on top still covers them. */
		surface?: SurfaceId | undefined;
		onClose: () => void;
		/** Set while the overlay shows a second level, which it then heads
		 *  with Back beside the title and holds in a history entry of its
		 *  own. Back, and the system Back, step up to the first level. Set
		 *  it from a press inside the open overlay, never with the open:
		 *  Chrome for Android lets a press add one history entry. Escape,
		 *  the X, a swipe down and a tap outside close the whole overlay. */
		onBack?: (() => void) | undefined;
		children: Snippet;
	} = $props();

	const aboveSurface = $derived.by(() => {
		if (surface === undefined) {
			return false;
		}
		const placement = placementOf(surface);
		return placement !== null && isModalPlacement(placement);
	});

	/* The open sheet holds one history entry, and a second level one more
	 * above it, pushed by the press that enters it: a Back takes the
	 * level's and steps up, the next takes the sheet's and closes, however
	 * fast they come (ui/backClose.ts). A closer reads its handler when it
	 * runs: the sheet's effect reads none, and the level's only whether one
	 * is set, so a change between two second levels registers nothing. */
	$effect(() => {
		if (!open || !ui.isMobile) {
			return;
		}
		return registerBackClose(() => {
			onClose();
		});
	});
	$effect(() => {
		if (!open || !ui.isMobile || onBack === undefined) {
			return;
		}
		return registerBackClose(() => {
			onBack?.();
		});
	});

	/* The sheet takes focus when it opens and hands it back when it closes,
	 * PopupMenu's rule for the popup (which says why, and why the box rather
	 * than its first control). */
	let sheetEl = $state<HTMLDivElement>();
	let scrimEl = $state<HTMLButtonElement>();
	$effect(() => {
		if (!open || !ui.isMobile || !sheetEl) {
			return;
		}
		const box = sheetEl;
		const from = document.activeElement instanceof HTMLElement ? document.activeElement : null;
		if (!box.contains(document.activeElement)) {
			box.focus({ preventScroll: true });
		}
		return () => {
			const now = document.activeElement;
			if (from?.isConnected && (now === null || now === document.body || box.contains(now))) {
				from.focus({ preventScroll: true });
			}
		};
	});

	/* A change of level removes the row that was pressed, and with it the
	 * focus: the box takes it, as at the open. The open itself is the rule
	 * above's, which keeps where the focus came from. */
	let shownLevel: boolean | null = null;
	$effect(() => {
		const level = onBack !== undefined;
		if (!open || !ui.isMobile || !sheetEl) {
			shownLevel = null;
			return;
		}
		const was = shownLevel;
		shownLevel = level;
		if (was !== null && was !== level && !sheetEl.contains(document.activeElement)) {
			sheetEl.focus({ preventScroll: true });
		}
	});

	/* The sheet's Escape, PopupMenu's rule: only while the keyboard is in the
	 * sheet or nowhere, so a dialog opened over it closes first. */
	function escapeIsMine(): boolean {
		const at = document.activeElement;
		return at === null || at === document.body || at === scrimEl || (sheetEl?.contains(at) ?? false);
	}
</script>

<!-- Capture phase, the key consumed: PopupMenu's rule (the sheet's Escape
     must not also close the surface under it). -->
<svelte:window
	onkeydowncapture={(e: KeyboardEvent) => {
		if (e.key === 'Escape' && open && ui.isMobile && escapeIsMine()) {
			e.stopPropagation();
			onClose();
		}
	}}
/>

<!-- Portaled to <body>: the sidebar is a z-500 stacking context (a flex
     item with z-index), so a fixed overlay rendered inside it would paint
     UNDER Leaflet's controls (z 1000). The portal lifts the backdrop and
     box into the root context where the 1095/1096 levels actually win. -->
<div use:portal>
	{#if ui.isMobile}
		{#if open}
			<!-- CLICK, never pointerdown: a scrim that unmounts on the DOWN
			     leaves the synthesised click to hit-test whatever is under it,
			     and what is under it is the map (measured on the Redmi: the
			     dismissing tap opened EGKK). The surrounding chrome states
			     this rule; this is where it has to hold. -->
			<button
				class="scrim no-print"
				class:above={aboveSurface}
				aria-label={t.common.dismissMenu}
				bind:this={scrimEl}
				onclick={onClose}
			></button>
			<!-- Portaled chrome sits outside #app, which the print flows hide
			     wholesale, so the sheet carries its own no-print. -->
			<div
				class="sheet no-print"
				class:above={aboveSurface}
				bind:this={sheetEl}
				tabindex="-1"
				use:swipeDismiss={onClose}
			>
				<div class="sheet-head" class:level={onBack !== undefined}>
					{#if onBack}
						<button class="icon-btn back" onclick={onBack} aria-label={t.common.back} title={t.common.back}>
							<Icon name="chevron-left" size={18} />
						</button>
					{/if}
					<h3>{title}</h3>
					<button class="icon-btn" onclick={onClose} aria-label={t.common.close}>
						<Icon name="x" size={16} />
					</button>
				</div>
				<div class="sheet-body menu-panel" data-sheet-scroll>
					{@render children()}
				</div>
			</div>
		{/if}
	{:else}
		<PopupMenu {open} {x} {y} {minWidthPx} {maxWidthPx} {aboveSurface} {onClose} {onBack}>
			{#if onBack}
				<!-- The popup has no head, so a second level brings the sheet's:
				     Back, beside the level's own title. -->
				<div class="level-head">
					<button class="icon-btn back" onclick={onBack} aria-label={t.common.back} title={t.common.back}>
						<Icon name="chevron-left" size={16} />
					</button>
					<h3>{title}</h3>
				</div>
			{/if}
			{@render children()}
		</PopupMenu>
	{/if}
</div>

<style>
	.scrim {
		position: fixed;
		inset: 0;

		/* Above docked and paged surfaces (1090), below the modal backdrop
		   (1099): the PopupMenu z conventions. */
		z-index: 1095;
		padding: 0;
		border: none;
		background: rgb(0 0 0 / 32%);
		cursor: default;
	}

	:global([data-theme='night']) .scrim {
		background: rgb(0 0 0 / 55%);
	}

	/* Over a modal surface box (1100), PopupMenu's own raised band: the sheet
	   a full-screen surface opens has to clear the box it hangs from. */
	.scrim.above {
		z-index: 1101;
	}

	.sheet {
		position: fixed;
		right: 0;

		/* --kb is the mobile keyboard inset (App.svelte); the sheet rides
		   above it so its inputs stay reachable while typing. */
		bottom: var(--kb, 0);
		left: 0;
		z-index: 1096;
		display: flex;
		flex-direction: column;
		max-height: 80dvh;
		background: var(--surface);
		border-top: 1px solid var(--border-strong);
		border-radius: 12px 12px 0 0;
		box-shadow: var(--shadow-2);
		transition: transform 0.16s ease;
	}

	/* It takes focus so Tab reaches its rows (the popup's rule). */
	.sheet:focus {
		outline: none;
	}

	.sheet.above {
		z-index: 1102;
	}

	/* The swipe follows the finger without easing; the spring back is the
	   sheet's own transition, which the swiping class suspends. */
	.sheet:global(.swiping) {
		transition: none;
	}

	.sheet-head {
		display: flex;
		flex: 0 0 auto;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 6px 6px 0 14px;
	}

	/* A second level leads with Back, its title beside it. */
	.sheet-head.level {
		gap: 2px;
		padding-left: 4px;
	}

	.sheet-head h3,
	.level-head h3 {
		flex: 1 1 auto;
		margin: 0;
		font-size: 12px;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--text-muted);
	}

	/* The popup's second level: the sheet's head, closed by the rule the
	   route menu draws between its groups. */
	.level-head {
		display: flex;
		align-items: center;
		gap: 4px;
		margin-bottom: 4px;
		padding-bottom: 4px;
		border-bottom: 1px solid var(--border);
	}

	.sheet-body {
		flex: 1;
		min-height: 0;

		/* The home-indicator inset, which the two sibling bottom sheets
		   already pay: without it this sheet's last row of controls (the
		   level band's fields, the loader's buttons) sits under it.
		   --sheet-sab is the share still owed after a bottom dock or the
		   keyboard has stood in for it. */
		padding: 4px 12px max(12px, var(--sheet-sab));
		overflow-y: auto;
	}

	/* The inline padding above, which a sheet's flat sections bleed back over
	   (app.css, "Phones: a section is FLAT"), and the one edge a sheet's lines
	   start at: a popover's panel takes no inline padding of its own here, so
	   its notes line up with its sections' legends, and the sheet gives it
	   the block padding the desktop popup does (PopupMenu). Screen only, like
	   that rule. */
	@media screen {
		.sheet-body {
			--flat-bleed: 12px;
		}

		.sheet-body > :global(.popover-panel) {
			padding: 6px 0;
		}
	}
</style>
