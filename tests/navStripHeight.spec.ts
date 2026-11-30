/* The band publishes its height on its host as --nav-strip-h, which the
 * alert stack and Leaflet's top corners stand clear of, and takes it back
 * when it goes. Its effect's teardown runs once the band has left the DOM,
 * when the node has no parent, so a teardown that cleared through the node's
 * parentElement left the height standing: with the band hidden, Leaflet's
 * corners kept a 108 px gap over nothing. It watches the band's border
 * box, whose top padding moves with the inset the stage owes. The effect
 * runs here over a stand-in node and host (tests/helpers/componentCode.ts). */

import { describe, expect, it } from 'vitest';
import { componentCode, run } from './helpers/componentCode';

const strip = componentCode('src/lib/components/NavStrip.svelte');

/** The options each stand-in observer was asked to watch with. */
const watched: unknown[] = [];
class StandInObserver {
	observe(_node: unknown, options?: unknown): void {
		watched.push(options);
	}
	disconnect(): void {}
}

describe("the band's height on its host", () => {
	it('is published while the band stands and taken back when it leaves', () => {
		const props = new Map<string, string>();
		const host = {
			style: {
				setProperty: (k: string, v: string) => void props.set(k, v),
				removeProperty: (k: string) => void props.delete(k),
			},
		};
		const node: { parentElement: typeof host | null; offsetHeight: number } = { parentElement: host, offsetHeight: 108 };
		const effect = strip.callback('$effect', '--nav-strip-h');
		const teardown = run<() => void>({ el: node, ResizeObserver: StandInObserver }, `return (${effect})();`);
		expect(props.get('--nav-strip-h')).toBe('108px');
		// The border box, what is published: the band's top padding moves
		// with the inset the stage owes while its content holds still.
		expect(watched).toEqual([{ box: 'border-box' }]);
		// Out of the DOM before the teardown runs, as Svelte leaves it.
		node.parentElement = null;
		teardown();
		expect(props.has('--nav-strip-h')).toBe(false);
	});
});
