import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import AppearancePanel from './appearance-panel.svelte';
import { createThemeState } from '$lib/state/theme.svelte';
import { createWindowState } from '$lib/state/windowState.svelte';
import { FakeWindowShell } from '$tests/fakes/platform/fake-window-shell';
import { FakeSettingsStorage } from '$tests/fakes/repositories/fake-settings-storage';
import * as m from '$lib/paraglide/messages';

function createStates(
	options: {
		isSupported?: boolean;
		windowTransparencyEnabled?: boolean;
		theme?: 'dark' | 'dawn' | 'oled';
	} = {}
) {
	const shell = new FakeWindowShell({ isSupported: options.isSupported ?? true });
	const storage = new FakeSettingsStorage({
		theme: options.theme ?? 'dark',
		windowTransparencyEnabled: options.windowTransparencyEnabled ?? false
	});
	const themeState = createThemeState(options.theme ?? 'dark', storage);
	const windowState = createWindowState(shell, storage);

	return { shell, storage, themeState, windowState };
}

describe('AppearancePanel transparency (Client Browser)', () => {
	it('hides the transparency switch when the platform does not support native window effects', async () => {
		const { themeState, windowState } = createStates({ isSupported: false });

		const screen = await render(AppearancePanel, { themeState, windowState });

		expect(screen.container.querySelector('[role="switch"]')).toBeNull();
		expect(screen.container.textContent).not.toContain('Window transparency');
	});

	it('renders the transparency switch off by default on desktop and explains Mini-Player behavior', async () => {
		const { themeState, windowState } = createStates({
			isSupported: true,
			windowTransparencyEnabled: false
		});

		const screen = await render(AppearancePanel, { themeState, windowState });
		const toggle = screen.getByRole('switch', { name: /window transparency/i });

		await expect.element(toggle).toHaveAttribute('aria-checked', 'false');
		await expect.element(screen.getByText(/Windows Acrylic/i)).toBeVisible();
		await expect.element(screen.getByText(/Mini-Player/i)).toBeVisible();
	});

	it('reflects a persisted transparency preference that is enabled', async () => {
		const { themeState, windowState } = createStates({
			isSupported: true,
			windowTransparencyEnabled: true
		});

		const screen = await render(AppearancePanel, { themeState, windowState });
		const toggle = screen.getByRole('switch', { name: /window transparency/i });

		await expect.element(toggle).toHaveAttribute('aria-checked', 'true');
	});

	it('toggles transparency, persists the setting, and updates the window shell', async () => {
		const { shell, storage, themeState, windowState } = createStates({
			isSupported: true,
			windowTransparencyEnabled: false
		});

		const screen = await render(AppearancePanel, { themeState, windowState });
		const toggle = screen.getByRole('switch', { name: /window transparency/i });

		await toggle.click();

		await expect.element(toggle).toHaveAttribute('aria-checked', 'true');
		expect(windowState.transparencyEnabled).toBe(true);
		expect(storage.loadSettings().windowTransparencyEnabled).toBe(true);
		expect(shell.setTransparencyCalls).toEqual([true]);

		await toggle.click();

		await expect.element(toggle).toHaveAttribute('aria-checked', 'false');
		expect(windowState.transparencyEnabled).toBe(false);
		expect(storage.loadSettings().windowTransparencyEnabled).toBe(false);
		expect(shell.setTransparencyCalls).toEqual([true, false]);
	});

	it('preserves the theme toggle group', async () => {
		const { themeState, windowState } = createStates({ isSupported: false, theme: 'dawn' });

		const screen = await render(AppearancePanel, { themeState, windowState });

		await expect
			.element(screen.getByRole('group', { name: m.settings_theme_aria() }))
			.toBeVisible();
		await expect
			.element(screen.getByRole('radio', { name: m.settings_theme_dawn_aria() }))
			.toHaveAttribute('aria-checked', 'true');
	});
});
