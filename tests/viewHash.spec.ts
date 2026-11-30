/* Unit tests for the shareable map-view URL hash
 * (#map=z/lat/lon[&layer=][&charts=a,b]): build/parse round-trip, the
 * default-osm layer omission, the ORDERED chart stack (order in `charts=` is
 * the stacking order), legacy boolean-flag parsing (oaci/oaci_250/oaci_ch),
 * zoom clamping, the malformed-input rejection, and the base-layer id guard.
 * writeViewHash runs against a stubbed location and history, which the node
 * test env lacks. */

import { afterEach, describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	buildViewHash,
	parseViewHash,
	isBaseLayerId,
	viewHashWithoutLayers,
	writeViewHash,
} from '$lib/map/viewHash';

// Empty chart stack (the common case); charts is a required arg.
const OFF: [] = [];

describe('buildViewHash', () => {
	it('omits the layer when it is the default osm', () => {
		expect(buildViewHash(6, 48.8566, 2.3522, 'osm', OFF)).toBe('#map=6/48.85660/2.35220');
	});

	it('appends &layer= for a non-default base layer', () => {
		expect(buildViewHash(13, 48.8584, 2.2945, 'ign', OFF)).toBe(
			'#map=13/48.85840/2.29450&layer=ign',
		);
	});

	it('rounds the zoom to an integer and fixes coords to 5 dp', () => {
		expect(buildViewHash(13.7, 1, 2, 'osm', OFF)).toBe('#map=14/1.00000/2.00000');
	});

	it('emits the chart stack in order', () => {
		expect(buildViewHash(8, 45, 5, 'osm', ['fr500'])).toBe(
			'#map=8/45.00000/5.00000&charts=fr500',
		);
		expect(buildViewHash(8, 45, 5, 'ign', ['us500', 'fr500'])).toBe(
			'#map=8/45.00000/5.00000&layer=ign&charts=us500,fr500',
		);
		expect(buildViewHash(8, 45, 5, 'osm', ['fr500', 'fr250', 'swissIcao'])).toBe(
			'#map=8/45.00000/5.00000&charts=fr500,fr250,swissIcao',
		);
	});

	it('omits charts= when the stack is empty', () => {
		expect(buildViewHash(8, 45, 5, 'osm', OFF)).toBe('#map=8/45.00000/5.00000');
	});

	it('wraps a longitude panned past the antimeridian, which the parser takes back', () => {
		// Leaflet leaves the centre unwrapped once the view crosses the
		// antimeridian (east of New Caledonia toward Wallis reads 183.8), and
		// the parser refuses it: a reload opened on Paris.
		const hash = buildViewHash(6, -14.3, 183.8, 'osm', OFF);
		expect(hash).toBe('#map=6/-14.30000/-176.20000');
		expect(parseViewHash(hash)?.center).toEqual([-14.3, -176.2]);
		expect(buildViewHash(6, 47, -190, 'osm', OFF)).toBe('#map=6/47.00000/170.00000');
		expect(buildViewHash(6, 47, 540, 'osm', OFF)).toBe('#map=6/47.00000/-180.00000');
	});
});

describe('parseViewHash', () => {
	it('reads center, zoom and no layer', () => {
		expect(parseViewHash('#map=13/48.8584/2.2945')).toEqual({
			center: [48.8584, 2.2945],
			zoom: 13,
			layer: undefined,
			charts: [],
		});
	});

	it('reads a base layer', () => {
		expect(parseViewHash('#map=8/45/5&layer=topo')).toEqual({
			center: [45, 5],
			zoom: 8,
			layer: 'topo',
			charts: [],
		});
	});

	it('tolerates a missing leading #', () => {
		expect(parseViewHash('map=8/45/5')).toEqual({
			center: [45, 5],
			zoom: 8,
			layer: undefined,
			charts: [],
		});
	});

	it('reads the ordered chart stack', () => {
		expect(parseViewHash('#map=8/45/5&charts=fr500')?.charts).toEqual(['fr500']);
		expect(parseViewHash('#map=8/45/5&charts=us500,fr500')?.charts).toEqual([
			'us500',
			'fr500',
		]);
		expect(parseViewHash('#map=8/45/5&charts=es500,us250,fr250')?.charts).toEqual([
			'es500',
			'us250',
			'fr250',
		]);
	});

	it('drops unknown ids and duplicates from charts=', () => {
		expect(parseViewHash('#map=8/45/5&charts=bogus,fr500,fr500,swissIcao')?.charts).toEqual([
			'fr500',
			'swissIcao',
		]);
		expect(parseViewHash('#map=8/45/5&charts=')?.charts).toEqual([]);
	});

	it('parses legacy boolean flags into the stack (legacy order)', () => {
		expect(parseViewHash('#map=8/45/5&oaci=1')?.charts).toEqual(['fr500']);
		expect(parseViewHash('#map=8/45/5&oaci_ch=1')?.charts).toEqual(['swissIcao']);
		expect(parseViewHash('#map=8/45/5&oaci=1&oaci_250=1&oaci_ch=1')?.charts).toEqual([
			'fr500',
			'fr250',
			'swissIcao',
		]);
		expect(parseViewHash('#map=8/45/5&oaci=0')?.charts).toEqual([]);
		// charts= wins over legacy flags when both are present
		expect(parseViewHash('#map=8/45/5&charts=us500&oaci=1')?.charts).toEqual(['us500']);
	});

	it('round-trips a built hash including the stack order', () => {
		const built = buildViewHash(10, 43.6047, 1.4442, 'ign', ['fr250', 'fr500']);
		const view = parseViewHash(built);
		expect(view).not.toBeNull();
		expect(view?.zoom).toBe(10);
		expect(view?.layer).toBe('ign');
		expect(view?.charts).toEqual(['fr250', 'fr500']);
		expect(view?.center[0]).toBeCloseTo(43.6047, 4);
		expect(view?.center[1]).toBeCloseTo(1.4442, 4);
	});

	it('clamps the zoom to 0..20', () => {
		expect(parseViewHash('#map=99/1/2')?.zoom).toBe(20);
		expect(parseViewHash('#map=-3/1/2')?.zoom).toBe(0);
	});

	it('drops an unknown base layer', () => {
		expect(parseViewHash('#map=8/45/5&layer=bogus')?.layer).toBeUndefined();
	});

	it('rejects malformed or out-of-range hashes', () => {
		for (const bad of [
			'',
			'#',
			'#foo=bar', // no map param
			'#map=abc', // 1 field
			'#map=13/48', // 2 fields
			'#map=13/48/2/9', // 4 fields
			'#map=13//2', // empty field
			'#map=5/NaN/2', // non-numeric
			'#map=5/91/0', // lat out of range
			'#map=5/-91/0',
			'#map=5/0/181', // lon out of range
			'#map=5/0/-181',
		]) {
			expect(parseViewHash(bad)).toBeNull();
		}
	});
});

describe('isBaseLayerId', () => {
	it('accepts the known ids and rejects the rest', () => {
		for (const id of ['osm', 'topo', 'planign', 'ign', 'google', 'bing']) {
			expect(isBaseLayerId(id)).toBe(true);
		}
		expect(isBaseLayerId('bogus')).toBe(false);
		expect(isBaseLayerId(null)).toBe(false);
	});

	it('round-trips every base layer the registry offers through a link', () => {
		// The id list is compiler-checked against the union; this reads the
		// registry's own source (the module imports Leaflet) so a layer the
		// Layers tab offers is also one a shared link carries.
		const registry = readFileSync(join(process.cwd(), 'src/lib/map/baseLayers.ts'), 'utf8');
		const ids = [...registry.matchAll(/^\t\tid: '([^']+)',$/gm)].map((m) => m[1]);
		expect(ids).toContain('planign');
		for (const id of ids) {
			const hash = buildViewHash(9, 48.8, 2.3, id as Parameters<typeof buildViewHash>[3], []);
			expect(parseViewHash(hash)?.layer ?? 'osm', id).toBe(id);
		}
	});
});

describe('viewHashWithoutLayers', () => {
	// What a settings reset writes before its reload: the view stays, the
	// base map and the chart stack go, or MapView's boot would read them back
	// out of the URL over the storage the reset had just cleared.
	it('keeps the view and drops the base map and the chart stack', () => {
		expect(viewHashWithoutLayers('#map=9/48.60000/2.40000&layer=topo&charts=fr500,fr250')).toBe(
			'#map=9/48.60000/2.40000',
		);
	});

	it('leaves a bare view as it was', () => {
		expect(viewHashWithoutLayers('#map=6/48.85660/2.35220')).toBe('#map=6/48.85660/2.35220');
	});

	it('answers empty for a hash that holds no view', () => {
		expect(viewHashWithoutLayers('')).toBe('');
		expect(viewHashWithoutLayers('#layer=ign')).toBe('');
		expect(viewHashWithoutLayers('#map=bogus&charts=fr500')).toBe('');
	});
});

describe('writeViewHash', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('replaces the hash and keeps the path, the query and the history state', () => {
		const calls: unknown[][] = [];
		vi.stubGlobal('location', { pathname: '/notam/', search: '?file=x.txt' });
		vi.stubGlobal('history', { state: { nv: true }, replaceState: (...a: unknown[]) => calls.push(a) });
		writeViewHash('#map=6/48.85660/2.35220');
		expect(calls).toEqual([[{ nv: true }, '', '/notam/?file=x.txt#map=6/48.85660/2.35220']]);
	});

	it('drops a write the browser refuses', () => {
		// Safari throws a SecurityError past 100 calls in 30 s. The stamp is
		// a convenience the next settled view writes again, and a throw from
		// it aborted the moveend listeners registered after the caller's.
		vi.stubGlobal('location', { pathname: '/', search: '' });
		vi.stubGlobal('history', {
			state: null,
			replaceState: () => {
				throw new DOMException('Attempt to use history.replaceState() more than 100 times per 30 seconds', 'SecurityError');
			},
		});
		expect(() => writeViewHash('#map=6/48.85660/2.35220')).not.toThrow();
	});

	it('writes nothing once the document has sealed its storage on its way out', async () => {
		// A shared end walks the history clean after the seal: a restamp
		// landing inside that walk would put the session's view back.
		vi.resetModules();
		const { sealStorage } = await import('$lib/state/persist');
		const { writeViewHash: write } = await import('$lib/map/viewHash');
		const calls: unknown[][] = [];
		vi.stubGlobal('location', { pathname: '/', search: '' });
		vi.stubGlobal('history', { state: null, replaceState: (...a: unknown[]) => calls.push(a) });
		write('#map=6/48.85660/2.35220');
		sealStorage();
		write('#map=9/45.00000/5.00000');
		expect(calls).toEqual([[null, '', '/#map=6/48.85660/2.35220']]);
	});
});
