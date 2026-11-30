/* The terrain pack catalogue (offline/terrainPacks.ts) mirrors the regions
 * cmd/terrainpack builds (cmd/terrainpack/regions.go): a region the app
 * lists that the builder lacks is a row whose download 404s for good, and
 * one the builder makes that the app lacks is a pack nobody can take. And
 * the cells' level is the builder's and the reader's complete level, or a
 * pack's empty address would mean another thing to each. Read off the Go
 * source, as tests/airacValidity.spec.ts reads cmd/fr. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PACK_CELL_ZOOM, TERRAIN_PACKS } from '$lib/offline/terrainPacks';
import { completeLevel } from '$lib/map/terrain';
import { TERRAIN_BASE } from '$lib/net/endpoints';

describe('the terrain pack catalogue', () => {
	it('names the regions cmd/terrainpack builds, in its order', () => {
		const src = readFileSync(join(process.cwd(), 'cmd/terrainpack/regions.go'), 'utf8');
		const table = src.slice(src.indexOf('var regions = []region{'));
		const ids = [...table.matchAll(/\{ID: "([^"]*)"/g)].map((m) => m[1]);
		expect(ids.length).toBeGreaterThan(0);
		expect(TERRAIN_PACKS.map((d) => d.id)).toEqual(ids);
		// The chart worker serves /terrain-<id>/archive for an id of this
		// form alone (its TERRAIN_PACK_RE).
		for (const id of ids) {
			expect(id, id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
		}
	});

	it('takes its cells at the complete level, the builder\'s and the reader\'s', () => {
		const src = readFileSync(join(process.cwd(), 'cmd/terrainpack/regions.go'), 'utf8');
		expect(src).toMatch(new RegExp(`^const cellZoom = ${PACK_CELL_ZOOM}$`, 'm'));
		expect(completeLevel()).toBe(PACK_CELL_ZOOM);
	});

	it('downloads each from the worker route the builder checks', () => {
		for (const d of TERRAIN_PACKS) {
			expect(d.archive).toBe(`${TERRAIN_BASE}/terrain-${d.id}/archive`);
		}
		// cmd/terrainpack archiveURL: base + "/terrain-" + id + "/archive".
		const go = readFileSync(join(process.cwd(), 'cmd/terrainpack/published.go'), 'utf8');
		expect(go).toContain('"/terrain-" + id + "/archive"');
	});
});
