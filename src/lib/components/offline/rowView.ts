/* One row of Offline data as its component draws it (OfflineRow.svelte):
 * the words already worded by the surface, the action and the menu already
 * bound. The fold that decides what a row is doing is offline/managerRows.ts. */

import type { RowState } from '$lib/offline/managerRows';

/** The row's one press: what it does and what its ring shows. */
export interface RowAction {
	kind: 'download' | 'remove' | 'pause' | 'cancel' | 'resume' | 'update' | 'retry';
	/** The press's words, for hover and screen readers: verb, item, size. */
	label: string;
	ring: 'thin' | 'arc' | 'dash';
	tone: 'accent' | 'muted' | 'danger';
	/** 0..1, the arc's, null while the job's size is unknown. */
	fraction: number | null;
	run: () => void;
}

/** A worded row of the ⋮ menu. A destructive one asks first. */
export interface MenuItem {
	label: string;
	/** Its glyph, an Icon name. */
	icon: string;
	danger: boolean;
	run: () => void;
}

export interface RowView {
	/** `kind/id`, the queue's job key. */
	key: string;
	name: string;
	/** The constant line (a chart's coverage), or ''. */
	note: string;
	/** The one line that says what the row is doing, swapped in place and
	 *  kept to one line, so no state moves a row. */
	status: string;
	tone: 'muted' | 'live' | 'fail';
	/** What a waiting update brings (the datasets), or null. */
	extra: string | null;
	chip: { text: string; tone: 'accent' | 'danger' | 'warn' } | null;
	state: RowState;
	/** The press, the green check of a held current copy ('held'), or null. */
	action: RowAction | 'held' | null;
	menu: MenuItem[];
	/** The ⋮ button's words. */
	moreLabel: string;
}
