/* Pins the back-entry accounting (ui/backClose.ts): the entries above the
 * app's base stay equal to the open-surface stack through the same-tick
 * swaps (a menu closing while a page opens; a surface evicting another),
 * which used to drift the history position one entry per swap until a
 * release navigated the page away. A tiny history stub stands in for the
 * browser: pushes are synchronous, back() lands asynchronously with a
 * popstate, as in the real one. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = () => void;
/* One stub for the whole file: the module hooks popstate once, on the first
 * registration, so the window must be the same object throughout; only the
 * counters reset per test. */
const stub = {
	entries: 1, // the app's own entry
	position: 1,
	listeners: [] as Listener[],
	pops: 0,
	pushes: 0,
	// A back() that lands nowhere, as the Android WebView's at its first
	// entry: no traversal, no popstate.
	lost: false,
	replaced: [] as string[],
	// The other events' listeners by type (the first press's).
	other: {} as Record<string, Listener[]>,
	// Each entry's URL and state by position: a push copies the current
	// URL under its own state, a traversal lands on its entry's, and
	// replaceState writes the current one.
	urls: ['', 'http://app/'] as string[],
	states: [null, null] as unknown[],
};
const loc = {
	href: 'http://app/',
	pathname: '/',
	search: '',
	get hash(): string {
		const i = this.href.indexOf('#');
		return i < 0 ? '' : this.href.slice(i);
	},
	// A navigation in place: the entry takes the address, and the page
	// would leave.
	replace(url: string): void {
		stub.urls[stub.position] = new URL(url, 'http://app/').href;
		stub.states[stub.position] = null;
		stub.replaced.push(url);
	},
};
vi.stubGlobal('window', {
	addEventListener: (type: string, fn: Listener) => {
		if (type === 'popstate') {
			stub.listeners.push(fn);
		} else {
			(stub.other[type] ??= []).push(fn);
		}
	},
	removeEventListener: (type: string, fn: Listener) => {
		if (type === 'popstate') {
			stub.listeners = stub.listeners.filter((l) => l !== fn);
		} else {
			stub.other[type] = (stub.other[type] ?? []).filter((l) => l !== fn);
		}
	},
});
vi.stubGlobal('history', {
	get state(): unknown {
		return stub.states[stub.position];
	},
	pushState: (state: unknown, _title?: string, url?: string) => {
		stub.entries = stub.position + 1;
		stub.position += 1;
		stub.pushes += 1;
		if (url !== undefined) {
			loc.href = new URL(url, 'http://app/').href;
		}
		stub.urls[stub.position] = loc.href;
		stub.urls.length = stub.position + 1;
		stub.states[stub.position] = state;
		stub.states.length = stub.position + 1;
	},
	replaceState: (state: unknown, _title: string, url?: string) => {
		stub.states[stub.position] = state;
		if (url !== undefined) {
			stub.urls[stub.position] = new URL(url, 'http://app/').href;
			loc.href = stub.urls[stub.position];
		}
	},
	back: () => {
		if (stub.lost) {
			return;
		}
		queueMicrotask(() => {
			stub.position -= 1;
			loc.href = stub.urls[stub.position];
			stub.pops += 1;
			for (const fn of stub.listeners) {
				fn();
			}
		});
	},
	// A traversal to the entry above, which must still be there.
	forward: () => {
		queueMicrotask(() => {
			expect(stub.position).toBeLessThan(stub.entries);
			stub.position += 1;
			loc.href = stub.urls[stub.position];
			for (const fn of stub.listeners) {
				fn();
			}
		});
	},
});
vi.stubGlobal('location', loc);

beforeEach(async () => {
	stub.entries = 1;
	stub.position = 1;
	stub.pops = 0;
	stub.urls = ['', 'http://app/'];
	stub.states = [null, null];
	loc.href = 'http://app/';
	stub.pushes = 0;
	stub.lost = false;
	stub.replaced = [];
	(await import('$lib/ui/backClose')).setLiveHash(null);
});

const settle = async (): Promise<void> => {
	for (let i = 0; i < 4; i += 1) {
		await new Promise((r) => queueMicrotask(() => r(null)));
	}
};

describe('registerBackClose', () => {
	it('balances a plain open and close', async () => {
		const { registerBackClose } = await import('$lib/ui/backClose');
		const release = registerBackClose(() => {});
		expect(stub.position).toBe(2);
		await settle();
		release();
		await settle();
		expect(stub.position).toBe(1);
	});

	it('reuses the entry when a registration follows a release in the same tick', async () => {
		const { registerBackClose } = await import('$lib/ui/backClose');
		const releaseMenu = registerBackClose(() => {});
		expect(stub.position).toBe(2);
		await settle();
		// The menu row: close the menu, open the page, one tick.
		releaseMenu();
		const releasePage = registerBackClose(() => {});
		await settle();
		expect(stub.position).toBe(2);
		expect(stub.pops).toBe(0);
		releasePage();
		await settle();
		expect(stub.position).toBe(1);
	});

	it('keeps one entry per open surface when a release follows a push in the same tick', async () => {
		const { registerBackClose } = await import('$lib/ui/backClose');
		const releaseA = registerBackClose(() => {});
		await settle();
		// Open B, then close A, one tick: the back() pops the fresh entry and
		// the older one serves B.
		const releaseB = registerBackClose(() => {});
		releaseA();
		await settle();
		expect(stub.position).toBe(2);
		releaseB();
		await settle();
		expect(stub.position).toBe(1);
	});

	it('returns to the entry when its closer keeps the surface up', async () => {
		// A surface whose first Back it holds (the aircraft editor's leave
		// question): the closer keeps it and answers true, and the popstate
		// goes forward to the surface's own entry. A push there, made without
		// a user activation, marks the app's entry as one Chrome for
		// Android's Back skips, and the second Back left the app. That Back
		// closes it.
		const { registerBackClose } = await import('$lib/ui/backClose');
		let held = true;
		const release = registerBackClose(() => {
			if (held) {
				held = false;
				return true;
			}
			release();
			return false;
		});
		await settle();
		const pushed = stub.pushes;
		const userBack = async (): Promise<void> => {
			stub.position -= 1;
			for (const fn of stub.listeners) {
				fn();
			}
			await settle();
		};
		await userBack();
		expect(held).toBe(false);
		expect(stub.position).toBe(2);
		expect(stub.pushes).toBe(pushed);
		await userBack();
		expect(stub.position).toBe(1);
	});

	/** The user's Back: the browser takes the top entry, then popstate. */
	const userBack = async (): Promise<void> => {
		stub.position -= 1;
		loc.href = stub.urls[stub.position];
		for (const fn of stub.listeners) {
			fn();
		}
		await settle();
	};
	const nextTask = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

	it('closes two stacked surfaces on two Backs, pushing nothing', async () => {
		// A push in the popstate handler carries no user activation, and
		// Chrome for Android then skips the app's entries on the next Back:
		// the second Back left the app (measured on the Redmi).
		const { registerBackClose } = await import('$lib/ui/backClose');
		const releasePage: () => void = registerBackClose(() => releasePage());
		const releaseSheet: () => void = registerBackClose(() => releaseSheet());
		await settle();
		expect(stub.position).toBe(3);
		const pushed = stub.pushes;
		await userBack();
		expect(stub.position).toBe(2);
		await userBack();
		expect(stub.position).toBe(1);
		await nextTask();
		expect(stub.pushes).toBe(pushed);
		expect(stub.position).toBe(1);
		expect(stub.pops).toBe(0);
	});

	it('gives the entry back by the next task when a closer neither closes nor keeps its surface', async () => {
		// A refusal that answers nothing: the surface stays and needs its
		// entry, the one push left. Its later close consumes it.
		const { registerBackClose } = await import('$lib/ui/backClose');
		const release = registerBackClose(() => {});
		await settle();
		await userBack();
		expect(stub.position).toBe(1);
		await nextTask();
		expect(stub.position).toBe(2);
		release();
		await settle();
		expect(stub.position).toBe(1);
	});

	it('gives the entry back when a closer throws', async () => {
		const { registerBackClose } = await import('$lib/ui/backClose');
		const release = registerBackClose(() => {
			throw new Error('closer');
		});
		await settle();
		stub.position -= 1;
		expect(() => {
			for (const fn of stub.listeners) {
				fn();
			}
		}).toThrow('closer');
		await nextTask();
		expect(stub.position).toBe(2);
		release();
		await settle();
		expect(stub.position).toBe(1);
	});

	it('lands a held Back on the surface’s own entry at the live view', async () => {
		// The map moves under a surface that holds its first Back (follow
		// mode in flight): MapView keeps the current entry's #map= in step.
		// The Back lands on the entry beneath, whose view is the one the
		// surface opened over, and the forward on the surface's own entry:
		// both take the live view.
		const { registerBackClose, setLiveHash } = await import('$lib/ui/backClose');
		let held = true;
		const release = registerBackClose(() => {
			if (held) {
				held = false;
				return true;
			}
			return false;
		});
		await settle();
		let live = '#map=9/48.4/2.2';
		setLiveHash(() => live);
		history.replaceState(history.state, '', `/${live}`);
		live = '#map=9/48.5/2.3';
		await userBack();
		expect(held).toBe(false);
		expect(stub.position).toBe(2);
		expect(loc.hash).toBe(live);
		expect(stub.urls[1]).toBe(`http://app/${live}`);
		expect(stub.urls[2]).toBe(`http://app/${live}`);
		release();
		await settle();
		expect(stub.position).toBe(1);
	});

	it('lands a user Back on the live view, the map kept where it was moved', async () => {
		// A pan under the airport panel, then the browser's Back: the entry
		// beneath still held the view the panel opened over, and the map
		// went back to it (reproduced in desktop Chromium).
		const { registerBackClose, setLiveHash } = await import('$lib/ui/backClose');
		const release: () => void = registerBackClose(() => release());
		await settle();
		expect(stub.states[1]).toEqual({ nv: 'base' });
		const live = '#map=9/48.33/2.95';
		setLiveHash(() => live);
		history.replaceState(history.state, '', `/${live}`);
		await userBack();
		expect(stub.position).toBe(1);
		expect(loc.hash).toBe(live);
		expect(stub.urls[1]).toBe(`http://app/${live}`);
	});

	it('lands its own back() on the newest view, past the written one', async () => {
		// The restamp is throttled: the entry can hold a view a second old.
		const { registerBackClose, setLiveHash } = await import('$lib/ui/backClose');
		const release = registerBackClose(() => {});
		await settle();
		history.replaceState(history.state, '', '/#map=9/48/2');
		setLiveHash(() => '#map=9/48/3');
		release();
		await settle();
		expect(stub.position).toBe(1);
		expect(loc.hash).toBe('#map=9/48/3');
	});

	it('keeps an address typed in the bar, and a Back from it returns to the view it left', async () => {
		// The address bar's fragment navigation makes an entry with no mark,
		// and fires popstate too: its hash is the point, and so is the view
		// the Back from it returns to.
		const { registerBackClose, setLiveHash } = await import('$lib/ui/backClose');
		const release: () => void = registerBackClose(() => release());
		await settle();
		history.replaceState(history.state, '', '/#map=9/48/2');
		setLiveHash(() => '#map=9/48/2');
		const typed = (url: string): void => {
			stub.position += 1;
			stub.entries = stub.position + 1;
			stub.urls[stub.position] = url;
			stub.urls.length = stub.position + 1;
			stub.states[stub.position] = null;
			loc.href = url;
			for (const fn of stub.listeners) {
				fn();
			}
		};
		typed('http://app/#map=8/45/5');
		await settle();
		expect(loc.hash).toBe('#map=8/45/5');
		setLiveHash(() => '#map=8/45/5');
		await userBack();
		expect(loc.hash).toBe('#map=9/48/2');
	});

	it('holds a question a Back raises in the surface’s own entry, and a Back while it stands cancels it', async () => {
		// The aircraft editor with unsaved edits: the Back raises the leave
		// question, its dialog takes no entry (a push made in the popstate
		// would let Chrome for Android's next Back skip the editor's entry),
		// the shell answers true and the Back returns to the editor's entry.
		// A Back while the question stands cancels it the same way, and the
		// Discard closes the editor down to the base.
		const { registerBackClose } = await import('$lib/ui/backClose');
		let asking = false;
		let open = true;
		const release = registerBackClose(() => {
			asking = !asking;
			return open;
		});
		await settle();
		const pushed = stub.pushes;
		const userBack = async (): Promise<void> => {
			stub.position -= 1;
			for (const fn of stub.listeners) {
				fn();
			}
			await settle();
		};
		await userBack();
		expect(asking).toBe(true);
		expect(stub.position).toBe(2);
		await userBack();
		expect(asking).toBe(false);
		expect(stub.position).toBe(2);
		await userBack();
		expect(asking).toBe(true);
		expect(stub.position).toBe(2);
		expect(stub.pushes).toBe(pushed);
		open = false;
		release();
		await settle();
		expect(stub.position).toBe(1);
	});

	it('holds the hardware Back with no entry of its own, and closes on the next', async () => {
		// The APK's Back (closeTopBackClose) never leaves the entry it stands
		// on: a held close pushes nothing, and a close pushes the replacement
		// its release consumes.
		const { closeTopBackClose, registerBackClose } = await import('$lib/ui/backClose');
		let held = true;
		const release = registerBackClose(() => {
			if (held) {
				held = false;
				return true;
			}
			release();
			return false;
		});
		await settle();
		const pushed = stub.pushes;
		expect(closeTopBackClose()).toBe(true);
		await settle();
		expect(held).toBe(false);
		expect(stub.pushes).toBe(pushed);
		expect(stub.position).toBe(2);
		expect(closeTopBackClose()).toBe(true);
		await settle();
		expect(stub.pushes).toBe(pushed + 1);
		expect(stub.position).toBe(2);
		expect(closeTopBackClose()).toBe(false);
	});

	it('keeps a press’s activation through the page’s own back(), and spends it on a push or a user Back', async () => {
		// Chrome for Android lets a press add one history entry: a push
		// spends its activation and so does the user's Back, while the
		// page's own back() leaves it (measured on the Redmi). A surface
		// opened later for the press asks first.
		const { activationKept, registerBackClose } = await import('$lib/ui/backClose');
		const release = registerBackClose(() => {});
		await settle();
		const atClose = activationKept();
		release();
		await settle();
		expect(atClose()).toBe(true);
		const atOpen = activationKept();
		const second: () => void = registerBackClose(() => second());
		expect(atOpen()).toBe(false);
		await settle();
		const atBack = activationKept();
		await userBack();
		expect(stub.position).toBe(1);
		expect(atBack()).toBe(false);
	});

	it('closes the top surface on a user Back and keeps the count', async () => {
		const { registerBackClose } = await import('$lib/ui/backClose');
		let closed = 0;
		const release = registerBackClose(() => {
			closed += 1;
			release();
		});
		await settle();
		// The user's Back: the browser pops first, then we replace and close.
		stub.position -= 1;
		for (const fn of stub.listeners) {
			fn();
		}
		await settle();
		expect(closed).toBe(1);
		expect(stub.position).toBe(1);
	});
});

describe('a surface opened before the first press', () => {
	const activation = { hasBeenActive: false, isActive: false };

	/** A press, answered at its click or its keydown: trusted unless said,
	 *  and activating the document unless it is Escape. */
	function press(type: 'click' | 'keydown', opts: { trusted?: boolean; key?: string } = {}): void {
		const trusted = opts.trusted ?? true;
		activation.isActive = trusted && opts.key !== 'Escape';
		activation.hasBeenActive ||= activation.isActive;
		const e = { type, isTrusted: trusted, key: opts.key ?? 'a' };
		for (const fn of [...(stub.other[type] ?? [])]) {
			(fn as unknown as (e: unknown) => void)(e);
		}
	}
	const pressEnds = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

	beforeEach(() => {
		activation.hasBeenActive = false;
		activation.isActive = false;
		vi.stubGlobal('navigator', { userActivation: activation });
	});

	afterEach(() => {
		vi.stubGlobal('navigator', { userActivation: undefined });
	});

	it('takes its entry at the press', async () => {
		const { registerBackClose } = await import('$lib/ui/backClose');
		const release = registerBackClose(() => {});
		await settle();
		expect(stub.pushes).toBe(0);
		press('click');
		expect(stub.pushes).toBe(1);
		expect(stub.position).toBe(2);
		await pressEnds();
		release();
		await settle();
		expect(stub.position).toBe(1);
	});

	it('gives back the push it never made when it closes before the press', async () => {
		const { registerBackClose } = await import('$lib/ui/backClose');
		const release = registerBackClose(() => {});
		release();
		await settle();
		expect(stub.pops).toBe(0);
		expect(stub.position).toBe(1);
		press('keydown');
		await pressEnds();
		expect(stub.pushes).toBe(0);
	});

	it('pushes one entry for the press, a second surface holding none', async () => {
		const { registerBackClose } = await import('$lib/ui/backClose');
		const releasePage = registerBackClose(() => {});
		const releaseDialog = registerBackClose(() => {});
		press('click');
		await pressEnds();
		expect(stub.pushes).toBe(1);
		releaseDialog();
		await settle();
		expect(stub.position).toBe(2);
		releasePage();
		await settle();
		expect(stub.position).toBe(1);
	});

	it('gives a surface the same press opens no entry of its own, the next press pushing it', async () => {
		// The page a reload restored, then a first tap on its menu: the tap's
		// one entry went to the page, and a second push in the press would
		// make Chrome's next Back skip it.
		const { registerBackClose } = await import('$lib/ui/backClose');
		const releasePage = registerBackClose(() => {});
		press('click');
		const releaseMenu = registerBackClose(() => {});
		expect(stub.pushes).toBe(1);
		await pressEnds();
		// A Back closes the menu on the one entry.
		stub.position -= 1;
		for (const fn of stub.listeners) {
			fn();
		}
		releaseMenu();
		await settle();
		expect(stub.position).toBe(1);
		// The next press pushes the page's entry, and its release gives it back.
		press('click');
		expect(stub.pushes).toBe(2);
		expect(stub.position).toBe(2);
		await pressEnds();
		releasePage();
		await settle();
		expect(stub.position).toBe(1);
	});

	it('keeps no activation for a late open of the press that pushed', async () => {
		const { activationKept, registerBackClose } = await import('$lib/ui/backClose');
		const release = registerBackClose(() => {});
		press('click');
		const kept = activationKept();
		await pressEnds();
		expect(kept()).toBe(false);
		// A later press keeps its own.
		press('click');
		expect(activationKept()()).toBe(true);
		release();
		await settle();
	});

	it("waits through a script's click, Escape and a press holding no activation", async () => {
		const { registerBackClose } = await import('$lib/ui/backClose');
		const release = registerBackClose(() => {});
		press('click', { trusted: false });
		press('keydown', { key: 'Escape' });
		// Active once (a frame's press, say), the activation since spent.
		activation.hasBeenActive = true;
		activation.isActive = false;
		for (const fn of [...(stub.other.click ?? [])]) {
			(fn as unknown as (e: unknown) => void)({ type: 'click', isTrusted: true });
		}
		expect(stub.pushes).toBe(0);
		press('keydown');
		expect(stub.pushes).toBe(1);
		await pressEnds();
		release();
		await settle();
		expect(stub.position).toBe(1);
	});

	it('leaves no entry behind after a hardware Back before the first touch', async () => {
		// The Android shell closes the top surface without navigating
		// (closeTopBackClose): a surface that never pushed needs no
		// replacement, or the first touch pushes an entry nobody holds.
		const { closeTopBackClose, registerBackClose } = await import('$lib/ui/backClose');
		const release: () => void = registerBackClose(() => release());
		expect(closeTopBackClose()).toBe(true);
		await settle();
		press('click');
		await pressEnds();
		expect(stub.pushes).toBe(0);
		expect(stub.position).toBe(1);
	});

	it('pushes at once once the document has been active', async () => {
		const { registerBackClose } = await import('$lib/ui/backClose');
		activation.hasBeenActive = true;
		const release = registerBackClose(() => {});
		expect(stub.pushes).toBe(1);
		release();
		await settle();
		expect(stub.position).toBe(1);
	});
});

describe('leaveTo', () => {
	// The page is leaving from the first call on, so each case takes a
	// module of its own, its popstate listener alone on the stub.
	async function fresh() {
		vi.resetModules();
		stub.listeners = [];
		stub.other = {};
		return import('$lib/ui/backClose');
	}

	/** The session's addresses before the end: the previous pilot's file and
	 *  view in the base, which every push copies. */
	function held(): void {
		history.replaceState(null, '', '/?file=plan.yaml#map=9/45.00000/5.00000');
	}

	const cleanFrom = (i: number): boolean => stub.urls.slice(i).every((u) => u === 'http://app/');

	it('rewrites every entry this document pushed, then replaces the base', async () => {
		const { leaveTo, registerBackClose } = await fresh();
		held();
		registerBackClose(() => {});
		registerBackClose(() => {});
		await settle();
		expect(stub.position).toBe(3);
		await leaveTo('/');
		expect(stub.position).toBe(1);
		expect(stub.replaced).toEqual(['/']);
		// Back and Forward alike land on the clean address.
		expect(cleanFrom(1)).toBe(true);
	});

	it('drops the entries ahead, which a surface closed earlier left on the old address', async () => {
		const { leaveTo, registerBackClose } = await fresh();
		held();
		registerBackClose(() => {});
		const releaseQuestion = registerBackClose(() => {});
		await settle();
		// The question answered: its entry stays ahead, on the old address.
		releaseQuestion();
		await settle();
		expect(stub.position).toBe(2);
		expect(stub.urls[3]).toMatch(/file=plan/);
		await leaveTo('/');
		expect(stub.position).toBe(1);
		expect(cleanFrom(1)).toBe(true);
	});

	it('rewrites its entries to the pathname, the address it leaves for on the base alone', async () => {
		// A sign-in over another pilot's shared session keeps ?account for
		// the new pilot's page, and Forward must not reopen it.
		const { leaveTo, registerBackClose } = await fresh();
		held();
		registerBackClose(() => {});
		await settle();
		await leaveTo('/?account');
		expect(stub.replaced).toEqual(['/?account']);
		expect(cleanFrom(2)).toBe(true);
	});

	it('ends the walk on a back() that lands nowhere', async () => {
		const { leaveTo, registerBackClose } = await fresh();
		held();
		registerBackClose(() => {});
		await settle();
		stub.lost = true;
		await leaveTo('/');
		// Its own push, then a back() the WebView answers with nothing.
		expect(stub.position).toBe(3);
		expect(stub.replaced).toEqual(['/']);
		stub.lost = false;
	});

	it('steps onto no entry an earlier document pushed', async () => {
		// A tab restored over a surface's entry, its panel reopened before any
		// press: the boot entry carries the earlier document's mark, and the
		// entry below it is that document's.
		const { leaveTo, registerBackClose } = await fresh();
		vi.stubGlobal('navigator', { userActivation: { hasBeenActive: false, isActive: false } });
		history.replaceState({ nv: true }, '', '/?file=plan.yaml#map=9/45.00000/5.00000');
		registerBackClose(() => {});
		await settle();
		const pops = stub.pops;
		await leaveTo('/');
		// One step, off its own push, onto the restored entry it replaces.
		expect(stub.pops - pops).toBe(1);
		expect(stub.position).toBe(1);
		expect(stub.replaced).toEqual(['/']);
		vi.stubGlobal('navigator', { userActivation: undefined });
	});

	it('joins a walk under way rather than walk again', async () => {
		const { leaveTo, registerBackClose } = await fresh();
		held();
		registerBackClose(() => {});
		registerBackClose(() => {});
		await settle();
		const pushes = stub.pushes;
		await Promise.all([leaveTo('/'), leaveTo('/')]);
		expect(stub.pushes - pushes).toBe(1);
		expect(stub.position).toBe(1);
		expect(stub.replaced).toEqual(['/']);
	});

	it('stands every surface down while the page leaves', async () => {
		const { leaveTo, registerBackClose } = await fresh();
		held();
		let closed = 0;
		const release = registerBackClose(() => {
			closed++;
		});
		await settle();
		const walk = leaveTo('/');
		// A release while it walks gives back no entry of its own, a surface
		// opened then pushes none, and the walk's pops close nothing.
		release();
		const late = registerBackClose(() => {
			closed++;
		});
		await walk;
		await settle();
		expect(closed).toBe(0);
		expect(stub.position).toBe(1);
		const pops = stub.pops;
		late();
		await settle();
		expect(stub.pops).toBe(pops);
		expect(stub.replaced).toEqual(['/']);
	});

	it('still leaves when a rewrite is refused', async () => {
		const { leaveTo, registerBackClose } = await fresh();
		held();
		registerBackClose(() => {});
		await settle();
		const h = history as unknown as { replaceState: (...a: unknown[]) => void };
		const real = h.replaceState;
		h.replaceState = () => {
			throw new DOMException('Attempt to use history.replaceState() more than 100 times per 30 seconds', 'SecurityError');
		};
		await leaveTo('/');
		h.replaceState = real;
		expect(stub.replaced).toEqual(['/']);
	});
});
