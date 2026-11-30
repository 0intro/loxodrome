import { beforeEach, describe, expect, it, vi } from 'vitest';
import type L from 'leaflet';
import type { Airspace, VerticalLimit } from '$lib/data/airspaces';
import { PANEL_ZOOM_CEILING, PANEL_ZOOM_SLACK, type VacPanel, type VacPanelKind } from '$lib/data/vacgeo';
import { fromTriple } from '$lib/vertical/limits';
import { filter } from '$lib/state/filter.svelte';
import { layers } from '$lib/state/layers.svelte';

// The map layer modules do a runtime `import L from 'leaflet'`, which
// touches `window` at load time. Mock them so this spec runs in Node, and
// so featureAt's ordering can be exercised against controlled hits.
const m = vi.hoisted(() => ({
	airportHit: vi.fn(),
	airportsAt: vi.fn(),
	nearestAirportUngated: vi.fn(),
	natureHit: vi.fn(),
	navaidHit: vi.fn(),
	navaidsAt: vi.fn(),
	nearestNavaidUngated: vi.fn(),
	obstacleHit: vi.fn(),
	obstaclesAt: vi.fn(),
	airspaceAreaAt: vi.fn(),
	notamAreaAt: vi.fn(),
	notamAreasAt: vi.fn(),
	supaipAreaAt: vi.fn(),
	zsmAreaAt: vi.fn(),
	supaipZonesAt: vi.fn(),
	sigmetAreaAt: vi.fn(),
	sigmetsAt: vi.fn(),
	activeRoute: vi.fn(),
	stationNear: vi.fn(),
	airportByIdent: vi.fn(),
	getAirspaces: vi.fn(),
	vacPanelsAt: vi.fn(),
	vacPanelsDrawnAt: vi.fn(),
}));

vi.mock('$lib/state/vacGeo.svelte', () => ({ vacPanelsAt: m.vacPanelsAt }));
vi.mock('$lib/map/vacPanelLayer', () => ({ vacPanelsDrawnAt: m.vacPanelsDrawnAt }));

vi.mock('$lib/map/airportLayer', () => ({
	airportHit: m.airportHit,
	airportsAt: m.airportsAt,
	nearestAirportUngated: m.nearestAirportUngated,
}));
vi.mock('$lib/map/natureLayer', () => ({ natureHit: m.natureHit }));
vi.mock('$lib/map/zsmLayer', () => ({ zsmAreaAt: m.zsmAreaAt }));
vi.mock('$lib/state/zsm.svelte', () => ({ zsmZonesAt: () => [] }));
vi.mock('$lib/map/navaidLayer', () => ({
	navaidHit: m.navaidHit,
	navaidsAt: m.navaidsAt,
	nearestNavaidUngated: m.nearestNavaidUngated,
}));
vi.mock('$lib/map/obstacleLayer', () => ({ obstacleHit: m.obstacleHit, obstaclesAt: m.obstaclesAt }));
vi.mock('$lib/map/airspaceLayer', () => ({ airspaceAreaAt: m.airspaceAreaAt }));
vi.mock('$lib/map/metarLayer', () => ({ stationNear: m.stationNear }));
vi.mock('$lib/map/radarLayer', () => ({ radarSampleAt: () => null }));
// Partial mock: other modules in the import graph read data.svelte's real
// exports (dataState etc.); only the station-ident resolution and the
// airspace dataset (the context menu's ungated gather) are stubbed.
vi.mock('$lib/state/data.svelte', async (importOriginal) => ({
	...(await importOriginal<typeof import('$lib/state/data.svelte')>()),
	airportByIdent: m.airportByIdent,
	getAirspaces: m.getAirspaces,
}));
vi.mock('$lib/state/notamHit.svelte', () => ({
	notamAreaAt: m.notamAreaAt,
	notamAreasAt: m.notamAreasAt,
}));
// The four area gatherers are stubbed together: featureAt's second tier asks
// every one of them and ranks the answers, so a test that says nothing about a
// kind has to get a miss from it rather than whatever the real module would
// make of an empty app.
vi.mock('$lib/state/supaip.svelte', () => ({
	supaipAreaAt: m.supaipAreaAt,
	supaipZonesAt: m.supaipZonesAt,
}));
vi.mock('$lib/state/sigmets.svelte', () => ({
	sigmetAreaAt: m.sigmetAreaAt,
	sigmetsAt: m.sigmetsAt,
}));
vi.mock('$lib/state/route.svelte', () => ({ activeRoute: m.activeRoute, onTripsChange: () => {} }));

import { contextFeaturesAt, featureAt, hoverPoints } from '$lib/map/interactions';

// getZoom because the chart gather reads one: a chart row is offered only
// where the layer would draw a chart. High enough that every fixture panel
// below clears its own floor unless the test says otherwise.
const map = mapAtZoom(14);

/** A map stub reporting one zoom, for the chart gather's legibility test. */
function mapAtZoom(zoom: number): L.Map {
	return { getZoom: () => zoom } as unknown as L.Map;
}

// A map whose layer-point projection is the identity (x = lon, y = lat) so a
// route waypoint pin's pixel distance from the click point is controllable.
const pixelMap = {
	getZoom: () => 14,
	latLngToLayerPoint: ([la, lo]: [number, number]) => ({ x: lo, y: la }),
} as unknown as L.Map;

/** A north-up panel engraved for a chosen zoom. The fixture states the zoom
 *  the sheet reads at rather than an affine, which is the same statement:
 *  panelNativeZoom reads that zoom back off the affine. */
function mkPanel(ident: string, kind: VacPanelKind, native: number, page = 1): VacPanel {
	const lat = 49;
	const lon = 2.5;
	const pxPerDegLatAtZ0 = 256 / 360 / Math.cos((lat * Math.PI) / 180);
	const perPt = 1 / (2 ** native * pxPerDegLatAtZ0);
	// The envelope is what the affine and the clip imply, never a stated
	// box beside them: a fixture must not be able to say a panel covers
	// ground its own mapping puts elsewhere.
	return {
		ident,
		section: 2,
		page,
		kind,
		clip: [0, 0, 100, 100],
		aff: [perPt, 0, 0, perPt, lon, lat],
		south: lat,
		west: lon,
		north: lat + 100 * perPt,
		east: lon + 100 * perPt,
	};
}

// Dataset-shaped airspace row for the context menu's ungated gather
// (airspacesOver runs the real bbox + ring containment on it).
function mkAirspace(
	key: string,
	ring: [number, number][],
	lower: VerticalLimit | null = null,
	upper: VerticalLimit | null = null,
): Airspace {
	const lats = ring.map((p) => p[0]);
	const lons = ring.map((p) => p[1]);
	return {
		key,
		id: key,
		category: 'restricted',
		source: 'fr',
		area: 1,
		ring,
		bbox: {
			minLat: Math.min(...lats),
			maxLat: Math.max(...lats),
			minLon: Math.min(...lons),
			maxLon: Math.max(...lons),
		},
		vLower: fromTriple(lower),
		vUpper: fromTriple(upper),
	} as unknown as Airspace;
}

// A ring containing the (1, 2) click point every test uses.
const RING_AROUND_CLICK: [number, number][] = [
	[0, 0],
	[0, 3],
	[2, 3],
	[2, 0],
];

/* The four area-tier candidates, as their gatherers hand them up: the row plus
 * the footprint in m² of the shape that contained the point. Sizes below are
 * written as NM² so a case reads as the map does; 1 NM² is about 3.43e6 m². */
const NM2 = 1852 * 1852;

function notamCand(index: number, areaNm2: number) {
	return { it: { notam: { id: `LFFA-R000${index}/26` }, index }, areaM2: areaNm2 * NM2 };
}
function supCand(id: string, zoneIndex: number, areaNm2: number) {
	return { zone: { sup: { id }, zoneIndex, zone: {} }, areaM2: areaNm2 * NM2 };
}
function sigCand(id: string, areaNm2: number, rings: unknown[] = [[]]) {
	return { sigmet: { id, rings }, areaM2: areaNm2 * NM2 };
}
function aspCand(key: string, category: string, areaM2: number) {
	return { airspace: { key, category }, areaM2 };
}
function aspNm2(key: string, category: string, areaNm2: number) {
	return aspCand(key, category, areaNm2 * NM2);
}

beforeEach(() => {
	// Clear call history first, then default every hit to a miss; each test
	// overrides only the layers it cares about.
	vi.clearAllMocks();
	m.airportHit.mockReturnValue(null);
	m.natureHit.mockReturnValue(null);
	m.navaidHit.mockReturnValue(null);
	m.obstacleHit.mockReturnValue(null);
	m.airspaceAreaAt.mockReturnValue(null);
	m.notamAreaAt.mockReturnValue(null);
	m.supaipAreaAt.mockReturnValue(null);
	m.zsmAreaAt.mockReturnValue(null);
	m.sigmetAreaAt.mockReturnValue(null);
	m.supaipZonesAt.mockReturnValue([]);
	m.sigmetsAt.mockReturnValue([]);
	m.airportsAt.mockReturnValue([]);
	m.navaidsAt.mockReturnValue([]);
	m.obstaclesAt.mockReturnValue([]);
	m.notamAreasAt.mockReturnValue([]);
	m.nearestAirportUngated.mockReturnValue(null);
	m.nearestNavaidUngated.mockReturnValue(null);
	m.stationNear.mockReturnValue(null);
	m.airportByIdent.mockReturnValue(null);
	m.getAirspaces.mockReturnValue(null);
	m.vacPanelsDrawnAt.mockReturnValue([]);
	m.vacPanelsAt.mockReturnValue([]);
	// No route pins by default; the pin-anchoring tests set their own waypoints.
	m.activeRoute.mockReturnValue({ waypoints: [] });
	// App-default filter state, restored for the altitude-filter test.
	filter.altitude = { enabled: false, floor: 0, ceiling: 60000 };
});

describe('featureAt', () => {
	it('returns null when nothing is under the point', () => {
		expect(featureAt(map, 1, 2)).toBeNull();
	});

	it('prefers an airport and short-circuits navaid/obstacle/airspace', () => {
		m.airportHit.mockReturnValue({ ident: 'LFPG' });
		m.navaidHit.mockReturnValue({ id: 'n1' });
		m.obstacleHit.mockReturnValue({ id: 'o1' });
		m.airspaceAreaAt.mockReturnValue(aspCand('k', 'restricted', 1e9));
		expect(featureAt(map, 1, 2)).toEqual({ kind: 'airport', id: 'LFPG' });
		expect(m.navaidHit).not.toHaveBeenCalled();
		expect(m.obstacleHit).not.toHaveBeenCalled();
		expect(m.airspaceAreaAt).not.toHaveBeenCalled();
	});

	it('resolves a METAR station dot to a station hit, above the airport layer (z 415)', () => {
		m.stationNear.mockReturnValue({
			metar: { icaoId: 'LFPO', lat: 48.7, lon: 2.4, name: 'Paris/Orly' },
		});
		m.airportHit.mockReturnValue({ ident: 'LFPG' });
		expect(featureAt(map, 1, 2)).toEqual({
			kind: 'station',
			id: 'LFPO',
			lat: 48.7,
			lon: 2.4,
			name: 'Paris/Orly',
		});
		expect(m.airportHit).not.toHaveBeenCalled();
		// featureAt no longer resolves the station to its airport.
		expect(m.airportByIdent).not.toHaveBeenCalled();
	});

	it('selects a station even when its ident is not in the airports dataset', () => {
		m.stationNear.mockReturnValue({ metar: { icaoId: 'EHSC', lat: 52, lon: 3 } });
		m.airspaceAreaAt.mockReturnValue(aspCand('k', 'restricted', 1e9));
		expect(featureAt(map, 1, 2)).toEqual({ kind: 'station', id: 'EHSC', lat: 52, lon: 3 });
		expect(m.airspaceAreaAt).not.toHaveBeenCalled();
	});

	it('prefers a nature zone over a navaid when no airport (z-395 pane)', () => {
		m.natureHit.mockReturnValue({ id: 'LF-PRN-020' });
		m.navaidHit.mockReturnValue({ id: 'n1' });
		expect(featureAt(map, 1, 2)).toEqual({ kind: 'nature', id: 'LF-PRN-020' });
		expect(m.navaidHit).not.toHaveBeenCalled();
	});

	it('falls back to a navaid when no airport, before obstacle/airspace', () => {
		m.navaidHit.mockReturnValue({ id: 'VOR:123' });
		m.obstacleHit.mockReturnValue({ id: 'o1' });
		m.airspaceAreaAt.mockReturnValue(aspCand('k', 'restricted', 1e9));
		expect(featureAt(map, 1, 2)).toEqual({ kind: 'navaid', id: 'VOR:123' });
		expect(m.obstacleHit).not.toHaveBeenCalled();
		expect(m.airspaceAreaAt).not.toHaveBeenCalled();
	});

	it('falls back to an obstacle when no airport/navaid, before airspace', () => {
		m.obstacleHit.mockReturnValue({ id: 'OBS-1' });
		m.airspaceAreaAt.mockReturnValue(aspCand('k', 'restricted', 1e9));
		expect(featureAt(map, 1, 2)).toEqual({ kind: 'obstacle', id: 'OBS-1' });
		expect(m.airspaceAreaAt).not.toHaveBeenCalled();
	});

	it('falls back to an airspace, carrying its category', () => {
		m.airspaceAreaAt.mockReturnValue(aspCand('LF-R-1|R1', 'fir', 1e10));
		expect(featureAt(map, 1, 2)).toEqual({
			kind: 'airspace',
			key: 'LF-R-1|R1',
			category: 'fir',
		});
	});
});

describe('featureAt: the area tier', () => {
	it('selects a raptor zone inside the restricted area it lies in', () => {
		m.zsmAreaAt.mockReturnValue({ zone: { id: 'zsm:5991' }, areaM2: 2 * 2 * NM2 });
		m.airspaceAreaAt.mockReturnValue(aspNm2('LFR45S2|45 S2', 'restricted', 10 * 8));
		expect(featureAt(map, 1, 2)).toEqual({ kind: 'zsm', id: 'zsm:5991' });
	});

	it('selects the smallest drawn shape, whatever kind drew it', () => {
		// The case this tier exists for: a NOTAM area covering a small SUP AIP
		// zone used to make it unreachable, the NOTAM's own path taking every
		// click inside it. Pane order would still say NOTAM; size says ZRT.
		m.notamAreaAt.mockReturnValue(notamCand(1, 40 * 25));
		m.supaipAreaAt.mockReturnValue(supCand('metropole-2026-018', 0, 7 * 7));
		m.airspaceAreaAt.mockReturnValue(aspNm2('LFPG9|TMA PARIS 9', 'controlled', 15 * 12));
		expect(featureAt(map, 1, 2)).toEqual({
			kind: 'supaip',
			id: 'metropole-2026-018',
			zone: 0,
		});
	});

	it('keeps a small NOTAM circle over a big airspace', () => {
		m.notamAreaAt.mockReturnValue(notamCand(2, 3 * 3));
		m.airspaceAreaAt.mockReturnValue(aspNm2('LFFF|FIR PARIS', 'fir', 300 * 300));
		expect(featureAt(map, 1, 2)).toEqual({ kind: 'notam', index: 2 });
	});

	it('ranks a SIGMET by size like everything else', () => {
		m.sigmetAreaAt.mockReturnValue(sigCand('SIG-1', 20 * 20));
		m.supaipAreaAt.mockReturnValue(supCand('sup', 0, 60 * 60));
		expect(featureAt(map, 1, 2)).toEqual({ kind: 'sigmet', id: 'SIG-1', firWide: false });
	});

	it('marks a SIGMET drawn as its FIR, which the hover cursor passes over', () => {
		m.sigmetAreaAt.mockReturnValue(sigCand('SIG-2', 300 * 300, []));
		const hit = featureAt(map, 1, 2);
		expect(hit).toEqual({ kind: 'sigmet', id: 'SIG-2', firWide: true });
		expect(hoverPoints(hit)).toBe(false);
		expect(hoverPoints({ kind: 'sigmet', id: 'SIG-1', firWide: false })).toBe(true);
		expect(hoverPoints({ kind: 'airspace', key: 'LFFF|FIR PARIS', category: 'fir' })).toBe(false);
		expect(hoverPoints({ kind: 'airport', id: 'LFPN' })).toBe(true);
		expect(hoverPoints(null)).toBe(false);
	});

	it('lets an aimed target beat every area, without asking them', () => {
		m.airportHit.mockReturnValue({ ident: 'LFPZ' });
		m.notamAreaAt.mockReturnValue(notamCand(3, 0.5));
		expect(featureAt(map, 1, 2)).toEqual({ kind: 'airport', id: 'LFPZ' });
		expect(m.notamAreaAt).not.toHaveBeenCalled();
		expect(m.supaipAreaAt).not.toHaveBeenCalled();
	});

	it('falls back to pane order when two shapes measure the same', () => {
		// An activation NOTAM routinely republishes the ring of the zone it
		// activates; within a tenth of a percent the two are one shape on
		// screen, and the one drawn on top answers, as the ladder always did.
		m.notamAreaAt.mockReturnValue(notamCand(4, 100));
		m.supaipAreaAt.mockReturnValue(supCand('sup', 1, 100.05));
		expect(featureAt(map, 1, 2)).toEqual({ kind: 'notam', index: 4 });
	});

	it('gives a hair of difference to the smaller one', () => {
		m.notamAreaAt.mockReturnValue(notamCand(5, 100));
		m.supaipAreaAt.mockReturnValue(supCand('sup', 2, 90));
		expect(featureAt(map, 1, 2)).toEqual({ kind: 'supaip', id: 'sup', zone: 2 });
	});

	it('ranks a measureless shape last, and still selects it alone', () => {
		m.supaipAreaAt.mockReturnValue({
			zone: { sup: { id: 'degenerate' }, zoneIndex: 0, zone: {} },
			areaM2: Number.NaN,
		});
		expect(featureAt(map, 1, 2)).toEqual({
			kind: 'supaip',
			id: 'degenerate',
			zone: 0,
		});
		m.airspaceAreaAt.mockReturnValue(aspNm2('LFFF|FIR PARIS', 'fir', 300 * 300));
		expect(featureAt(map, 1, 2)).toEqual({
			kind: 'airspace',
			key: 'LFFF|FIR PARIS',
			category: 'fir',
		});
	});
});

describe('contextFeaturesAt', () => {
	it('gathers all feature lists without reordering them', () => {
		const notams = [{ notam: { id: 'A1/26' }, index: 0 }];
		const airports = [{ ident: 'LFPG' }];
		const navaids = [{ id: 'VOR:123' }];
		const airspace = mkAirspace('k', RING_AROUND_CLICK);
		const obstacles = [{ id: 'o1' }];
		m.notamAreasAt.mockReturnValue(notams);
		m.airportsAt.mockReturnValue(airports);
		m.navaidsAt.mockReturnValue(navaids);
		m.getAirspaces.mockReturnValue([airspace]);
		m.obstaclesAt.mockReturnValue(obstacles);
		// supaips and sigmets default to a miss in beforeEach, as does the VAC
		// gather above: this test is about the shape of the gather and the
		// order it keeps, not about those two lists.
		expect(contextFeaturesAt(map, 1, 2)).toEqual({
			notams,
			stations: [],
			radar: null,
			airports,
			navaids,
			airspaces: [airspace],
			obstacles,
			supaips: [],
			zsm: [],
			sigmets: [],
			charts: [],
			waypoints: [],
			leg: null,
		});
	});

	it('lists one row per aerodrome, however many sheets it files there', () => {
		// A large field files a plate in each Atlas product, so Paris CDG
		// has four panels over the same ground: AD-2 approach and landing,
		// AD-3 approach and landing. A row pins an IDENT, so four rows all
		// reading LFPG did the same thing four times.
		const at = { lat: 49.0, lon: 2.55 };
		m.vacPanelsAt.mockReturnValue([
			mkPanel('LFPG', 'ATT', 13, 2),
			mkPanel('LFPG', 'ATT', 13, 2),
			mkPanel('LFPG', 'APP', 13),
			mkPanel('LFPG', 'APP', 13),
			mkPanel('LFPB', 'APP', 13),
		] as never);
		expect(contextFeaturesAt(map, at.lat, at.lon).charts).toEqual([
			{ ident: 'LFPG', kinds: ['ATT', 'APP'] },
			{ ident: 'LFPB', kinds: ['APP'] },
		]);
	});

	it('offers a chart row only inside the sheet\u2019s own zoom window', () => {
		// A row brings a chart to the front, so it is worth offering while
		// that chart would be worth looking at. Under the floor the layer
		// draws no sheet at all and the pin the row set is dropped by the
		// next pass; past the ceiling the row promises a blow-up of a sheet
		// engraved for a far coarser zoom, under a heading naming a field
		// that may be nowhere near the view.
		//
		// vacPanelsAt hands them over most detailed first, which is the
		// order the rows keep.
		const ground = 15;
		const approach = 11;
		m.vacPanelsAt.mockReturnValue([
			mkPanel('LFPL', 'GMC', ground),
			mkPanel('LFPG', 'APP', approach),
		] as never);
		// Past the approach sheet's ceiling, inside the ground chart's floor.
		expect(
			contextFeaturesAt(mapAtZoom(approach + PANEL_ZOOM_CEILING + 0.5), 49, 2.55).charts,
		).toEqual([{ ident: 'LFPL', kinds: ['GMC'] }]);
		// Under the ground chart's floor, inside the approach sheet's window.
		expect(
			contextFeaturesAt(mapAtZoom(ground - PANEL_ZOOM_SLACK - 0.5), 49, 2.55).charts,
		).toEqual([{ ident: 'LFPG', kinds: ['APP'] }]);
		// Under both floors.
		expect(
			contextFeaturesAt(mapAtZoom(approach - PANEL_ZOOM_SLACK - 0.5), 49, 2.55).charts,
		).toEqual([]);
	});

	it('lists a sheet that is painted here whatever its window says', () => {
		// The field leading the view draws its best sheet however far past
		// its size the zoom has gone, something beating nothing where no
		// other chart answers. A chart on screen with no row of its own is
		// the same confusion the window rule exists to stop, the other way
		// about.
		const blownUp = mkPanel('LFPG', 'APP', 11);
		const past = 11 + PANEL_ZOOM_CEILING + 2;
		m.vacPanelsAt.mockReturnValue([blownUp] as never);
		expect(contextFeaturesAt(mapAtZoom(past), 49, 2.55).charts).toEqual([]);
		m.vacPanelsDrawnAt.mockReturnValue([blownUp] as never);
		expect(contextFeaturesAt(mapAtZoom(past), 49, 2.55).charts).toEqual([
			{ ident: 'LFPG', kinds: ['APP'] },
		]);
	});

	it('lists airspaces from the dataset, ignoring the display-only layer toggles', () => {
		const inside = mkAirspace('in', RING_AROUND_CLICK);
		const away = mkAirspace('out', [
			[10, 10],
			[10, 11],
			[11, 11],
			[11, 10],
		]);
		m.getAirspaces.mockReturnValue([inside, away]);
		// Every category off (the app default) and the row's own publisher
		// off: those toggles decide what the map draws, never what the
		// context menu lists.
		const prev = layers.publisher.fr;
		layers.publisher.fr = false;
		try {
			expect(contextFeaturesAt(map, 1, 2).airspaces).toEqual([inside]);
		} finally {
			layers.publisher.fr = prev;
		}
	});

	it('subsets the context-menu airspaces by the altitude filter (a data filter)', () => {
		const low = mkAirspace('low', RING_AROUND_CLICK, ['', '0', ''], ['', '50', 'FL']);
		const high = mkAirspace('high', RING_AROUND_CLICK, ['', '150', 'FL'], ['', '250', 'FL']);
		m.getAirspaces.mockReturnValue([low, high]);
		filter.altitude = { enabled: true, floor: 10000, ceiling: 20000 };
		expect(contextFeaturesAt(map, 1, 2).airspaces.map((a) => a.key)).toEqual(['high']);
	});

	it('surfaces a METAR station as its own row and folds it into airports', () => {
		const station = {
			metar: { icaoId: 'LFPO', lat: 48.7, lon: 2.4, name: 'Paris/Orly' },
			cat: 'VFR',
		};
		const airport = { ident: 'LFPO', name: 'Paris Orly' };
		m.stationNear.mockReturnValue(station);
		m.airportByIdent.mockReturnValue(airport);
		const res = contextFeaturesAt(map, 1, 2);
		expect(res.stations).toEqual([station]);
		expect(res.airports).toEqual([airport]);
	});

	it('surfaces the airport a route waypoint pin is anchored to, even when zoom-gated out', () => {
		// airportsAt misses it (gated out at this zoom); the pin makes it reachable.
		m.airportsAt.mockReturnValue([]);
		m.activeRoute.mockReturnValue({
			waypoints: [{ kind: 'airport', refId: 'LFAB', lat: 1, lon: 2 }],
		});
		const airport = { ident: 'LFAB', name: 'Anchor Field', type: 'small_airport' };
		m.nearestAirportUngated.mockReturnValue({ airport, distM: 0 });
		expect(contextFeaturesAt(pixelMap, 1, 2).airports).toEqual([airport]);
		expect(m.nearestAirportUngated).toHaveBeenCalledWith(1, 2, 250);
	});

	it('ignores a pin whose disc is outside the click pixel radius', () => {
		m.activeRoute.mockReturnValue({
			waypoints: [{ kind: 'airport', refId: 'LFAB', lat: 1, lon: 2 }],
		});
		m.nearestAirportUngated.mockReturnValue({ airport: { ident: 'LFAB' }, distM: 0 });
		// Click 28 px away in x from the pin at (1, 2): beyond the 14 px disc.
		expect(contextFeaturesAt(pixelMap, 1, 30).airports).toEqual([]);
		expect(m.nearestAirportUngated).not.toHaveBeenCalled();
	});

	it('does not substitute a neighbour when the nearest airport mismatches the pin refId', () => {
		m.activeRoute.mockReturnValue({
			waypoints: [{ kind: 'airport', refId: 'LFAB', lat: 1, lon: 2 }],
		});
		m.nearestAirportUngated.mockReturnValue({ airport: { ident: 'LFZZ' }, distM: 0 });
		expect(contextFeaturesAt(pixelMap, 1, 2).airports).toEqual([]);
	});

	it('de-dupes a pin-anchored airport against airportsAt, keeping the pin copy first', () => {
		const anchored = { ident: 'LFAB', name: 'Anchored' };
		const gatedSame = { ident: 'LFAB', name: 'Gated' };
		const gatedOther = { ident: 'LFCD', name: 'Other' };
		m.airportsAt.mockReturnValue([gatedSame, gatedOther]);
		m.activeRoute.mockReturnValue({
			waypoints: [{ kind: 'airport', refId: 'LFAB', lat: 1, lon: 2 }],
		});
		m.nearestAirportUngated.mockReturnValue({ airport: anchored, distM: 0 });
		expect(contextFeaturesAt(pixelMap, 1, 2).airports).toEqual([anchored, gatedOther]);
	});

	it('surfaces the navaid a route waypoint pin is anchored to', () => {
		m.navaidsAt.mockReturnValue([]);
		m.activeRoute.mockReturnValue({
			waypoints: [{ kind: 'navaid', refId: 'VOR:1', lat: 1, lon: 2 }],
		});
		const navaid = { id: 'VOR:1', ident: 'ABC' };
		m.nearestNavaidUngated.mockReturnValue({ navaid, distM: 0 });
		expect(contextFeaturesAt(pixelMap, 1, 2).navaids).toEqual([navaid]);
		expect(m.nearestNavaidUngated).toHaveBeenCalledWith(1, 2, 250);
	});

	it('returns an active-route waypoint whose pin is under the click', () => {
		const wp = { id: 'wp-1', kind: 'free', lat: 1, lon: 2 };
		m.activeRoute.mockReturnValue({ waypoints: [wp] });
		expect(contextFeaturesAt(pixelMap, 1, 2).waypoints).toEqual([wp]);
	});

	it('omits a waypoint whose pin is outside the click pixel radius', () => {
		m.activeRoute.mockReturnValue({
			waypoints: [{ id: 'wp-1', kind: 'free', lat: 1, lon: 2 }],
		});
		// Click 28 px away in x from the pin at (1, 2): beyond the 14 px disc.
		expect(contextFeaturesAt(pixelMap, 1, 30).waypoints).toEqual([]);
	});

	it('orders hit waypoints nearest first', () => {
		const near = { id: 'near', kind: 'free', lat: 1, lon: 3 };
		const far = { id: 'far', kind: 'free', lat: 1, lon: 10 };
		// Click at lon 4: near is 1 px away, far 6 px (both within the 14 px disc).
		m.activeRoute.mockReturnValue({ waypoints: [far, near] });
		expect(contextFeaturesAt(pixelMap, 1, 4).waypoints).toEqual([near, far]);
	});

	it('returns the active-route leg index under the click', () => {
		// Two far-apart waypoints; click near the leg middle, > 14 px from either pin.
		m.activeRoute.mockReturnValue({
			waypoints: [
				{ id: 'a', kind: 'free', lat: 0, lon: 0 },
				{ id: 'b', kind: 'free', lat: 0, lon: 40 },
			],
		});
		expect(contextFeaturesAt(pixelMap, 2, 20).leg).toBe(0);
	});

	it('returns no leg when the click is far from every leg', () => {
		m.activeRoute.mockReturnValue({
			waypoints: [
				{ id: 'a', kind: 'free', lat: 0, lon: 0 },
				{ id: 'b', kind: 'free', lat: 0, lon: 40 },
			],
		});
		expect(contextFeaturesAt(pixelMap, 30, 20).leg).toBeNull();
	});

	it('prefers a waypoint pin over a leg', () => {
		m.activeRoute.mockReturnValue({
			waypoints: [
				{ id: 'a', kind: 'free', lat: 0, lon: 0 },
				{ id: 'b', kind: 'free', lat: 0, lon: 40 },
			],
		});
		// Click on pin 'a': the leg is suppressed so the pin's actions win.
		const res = contextFeaturesAt(pixelMap, 0, 0);
		expect(res.leg).toBeNull();
		expect(res.waypoints.length).toBeGreaterThan(0);
	});

	it('picks the nearest leg of several', () => {
		m.activeRoute.mockReturnValue({
			waypoints: [
				{ id: 'a', kind: 'free', lat: 0, lon: 0 },
				{ id: 'b', kind: 'free', lat: 0, lon: 100 },
				{ id: 'c', kind: 'free', lat: 60, lon: 100 },
			],
		});
		// Click hugs the second leg (x=100, y 0..60) near y=30, far from leg 0.
		expect(contextFeaturesAt(pixelMap, 30, 97).leg).toBe(1);
	});
});
