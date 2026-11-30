/* The account page's privacy link opens About at its Privacy section
 * (state/aboutModal.svelte.ts openAboutPrivacy): the state carries the
 * section until the surface has scrolled there, and a plain opening or a
 * close starts at the top. The surface's effect runs here
 * (tests/helpers/componentCode.ts) over stand-ins for what it reads. */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { SURFACE_IDS } from '$lib/surfaces';
import { closeSurface, isOpen } from '$lib/state/workspace.svelte';
import {
	aboutModal,
	aboutScrolled,
	closeAbout,
	openAbout,
	openAboutPrivacy,
} from '$lib/state/aboutModal.svelte';
import { componentCode, run } from './helpers/componentCode';

afterEach(() => {
	closeAbout();
	for (const id of SURFACE_IDS) {
		closeSurface(id);
	}
});

describe('openAboutPrivacy', () => {
	it('opens About asking for its Privacy section', () => {
		openAboutPrivacy();
		expect(isOpen('about')).toBe(true);
		expect(aboutModal.view).toBe('about');
		expect(aboutModal.at).toBe('privacy');
	});

	it('lets the surface clear the section once there', () => {
		openAboutPrivacy();
		aboutScrolled();
		expect(aboutModal.at).toBeNull();
	});

	it('leaves a plain opening and a close at the top', () => {
		openAboutPrivacy();
		openAbout();
		expect(aboutModal.at).toBeNull();
		openAboutPrivacy();
		closeAbout();
		expect(aboutModal.at).toBeNull();
	});
});

describe("About's scroll to the section", () => {
	const modal = componentCode('src/lib/components/AboutModal.svelte');

	function scrolled(open: boolean, at: 'privacy' | null, mounted = true): { scroll: number; cleared: number } {
		const scrollIntoView = vi.fn();
		const cleared = vi.fn();
		const effect = run<() => void>(
			{
				aboutModal: { open, at },
				privacySection: mounted ? { scrollIntoView } : null,
				aboutScrolled: cleared,
			},
			`return ${modal.callback('$effect', 'aboutScrolled')};`,
		);
		effect();
		if (scrollIntoView.mock.calls.length > 0) {
			expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
		}
		return { scroll: scrollIntoView.mock.calls.length, cleared: cleared.mock.calls.length };
	}

	it('lands on Privacy when asked, then clears the ask', () => {
		expect(scrolled(true, 'privacy')).toEqual({ scroll: 1, cleared: 1 });
	});

	it('stays at the top otherwise', () => {
		expect(scrolled(true, null)).toEqual({ scroll: 0, cleared: 0 });
		expect(scrolled(false, 'privacy')).toEqual({ scroll: 0, cleared: 0 });
	});

	it('keeps the ask until the section is mounted', () => {
		expect(scrolled(true, 'privacy', false)).toEqual({ scroll: 0, cleared: 0 });
	});
});
