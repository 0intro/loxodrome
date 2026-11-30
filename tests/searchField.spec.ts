/* The search boxes' ✕ (components/SearchField.svelte). The boxes were
 * type=search inputs with only the engine's own clear button: Chromium
 * showed its ✕, a glyph about 9 px wide, while the box was focused or
 * hovered, and Firefox 160 showed none unless
 * layout.forms.input-type-search.enabled was set, when the page could not
 * hide it. SearchField is a text box with the searchbox role and a ✕ of its
 * own at its end while it holds text: out of the Tab order, emptying the
 * box and keeping the focus in it. Escape empties a box holding text. */

import { globSync, readFileSync } from 'node:fs';
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import { componentCode, run } from './helpers/componentCode';

const { i18n } = await import('$lib/state/i18n.svelte');
const { default: SearchField } = await import('$lib/components/SearchField.svelte');

/** The ✕ button's markup for a box holding `value`, null without one. */
function cross(value: string, locale: 'en' | 'fr' = 'en'): string | null {
	i18n.locale = locale;
	const body = render(SearchField, { props: { value, placeholder: 'ICAO, IATA, name or town…', label: 'Search the airports' } }).body;
	return /<button[^>]*class="search-clear"[^>]*>/.exec(body)?.[0] ?? null;
}

interface KeyStandIn {
	key: string;
	isComposing: boolean;
	prevented: boolean;
	stopped: boolean;
	preventDefault(): void;
	stopPropagation(): void;
}

function key(name: string, isComposing = false): KeyStandIn {
	return {
		key: name,
		isComposing,
		prevented: false,
		stopped: false,
		preventDefault() {
			this.prevented = true;
		},
		stopPropagation() {
			this.stopped = true;
		},
	};
}

/** The box's handlers over stand-ins: `value` the bound text, `input` a
 *  box counting the times it took the focus. */
function field(initial: string) {
	const code = componentCode('src/lib/components/SearchField.svelte');
	return run<{
		clear(): void;
		onkeydown(e: KeyStandIn): void;
		value(): string;
		focused(): number;
	}>(
		{},
		`let value = ${JSON.stringify(initial)};
		let focused = 0;
		const input = { focus() { focused++; } };
		${code.declarations('clear', 'onkeydown')};
		return { clear, onkeydown, value: () => value, focused: () => focused };`,
	);
}

describe('the search box', () => {
	it('is a text box with the searchbox role, so its ✕ is the only one', () => {
		i18n.locale = 'en';
		const body = render(SearchField, { props: { value: 'LFPN', placeholder: 'ICAO…', label: 'Search the airports' } }).body;
		const box = /<input[^>]*>/.exec(body)?.[0] ?? '';
		expect(box).toMatch(/type="text"/);
		expect(box).toMatch(/role="searchbox"/);
		expect(box).toMatch(/class="search"/);
	});

	it('names the box, whose placeholder a screen reader loses once text is typed', () => {
		const body = render(SearchField, { props: { value: 'LFPN', placeholder: 'ICAO…', label: 'Search the airports' } }).body;
		expect(/<input[^>]*>/.exec(body)?.[0]).toMatch(/aria-label="Search the airports"/);
		for (const tab of ['AirportsTab', 'NotamsTab', 'AircraftTab']) {
			expect(componentCode(`src/lib/components/tabs/${tab}.svelte`).attributeOf('SearchField', 'label')).toMatch(/^\(t\.\w+\.searchAria\)$/);
		}
	});

	it('shows its ✕ while the box holds text, spaces included', () => {
		expect(cross('')).toBeNull();
		expect(cross('LFPN')).not.toBeNull();
		expect(cross(' ')).not.toBeNull();
	});

	it('keeps the ✕ out of the Tab order, a button named in both languages', () => {
		const en = cross('LFPN');
		expect(en).toMatch(/type="button"/);
		expect(en).toMatch(/tabindex="-1"/);
		expect(en).toMatch(/aria-label="Clear the search"/);
		expect(cross('LFPN', 'fr')).toMatch(/aria-label="Effacer la recherche"/);
		i18n.locale = 'en';
	});

	it('empties the box on the ✕ and keeps the focus in it', () => {
		const f = field('LFPN');
		f.clear();
		expect(f.value()).toBe('');
		expect(f.focused()).toBe(1);
	});

	it('empties a box holding text on Escape, the key spent there', () => {
		const f = field('LFPN');
		const e = key('Escape');
		f.onkeydown(e);
		expect(f.value()).toBe('');
		expect(e).toMatchObject({ prevented: true, stopped: true });
	});

	it('passes Escape on from an empty box, and leaves other keys alone', () => {
		const f = field('');
		const esc = key('Escape');
		f.onkeydown(esc);
		expect(esc).toMatchObject({ prevented: false, stopped: false });

		const g = field('LFPN');
		const enter = key('Enter');
		g.onkeydown(enter);
		expect(g.value()).toBe('LFPN');
		expect(enter).toMatchObject({ prevented: false, stopped: false });
	});

	it('leaves Escape to an input method composing: the text stays, the key goes no further', () => {
		const f = field('LFPN');
		const e = key('Escape', true);
		f.onkeydown(e);
		expect(f.value()).toBe('LFPN');
		expect(e).toMatchObject({ prevented: false, stopped: true });
	});

	it('is every search box of the app', () => {
		const raw = globSync('src/**/*.svelte').filter((f) => /type=["']search["']/.test(readFileSync(f, 'utf8')));
		expect(raw).toEqual([]);
		for (const tab of ['AirportsTab', 'NotamsTab', 'AircraftTab']) {
			expect(readFileSync(`src/lib/components/tabs/${tab}.svelte`, 'utf8')).toMatch(/<SearchField\b/);
		}
	});
});

describe('the Airports tab', () => {
	/** The tab's debounce effect over stand-ins: what `debounced` holds
	 *  after the query becomes `q`, and the timers it left. */
	function debounce() {
		const effect = componentCode('src/lib/components/tabs/AirportsTab.svelte').callback('$effect', 'setTimeout');
		return run<{ type(q: string): { debounced: string; timers: number[] }; fire(): string }>(
			{},
			`let debounced = 'LFPN';
			const airportSearch = { query: 'LFPN' };
			let timers = [];
			const setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
			const clearTimeout = () => {};
			const effect = ${effect};
			return {
				type(q) {
					airportSearch.query = q;
					timers = [];
					effect();
					return { debounced, timers: timers.map((t) => t.ms) };
				},
				fire() {
					for (const t of timers) t.fn();
					return debounced;
				},
			};`,
		);
	}

	it('shows the hint at once for an emptied box', () => {
		const d = debounce();
		expect(d.type('')).toEqual({ debounced: '', timers: [] });
	});

	it('ranks a typed query once the typing pauses', () => {
		const d = debounce();
		expect(d.type('LF')).toEqual({ debounced: 'LFPN', timers: [120] });
		expect(d.fire()).toBe('LF');
	});
});

describe('the search palette', () => {
	// Its box is the combobox's own, and its head wears SearchField's ✕. On a
	// phone the head starts with Back, the pages' chevron, which closes it.
	const code = componentCode('src/lib/components/SearchPalette.svelte');

	it('wears the ✕ in its head, and Back on a phone in place of a closing ✕', () => {
		expect(code.within('head', '.search-clear')).toBe(true);
		expect(code.attribute('icon-btn', 'aria-label')).toBe('(t.common.back)');
		expect(code.attribute('icon-btn', 'onclick')).toBe('(close)');
		// The head as written: Back alone on a phone, the magnifier on the
		// desktop, one icon button in all, and no closing ✕ beside the clear.
		const src = readFileSync('src/lib/components/SearchPalette.svelte', 'utf8');
		const head = src.slice(src.indexOf('<div class="head">'), src.indexOf('class="list"'));
		expect(head.match(/class="icon-btn"/g)).toHaveLength(1);
		expect(head).not.toContain('t.common.close');
		const phone = head.indexOf('{#if ui.isMobile}');
		const back = head.indexOf('class="icon-btn"');
		const desktop = head.indexOf('{:else}');
		const magnifier = head.indexOf('<Icon name="search"');
		expect(phone).toBeGreaterThan(0);
		expect([phone < back, back < desktop, desktop < magnifier]).toEqual([true, true, true]);
	});

	it('moves its selection under a mouse or a pen, and never under a finger landing to scroll', () => {
		const select = run<(pointerType: string) => { selKey: string | null; hovered: (string | null)[] }>(
			{},
			`let selKey = null;
			const rowKeys = ['a:LFPN'];
			const hovered = [];
			const hover = { set: (key) => hovered.push(key) };
			const inView = () => true;
			${code.declarations('onHoverRow')};
			return (pointerType) => {
				selKey = null;
				hovered.length = 0;
				onHoverRow({ kind: 'airport' }, 0, { pointerType });
				return { selKey, hovered: [...hovered] };
			};`,
		);
		expect(select('mouse')).toEqual({ selKey: 'a:LFPN', hovered: ['a:LFPN'] });
		expect(select('pen')).toEqual({ selKey: 'a:LFPN', hovered: ['a:LFPN'] });
		expect(select('touch')).toEqual({ selKey: null, hovered: ['a:LFPN'] });
	});

	it('leaves the keys of an input method composing to it, and closes on a plain Escape', () => {
		const keys = run<(e: KeyStandIn) => { closed: number; picked: number }>(
			{},
			`let closed = 0;
			let picked = 0;
			const close = () => { closed++; };
			const pick = () => { picked++; };
			${code.declarations('onBoxKeydown', 'onInputKeydown')};
			return (e) => {
				closed = 0;
				picked = 0;
				onInputKeydown(e);
				onBoxKeydown(e);
				return { closed, picked };
			};`,
		);
		const composing = key('Escape', true);
		expect(keys(composing)).toEqual({ closed: 0, picked: 0 });
		expect(composing).toMatchObject({ prevented: false, stopped: true });
		const enter = key('Enter', true);
		expect(keys(enter)).toEqual({ closed: 0, picked: 0 });
		expect(enter.prevented).toBe(false);
		const plain = key('Escape');
		expect(keys(plain)).toEqual({ closed: 1, picked: 0 });
		expect(plain.stopped).toBe(true);
	});

	it('empties its box on the ✕ and keeps the focus there', () => {
		const f = run<{ clearQuery(): void; query(): string; focused(): number }>(
			{},
			`let query = 'LFPN';
			let focused = 0;
			const inputEl = { focus() { focused++; } };
			${code.declarations('clearQuery')};
			return { clearQuery, query: () => query, focused: () => focused };`,
		);
		f.clearQuery();
		expect(f.query()).toBe('');
		expect(f.focused()).toBe(1);
	});

	/** The palette's debounce effect over stand-ins. */
	function debounce() {
		const effect = code.callback('$effect', 'debounced = q');
		return run<{
			type(q: string): { debounced: string; selKey: string | null; timers: number[] };
			fire(): string;
		}>(
			{},
			`let query = 'LFPN';
			let debounced = 'LFPN';
			let selKey = 'airport:LFPN';
			let timers = [];
			const setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; };
			const clearTimeout = () => {};
			const effect = ${effect};
			return {
				type(q) {
					query = q;
					timers = [];
					effect();
					return { debounced, selKey, timers: timers.map((t) => t.ms) };
				},
				fire() {
					for (const t of timers) t.fn();
					return debounced;
				},
			};`,
		);
	}

	it('shows the hint at once for an emptied box', () => {
		expect(debounce().type('')).toEqual({ debounced: '', selKey: null, timers: [] });
	});

	it('ranks a typed query once the typing pauses', () => {
		const d = debounce();
		expect(d.type('LF')).toEqual({ debounced: 'LFPN', selKey: 'airport:LFPN', timers: [120] });
		expect(d.fire()).toBe('LF');
	});
});
