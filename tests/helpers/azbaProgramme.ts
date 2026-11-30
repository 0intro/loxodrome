/* Z0634/26, the AZBA programme of Thursday 26 November 2026 for the R45
 * section, as the France-wide zone answer of 12:06Z rowed it (autorouter's
 * shape, state/zoneNotams.svelte.ts applyZoneAnswer): LF-R 45 A active
 * 0900-1100 and 1635-2359, LF-R 45 S2 0830-1100 and 1635-0059, the other
 * zones of the NOTAM cut. */

const s = (iso: string): number => Date.parse(iso) / 1000;

export const Z0634_ROW = {
	series: 'Z',
	number: 634,
	year: 26,
	code23: 'RR',
	code45: 'CA',
	itema: ['LFEE', 'LFFF', 'LFMM'],
	iteme: 'ZONES AIRFORCE RTBA ACT\nZONE R45A BOURGOGNE\n0900-1100:ACTIVE\n1635-2359:ACTIVE\nZONE R45S2 LANGRES\n0830-1100:ACTIVE\n1635-0059:ACTIVE',
	startvalidity: s('2026-11-26T08:30:00Z'),
	endvalidity: s('2026-11-27T00:59:00Z'),
	fir: 'LFXX',
	traffic: 'IV',
	purpose: 'BO',
	scope: 'W',
	lower: 0,
	upper: 85,
	lat: 47.35,
	lon: 5.08,
	radius: 62,
};

/** Z0303/26, the summer programme of Tuesday 9 June 2026 (tests/rtba.spec.ts
 *  holds its text): LF-R 45 NS active to 23:59Z, the AIP's "WED: 0000-0059
 *  (SUM : - 1HR)" slot moved to Tuesday 23:00Z. */
export const Z0303_ROW = {
	series: 'Z',
	number: 303,
	year: 26,
	code23: 'RR',
	code45: 'CA',
	itema: ['LFEE', 'LFFF'],
	iteme: 'ZONES AIRFORCE RTBA ACT\nZONE R45A BOURGOGNE\n0800-1000:ACTIVE\n2013-2259:ACTIVE\nZONE R45NS DAMBLAIN\n0730-1000:ACTIVE\n2013-2359:ACTIVE',
	startvalidity: s('2026-06-09T07:30:00Z'),
	endvalidity: s('2026-06-09T23:59:00Z'),
	fir: 'LFXX',
	traffic: 'IV',
	purpose: 'BO',
	scope: 'W',
	lower: 0,
	upper: 65,
	lat: 47.58,
	lon: 4.82,
	radius: 57,
};

/** Z0635/26, the programme of Friday 27 November 2026 for the R45 N
 *  section, as the answer of 21:10Z on the Thursday rowed it: LF-R 45 N2 to
 *  N5.2 active 0830-1100. */
export const Z0635_ROW = {
	series: 'Z',
	number: 635,
	year: 26,
	code23: 'RR',
	code45: 'CA',
	itema: ['LFEE', 'LFFF'],
	iteme:
		'ZONES AIRFORCE RTBA ACT\nZONE R45N2 ARDENNES\n0830-1100:ACTIVE\nZONE R45N3 LUXEMBOURG\n0830-1100:ACTIVE\nZONE R45N4 MOSELLE\n0830-1100:ACTIVE\nZONE R45N5.1 MEUSE NORD\n0830-1100:ACTIVE\nZONE R45N5.2 MEUSE SUD\n0830-1100:ACTIVE',
	startvalidity: s('2026-11-27T08:30:00Z'),
	endvalidity: s('2026-11-27T11:00:00Z'),
	fir: 'LFXX',
	traffic: 'IV',
	purpose: 'BO',
	scope: 'W',
	lower: 0,
	upper: 45,
	lat: 48.98,
	lon: 5.53,
	radius: 50,
};

/** R2724/26, LF-R 174 activated Monday to Friday, an answer's row that holds
 *  no programme. */
export const R2724_ROW = {
	series: 'R',
	number: 2724,
	year: 26,
	code23: 'RT',
	code45: 'CA',
	itema: 'LFEE',
	itemd: 'MON-FRI H24',
	iteme: "RESTRICTED AREA LF-R 174 'MEYENHEIM' ACTIVE",
	startvalidity: s('2026-09-28T00:00:00Z'),
	endvalidity: s('2026-11-27T23:59:00Z'),
	fir: 'LFEE',
	traffic: 'IV',
	purpose: 'BO',
	scope: 'W',
	lower: 0,
	upper: 17,
	lat: 47.92,
	lon: 7.4,
	radius: 2,
};
