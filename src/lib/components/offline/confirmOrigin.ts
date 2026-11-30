/* Where a confirm was asked from, for Offline data's dialogs: one asked by a
 * row's ⋮ item runs only while the live row still offers that item, the row
 * having moved under the dialog (an automatic update starting the pack
 * whose part Discard would drop). The origin rides the confirm it belongs
 * to, so a cancel takes it away and a confirm asked anywhere else (Stop all)
 * carries none. */

import type { RowView } from './rowView';

/** A row's menu item: the row's key and the item's words. */
export interface ConfirmOrigin {
	key: string;
	label: string;
}

/** A confirm waiting for the pilot's answer. */
export interface Asked {
	message: string;
	label: string;
	run: () => void;
	from: ConfirmOrigin | null;
}

export interface ConfirmOrigins {
	/** Run a menu item's action, a confirm it asks carrying the item. */
	during(from: ConfirmOrigin, run: () => void): void;
	/** The confirm `ask` builds, its origin the item running, if any. */
	asked(message: string, label: string, run: () => void): Asked;
}

export function confirmOrigins(): ConfirmOrigins {
	let running: ConfirmOrigin | null = null;
	return {
		during(from, run) {
			running = from;
			try {
				run();
			} finally {
				running = null;
			}
		},
		asked(message, label, run) {
			return { message, label, run, from: running };
		},
	};
}

/** Whether `a` may run: asked from nowhere, or its row still offering the
 *  item it was asked from. */
export function stillOffered(a: Asked, liveRow: (key: string) => RowView | undefined): boolean {
	const from = a.from;
	return from === null || (liveRow(from.key)?.menu.some((m) => m.label === from.label) ?? false);
}
