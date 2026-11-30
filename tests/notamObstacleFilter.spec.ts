/* The Obstacles filter (state/filter.svelte.ts obstacleShow, the clause in
 * state/notam.svelte.ts filteredNotams): All shows every obstacle NOTAM,
 * "≥ 300 ft" hides those whose stated height above the ground is below
 * 300 ft, and None hides them all. The obstacle NOTAMs filed under an
 * aerodrome of the routes, or under one fetched by name, show whatever the
 * choice, and a verdict reads the raw briefing whatever it hides. */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseNotams } from '$lib/notam';
import { filter, type ObstacleShow } from '$lib/state/filter.svelte';
import { filteredNotams, notamState, obstaclesKeptAt, rawNotamsByIdent } from '$lib/state/notam.svelte';
import { planScope } from '$lib/state/planScope.svelte';
import type { AerodromeFetch } from '$lib/state/notam.svelte';

function notam(id: string, q: string, a: string, e: string): string {
	return `${id}\nQ) ${q}\nA) ${a}\nB) 2611010000 C) 2612312359\nE) ${e}`;
}

const BRIEFING = [
	// En route, below 300 ft: the choice decides.
	notam('P0001/26', 'LFFF/QOBCE/IV/M/E/000/005/4830N00230E001', 'LFFF', 'GRUE PSN 483000N 0023000E HAUTEUR : 150FT.'),
	// En route, 300 ft and taller.
	notam('P0002/26', 'LFFF/QOBCE/IV/M/E/000/010/4831N00231E001', 'LFFF', 'MAST PSN 483100N 0023100E HEIGHT 450FT AGL.'),
	// The British form: the AMSL figure is the top, the height 100 ft.
	notam('N0003/26', 'EGTT/QOBCE/IV/M/E/000/005/5219N00129W001', 'EGTT', 'LIT CRANE AT PSN 521910N 0012857W HGT 450FT AMSL (100FT AGL).'),
	// Obstacle lights out: the text gives the position alone.
	notam('P0004/26', 'LFFF/QOLAS/IV/M/E/000/005/4832N00232E001', 'LFFF', 'BALISAGE LUMINEUX EOLIENNES PSN 483200N 0023200E HS.'),
	// A runway closure, outside the obstacle subjects.
	notam('A0005/26', 'LFFF/QMRLC/IV/NBO/A/000/999/4900N00233E005', 'LFPG', 'RWY 09L/27R CLSD.'),
	// Filed under aerodromes, low: kept when the aerodrome is a route's or fetched.
	notam('P0006/26', 'LFFF/QOBCE/IV/M/A/000/999/4846N00206E005', 'LFPN', 'GRUE PSN 484600N 0020600E HAUTEUR : 50FT.'),
	notam('P0007/26', 'LFFF/QOBCE/IV/M/A/000/999/4847N00211E005', 'LFPT', 'GRUE PSN 484700N 0021100E HAUTEUR : 40FT.'),
].join('\n\n');

function shown(show: ObstacleShow): string[] {
	filter.obstacleShow = show;
	return [...new Set(filteredNotams().map((it) => it.notam.id))].sort();
}

beforeEach(() => {
	filter.query = '';
	filter.trafficMode = 'all';
	filter.altitude.enabled = false;
	filter.notamsOnRouteOnly = false;
	filter.obstacleShow = 'all';
	planScope.aerodromeRank = null;
	notamState.fetchScope = null;
	notamState.aerodromeFetches = {};
	notamState.notams = parseNotams(BRIEFING);
});

afterEach(() => {
	filter.obstacleShow = 'all';
	planScope.aerodromeRank = null;
	notamState.aerodromeFetches = {};
	notamState.notams = [];
});

describe('the Obstacles filter', () => {
	it('shows every NOTAM under All', () => {
		expect(shown('all')).toEqual(['A0005/26', 'N0003/26', 'P0001/26', 'P0002/26', 'P0004/26', 'P0006/26', 'P0007/26']);
	});

	it('keeps the tall obstacles and those that state no height under ≥ 300 ft', () => {
		expect(shown('tall')).toEqual(['A0005/26', 'P0002/26', 'P0004/26']);
	});

	it('hides every obstacle NOTAM under None', () => {
		expect(shown('none')).toEqual(['A0005/26']);
	});

	it('keeps the obstacles filed under an aerodrome of the routes', () => {
		planScope.aerodromeRank = () => new Map([['LFPN', 0]]);
		expect(shown('none')).toEqual(['A0005/26', 'P0006/26']);
		expect(obstaclesKeptAt(filteredNotams())).toEqual(['LFPN']);
	});

	it('names on paper only the kept aerodromes the bulletin prints', () => {
		planScope.aerodromeRank = () => new Map([['LFPN', 0]]);
		filter.obstacleShow = 'none';
		const printed = filteredNotams().filter((it) => it.notam.id !== 'P0006/26');
		expect(obstaclesKeptAt(printed)).toEqual([]);
	});

	it('keeps the obstacles filed under an aerodrome fetched by name', () => {
		notamState.aerodromeFetches = { LFPT: {} as AerodromeFetch };
		expect(shown('tall')).toEqual(['A0005/26', 'P0002/26', 'P0004/26', 'P0007/26']);
		expect(obstaclesKeptAt(filteredNotams())).toEqual(['LFPT']);
	});

	it('follows a change of the choice and of the route aerodromes', () => {
		expect(shown('none')).toEqual(['A0005/26']);
		planScope.aerodromeRank = () => new Map([['LFPT', 0]]);
		expect(shown('none')).toEqual(['A0005/26', 'P0007/26']);
		expect(shown('all')).toHaveLength(7);
	});

	it('leaves the raw briefing a verdict reads whole', () => {
		filter.obstacleShow = 'none';
		expect(rawNotamsByIdent().get('LFPN')?.map((it) => it.notam.id)).toEqual(['P0006/26']);
	});
});
