/* The running download's rate and the time left (offline/transferRate.ts),
 * its format beside the sizes (formatRate), and the words for the time in
 * both languages. A figure is shown only once a stream has been seen long
 * enough, and taken back once it stalls: a time left read off a stopped
 * stream would be a promise. */
import { afterEach, describe, expect, it } from 'vitest';

import { formatRate } from '$lib/offline/packStore';
import { addSample, RATE_MIN_MS, RATE_STALE_MS, RATE_WINDOW_MS, rateOf, secondsLeft, type RateSample } from '$lib/offline/transferRate';
import { i18n, t } from '$lib/state/i18n.svelte';

afterEach(() => {
	i18n.locale = 'en';
});

/** Samples every second at `bps`, from t = 0 to `seconds`. */
function steady(bps: number, seconds: number): RateSample[] {
	let out: RateSample[] = [];
	for (let s = 0; s <= seconds; s++) {
		out = addSample(out, s * 1000, s * bps);
	}
	return out;
}

describe('the samples', () => {
	it('keep the window and no more', () => {
		const s = steady(1_000_000, 20);
		expect(s[0].t).toBe(20_000 - RATE_WINDOW_MS);
		expect(s.at(-1)?.t).toBe(20_000);
	});

	it('start over when the bytes go back, a restart from zero', () => {
		const s = addSample(steady(1_000_000, 5), 6000, 100);
		expect(s).toEqual([{ t: 6000, bytes: 100 }]);
	});
});

describe('the rate', () => {
	it('is none before RATE_MIN_MS of a stream', () => {
		expect(rateOf(steady(1_000_000, 2), 2000)).toBeNull();
		expect(rateOf(steady(1_000_000, RATE_MIN_MS / 1000), RATE_MIN_MS)).toBe(1_000_000);
	});

	it('reads the bytes over the window', () => {
		expect(rateOf(steady(6_700_000, 20), 20_000)).toBeCloseTo(6_700_000, 0);
	});

	it('is none once no byte came for RATE_STALE_MS, and none with no movement at all', () => {
		const s = steady(1_000_000, 10);
		expect(rateOf(s, 10_000 + RATE_STALE_MS)).toBe(1_000_000);
		expect(rateOf(s, 10_000 + RATE_STALE_MS + 1)).toBeNull();
		let flat: RateSample[] = [];
		for (let i = 0; i <= 5; i++) {
			flat = addSample(flat, i * 1000, 500);
		}
		expect(rateOf(flat, 5000)).toBeNull();
	});

	it('dates a stall from when the bytes last moved, not from the last report', () => {
		let s = steady(1_000_000, 6);
		for (let i = 7; i <= 12; i++) {
			s = addSample(s, i * 1000, 6_000_000);
		}
		// The bytes last moved at 6 s, so the figure is gone past 16 s.
		expect(rateOf(s, 16_000)).not.toBeNull();
		expect(rateOf(s, 16_001)).toBeNull();
	});

	it('gives the seconds left, none without a rate', () => {
		expect(secondsLeft(1_000_000_000, 10_000_000)).toBe(100);
		expect(secondsLeft(1_000_000_000, null)).toBeNull();
		expect(secondsLeft(1_000_000_000, 0)).toBeNull();
	});
});

describe('the words', () => {
	it('format the rate as the sizes are', () => {
		expect(formatRate(640_000)).toBe('640 kB/s');
		expect(formatRate(400)).toBe('1 kB/s');
		expect(formatRate(6_700_000)).toBe('6.7 MB/s');
		expect(formatRate(14_200_000)).toBe('14 MB/s');
	});

	it('say the time left in whole minutes, in both languages', () => {
		expect(t.offline.timeLeft(40)).toBe('less than a minute');
		expect(t.offline.timeLeft(169)).toBe('about 3 min');
		expect(t.offline.timeLeft(3600)).toBe('about 1 h');
		expect(t.offline.timeLeft(4800)).toBe('about 1 h 20 min');
		i18n.locale = 'fr';
		expect(t.offline.timeLeft(40)).toBe('moins d’une minute');
		expect(t.offline.timeLeft(169)).toBe('environ 3 min');
		expect(t.offline.timeLeft(4800)).toBe('environ 1 h 20 min');
	});
});
