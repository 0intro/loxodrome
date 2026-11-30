/* Where Offline data's confirms were asked from (components/offline/
 * confirmOrigin.ts): a confirm asked by a row's ⋮ item runs only while the
 * row still offers the item, and the origin rides that confirm alone, so a
 * cancel takes it away and Stop all, asked from the band, carries none: an
 * origin it inherited would close its dialog with the queue still going. */
import { describe, expect, it } from 'vitest';

import { confirmOrigins, stillOffered } from '$lib/components/offline/confirmOrigin';
import type { RowView } from '$lib/components/offline/rowView';

const row = (key: string, labels: string[]): RowView =>
	({ key, menu: labels.map((label) => ({ label, icon: 'x', danger: false, run: () => undefined })) }) as unknown as RowView;

describe('a confirm\'s origin', () => {
	it('rides the confirm a menu item asks, and nothing asked elsewhere', () => {
		const o = confirmOrigins();
		let fromMenu = o.asked('', '', () => undefined);
		o.during({ key: 'chart/fr500', label: 'Delete the offline copy (1.6 GB)' }, () => {
			fromMenu = o.asked('Delete?', 'Delete', () => undefined);
		});
		expect(fromMenu.from).toEqual({ key: 'chart/fr500', label: 'Delete the offline copy (1.6 GB)' });
		// The pilot cancels it, then presses Stop all in the band.
		const stopAll = o.asked('Stop all?', 'Stop all', () => undefined);
		expect(stopAll.from).toBeNull();
	});

	it('leaves nothing behind after a menu item that asks nothing', () => {
		const o = confirmOrigins();
		o.during({ key: 'terrain/plan', label: 'Pin this plan’s terrain again' }, () => undefined);
		expect(o.asked('Stop all?', 'Stop all', () => undefined).from).toBeNull();
	});

	it('lets a confirm run while its row still offers the item, and from nowhere always', () => {
		const o = confirmOrigins();
		let asked = o.asked('', '', () => undefined);
		o.during({ key: 'chart/fr250', label: 'Discard the 380 MB downloaded' }, () => {
			asked = o.asked('Discard?', 'Discard', () => undefined);
		});
		const rows = new Map([['chart/fr250', row('chart/fr250', ['Discard the 380 MB downloaded'])]]);
		expect(stillOffered(asked, (k) => rows.get(k))).toBe(true);
		// The row started running under the dialog: its menu is empty.
		rows.set('chart/fr250', row('chart/fr250', []));
		expect(stillOffered(asked, (k) => rows.get(k))).toBe(false);
		expect(stillOffered(o.asked('Stop all?', 'Stop all', () => undefined), () => undefined)).toBe(true);
	});
});
