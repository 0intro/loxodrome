/* A list's row hover, for tests/listHover.client.spec.ts: useHover mounted in
 * a host effect the way the Airports tab, the palette and the route field
 * mount it, over rows the spec swaps whole (a list re-ranked as the query
 * changes). */
import { useHover, type HoverTarget } from '$lib/components/featureHover.svelte';

export const list = $state<{ rows: Record<string, HoverTarget> }>({ rows: {} });

export function mountListHover(): {
	hover: ReturnType<typeof useHover>;
	stop: () => void;
} {
	let hover!: ReturnType<typeof useHover>;
	const stop = $effect.root(() => {
		hover = useHover((key) => list.rows[key] ?? null);
	});
	return { hover, stop };
}
