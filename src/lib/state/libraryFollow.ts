/* A tab follows the library the other tabs of the device write: what it has
 * listed is listed again when another tab's write is heard (state/flightsDb.ts,
 * the library channel) and on a return to the page, which a frozen or cached
 * page needs, having heard nothing. A plan another tab deleted lets go of the
 * workspace attached to it, as a pulled deletion does (sync/adapters.ts):
 * stored again, it would come back as a conflict copy. SyncHost runs it. */

import { activePlan, detachFromPlan } from './activePlan.svelte';
import { flightLibrary, refreshList } from './flightLibrary.svelte';
import { ensureLinks } from './flightLinks.svelte';
import { getStoredPlansStrict, onLibraryChange, type LibraryStore } from './flightsDb';
import { planCatalog, refreshPlans } from './planCatalog.svelte';

/** Notices this close together make one re-list: an import or a pull
 *  writes rows by the dozen. */
const RELIST_WAIT_MS = 250;

/** Follow the other tabs' writes until the returned stop is called. */
export function followLibrary(): () => void {
	const heard = new Set<LibraryStore>();
	let timer: ReturnType<typeof setTimeout> | null = null;
	const off = onLibraryChange((store) => {
		heard.add(store);
		timer ??= setTimeout(() => {
			timer = null;
			const stores = [...heard];
			heard.clear();
			void relistLibrary(stores);
		}, RELIST_WAIT_MS);
	});
	return () => {
		off();
		if (timer !== null) {
			clearTimeout(timer);
		}
	};
}

/** List again what this tab has listed of `stores`. */
export async function relistLibrary(stores: readonly LibraryStore[] = ['outings', 'plans']): Promise<void> {
	if (stores.includes('outings') && flightLibrary.loaded) {
		await refreshList();
	}
	if (stores.includes('plans')) {
		const id = activePlan.source?.id;
		if (id !== undefined) {
			try {
				if (!(await getStoredPlansStrict()).some((p) => p.id === id)) {
					detachFromPlan(id);
				}
			} catch {
				/* unreadable: the workspace stays attached */
			}
		}
		if (planCatalog.loaded) {
			await refreshPlans();
		}
	}
	if (flightLibrary.loaded || planCatalog.loaded) {
		void ensureLinks();
	}
}
