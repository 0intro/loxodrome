/* The NOTAMs tab's route fetch sets the NOTAM corridor whichever source is
 * picked: autorouter in its own row over the coverage line, SOFIA in its
 * fold, both on the one routeSettings.corridorRadiusNM the Route tab's NOTAM
 * corridor box sets. What a type checker cannot see: one branch losing its
 * box, or binding another value. Read through the Svelte compiler's parser,
 * so a reformat leaves it standing. */

import { readFileSync } from 'node:fs';
import { parse } from 'svelte/compiler';
import { describe, expect, it } from 'vitest';
import { componentCode, run } from './helpers/componentCode';

interface Node {
	type: string;
	start: number;
	end: number;
	[key: string]: unknown;
}

const FILE = 'src/lib/components/NotamLoader.svelte';
const src = readFileSync(FILE, 'utf8');
const ast = parse(src, { modern: true });
const text = (n: Node): string => src.slice(n.start, n.end);

/** Every node under `root` that `pick` keeps. */
function nodes(root: unknown, pick: (n: Node) => boolean): Node[] {
	const out: Node[] = [];
	const seen = new Set<object>();
	const visit = (v: unknown): void => {
		if (v === null || typeof v !== 'object' || seen.has(v)) {
			return;
		}
		seen.add(v);
		const n = v as Node;
		if (typeof n.type === 'string' && pick(n)) {
			out.push(n);
		}
		for (const child of Object.values(n)) {
			visit(child);
		}
	};
	visit(root);
	return out;
}

/** A component's attributes as the source text of their expressions. */
function bindings(root: unknown, name: string): Record<string, string> {
	const [c] = nodes(root, (n) => n.type === 'Component' && n.name === name);
	expect(c, `${FILE}: no <${name}>`).toBeDefined();
	const attrs = c.attributes as { type: string; name: string; value: unknown }[];
	return Object.fromEntries(
		attrs
			.filter((a) => a.type === 'Attribute' && (a.value as Node | null)?.type === 'ExpressionTag')
			.map((a) => [a.name, text((a.value as Node).expression as Node)]),
	);
}

describe('the NOTAMs tab route fetch', () => {
	const [source] = nodes(
		ast.fragment,
		(n) => n.type === 'IfBlock' && text(n.test as Node) === "notamSource.source === 'autorouter'",
	);

	it('sets the NOTAM corridor in autorouter’s own row', () => {
		const row = bindings(source.consequent, 'NumberRow');
		expect([row.value, row.onTyped]).toEqual(['routeSettings.corridorRadiusNM', 'setCorridorRadiusNM']);
	});

	it('previews the corridor’s band while autorouter’s box holds the focus', () => {
		const routeSettings = { corridorPreview: false };
		const onFocusChange = run<(on: boolean) => void>(
			{ routeSettings },
			`return ${componentCode(FILE).attributeOf('NumberRow', 'onFocusChange')};`,
		);
		onFocusChange(true);
		const shown = routeSettings.corridorPreview;
		onFocusChange(false);
		expect([shown, routeSettings.corridorPreview]).toEqual([true, false]);
	});

	it('sets the same corridor in SOFIA’s fold', () => {
		const fold = bindings(source.alternate, 'SofiaOptions');
		expect([fold.corridorNM, fold.onCorridor]).toEqual(['routeSettings.corridorRadiusNM', 'setCorridorRadiusNM']);
	});
});
