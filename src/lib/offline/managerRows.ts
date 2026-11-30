/* What each row of the offline manager is doing (docs/offline-maps.md, "The
 * manager UI"), folded from its module's own view and the queue, as facts
 * with no word in them: the surface words them. Pure and locale-free, so the
 * fold runs in node, and every row reads the same one.
 *
 * The state is DERIVED, never stored: the modules keep their own status
 * enums, and a queued update of a held pack cannot un-serve a chart that is
 * on disk and working. */

/** What a row is doing. 'paused' is a pack holding a resumable part and no
 *  archive. A held pack reads 'ready' through its update, whose part is a
 *  fact on the row rather than what the row is. 'waiting' heads a queue
 *  that waits for the network, its part kept. */
export type RowState = 'none' | 'queued' | 'waiting' | 'running' | 'paused' | 'ready' | 'error';

/** The queue's word on one job: `waiting`, that it heads a queue waiting
 *  for the network. */
export interface QueueWord {
	running: boolean;
	queued: boolean;
	waiting: boolean;
}

/** The queue's part of every fold: what the job is doing there, if
 *  anything. */
function queueState(q: QueueWord): RowState | null {
	if (q.running) {
		return 'running';
	}
	if (q.waiting) {
		return 'waiting';
	}
	return q.queued ? 'queued' : null;
}

/** What the fold reads of a pack, the four families' common view (charts,
 *  AIP documents, base maps, terrain). */
export interface PackFacts {
	status: 'none' | 'downloading' | 'ready' | 'error';
	partBytes: number;
}

/** A pack's row: the queue first, then the archive, then the part. */
export function packRowState(v: PackFacts | undefined, q: QueueWord): RowState {
	const queued = queueState(q);
	if (queued !== null) {
		return queued;
	}
	const status = v?.status ?? 'none';
	if (status === 'ready' || status === 'error') {
		return status;
	}
	return (v?.partBytes ?? 0) > 0 ? 'paused' : 'none';
}

/** The plan's terrain pins: a sweep keeps what it got and resumes nothing,
 *  so it is never 'paused'. With the plan's coverage read, the row holds
 *  what pins THIS plan's tiles, a share of them included (the row offers
 *  the rest): pins of another plan alone leave it to download. */
export function terrainRowState(
	t: { status: string; count: number; plan?: { held: number; total: number } | null | undefined },
	q: QueueWord,
): RowState {
	const queued = queueState(q);
	if (queued !== null) {
		return queued;
	}
	if (t.status === 'error') {
		return 'error';
	}
	if (t.plan) {
		return t.plan.held > 0 ? 'ready' : 'none';
	}
	return t.count > 0 ? 'ready' : 'none';
}

/** The Android application's datasets (docs/data-updates.md): `failed` is
 *  the check's phase, `held` whether the session reads a generation. */
export function dataRowState(d: { failed: boolean; held: boolean }, q: QueueWord): RowState {
	const queued = queueState(q);
	if (queued !== null) {
		return queued;
	}
	if (d.failed) {
		return 'error';
	}
	return d.held ? 'ready' : 'none';
}

/** Whether the surface can serve a row. A row it cannot is ABSENT, never
 *  rendered dead (the FlightsModal doctrine): where the offer is gated off,
 *  a catalogue row with nothing held carries nothing to press. */
export function rowServed(r: { canDownload: boolean; canDelete: boolean; canDiscard: boolean; state: RowState }): boolean {
	return (
		r.canDownload ||
		r.canDelete ||
		r.canDiscard ||
		r.state === 'running' ||
		r.state === 'queued' ||
		r.state === 'waiting' ||
		r.state === 'error'
	);
}

/** What the device downloaded, for the Layers tab's door: every family the
 *  surface's band counts less the tiles merely viewed, as how many and
 *  their bytes. The held packs' bytes, the datasets' (0 with none held)
 *  and the plan's pinned terrain. */
export function downloadsHeld(f: {
	packs: readonly number[];
	dataBytes: number;
	terrain: { count: number; bytes: number };
}): { count: number; bytes: number } {
	const count = f.packs.length + (f.dataBytes > 0 ? 1 : 0) + (f.terrain.count > 0 ? 1 : 0);
	const bytes = f.packs.reduce((n, b) => n + b, 0) + f.dataBytes + (f.terrain.count > 0 ? f.terrain.bytes : 0);
	return { count, bytes };
}

/** What packs still owe, for the mobile-data question: null when one's
 *  size is unknown, which asks, as one pack of unknown size does. */
export function owedBytes(rows: readonly { sizeBytes: number | null; partBytes: number }[]): number | null {
	let n = 0;
	for (const r of rows) {
		if (r.sizeBytes === null) {
			return null;
		}
		n += Math.max(0, r.sizeBytes - r.partBytes);
	}
	return n;
}
