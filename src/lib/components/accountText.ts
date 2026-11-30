/* The account's state in words, for the account screens: read inside a
 * $derived or the template, never captured at module scope
 * (scripts/i18n-lint.js), as planStateText.ts is. */
import type { Messages } from '$lib/i18n/en';
import { fmtClockUtc } from '$lib/route/format';
import { fmtDayMonth, t } from '$lib/state/i18n.svelte';
import { notamState } from '$lib/state/notam.svelte';
import { sync } from '$lib/state/sync.svelte';
import type { SignOutQuestion } from '$lib/sync/signOut';

/** The status line, one truth at a time: the live upload counter while a
 *  pass runs (its total counts uploaded DOCUMENTS, deletions pushing no
 *  payload), the trace download's own count while it drains behind a
 *  settled pass, else how long ago the last pass ended. */
export function accountStatusText(): string {
	// The shared minute tick: "Synced just now" must age while a screen
	// stays open, and Date.now() alone tracks nothing.
	void notamState.tick;
	if (sync.syncing) {
		const prog = sync.progress;
		return prog !== null
			? t.account.statusSyncingProgress(prog.done, prog.total)
			: t.account.statusSyncing;
	}
	if (sync.traces !== null) {
		return t.account.statusFetchingTraces(sync.traces.done, sync.traces.total);
	}
	if (sync.lastSyncMs === null) {
		return t.account.statusNever;
	}
	const min = Math.floor((Date.now() - sync.lastSyncMs) / 60_000);
	if (min < 1) {
		return t.account.statusSynced(t.account.justNow);
	}
	if (min < 60) {
		return t.account.statusSynced(t.account.minutesAgo(min));
	}
	return t.account.statusSynced(t.account.hoursAgo(Math.floor(min / 60)));
}

/** When a shared session ends by itself: UTC, its local time beside it,
 *  "20:40Z (21:40)", the UTC day named when it is not `nowMs`'s ("30 Nov
 *  06:00Z (07:00)", the zones' form): an evening's sign-in ends the next
 *  morning. */
export function sessionEndText(endMs: number, nowMs = Date.now()): string {
	const d = new Date(endMs);
	const local = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
	const day = d.toISOString().slice(0, 10);
	const dated = day !== new Date(nowMs).toISOString().slice(0, 10);
	const clock = `${fmtClockUtc(endMs)}Z`;
	return t.account.sessionEnds(dated ? `${fmtDayMonth(day)} ${clock}` : clock, local, dated);
}

/** A sign-out's question (sync/signOut.ts) in the catalog `a`: what it
 *  would lose, then what the end erases. */
export function signOutQuestionText(q: SignOutQuestion, a: Messages['account']): string {
	const parts: string[] = [];
	if (q.pending === null) {
		parts.push(a.pendingUnknown);
	} else if (q.pending > 0) {
		parts.push(a.signOutPending(q.pending));
	}
	if (q.unfiled) {
		parts.push(a.signOutUnfiled);
	}
	// A deletion's account keeps nothing: its wipe says what leaves alone.
	parts.push(q.end === 'shared' ? a.signOutShared : q.action === 'delete' ? a.deleteRemoves : a.signOutRemoves);
	return parts.join(' ');
}
