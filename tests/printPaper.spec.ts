/* What paper is made of, pinned where the stylesheets and the print flows
 * state it (readFileSync, the radarPaper / navlogPaper precedent).
 *
 * The nav log printed pale on the club's printer: the shared print palette
 * pinned the day theme's SCREEN greys, and the print-color-adjust: exact the
 * stripes need also switches off Firefox's own darkening of pale text. A
 * night session was worse: every token the palette did not pin printed its
 * night value (the nav log's wind warning in a pale amber, the trace profile
 * whole). So the palette now carries paper inks (tests/contrast.spec.ts pins
 * their ratios), and the night theme is a screen theme, which this pins with
 * the roots that carry the palette and the rules every sheet shares. Also
 * what two flows put on the sheet: a profile prints at rest whatever the
 * pointer is doing, and the packs carry the POH reference. */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string): string =>
	readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const theme = read('src/styles/theme.css');
const app = read('src/app.css');

/** Every component whose print root carries the paper palette. */
const PRINT_FLOWS = [
	'src/lib/components/NavLogModal.svelte',
	'src/lib/components/FlightPrepModal.svelte',
	'src/lib/components/flightprep/PrintDoc.svelte',
	'src/lib/components/RouteProfileModal.svelte',
	'src/lib/components/NavProfileModal.svelte',
	'src/lib/components/FlightsModal.svelte',
];

describe('night never reaches paper', () => {
	it('theme.css has one night root, opened directly inside @media screen', () => {
		expect(theme.match(/\[data-theme=/g)).toHaveLength(1);
		const at = theme.search(/:root\[data-theme=(["'])night\1\]/);
		expect(at).toBeGreaterThan(0);
		expect(theme.slice(0, at)).toMatch(/@media screen \{\s*$/);
		// The night rule is the wrapper's only rule and the file's last: its
		// own block (tokens and comments, no nested braces), then the
		// wrapper's closing brace, then nothing.
		expect(theme.slice(at)).toMatch(/^[^{}]*\{[^{}]*\}\s*\}\s*$/);
	});

	it('the night raster dimming is a screen rule', () => {
		// Screen only, as the night theme is: the map never prints, and the
		// dimming must not hang on that.
		const at = app.indexOf("[data-theme='night'] .leaflet-tile-pane,");
		expect(at).toBeGreaterThan(0);
		expect(app.slice(0, at)).toMatch(/@media screen \{\s*$/);
	});

	it('the map credit carries no night of its own, only the tokens', () => {
		// Its night background was a literal, which had to be kept on screen:
		// on paper, under the day text ink the tokens resolve to there, it
		// printed day grey on near-black. It now wears the flat family's
		// tokens, whose night stays inside theme.css's screen block.
		expect(app).not.toMatch(/\[data-theme=["']?night["']?\] \.leaflet-control-attribution/);
		const credit = /\n:root \.leaflet-container \.leaflet-control-attribution \{[^}]*\}/.exec(app)?.[0] ?? '';
		expect(credit).toContain('background: color-mix(in srgb, var(--surface) 88%, transparent);');
		expect(credit).toContain('color: var(--text);');
	});
});

describe('every designed print carries the paper palette', () => {
	const ROOTS: [string, string][] = [
		['src/lib/components/NavLogModal.svelte', 'boxClass="navlog-box print-palette"'],
		['src/lib/components/NavLogModal.svelte', 'class="pg-doc print-palette"'],
		['src/lib/components/NavLogModal.svelte', 'class="kb-doc print-palette"'],
		['src/lib/components/FlightPrepModal.svelte', 'boxClass="flight-prep-box print-palette"'],
		['src/lib/components/flightprep/PrintDoc.svelte', 'class="fpd-doc print-palette"'],
		['src/lib/components/RouteProfileModal.svelte', 'boxClass="route-profile-box print-palette"'],
		['src/lib/components/NavProfileModal.svelte', 'boxClass="nav-profile-box print-palette"'],
		['src/lib/components/FlightsModal.svelte', 'boxClass="flights-box print-palette"'],
	];
	for (const [file, needle] of ROOTS) {
		it(`${file.replace(/^.*\//, '')}: ${needle}`, () => {
			expect(read(file)).toContain(needle);
		});
	}

	const PLOTS: [string, string][] = [
		['src/lib/components/RouteProfileModal.svelte', 'class="plot-area print-plot-ink"'],
		['src/lib/components/NavProfileModal.svelte', 'class="plot-area print-plot-ink"'],
		['src/lib/components/flightprep/PrintDoc.svelte', 'class="fpd-plot print-plot-ink"'],
	];
	for (const [file, needle] of PLOTS) {
		it(`${file.replace(/^.*\//, '')}: ${needle}`, () => {
			expect(read(file)).toContain(needle);
		});
	}

	it('no print flow pins a theme token of its own: paper inks live in app.css', () => {
		// A local pin is how the flight-prep flows kept a second orange (the
		// workbook's paler one) after the shared palette took over the rest.
		const themeTokens = new Set([...theme.matchAll(/^\s*(--[\w-]+):/gm)].map((m) => m[1]));
		for (const file of PRINT_FLOWS) {
			const declared = [...read(file).matchAll(/(--[\w-]+)\s*:/g)]
				.map((m) => m[1])
				.filter((tok) => themeTokens.has(tok));
			expect(declared, file).toEqual([]);
		}
		expect(app).not.toMatch(/--workbook-orange\s*:/);
	});
});

describe('the rules every sheet shares', () => {
	it('paper is white: one html / body rule, no copy per flow', () => {
		expect(app.match(/@media print \{\s*html,\s*body \{\s*background: #fff;\s*\}\s*\}/g)).toHaveLength(1);
		for (const file of ['src/app.css', 'src/lib/components/FlightPrepModal.svelte']) {
			expect(read(file), file).not.toMatch(/html\.[\w-]+ body\b/);
		}
	});

	it('no surface carries its shadow onto the sheet', () => {
		expect(app).toMatch(/@media print \{\s*\.modal-box \{[^}]*box-shadow: none !important;/);
	});
});

describe('a profile prints at rest, whatever the pointer is doing', () => {
	/* A pointer parked on the chart at Ctrl+P froze its hover onto the sheet:
	 * the trace profile printed the dim and the crosshair as they stood, and
	 * the route profile's print CSS undid the dim by setting one style for all
	 * of a dimmed band's paths, the very ones that differ included (a NO-GO
	 * penetration printed at the plain band's tenth of fill). The chart now
	 * drops its hover itself while its surface holds the print job. */
	const chart = read('src/lib/components/RouteProfile.svelte');

	it('RouteProfile reads no hover while printing', () => {
		expect(chart).toMatch(
			/const hl = \$derived\(printing \? null : \(hoveredBandKey \?\? highlightKey\)\);/,
		);
		expect(chart).toContain('{#if inspectNM != null && dragLeg === null && !printing}');
		expect(chart).toContain('{#if onCursor && hoverNM != null && !pinned && !printing}');
	});

	for (const [file, surface] of [
		['RouteProfileModal', 'routeProfile'],
		['NavProfileModal', 'navProfile'],
	] as const) {
		it(`${file} hands its print job to the chart and undoes no hover in CSS`, () => {
			const src = read(`src/lib/components/${file}.svelte`);
			expect(src).toMatch(
				new RegExp(`const printing = \\$derived\\(isPrintingSurface\\('${surface}'\\)\\)`),
			);
			expect(src).toMatch(/<RouteProfile\n(?:[^/]|\/(?!>))*\n\s*\{printing\}\n/);
			expect(src).not.toMatch(/\.(?:band|nband|band-label)\.(?:dimmed|highlight)/);
		});
	}
});

describe('the packs carry the POH reference', () => {
	/* The club sheet prints the POH tables and their correction notes on every
	 * performance sheet. The packs mount the page afresh, so its fold was
	 * closed there and they printed its summary line alone: no headwind,
	 * tailwind, grass, wet or flapless correction in the flight bag. */
	const page = read('src/lib/components/flightprep/PerformancePage.svelte');

	it('PrintDoc mounts the performance page with its fold open', () => {
		expect(read('src/lib/components/flightprep/PrintDoc.svelte')).toContain('<PerformancePage pohOpen />');
	});

	it('both POH folds open on that prop, and only on it', () => {
		expect(page).toMatch(/const \{ pohOpen = false \}: \{ pohOpen\?: boolean \} = \$props\(\);/);
		expect(page.match(/<details\b[^>]*>/g)).toEqual([
			'<details class="poh" open={pohOpen}>',
			'<details class="poh charts" open={pohOpen}>',
		]);
		// The on-screen page starts closed, and the per-page print follows it.
		expect(read('src/lib/components/FlightPrepModal.svelte')).not.toMatch(/<PerformancePage[^>]*pohOpen/);
	});

	it('prints the fold as a heading, without its disclosure triangle', () => {
		const printCss = page.slice(page.indexOf('@media print'));
		expect(printCss).toMatch(/\.poh > summary \{\s*list-style: none;\s*\}/);
	});
});

describe('the map never reaches paper', () => {
	/** The body of the first `@media print` block of a stylesheet. */
	const firstPrintBlock = (css: string): string => {
		const at = css.indexOf('@media print');
		expect(at).toBeGreaterThan(-1);
		return css.slice(at, css.indexOf('\n}\n', at));
	};

	it('hides the bar and the map on every layout', () => {
		expect(firstPrintBlock(app)).toMatch(/\n\theader\.toolbar,\n\t\.map-slot \{\s*display: none !important;\s*\}/);
		expect(app).not.toContain(':root.mobile-ui header.toolbar');
	});

	it('hides the viewer\'s bars and its map, the NOTAM list printing', () => {
		const viewer = read('src/notam/app.css');
		expect(firstPrintBlock(viewer)).toMatch(/\n\theader\.viewer-bar,\n\tnav\.phone-bar,\n\t\.viewer-stage \{\s*display: none !important;\s*\}/);
		expect(firstPrintBlock(viewer)).not.toContain('viewer-panel');
	});

	it('keeps the notices off paper in both apps', () => {
		expect(read('src/lib/components/Banner.svelte')).toContain('<aside class="banner no-print" role="status">');
		// The viewer reads the shared sheet, and with it the no-print rule.
		expect(read('src/notam/app.css')).toContain("@import url('../app.css');");
	});

	it('names the classes the markup carries', () => {
		expect(read('src/lib/components/Toolbar.svelte')).toContain('<header class="toolbar"');
		expect(read('src/App.svelte')).toContain('<div class="map-slot"');
		expect(read('src/notam/Toolbar.svelte')).toContain('<header class="viewer-bar">');
		const viewer = read('src/notam/App.svelte');
		expect(viewer).toContain('<div class="viewer-stage"');
		expect(viewer).toContain('<nav class="phone-bar"');
		expect(viewer).toContain('<NotamMapView />');
		expect(viewer.indexOf('<NotamMapView />')).toBeGreaterThan(viewer.indexOf('<div class="viewer-stage"'));
	});
});

describe('a claimed job prints its surface alone', () => {
	it('hides the app behind the claimed surface', () => {
		const at = app.indexOf('html.surface-printing .modal-box:not(.printing)');
		expect(at).toBeGreaterThan(0);
		const block = app.slice(app.lastIndexOf('@media print', at), app.indexOf('\n}\n', at));
		expect(block).toMatch(/html\.surface-printing #app \{\s*display: none !important;\s*\}/);
	});
});

describe('the page margin', () => {
	// A print dialog's Margins control overrides an @page margin and leaves
	// a padding alone: Firefox's keeps an @page margin under its "Default"
	// preset only, so a printer saved at "None" printed an @page-margined
	// sheet from the paper's edge. Every print carries its margins as its
	// own padding instead.
	it('is zero on every @page the app states', () => {
		const root = new URL('../src/', import.meta.url);
		const pages: string[] = [];
		for (const f of readdirSync(root, { recursive: true }) as string[]) {
			if (!/\.(svelte|ts|css)$/.test(f)) {
				continue;
			}
			const code = readFileSync(new URL(f, root), 'utf8')
				.split('\n')
				.filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l))
				.join('\n');
			for (const m of code.matchAll(/@page\s*\{([^}]*)\}/g)) {
				pages.push(`${f}: ${m[1].replace(/\s+/g, ' ').trim()}`);
			}
		}
		expect(pages.length).toBeGreaterThanOrEqual(7);
		for (const page of pages) {
			expect(page).toMatch(/\bmargin: 0;/);
		}
	});

	it('rides the printed box of each surface that states a page of its own', () => {
		for (const [file, box] of [
			['RouteProfileModal', ':global(html.route-profile-print .route-profile-box)'],
			['NavProfileModal', ':global(html.nav-profile-print .nav-profile-box)'],
			['FlightsModal', ':global(html.flights-print .flights-box)'],
		] as const) {
			const src = read(`src/lib/components/${file}.svelte`);
			const at = src.indexOf(`${box} {`);
			expect(at, file).toBeGreaterThan(-1);
			const rule = src.slice(at, src.indexOf('}', at));
			expect(rule, file).toContain('padding: 10mm 12mm;');
			expect(rule, file).toContain('box-decoration-break: clone;');
		}
		// The profiles' body adds no side padding to it, so the chart built
		// at PRINT_PLOT_W fits the box's content (print.ts).
		for (const [file, cls] of [
			['RouteProfileModal', 'route-profile-print'],
			['NavProfileModal', 'nav-profile-print'],
		] as const) {
			expect(read(`src/lib/components/${file}.svelte`), file).toMatch(
				new RegExp(`:global\\(html\\.${cls}\\) \\.body \\{[^}]*padding-inline: 0;`),
			);
		}
	});
});
