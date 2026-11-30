/* A paste reaches the app through the paste event of the box it lands in,
 * which the gesture itself permits. The app never reads the clipboard on its
 * own: Android Chrome refuses navigator.clipboard.readText ("Read permission
 * denied") and Firefox for Android lacks it, so a button built on it is dead
 * on a phone (docs/notam-viewer.md, "The clipboard is the phone's real
 * constraint"). */

import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** A read of the clipboard by the page: the async API or the old command. */
const READ = /\bclipboard\s*\.\s*read(Text)?\s*\(|\bexecCommand\(\s*['"]paste['"]/;

function sources(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) {
			out.push(...sources(path));
		} else if (/\.(ts|js|svelte)$/.test(entry.name)) {
			out.push(path);
		}
	}
	return out;
}

describe('the clipboard', () => {
	it('reaches the app only through a paste event', () => {
		const files = sources('src');
		expect(files.length).toBeGreaterThan(500);
		expect(files.filter((f) => READ.test(readFileSync(f, 'utf8')))).toEqual([]);
	});
});
