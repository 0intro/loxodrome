/* "Always show zones" (components/ZoneShowSection.svelte), the Layers tab's
 * and the NOTAM Viewer's: four levels, the reach of an activation to come in
 * the third, live only from it, the box adding to the temporary zones those
 * the chart prints, the key to the states and the families, the raptor
 * zones' line where the app has their layer, the route filter's line while
 * it applies, in English and French. */
import { render } from 'svelte/server';
import { afterEach, describe, expect, it } from 'vitest';
import ZoneShowSection from '$lib/components/ZoneShowSection.svelte';
import { DEFAULT_ZONE_SCOPE, DEFAULT_ZONE_SHOW, filter } from '$lib/state/filter.svelte';
import { i18n } from '$lib/state/i18n.svelte';

const body = (raptors: boolean, notes = raptors): string => render(ZoneShowSection, { props: { raptors, notes } }).body;
const text = (html: string): string => html.replace(/<!--[^>]*-->/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

afterEach(() => {
	i18n.locale = 'en';
	filter.zoneShow = DEFAULT_ZONE_SHOW;
	filter.zoneScope = DEFAULT_ZONE_SCOPE;
});

describe('Always show zones', () => {
	it('offers four levels, the default checked, the reach in the third, then the box for every zone, unchecked', () => {
		i18n.locale = 'en';
		const html = body(true);
		expect(html.match(/type="radio"/g)?.length).toBe(4);
		expect(html).toMatch(/value="coming"[^>]*checked/);
		const box = /<input type="checkbox"[^>]*>/.exec(html)?.[0] ?? '';
		expect([box !== '', box.includes('checked')]).toEqual([true, false]);
		const words = text(html);
		expect(words).toContain('Also activable Also permanent zones and zones with published hours');
		for (const level of ['None', 'Active', 'Active and coming within', 'Also activable']) {
			expect(words).toContain(level);
		}
		expect(words).toContain('2 h 6 h 24 h 48 h the period');
		expect(words).toContain('Raptor sensitivity zone');
		// The AIP's two inks: R, D and P, then TRA and TSA.
		expect(html).toContain('url(#hatch-restricted)');
		expect(html).toContain('url(#hatch-transit)');
	});

	it('checks the box for every zone, out of play at None', () => {
		const box = () => /<input type="checkbox"[^>]*>/.exec(body(true))?.[0] ?? '';
		filter.zoneScope = 'all';
		expect(box()).toContain('checked');
		filter.zoneShow = 'none';
		expect(box()).toContain('disabled');
		filter.zoneShow = 'active';
		expect(box()).not.toContain('disabled');
	});

	it('takes the reach out of play below the coming level', () => {
		filter.zoneShow = 'active';
		expect(body(true)).toMatch(/<select[^>]*disabled/);
		filter.zoneShow = 'activable';
		expect(body(true)).not.toMatch(/<select[^>]*disabled/);
	});

	it('leaves the raptor zones out where the app has no such layer', () => {
		expect(text(body(false))).not.toContain('Raptor');
	});

	it('stands aside while Show only route airspaces applies, and says so', () => {
		const routed = (locale: 'en' | 'fr'): string => {
			i18n.locale = locale;
			return render(ZoneShowSection, { props: { raptors: true, notes: true, routeOnly: true } }).body;
		};
		expect(text(routed('en'))).toContain('the routes’ zones show in every state and the others stay hidden, whatever this setting');
		expect(text(routed('fr'))).toContain('les zones des routes apparaissent dans tous leurs états et les autres restent masquées');
		// The levels, the reach and the box change nothing there: disabled.
		i18n.locale = 'en';
		const html = routed('en');
		const controls = html.match(/<(input|select)\b[^>]*>/g) ?? [];
		expect([controls.length, controls.every((c) => c.includes('disabled'))]).toEqual([6, true]);
		expect(text(body(true))).not.toContain('whatever this setting');
		expect(body(true).match(/<input type="radio"[^>]*disabled/g)).toBeNull();
	});

	it("names the pilot's notes among what makes a zone temporary only where the app takes them", () => {
		const words = {
			en: ['activated by NOTAM or the RTBA programme, your notes)', 'activated by NOTAM or the RTBA programme)'],
			fr: ['activées par NOTAM ou le programme RTBA, vos notes)', 'activées par NOTAM ou le programme RTBA)'],
		} as const;
		for (const locale of ['en', 'fr'] as const) {
			i18n.locale = locale;
			const [flight, viewer] = words[locale];
			expect([text(body(true, true)).includes(flight), text(body(false, false)).includes(viewer)], locale).toEqual([true, true]);
		}
	});

	it('reads in French', () => {
		i18n.locale = 'fr';
		const words = text(body(true));
		for (const s of ['Toujours afficher les zones', 'Y compris les zones permanentes et à horaires publiés', 'Aucune', 'Actives et à venir dans', 'Activables aussi', 'la période', 'Activable, ou active en permanence', 'Zone de sensibilité majeure']) {
			expect(words).toContain(s);
		}
	});
});
