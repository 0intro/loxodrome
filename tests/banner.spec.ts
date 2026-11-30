/* The banners' action says what it is doing. A press on Reload or Retry now
 * left the button as it was while the work ran, so nothing told the pilot
 * the press had been taken. While `busy` the button reads its running form,
 * the idle label kept beside it, hidden, so the box keeps its width, and it
 * absorbs a press through aria-disabled, which keeps the focus where
 * `disabled` would drop it.
 *
 * The banners stand under the toolbar in both apps, so the bar holds still
 * when one comes or goes, and a banner pays the top safe-area inset only
 * while it leads the column (the phone's toolbar folded in flight). */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { render } from 'svelte/server';
import Banner from '$lib/components/Banner.svelte';
import { componentCode } from './helpers/componentCode';

const read = (rel: string): string => readFileSync(join(process.cwd(), rel), 'utf8');

const props = {
	text: 'A new version is available.',
	actionLabel: 'Reload',
	busyLabel: 'Reloading…',
	dismissLabel: 'Dismiss',
	onDismiss: () => {},
};

/** The action button's markup. */
function action(busy: boolean): string {
	const body = render(Banner, { props: { ...props, busy } }).body;
	const m = /<button type="button" class="btn action[^"]*"[^>]*>[\s\S]*?<\/button>/.exec(body);
	expect(m).not.toBeNull();
	return m![0];
}

/** The labels shown, and those kept hidden. */
function labels(html: string): { shown: string[]; hidden: string[] } {
	const out = { shown: [] as string[], hidden: [] as string[] };
	for (const m of html.matchAll(/<span class="label([^"]*)"[^>]*>([^<]*)<\/span>/g)) {
		(/\boff\b/.test(m[1]) ? out.hidden : out.shown).push(m[2]);
	}
	return out;
}

describe('the banner action', () => {
	it('reads its label at rest', () => {
		const html = action(false);
		expect(html).not.toContain('aria-disabled');
		expect(labels(html)).toEqual({ shown: ['Reload'], hidden: ['Reloading…'] });
	});

	it('reads its running form while the work runs, and absorbs a press', () => {
		const html = action(true);
		expect(html).toContain('aria-disabled="true"');
		expect(html).not.toMatch(/\sdisabled[\s=>]/);
		expect(labels(html)).toEqual({ shown: ['Reloading…'], hidden: ['Reload'] });
	});

	it('sits inside the live region, which announces the change', () => {
		const body = render(Banner, { props: { ...props, busy: true } }).body;
		expect(body).toMatch(/<aside class="banner[^"]*" role="status">[\s\S]*Reloading…[\s\S]*<\/aside>/);
	});
});

describe('the notices stand under the toolbar', () => {
	it('in Loxodrome, in one measured box between the toolbar and the workspace', () => {
		const app = read('src/App.svelte');
		const code = componentCode('src/App.svelte');
		const bar = app.indexOf('<Toolbar />');
		const box = app.indexOf('<div class="notices" bind:this={noticesEl}>');
		expect(bar).toBeGreaterThan(-1);
		expect(box).toBeGreaterThan(bar);
		expect(box).toBeLessThan(app.indexOf('<div class="workspace"'));
		for (const host of ['AiracBanner', 'DataBanner', 'DataRetryBanner', 'UpdateBanner', 'FileOpenHost']) {
			expect(code.within('notices', host), host).toBe(true);
		}
		// Their height, unrounded, for a phone page's band.
		expect(app).toContain("root.setProperty('--notices-h', `${el.getBoundingClientRect().height}px`);");
	});

	it('in the viewer, between its bar and its body', () => {
		const app = read('src/notam/App.svelte');
		const bar = app.indexOf('<Toolbar />');
		const notice = app.indexOf('<DataRetryBanner />');
		expect(bar).toBeGreaterThan(-1);
		expect(notice).toBeGreaterThan(bar);
		expect(notice).toBeLessThan(app.indexOf('<div class="viewer-body"'));
	});

	it('pays the top inset only while it leads the column', () => {
		expect(read('src/lib/components/Banner.svelte')).toMatch(
			/\.banner \{[^}]*padding: 6px max\(12px, var\(--sar\)\) 6px max\(12px, var\(--sal\)\);/s,
		);
		const css = read('src/app.css');
		expect(css).toMatch(
			/\.app > \.notices:not\(header\.toolbar ~ \*\) > aside\.banner:not\(aside\.banner ~ \*\) \{\s*padding-top: calc\(6px \+ var\(--sat\)\);\s*\}/,
		);
		// The toolbar always pays its own: no rule shortens it under a notice.
		expect(css).not.toContain('aside.banner ~ header.toolbar');
	});
});
