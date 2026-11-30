/* A list's row hover lets go of the map when its row goes. The Airports tab,
 * the search palette and the route field's suggestions flashed a row's
 * feature on mouseenter and gave the map back on mouseleave, and a row taken
 * away under a still pointer fires no mouseleave: Escape or more typing in
 * the Airports box left LFPN's pin flashed, and so did more typing in the
 * palette, and a pick in the route field left the picked town's ring. The
 * lists now hold the row's key in useHover (components/featureHover.svelte),
 * which resolves it over the rows drawn and drops it with its row. It lets go
 * a microtask after the flush: a cleanup reads the state from before its
 * flush, and re-applying the selection there put back the one a palette pick
 * had just replaced. The hook runs in a real host effect
 * (tests/env/webnode.ts), the map side a spy. */

import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const map = vi.hoisted(() => ({ calls: [] as string[], serial: 0 }));
vi.mock('$lib/map/selectionHighlight', () => ({
	hoverFeatures: (kind: string, ids: readonly string[]): void => {
		map.serial++;
		map.calls.push(`${kind} ${ids.join(' ')}`);
	},
	hoverPlace: (p: { lat: number; lon: number }): void => {
		map.serial++;
		map.calls.push(`ring ${p.lat} ${p.lon}`);
	},
	hoverFeature: (kind: string, id: number): void => {
		map.serial++;
		map.calls.push(`${kind} ${id}`);
	},
	clearHover: (): void => {
		map.serial++;
		map.calls.push('clear');
	},
	hoverMark: (): number => map.serial,
}));

import { list, mountListHover } from './helpers/listHoverHost.svelte';

const LFPN = { kind: 'airport', ids: ['LFPN'] } as const;
const ETAMPES = { kind: 'place', at: { lat: 48.4347, lon: 2.1617 } } as const;

let host: ReturnType<typeof mountListHover>;

beforeEach(() => {
	map.calls = [];
	list.rows = {};
	host = mountListHover();
});

afterEach(() => {
	host.stop();
});

function draw(rows: typeof list.rows): void {
	list.rows = rows;
	flushSync();
}

function point(key: string | null): void {
	host.hover.set(key);
	flushSync();
}

/** Past the microtask the machine lets go in. */
function settle(): Promise<void> {
	return new Promise((done) => setTimeout(done, 0));
}

describe("a list's row hover", () => {
	it('flashes the aerodrome of the row pointed at, and lets go on leave', async () => {
		draw({ LFPN });
		point('LFPN');
		expect(map.calls).toEqual(['airport LFPN']);
		point(null);
		await settle();
		expect(map.calls).toEqual(['airport LFPN', 'clear']);
	});

	it('lets go when the row goes under a still pointer', async () => {
		draw({ LFPN, town: ETAMPES });
		point('LFPN');
		draw({ town: ETAMPES });
		await settle();
		expect(map.calls).toEqual(['airport LFPN', 'clear']);
	});

	it('forgets the row that went, so its return flashes nothing unpointed', async () => {
		draw({ LFPN });
		point('LFPN');
		draw({});
		await settle();
		draw({ LFPN });
		await settle();
		expect(map.calls).toEqual(['airport LFPN', 'clear']);
	});

	it('rings a town, and lets the ring go with the town', async () => {
		draw({ 'town:fr:91223': ETAMPES });
		point('town:fr:91223');
		expect(map.calls).toEqual(['ring 48.4347 2.1617']);
		draw({ 'town:fr:91236': { kind: 'place', at: { lat: 48.48, lon: 2.25 } } });
		await settle();
		expect(map.calls).toEqual(['ring 48.4347 2.1617', 'clear']);
	});

	it('flashes a NOTAM by its index, and lets go with its button', async () => {
		draw({ notam: { kind: 'notam', index: 42 } });
		point('notam');
		expect(map.calls).toEqual(['notam 42']);
		draw({});
		await settle();
		expect(map.calls).toEqual(['notam 42', 'clear']);
	});

	it('gives the map back when the list itself goes', async () => {
		draw({ LFPN });
		point('LFPN');
		host.stop();
		await settle();
		expect(map.calls).toEqual(['airport LFPN', 'clear']);
		host = mountListHover();
	});

	it('lets go after the flush, where the selection a pick made reads as made', async () => {
		draw({ LFPN });
		point('LFPN');
		point(null);
		expect(map.calls).toEqual(['airport LFPN']);
		await settle();
		expect(map.calls).toEqual(['airport LFPN', 'clear']);
	});

	it('leaves the next row its flash, with no clear between the two', async () => {
		draw({ LFPN, LFOX: { kind: 'airport', ids: ['LFOX'] } });
		point('LFPN');
		point('LFOX');
		await settle();
		expect(map.calls).toEqual(['airport LFPN', 'airport LFOX']);
	});

	it('leaves alone a hover another row took in the same flush', async () => {
		draw({ LFPN });
		point('LFPN');
		host.hover.set(null);
		map.serial++;
		map.calls.push('airport LFOX');
		flushSync();
		await settle();
		expect(map.calls).toEqual(['airport LFPN', 'airport LFOX']);
	});
});
