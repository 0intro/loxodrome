/* Whether the phone's connection is metered, as the downloads need to know
 * (docs/offline-maps.md, "Mobile data"). In the Android shell the native
 * plugin says so from the system's own NOT_METERED capability, a phone
 * hotspot counting as metered, through setNativeMetered. Until it does, and
 * off the shell, the Network Information API's type answers: only Chromium
 * on Android reports one ('cellular'), and a desktop browser reads as
 * unmetered. */

export const connection = $state<{ metered: boolean }>({ metered: false });

type MeteredListener = (metered: boolean) => void;

// eslint-disable-next-line svelte/prefer-svelte-reactivity -- listeners, never rendered
const listeners = new Set<MeteredListener>();

/** Call `l` on each change of the reading. Returns its removal. */
export function onMeteredChange(l: MeteredListener): () => void {
	listeners.add(l);
	return () => listeners.delete(l);
}

/** Take a new reading, telling the listeners only of a change. */
export function setMetered(metered: boolean): void {
	if (connection.metered === metered) {
		return;
	}
	connection.metered = metered;
	for (const l of listeners) {
		l(metered);
	}
}

/** Whether the shell's own reading has come: from then on the browser's
 *  type stands aside. */
let nativeReading = false;

/** The shell's reading (native/downloads.ts watchNativeMetered). */
export function setNativeMetered(metered: boolean): void {
	nativeReading = true;
	setMetered(metered);
}

interface NetworkInformationLike extends EventTarget {
	type?: string;
}

let watching = false;

/** Read the browser's connection type now and on each change, once. */
export function watchBrowserConnection(): void {
	const info = (globalThis.navigator as (Navigator & { connection?: NetworkInformationLike }) | undefined)?.connection;
	if (watching || info === undefined) {
		return;
	}
	watching = true;
	const read = (): void => {
		if (!nativeReading) {
			setMetered(info.type === 'cellular');
		}
	};
	read();
	info.addEventListener('change', read);
}
