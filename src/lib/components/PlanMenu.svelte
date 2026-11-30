<script lang="ts">
	/* The flight plan menu (state/planDocument.svelte.ts): its body
	 * (PlanMenuBody) in ONE HeadOverlay, an anchored popup on desktop and a
	 * bottom sheet on phones, one history entry either way. The toolbar's
	 * plan chip and the phone's plan line open it, and a failed save or an
	 * unreadable picked file reopens it on its error line. It is mounted
	 * once, in PlanHost. */
	import { untrack } from 'svelte';
	import HeadOverlay from './HeadOverlay.svelte';
	import PlanMenuBody from './PlanMenuBody.svelte';
	import { t } from '$lib/state/i18n.svelte';
	import { closePlanMenu, planDocument } from '$lib/state/planDocument.svelte';
	import { routes } from '$lib/state/route.svelte';
	import { workspace } from '$lib/state/workspace.svelte';

	// The name's draft lives here, outside the overlay's two renditions, so
	// a layout flip that remounts the body keeps it. Each opening starts
	// from the name in force: a draft never outlives its menu.
	let draft = $state('');
	$effect(() => {
		if (planDocument.menuOpen) {
			draft = untrack(() => routes.planName ?? '');
		}
	});
</script>

<!-- Raised over a full surface (a failed Ctrl+S under a maximised workbook),
     the overlay names it and lifts itself above it. -->
<HeadOverlay
	open={planDocument.menuOpen}
	x={planDocument.anchor.x}
	y={planDocument.anchor.y}
	title={t.plan.title}
	minWidthPx={260}
	surface={workspace.overlay ?? undefined}
	onClose={closePlanMenu}
>
	<PlanMenuBody bind:draft onDone={closePlanMenu} />
</HeadOverlay>
