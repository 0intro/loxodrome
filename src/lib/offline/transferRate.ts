/* The running download's rate and the time the queue has left
 * (docs/offline-maps.md, "The download queue"): bytes over the last
 * seconds, read from the job's progress. Pure and locale-free: the samples
 * and the clock come in, a number or null goes out. */

/** The span the rate is read over: long enough to smooth a stream's bursts,
 *  short enough to follow a link that changes. */
export const RATE_WINDOW_MS = 8_000;

/** No figure before this much of a stream has been seen: a first burst says
 *  nothing about the link. */
export const RATE_MIN_MS = 3_000;

/** No figure once no byte has come for this long: a stalled stream has no
 *  rate, and a time left computed from the last one would be a promise. */
export const RATE_STALE_MS = 10_000;

export interface RateSample {
	/** Milliseconds on the caller's clock. */
	t: number;
	/** Bytes the job holds at `t`. */
	bytes: number;
}

/** `samples` with one more, those older than the window dropped. Bytes going
 *  back (a restart from zero on a new edition) start the samples over. */
export function addSample(samples: readonly RateSample[], t: number, bytes: number): RateSample[] {
	const last = samples.at(-1);
	if (last !== undefined && bytes < last.bytes) {
		return [{ t, bytes }];
	}
	return [...samples.filter((s) => s.t >= t - RATE_WINDOW_MS), { t, bytes }];
}

/** Bytes per second over the window, or null: under RATE_MIN_MS of samples,
 *  or no new byte for RATE_STALE_MS by `now`. */
export function rateOf(samples: readonly RateSample[], now: number): number | null {
	const first = samples[0];
	const last = samples.at(-1);
	if (first === undefined || last === undefined || last.t - first.t < RATE_MIN_MS) {
		return null;
	}
	// When the bytes last moved: the earliest sample holding the last count.
	let moved = last.t;
	for (let i = samples.length - 1; i > 0 && samples[i - 1].bytes === last.bytes; i--) {
		moved = samples[i - 1].t;
	}
	if (now - moved > RATE_STALE_MS || last.bytes === first.bytes) {
		return null;
	}
	return ((last.bytes - first.bytes) * 1000) / (last.t - first.t);
}

/** Seconds `bytes` take at `rate`, null with no rate. */
export function secondsLeft(bytes: number, rate: number | null): number | null {
	return rate === null || rate <= 0 ? null : bytes / rate;
}
