import { describe, it, expect } from 'vitest';
import { extractObstacleHeights, notamObstacleHeights } from '$lib/notam/obstacleHeights';
import type { Notam } from '$lib/notam/types';

// The forms of the world briefing of 2026-11-22 that one language read and
// the other missed. The cases of earlier corpora are in notamProfile.spec.
describe('extractObstacleHeights, November forms', () => {
	it('reads "HAUTEUR AU SOMMET" as a height, as "HAUTEUR DU SOMMET" is', () => {
		// P2594/26
		expect(extractObstacleHeights('HAUTEUR  AU SOMMET :30M')).toEqual({ topFt: null, hgtFt: 98 });
	});

	it('reads the French top in the middle of a line', () => {
		// P4074/26 and P4085/26, where the English says "ELEV".
		expect(extractObstacleHeights('PSN2: 453851N 0055257E, ALTITUDE: 822FT').topFt).toBe(822);
		expect(extractObstacleHeights('- ARBRES ALTITUDE 4746FT PSN').topFt).toBe(4746);
	});

	it('leaves a height above the slope of a take-off surface unread', () => {
		// P4299/26, whose French "HAUTEUR ESTIMEE A 20M DESSUS DU PLAN" reads
		// as nothing too.
		expect(extractObstacleHeights('ESTIMATED HGT : 20M ABOVE SLOPE.').hgtFt).toBeNull();
	});
});

// A keyed figure followed by AMSL or MSL is the obstacle's top, its height
// above ground the AGL figure beside it when one is stated: 241 of the
// 2026-09-21 corpus's British obstacle NOTAMs write it so, and the world
// briefing of 2026-11-22 shows it in Iceland, Japan and Singapore too.
describe('extractObstacleHeights, a keyed figure above mean sea level', () => {
	it('reads "HGT n FT AMSL (n FT AGL)" as the top and the height', () => {
		// N0729/26
		expect(
			extractObstacleHeights('LIT CRANE AT PSN 504339N 0033120W HGT 326FT AMSL (126FT AGL)'),
		).toEqual({ topFt: 326, hgtFt: 126 });
	});

	it('reads "MAX HGT n FT AMSL, n FT AGL" the same way', () => {
		// C4573/26
		expect(extractObstacleHeights('TOWER CRANE OPR MAX HGT 267FT AMSL, 171FT AGL')).toEqual({
			topFt: 267,
			hgtFt: 171,
		});
	});

	it('reads "HEIGHT n FT MSL" as a top alone', () => {
		// A1178/26 (BIRK)
		expect(extractObstacleHeights('CONSTRUCTION CRANE ERECTED HEIGHT 140 FT MSL.')).toEqual({
			topFt: 140,
			hgtFt: null,
		});
	});

	it('still reads a keyed height stated AGL', () => {
		expect(extractObstacleHeights('CRANE HGT 299FT AGL / 303FT AMSL').hgtFt).toBe(299);
	});
});

describe('notamObstacleHeights', () => {
	it('reads a NOTAM once, as extractObstacleHeights reads its text', () => {
		const n = { fullContent: 'E) LIT CRANE HGT 326FT AMSL (126FT AGL).' } as Notam;
		const first = notamObstacleHeights(n);
		expect(first).toEqual(extractObstacleHeights(n.fullContent));
		expect(notamObstacleHeights(n)).toBe(first);
	});
});
