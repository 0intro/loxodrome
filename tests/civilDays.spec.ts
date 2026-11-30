/* The civil days a zone's days are counted in beside UTC's
 * (data/civilDays.ts), against the platform's tzdata. */

import { describe, expect, it } from 'vitest';
import { dayCloseMs, dayOpenMs, PARIS_DAYS } from '$lib/data/civilDays';
import { supDays } from '$lib/data/supaip';

const DAY = 86_400_000;
const H = 3_600_000;

const formats = new Map<string, Intl.DateTimeFormat>();

/** The offset of `tz` from UTC at `ms`, by tzdata. */
function offsetMs(tz: string, ms: number): number {
	let f = formats.get(tz);
	if (!f) {
		f = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' });
		formats.set(tz, f);
	}
	const name = f.formatToParts(ms).find((p) => p.type === 'timeZoneName')?.value ?? '';
	const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
	return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) * 60_000 : 0;
}

/** The local midnight opening the date whose UTC midnight is `day`. */
function localMidnight(tz: string, day: number): number {
	return day - offsetMs(tz, day - offsetMs(tz, day));
}

describe('metropolitan France', () => {
	it('opens each day of 2026 at its local midnight, the summer switches among them', () => {
		for (let d = Date.UTC(2026, 0, 1); d < Date.UTC(2027, 0, 1); d += DAY) {
			expect([new Date(d).toISOString(), dayOpenMs(d, PARIS_DAYS)]).toEqual([new Date(d).toISOString(), localMidnight('Europe/Paris', d)]);
			expect(dayCloseMs(d, PARIS_DAYS)).toBe(d);
		}
		// Sunday 29 March opens in winter time, Monday 30 March in summer
		// time, Sunday 25 October in summer time, Monday 26 October in winter.
		expect(dayOpenMs(Date.UTC(2026, 2, 29), PARIS_DAYS)).toBe(Date.UTC(2026, 2, 28, 23));
		expect(dayOpenMs(Date.UTC(2026, 2, 30), PARIS_DAYS)).toBe(Date.UTC(2026, 2, 29, 22));
		expect(dayOpenMs(Date.UTC(2026, 9, 25), PARIS_DAYS)).toBe(Date.UTC(2026, 9, 24, 22));
		expect(dayOpenMs(Date.UTC(2026, 9, 26), PARIS_DAYS)).toBe(Date.UTC(2026, 9, 25, 23));
	});

	it('reads UTC days alone with no civil days', () => {
		expect([dayOpenMs(Date.UTC(2026, 5, 1), undefined), dayCloseMs(Date.UTC(2026, 5, 1), undefined)]).toEqual([
			Date.UTC(2026, 5, 1),
			Date.UTC(2026, 5, 1),
		]);
	});
});

describe("a supplement's region", () => {
	// Each region's territories, by tzdata name.
	const regions: [string, string[]][] = [
		['metropole', ['Europe/Paris']],
		['be', ['Europe/Brussels']],
		['es', ['Europe/Madrid', 'Atlantic/Canary']],
		['car-sam-nam', ['America/Martinique', 'America/Guadeloupe', 'America/Cayenne', 'America/Miquelon']],
		['pac-p', ['Pacific/Tahiti', 'Pacific/Marquesas', 'Pacific/Gambier']],
		['pac-n', ['Pacific/Noumea', 'Pacific/Wallis']],
		['run', ['Indian/Reunion', 'Indian/Mayotte']],
	];

	it.each(regions)('%s opens no later and closes no earlier than any of its territories', (region, zones) => {
		const days = supDays({ region });
		expect(days).toBeDefined();
		for (const tz of zones) {
			for (let d = Date.UTC(2026, 0, 1); d < Date.UTC(2027, 0, 1); d += 7 * DAY) {
				const local = localMidnight(tz, d);
				expect([tz, dayOpenMs(d, days) <= Math.min(d, local)]).toEqual([tz, true]);
				expect([tz, dayCloseMs(d, days) >= Math.max(d, local)]).toEqual([tz, true]);
			}
		}
	});

	it('holds a Guyane validity to the local evening of its last day', () => {
		const days = supDays({ region: 'car-sam-nam' });
		// 14 June 2027 ends at 04:00Z on the 15th, the Antilles' midnight,
		// an hour past Guyane's.
		expect(dayCloseMs(Date.UTC(2027, 5, 15), days)).toBe(Date.UTC(2027, 5, 15) + 4 * H);
		expect(dayOpenMs(Date.UTC(2027, 5, 15), days)).toBe(Date.UTC(2027, 5, 15));
	});

	it('reads a region it does not know in UTC days', () => {
		expect(supDays({ region: 'FRANCE' })).toBeUndefined();
	});
});
