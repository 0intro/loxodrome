/* A delete confirm over a document the account holds ends on the sentence
 * that the deletion reaches the account (docs/accounts-sync.md, "UI
 * surface"): the user-intent delete records a tombstone for a document
 * the sync registry tracks (state/syncRegistry.ts recordSyncTombstone),
 * and the next pass pushes it to the account and the other devices. */

import { t } from '$lib/state/i18n.svelte';
import { docKey, readSyncRegistry } from '$lib/state/syncRegistry';
import type { SyncCollection } from '$lib/sync/model';

/** The confirm's `message`, with the account's sentence when the registry
 *  tracks the document. */
export function deleteQuestion(message: string, col: SyncCollection, id: string): string {
	return readSyncRegistry().docs[docKey(col, id)] === undefined
		? message
		: `${message} ${t.common.deleteReachesAccount}`;
}
