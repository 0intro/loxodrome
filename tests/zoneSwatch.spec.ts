/* A temporary zone's look in each state (components/ZoneSwatch.svelte), the
 * Layers key's and the lists': the hatch when active, the band clipped
 * inside the edge when it may be active, a dashed outline when later, in
 * the supplements' magenta or the NOTAM areas' orange, each state its own
 * (docs/zone-activity.md, "The map"). */
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import ZoneSwatch from '$lib/components/ZoneSwatch.svelte';
import { readFileSync } from 'node:fs';
import { ACTIVATION_STROKE, SIA } from '$lib/map/palette';

const swatch = (state: 'active' | 'may' | 'later', family?: 'aip' | 'sup' | 'notam'): string =>
	render(ZoneSwatch, { props: family ? { state, family } : { state } }).body;

describe('the zone swatch', () => {
	it('draws each state its own way, in the supplements magenta', () => {
		const active = swatch('active');
		expect(active).toContain('fill="url(#hatch-supaip)"');
		expect(active).not.toContain('stroke-dasharray');
		const may = swatch('may');
		expect(may).toContain('stroke="url(#hatch-supaip-band)"');
		expect(may).toMatch(/clip-path="url\(#[^)]+-inside\)"/);
		const later = swatch('later');
		expect(later).toContain('stroke-dasharray="4 3"');
		expect(later).not.toContain('url(#');
		expect(new Set([active, may, later]).size).toBe(3);
		for (const s of [active, may, later]) {
			expect(s).toContain('#c2185b');
		}
	});

	it('draws a NOTAM zone in the NOTAM areas orange', () => {
		expect(swatch('active', 'notam')).toContain('fill="url(#hatch-notam)"');
		expect(swatch('may', 'notam')).toContain('stroke="url(#hatch-notam-band)"');
		expect(swatch('later', 'notam')).toContain('#ff7800');
	});

	it('draws an airspace in its activation ink, its chart band in the chart red', () => {
		const active = swatch('active', 'aip');
		expect(active).toContain('fill="url(#hatch-restricted)"');
		expect(active).toContain(ACTIVATION_STROKE.restricted);
		const may = swatch('may', 'aip');
		expect(may).toContain('stroke="url(#hatch-restricted-band)"');
		expect(may).toContain(SIA.zone);
		const later = swatch('later', 'aip');
		expect(later).toContain('stroke-dasharray="4 3"');
		expect(later).toContain(ACTIVATION_STROKE.restricted);
		// The band's pattern is one both map views define.
		expect(readFileSync('src/lib/components/HatchDefs.svelte', 'utf8')).toContain('id="hatch-restricted-band"');
	});

	it('draws a TRA or TSA in its orange, its chart symbol the line alone', () => {
		const tra = (state: 'active' | 'may' | 'later'): string =>
			render(ZoneSwatch, { props: { state, family: 'aip', category: 'transit' } }).body;
		expect(tra('active')).toContain('fill="url(#hatch-transit)"');
		expect(tra('active')).toContain(ACTIVATION_STROKE.transit);
		const may = tra('may');
		expect(may).not.toContain('-band)');
		expect(may).toContain(SIA.tra);
		expect(tra('later')).toContain(ACTIVATION_STROKE.transit);
	});
});
