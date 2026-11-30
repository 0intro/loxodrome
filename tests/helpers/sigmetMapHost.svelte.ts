/* The map's SIGMET words, for tests/sigmetOutage.client.spec.ts: the state's
 * two answers held in deriveds, as SigmetOutage.svelte holds them, so a spec
 * reads what they track rather than a fresh call. */
import { sigmetMapOutage, sigmetMapRecovered, type SigmetOutage } from '$lib/state/sigmets.svelte';

export function watchSigmetMap(view: { minLon: number; maxLon: number } | null): {
	outage: () => SigmetOutage | null;
	recovered: () => boolean;
	stop: () => void;
} {
	let outage = (): SigmetOutage | null => null;
	let recovered = (): boolean => false;
	const stop = $effect.root(() => {
		const o = $derived(sigmetMapOutage(view));
		const r = $derived(sigmetMapRecovered(view));
		outage = () => o;
		recovered = () => r;
	});
	return { outage: () => outage(), recovered: () => recovered(), stop };
}
