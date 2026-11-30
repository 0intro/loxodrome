/* The civil days a zone's days are counted in, beside UTC's. A publication
 * prints its clock hours in UTC (AIP France GEN 2.1.2), while its dates and
 * weekdays name days a pilot reads in the local calendar: "MON-FRI except
 * HOL" may start at Monday's local midnight or at UTC's. A run of whole days
 * opens at the earlier of the two midnights and closes at the later, so a
 * day held, or a holiday taken off, in either calendar keeps every hour the
 * zone may be active in, an hour or two more at each end. A clock window
 * keeps the day its text gives it. Pure. */

import { isSummerUtc } from '$lib/route/airspaceHours';

const HOUR_MS = 3_600_000;

/** A civil calendar beside UTC's: how many hours before a UTC midnight its
 *  own comes (`eastH`, a time zone east of Greenwich), how many after
 *  (`westH`, one west of it), `summer` adding the European summer hour to
 *  the east. A region's widest offset each way stands for all its time
 *  zones. */
export interface CivilDays {
	eastH: number;
	westH: number;
	summer?: boolean | undefined;
}

/** Metropolitan France's: CET, CEST in summer. Belgium and peninsular Spain
 *  keep the same, the Canary Islands an hour less. */
export const PARIS_DAYS: CivilDays = { eastH: 1, westH: 0, summer: true };

/** The earlier of the two midnights opening the day whose UTC midnight is
 *  `dayMs`. */
export function dayOpenMs(dayMs: number, civil: CivilDays | undefined): number {
	if (!civil) {
		return dayMs;
	}
	// The local midnight is summer's where summer time holds at it.
	const summer = civil.summer && isSummerUtc(dayMs - (civil.eastH + 1) * HOUR_MS) ? 1 : 0;
	return dayMs - (civil.eastH + summer) * HOUR_MS;
}

/** The later of the two midnights closing a day at the UTC midnight
 *  `dayMs`. */
export function dayCloseMs(dayMs: number, civil: CivilDays | undefined): number {
	return civil ? dayMs + civil.westH * HOUR_MS : dayMs;
}
