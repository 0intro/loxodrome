/* Germany's public holidays as AIP Germany GEN 2.1-3 marks them for the
 * whole country: New Year's Day, Good Friday, Easter Sunday and Monday,
 * Labour Day, Ascension Day, Whit Sunday and Monday, the Day of German
 * Unity, Christmas Day and Boxing Day. A German zone whose remark takes the
 * holidays off (data/deActivity.ts) takes these off. The holidays GEN 2.1-3
 * lists for some Länder only stay held, the side that keeps a zone drawn. */

import { easterSunday } from './frHolidays';

const DAY_MS = 86_400_000;

const byYear = new Map<number, Set<string>>();

/** Germany's nationwide public holidays of `year`, as ISO dates. */
export function germanHolidays(year: number): Set<string> {
	let days = byYear.get(year);
	if (days) {
		return days;
	}
	const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
	const [em, ed] = easterSunday(year);
	const easter = Date.UTC(year, em - 1, ed);
	days = new Set([
		`${year}-01-01`,
		iso(easter - 2 * DAY_MS),
		iso(easter),
		iso(easter + DAY_MS),
		`${year}-05-01`,
		iso(easter + 39 * DAY_MS),
		iso(easter + 49 * DAY_MS),
		iso(easter + 50 * DAY_MS),
		`${year}-10-03`,
		`${year}-12-25`,
		`${year}-12-26`,
	]);
	byYear.set(year, days);
	return days;
}

/** Is the ISO date a nationwide German public holiday? */
export function isGermanHoliday(date: string): boolean {
	return germanHolidays(Number(date.slice(0, 4))).has(date);
}
