/* A map menu row lights its feature on the map while the pointer rests on
 * it (an airspace, a NOTAM, an aerodrome, a navaid, an obstacle, a SUP AIP
 * zone, a raptor zone, a chart's preview). Rows go under a still pointer,
 * which fires no leave event: Escape, a follow pan or Back closes the menu
 * (in a dev session, PARIS 9 hovered in the menu stayed lit after Escape),
 * and a regather, a dataset landing while the menu is open, gathers its rows
 * again (a row it took away stayed lit until the close). The menu holds the
 * hovered row by the key of what it lists and lets go once it stops drawing
 * that key, the close included. The menu's own code runs here over
 * stand-ins (tests/helpers/componentCode.ts): a node spec has no DOM to
 * mount it in. (The SIGMET rows ride useSigmetHover, whose effect drops the
 * clone with the rows, tests/sigmetHover.client.spec.ts.) */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { componentCode, run } from './helpers/componentCode';

const file = 'src/lib/components/ContextMenu.svelte';
const src = readFileSync(join(process.cwd(), file), 'utf8');
const code = componentCode(file);

interface Lists {
	open: boolean;
	notams: { index: number }[];
	charts: { ident: string }[];
	airports: { ident: string }[];
	navaids: { id: string }[];
	airspaces: { key: string }[];
	obstacles: { id: string }[];
	supaips: { sup: { id: string }; zoneIndex: number }[];
	zsm: { id: string }[];
}

/** The menu's held row and its release, over a stand-in for its state:
 *  `draw` gathers the rows (a regather), `point` rests the pointer on one. */
function menu() {
	return run<{
		draw: (lists: Partial<Lists>) => void;
		point: (kind: string, id: string | number) => void;
		close: () => void;
		undone: () => string[];
	}>(
		{},
		`const undone = [];
		const contextMenu = { open: true, notams: [], charts: [], airports: [], navaids: [], airspaces: [], obstacles: [], supaips: [], zsm: [] };
		let airportKeys = [];
		let airspaceKeys = [];
		const untrack = (f) => f();
		${code.declarations('held', 'enterRow', 'leaveRow', 'rowKey', 'drawnRows')};
		const effect = ${code.callback('$effect', 'drawnRows')};
		return {
			draw(lists) {
				Object.assign(contextMenu, lists);
				airportKeys = contextMenu.airports.map((a) => a.ident);
				airspaceKeys = contextMenu.airspaces.map((a) => a.key);
				effect();
			},
			point(kind, id) {
				enterRow(rowKey(kind, id), () => {}, () => undone.push(kind + ' ' + id));
			},
			close() {
				contextMenu.open = false;
				effect();
			},
			undone: () => [...undone],
		};`,
	);
}

describe("the map menu's row hover", () => {
	it('keeps the hover of a row a regather leaves in place', () => {
		const m = menu();
		m.draw({ airports: [{ ident: 'LFPN' }] });
		m.point('airport', 'LFPN');
		m.draw({ airports: [{ ident: 'LFPN' }, { ident: 'LFPV' }], airspaces: [{ key: 'fr:TMA PARIS' }] });
		expect(m.undone()).toEqual([]);
	});

	it('lets go of the row a regather takes away under a still pointer', () => {
		const m = menu();
		m.draw({ airspaces: [{ key: 'fr:TMA PARIS' }, { key: 'fr:CTR TOUSSUS' }] });
		m.point('airspace', 'fr:CTR TOUSSUS');
		m.draw({ airspaces: [{ key: 'fr:TMA PARIS' }] });
		expect(m.undone()).toEqual(['airspace fr:CTR TOUSSUS']);
	});

	it('lets go when the menu closes', () => {
		const m = menu();
		m.draw({ charts: [{ ident: 'LFPN' }] });
		m.point('chart', 'LFPN');
		m.close();
		expect(m.undone()).toEqual(['chart LFPN']);
	});

	it('undoes the hover before whatever its kind, a missed leave included', () => {
		const m = menu();
		m.draw({ supaips: [{ sup: { id: 'S42' }, zoneIndex: 0 }], airports: [{ ident: 'LFPN' }] });
		m.point('supaip', 'S42:0');
		m.point('airport', 'LFPN');
		expect(m.undone()).toEqual(['supaip S42:0']);
	});

	it('holds every hovering row by the key of what the menu draws', () => {
		const enters = [...src.matchAll(/onpointerenter=\{\(\) => (.*)\}\n/g)].map((m) => m[1]);
		const hovering = enters.filter((e) => /hoverFeature\(|hoverSupaipZone\(|hoverZsm\(|previewVacChart\(/.test(e));
		expect(hovering).toHaveLength(8);
		const kinds = new Set<string>();
		for (const e of hovering) {
			const m = /^enterRow\(rowKey\('(\w+)'/.exec(e);
			expect(m, e).not.toBeNull();
			kinds.add(m![1]);
		}
		const drawn = new Set([...code.declarations('drawnRows').matchAll(/rowKey\('(\w+)'/g)].map((m) => m[1]));
		expect([...kinds].sort()).toEqual([...drawn].sort());
		expect(src).toContain('{#each contextMenu.airspaces as a, i (airspaceKeys[i])}');
		expect(src).not.toContain('onpointerleave={clearHover}');
	});
});
