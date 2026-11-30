/* Keep the controls under a box in view while the box takes typing.
 *
 * The soft keyboard shrinks the page under a focused box (both apps' HTML asks
 * for interactive-widget=resizes-content), and the panel around the box keeps
 * its scroll. Measured on the Redmi with the keyboard up, the NOTAM paste box
 * drops to its 140 px floor and Display on map goes under the bottom bar,
 * where Chrome and Firefox leave it. So while the box has the focus, each
 * resize scrolls the target back into its scroller. `block: 'nearest'` moves
 * the panel only as far as the target needs, and a target already in view
 * stays put.
 */

type Target = () => HTMLElement | undefined;

export function keepInView(node: HTMLElement, target: Target): { update: (t: Target) => void; destroy: () => void } {
	let get = target;

	const reveal = (): void => {
		get()?.scrollIntoView({ block: 'nearest' });
	};

	const onResize = (): void => {
		if (document.activeElement === node) {
			reveal();
		}
	};

	node.addEventListener('focus', reveal);
	window.addEventListener('resize', onResize);
	return {
		update(t: Target): void {
			get = t;
		},
		destroy(): void {
			node.removeEventListener('focus', reveal);
			window.removeEventListener('resize', onResize);
		},
	};
}
