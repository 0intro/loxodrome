/* What each list's hover resolves a row's key to, over the rows it draws
 * (tests/listHover.client.spec.ts runs the machine itself). A key the list
 * no longer draws resolves to nothing, which is what lets the map go when a
 * row is taken away under a still pointer: the Airports tab re-ranked or
 * emptied, the palette narrowed or closed, the route field's menu gone after
 * a pick. Each resolver runs as written, over stand-ins for what it reads. */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { componentCode, run } from './helpers/componentCode';

type Resolve = (key: string) => unknown;
const identity = (f: unknown): unknown => f;

const ETAMPES = { id: 'fr:91223', lat: 48.4347, lon: 2.1617 };
const ring = { kind: 'place', at: { lat: ETAMPES.lat, lon: ETAMPES.lon } };

describe('the Airports tab', () => {
	const code = componentCode('src/lib/components/tabs/AirportsTab.svelte');
	// The town's key as the link sets it, through the one definition both
	// the link and the resolver read.
	const townKey = run<(p: { id: string }) => string>({}, `${code.declarations('townKey')};\nreturn townKey;`);
	const resolve = (town: typeof ETAMPES | null, townRows: string[], listed: string[]): Resolve =>
		run(
			{
				useHover: identity,
				search: { town: town ? { hit: { item: town } } : null },
				townRows: townRows.map((ident) => ({ airport: { ident } })),
				listed: listed.map((ident) => ({ ident })),
			},
			`${code.declarations('townKey', 'hover')};\nreturn hover;`,
		);

	it('resolves the aerodromes it lists, its town group included', () => {
		const r = resolve(ETAMPES, ['LFOX'], ['LFPN']);
		expect(r('LFPN')).toEqual({ kind: 'airport', ids: ['LFPN'] });
		expect(r('LFOX')).toEqual({ kind: 'airport', ids: ['LFOX'] });
	});

	it('rings the town its head names, and no other', () => {
		const r = resolve(ETAMPES, ['LFOX'], []);
		expect(r(townKey(ETAMPES))).toEqual(ring);
		expect(r(townKey({ id: 'fr:91236' }))).toBeNull();
	});

	it('holds the town by the key its link sets', () => {
		expect(code.attribute('town-link', 'onpointerenter')).toBe('(() => hover.set(townKey(town.hit.item)))');
	});

	it('resolves nothing once the row is gone', () => {
		const r = resolve(null, [], []);
		expect(r('LFPN')).toBeNull();
		expect(r(townKey(ETAMPES))).toBeNull();
	});
});

describe('the search palette', () => {
	const code = componentCode('src/lib/components/SearchPalette.svelte');
	const flat = [
		{ kind: 'airport', a: { ident: 'LFPN', lat: 48.75, lon: 2.11 } },
		{ kind: 'navaid', n: { id: 'fr:RBT', lat: 48.65, lon: 1.99 } },
		{ kind: 'airspace', s: { key: 'fr:CTR PARIS' } },
		{ kind: 'place', p: ETAMPES },
		{ kind: 'action', id: 'print' },
	];
	const rowKeys = ['a:LFPN', 'n:fr:RBT', 's:fr:CTR PARIS', 'p:fr:91223', 'x:print'];
	const resolve = (open: boolean): Resolve =>
		run(
			{ useHover: identity, searchPalette: { open }, flat, rowKeys },
			`${code.declarations('rowTarget', 'hover')};\nreturn hover;`,
		);

	it('resolves its rows to their features, a town to its ring', () => {
		const r = resolve(true);
		expect(r('a:LFPN')).toEqual({ kind: 'airport', ids: ['LFPN'] });
		expect(r('n:fr:RBT')).toEqual({ kind: 'navaid', ids: ['fr:RBT'] });
		expect(r('s:fr:CTR PARIS')).toEqual({ kind: 'airspace', ids: ['fr:CTR PARIS'] });
		expect(r('p:fr:91223')).toEqual(ring);
		expect(r('x:print')).toBeNull();
	});

	it('resolves nothing for a row gone, or once closed', () => {
		expect(resolve(true)('a:LFPG')).toBeNull();
		expect(resolve(false)('a:LFPN')).toBeNull();
	});
});

describe("the route field's suggestions", () => {
	const code = componentCode('src/lib/components/tabs/route/RouteTextField.svelte');
	const results = [
		{ kind: 'airport', airport: { ident: 'LFPN' } },
		{ kind: 'navaid', navaid: { id: 'fr:RBT' } },
		{ kind: 'place', place: ETAMPES },
	];
	const hitKeys = ['a:LFPN', 'n:fr:RBT', 'w:fr:91223'];
	const resolve = (fieldFocused: boolean, query: string): Resolve =>
		run(
			{
				useHover: identity,
				fieldFocused,
				waypointSearch: { query },
				hitKeys,
				search: { results },
				hitPosition: (hit: { place: typeof ETAMPES }) => ({ lat: hit.place.lat, lon: hit.place.lon }),
			},
			`${code.declarations('hover')};\nreturn hover;`,
		);

	it('resolves its suggestions while the menu is up', () => {
		const r = resolve(true, 'LFP');
		expect(r('a:LFPN')).toEqual({ kind: 'airport', ids: ['LFPN'] });
		expect(r('n:fr:RBT')).toEqual({ kind: 'navaid', ids: ['fr:RBT'] });
		expect(r('w:fr:91223')).toEqual(ring);
	});

	it('resolves nothing once the menu is down, or the suggestion gone', () => {
		expect(resolve(true, '')('a:LFPN')).toBeNull();
		expect(resolve(false, 'LFP')('a:LFPN')).toBeNull();
		expect(resolve(true, 'LFP')('a:LFPG')).toBeNull();
	});
});

describe("the route field's keys", () => {
	it('leaves the keys of an input method composing to it', () => {
		const code = componentCode('src/lib/components/tabs/route/RouteTextField.svelte');
		const down = run<(e: object) => void>({}, `${code.declarations('onRouteKeydown')};\nreturn onRouteKeydown;`);
		let prevented = false;
		// The menu's state stays unread: the guard comes first.
		down({ key: 'ArrowDown', isComposing: true, preventDefault: () => (prevented = true) });
		expect(prevented).toBe(false);
	});
});

describe('every list', () => {
	it('holds its row hover in useHover, never writing it straight through', () => {
		for (const f of [
			'src/lib/components/tabs/AirportsTab.svelte',
			'src/lib/components/SearchPalette.svelte',
			'src/lib/components/tabs/route/RouteTextField.svelte',
			'src/lib/components/detail/NotamIdButton.svelte',
		]) {
			const src = readFileSync(f, 'utf8');
			expect(src, f).toMatch(/\buseHover\(/);
			expect(src, f).not.toMatch(/\b(hoverFeature|hoverFeatures|hoverPlace|clearHover)\b/);
			// A finger makes pointerleave at its lift, and never mouseleave:
			// every element that takes the hover gives it back the same way.
			const enters = src.match(/onpointerenter=/g)?.length ?? 0;
			const leaves = src.match(/onpointerleave=\{\(\) => hover\.set\(null\)\}/g)?.length ?? 0;
			expect(enters, f).toBeGreaterThan(0);
			expect(leaves, f).toBe(enters);
			expect(src, f).not.toMatch(/onmouse(enter|leave)=/);
		}
		const airports = readFileSync('src/lib/components/tabs/AirportsTab.svelte', 'utf8');
		expect(airports.match(/onpointerenter=/g)).toHaveLength(2);
	});
});
