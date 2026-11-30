/* The NOTAM Viewer asks for the France-wide zone NOTAMs as Loxodrome does
 * (state/zoneNotams.svelte.ts): while its map's centre lies over France
 * where no loaded briefing speaks, again every ZONE_REFRESH_MS, behind its
 * own switch (display.viewerZoneNotams), never Loxodrome's Fetch NOTAMs for
 * the planned flight, the two apps sharing their storage on loxodrome.fr.
 *
 * Mounting the map needs a DOM this suite does not install, so the effect
 * is read off the component's own script with the TypeScript parser, as
 * tests/notamMapViewSettle.spec.ts reads the view, and run as written
 * against the real modules: the zone module's box and schedule, the
 * briefing's own reading of a position, the relay's ask counted. */

import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { METRO_FRANCE, scheduleZoneRefresh, ZONE_REFRESH_MS } from '$lib/state/zoneNotams.svelte';
import { briefedAtNow, clearNotams, commitBriefing } from '$lib/state/notam.svelte';

const T = Date.UTC(2026, 10, 27, 10);

/** The arrow function of the `$effect` in `file` whose body asks the relay. */
function zoneEffect(file: string): ts.ArrowFunction {
	const src = readFileSync(file, 'utf8');
	const script = /<script lang="ts">([\s\S]*?)<\/script>/.exec(src)?.[1] ?? '';
	const sf = ts.createSourceFile(file, script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	let found: ts.ArrowFunction | null = null;
	const visit = (n: ts.Node): void => {
		if (
			ts.isCallExpression(n) &&
			ts.isIdentifier(n.expression) &&
			n.expression.text === '$effect' &&
			n.arguments[0] !== undefined &&
			ts.isArrowFunction(n.arguments[0]) &&
			n.arguments[0].getText(sf).includes('refreshZoneNotams')
		) {
			found = n.arguments[0];
		}
		ts.forEachChild(n, visit);
	};
	visit(sf);
	if (!found) {
		throw new Error(`${file} asks the relay for no zone NOTAMs`);
	}
	return found;
}

const print = (n: ts.Node): string =>
	ts.createPrinter({ removeComments: true }).printNode(ts.EmitHint.Unspecified, n, n.getSourceFile());

/** Run the viewer's effect once as its component would, over `viewport`,
 *  with the display fields given: the asks it makes at once and after a
 *  refresh period, and whether it armed the refresh. */
async function run(fields: Record<string, boolean>, viewport: { minLat: number; minLon: number; maxLat: number; maxLon: number } | null) {
	const js = ts.transpileModule(`const effect = ${print(zoneEffect('src/lib/components/NotamMapView.svelte'))};`, {
		compilerOptions: { target: ts.ScriptTarget.ES2022 },
	}).outputText;
	const refresh = vi.fn(() => null);
	const names = ['display', 'coverage', 'METRO_FRANCE', 'untrack', 'briefedAtNow', 'refreshZoneNotams', 'scheduleZoneRefresh'];
	// eslint-disable-next-line @typescript-eslint/no-implied-eval -- the component's own effect, read off its script
	const make = new Function(...names, `${js}\nreturn effect;`) as (...bindings: unknown[]) => () => (() => void) | undefined;
	const effect = make(fields, { viewport }, METRO_FRANCE, (f: () => unknown) => f(), briefedAtNow, refresh, scheduleZoneRefresh);
	const cancel = effect();
	const atOnce = refresh.mock.calls.length;
	await vi.advanceTimersByTimeAsync(ZONE_REFRESH_MS);
	const later = refresh.mock.calls.length;
	cancel?.();
	return { atOnce, later, armed: typeof cancel === 'function' };
}

/** A map view of `half` degrees around a centre. */
const view = (lat: number, lon: number, half = 0.5) => ({ minLat: lat - half, minLon: lon - half, maxLat: lat + half, maxLon: lon + half });
const PARIS = view(48.8, 2.3);
const TOULOUSE = view(43.6, 1.4);
const BERLIN = view(52.5, 13.4);

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
	vi.setSystemTime(T);
});

afterEach(() => {
	clearNotams();
	vi.useRealTimers();
});

describe("the viewer's zone NOTAMs", () => {
	it('are asked over France with its switch on, again every refresh period', async () => {
		expect(await run({ viewerZoneNotams: true, autoNotams: false }, PARIS)).toEqual({ atOnce: 1, later: 2, armed: true });
	});

	it("are asked nowhere with its switch off, Loxodrome's own switch on or not", async () => {
		expect(await run({ viewerZoneNotams: false, autoNotams: true }, PARIS)).toEqual({ atOnce: 0, later: 0, armed: false });
	});

	it('are asked nowhere outside France, the refresh armed for a view that moves', async () => {
		expect(await run({ viewerZoneNotams: true }, BERLIN)).toEqual({ atOnce: 0, later: 0, armed: true });
		expect(await run({ viewerZoneNotams: true }, null)).toEqual({ atOnce: 0, later: 0, armed: false });
	});

	it('are asked nowhere a loaded briefing speaks, and asked beside it', async () => {
		// A map-view briefing over Paris, fetched now for the day.
		commitBriefing('', {
			source: 'autorouter',
			kind: 'viewport',
			briefed: { from: T - 3_600_000, to: T + 86_400_000 },
			asked: { region: { kind: 'box', bbox: { minLat: 48, minLon: 1.5, maxLat: 49.5, maxLon: 3.2 } }, aim: 'period' },
		});
		expect((await run({ viewerZoneNotams: true }, PARIS)).later).toBe(0);
		expect((await run({ viewerZoneNotams: true }, TOULOUSE)).atOnce).toBe(1);
	});

	it("is MapView's own effect, its switch aside", () => {
		const viewer = print(zoneEffect('src/lib/components/NotamMapView.svelte'));
		const flight = print(zoneEffect('src/lib/components/MapView.svelte'));
		expect(viewer).toContain('display.viewerZoneNotams');
		expect(viewer).not.toContain('display.autoNotams');
		expect(viewer).toBe(flight.replace('display.autoNotams', 'display.viewerZoneNotams'));
	});
});
