import { describe, it, expect, beforeEach } from 'vitest';
import { MINI_WINDOW_DIMENSIONS, type IWindowShell } from '$lib/domain/ports/window-shell.port';
import { FakeWindowShell } from '$tests/fakes/platform/fake-window-shell';
import { FakeSettingsStorage } from '$tests/fakes/repositories/fake-settings-storage';
import { WebWindowShell } from '$lib/adapters/window/web-window-shell';
import {
	WindowState,
	createWindowState,
	windowState,
	createDefaultWindowShell
} from './windowState.svelte';

describe('WindowState', () => {
	let shell: FakeWindowShell;
	let state: WindowState;

	beforeEach(() => {
		shell = new FakeWindowShell();
		state = createWindowState(shell);
	});

	describe('Initial State', () => {
		it('should start in main window mode with always-on-top disabled', () => {
			expect(state.isMiniPlayer).toBe(false);
			expect(state.isAlwaysOnTop).toBe(false);
		});

		it('should export a default singleton instance', () => {
			expect(windowState).toBeInstanceOf(WindowState);
			expect(windowState.isMiniPlayer).toBe(false);
		});
	});

	describe('isSupported', () => {
		it('should report support when the injected shell supports the platform', () => {
			expect(state.isSupported).toBe(true);
		});

		it('should report no support when the shell cannot manipulate the window', () => {
			expect(new WindowState(new WebWindowShell()).isSupported).toBe(false);
		});
	});

	describe('toggleMiniPlayer', () => {
		it('should enter mini mode and pin the window on top', async () => {
			await state.toggleMiniPlayer();

			expect(state.isMiniPlayer).toBe(true);
			expect(state.isAlwaysOnTop).toBe(true);
			expect(shell.enterMiniPlayerCallCount).toBe(1);
			expect(shell.lastDimensions).toEqual(MINI_WINDOW_DIMENSIONS);
		});

		it('should restore the main window when toggled a second time', async () => {
			await state.toggleMiniPlayer();
			await state.toggleMiniPlayer();

			expect(state.isMiniPlayer).toBe(false);
			expect(state.isAlwaysOnTop).toBe(false);
			expect(shell.restoreMainWindowCallCount).toBe(1);
		});

		it('should flip the flags only after the shell call resolves', async () => {
			let releaseEnter: (() => void) | undefined;
			const gate = new Promise<void>((resolve) => {
				releaseEnter = resolve;
			});
			const gatedShell: IWindowShell = {
				isSupported: true,
				enterMiniPlayer: async () => {
					await gate;
				},
				restoreMainWindow: async () => {},
				isAlwaysOnTop: async () => false,
				minimize: async () => {},
				toggleMaximize: async () => {},
				close: async () => {},
				isMaximized: async () => false,
				onMaximizedChange: async () => () => {},
				setTransparency: async () => {}
			};
			const gatedState = createWindowState(gatedShell);

			const pending = gatedState.toggleMiniPlayer();
			expect(gatedState.isMiniPlayer).toBe(false);
			expect(gatedState.isAlwaysOnTop).toBe(false);

			releaseEnter?.();
			await pending;

			expect(gatedState.isMiniPlayer).toBe(true);
			expect(gatedState.isAlwaysOnTop).toBe(true);
		});
	});

	describe('restore', () => {
		it('should exit mini mode and unpin the window', async () => {
			await state.toggleMiniPlayer();
			await state.restore();

			expect(state.isMiniPlayer).toBe(false);
			expect(state.isAlwaysOnTop).toBe(false);
			expect(shell.restoreMainWindowCallCount).toBe(1);
		});

		it('should be idempotent when not in mini mode', async () => {
			await state.restore();
			await state.restore();

			expect(state.isMiniPlayer).toBe(false);
			expect(shell.restoreMainWindowCallCount).toBe(0);
		});
	});

	describe('Unsupported Platforms', () => {
		it('should no-op on toggleMiniPlayer when the shell is unsupported', async () => {
			const unsupportedShell = new FakeWindowShell({ isSupported: false });
			const unsupportedState = createWindowState(unsupportedShell);

			await unsupportedState.toggleMiniPlayer();

			expect(unsupportedState.isMiniPlayer).toBe(false);
			expect(unsupportedState.isAlwaysOnTop).toBe(false);
			expect(unsupportedShell.enterMiniPlayerCallCount).toBe(0);
			expect(unsupportedShell.restoreMainWindowCallCount).toBe(0);
		});

		it('should no-op on toggleMiniPlayer with the web shell', async () => {
			const webState = createWindowState(new WebWindowShell());

			await webState.toggleMiniPlayer();

			expect(webState.isMiniPlayer).toBe(false);
			expect(webState.isAlwaysOnTop).toBe(false);
		});
	});

	describe('Default Shell Selection', () => {
		it('should fall back to the web shell outside a Tauri runtime', () => {
			expect(createDefaultWindowShell()).toBeInstanceOf(WebWindowShell);
		});
	});

	describe('Window controls', () => {
		it('should start in the restored (not maximized) state', () => {
			expect(state.isMaximized).toBe(false);
		});

		describe('minimize', () => {
			it('should delegate to the shell', async () => {
				await state.minimize();

				expect(shell.minimizeCallCount).toBe(1);
			});

			it('should no-op when the shell is unsupported', async () => {
				const unsupportedShell = new FakeWindowShell({ isSupported: false });
				const unsupportedState = createWindowState(unsupportedShell);

				await unsupportedState.minimize();

				expect(unsupportedShell.minimizeCallCount).toBe(0);
			});
		});

		describe('toggleMaximize', () => {
			it('should toggle the shell and mirror the new maximized state', async () => {
				await state.toggleMaximize();

				expect(shell.toggleMaximizeCallCount).toBe(1);
				expect(state.isMaximized).toBe(true);

				await state.toggleMaximize();

				expect(state.isMaximized).toBe(false);
			});

			it('should mirror the state even when the native event never arrives', async () => {
				const silentShell: IWindowShell = {
					isSupported: true,
					enterMiniPlayer: async () => {},
					restoreMainWindow: async () => {},
					isAlwaysOnTop: async () => false,
					minimize: async () => {},
					toggleMaximize: async () => {},
					close: async () => {},
					isMaximized: async () => true,
					onMaximizedChange: async () => () => {},
					setTransparency: async () => {}
				};
				const silentState = createWindowState(silentShell);

				await silentState.toggleMaximize();

				expect(silentState.isMaximized).toBe(true);
			});

			it('should no-op when the shell is unsupported', async () => {
				const unsupportedShell = new FakeWindowShell({ isSupported: false });
				const unsupportedState = createWindowState(unsupportedShell);

				await unsupportedState.toggleMaximize();

				expect(unsupportedShell.toggleMaximizeCallCount).toBe(0);
				expect(unsupportedState.isMaximized).toBe(false);
			});
		});

		describe('close', () => {
			it('should delegate to the shell', async () => {
				await state.close();

				expect(shell.closeCallCount).toBe(1);
			});

			it('should no-op when the shell is unsupported', async () => {
				const unsupportedShell = new FakeWindowShell({ isSupported: false });
				const unsupportedState = createWindowState(unsupportedShell);

				await unsupportedState.close();

				expect(unsupportedShell.closeCallCount).toBe(0);
			});
		});

		describe('watchMaximizedState', () => {
			it('should read the current state and mirror later OS-driven changes', async () => {
				shell.emitMaximizedChange(true);

				const unsubscribe = await state.watchMaximizedState();

				expect(state.isMaximized).toBe(true);
				expect(shell.onMaximizedChangeCallCount).toBe(1);

				shell.emitMaximizedChange(false);

				expect(state.isMaximized).toBe(false);

				unsubscribe();
			});

			it('should stop mirroring once unsubscribed', async () => {
				const unsubscribe = await state.watchMaximizedState();
				unsubscribe();

				shell.emitMaximizedChange(true);

				expect(state.isMaximized).toBe(false);
			});

			it('should return a no-op unsubscribe on the web shell', async () => {
				const webState = createWindowState(new WebWindowShell());

				const unsubscribe = await webState.watchMaximizedState();

				expect(typeof unsubscribe).toBe('function');
				expect(() => unsubscribe()).not.toThrow();
				expect(webState.isMaximized).toBe(false);
			});
		});
	});

	describe('Transparency', () => {
		it('should default transparencyEnabled and isTransparencyActive to false', () => {
			expect(state.transparencyEnabled).toBe(false);
			expect(state.isTransparencyActive).toBe(false);
		});

		it('should load initial transparencyEnabled from storage', () => {
			const storage = new FakeSettingsStorage({ windowTransparencyEnabled: true });
			const loaded = createWindowState(shell, storage);

			expect(loaded.transparencyEnabled).toBe(true);
			expect(loaded.isTransparencyActive).toBe(true);
		});

		it('should persist preference and call shell.setTransparency when toggled', async () => {
			const storage = new FakeSettingsStorage();
			const tracked = createWindowState(shell, storage);

			await tracked.setTransparencyEnabled(true);
			expect(tracked.transparencyEnabled).toBe(true);
			expect(tracked.isTransparencyActive).toBe(true);
			expect(storage.saveSettingsCalls).toEqual([{ windowTransparencyEnabled: true }]);
			expect(shell.setTransparencyCalls).toEqual([true]);

			await tracked.setTransparencyEnabled(false);
			expect(tracked.transparencyEnabled).toBe(false);
			expect(tracked.isTransparencyActive).toBe(false);
			expect(storage.saveSettingsCalls).toEqual([
				{ windowTransparencyEnabled: true },
				{ windowTransparencyEnabled: false }
			]);
			expect(shell.setTransparencyCalls).toEqual([true, false]);
		});

		it('should keep isTransparencyActive false on unsupported platforms', async () => {
			const unsupportedShell = new FakeWindowShell({ isSupported: false });
			const storage = new FakeSettingsStorage({ windowTransparencyEnabled: true });
			const unsupportedState = createWindowState(unsupportedShell, storage);

			expect(unsupportedState.transparencyEnabled).toBe(true);
			expect(unsupportedState.isTransparencyActive).toBe(false);

			await unsupportedState.setTransparencyEnabled(true);
			expect(unsupportedShell.setTransparencyCalls).toEqual([false]);
		});

		it('should sync transparency to the shell on startup', async () => {
			const storage = new FakeSettingsStorage({ windowTransparencyEnabled: true });
			const synced = createWindowState(shell, storage);

			await synced.syncTransparency();

			expect(shell.setTransparencyCalls).toEqual([true]);
		});

		it('should clear transparency on entering Mini-Player and reapply on restore', async () => {
			const storage = new FakeSettingsStorage({ windowTransparencyEnabled: true });
			const tracked = createWindowState(shell, storage);

			await tracked.toggleMiniPlayer();
			expect(tracked.isMiniPlayer).toBe(true);
			expect(tracked.transparencyEnabled).toBe(true);
			expect(tracked.isTransparencyActive).toBe(false);
			expect(shell.setTransparencyCalls).toEqual([false]);

			await tracked.toggleMiniPlayer();
			expect(tracked.isMiniPlayer).toBe(false);
			expect(tracked.isTransparencyActive).toBe(true);
			expect(shell.setTransparencyCalls).toEqual([false, true]);
		});

		it('should keep native effect off if transparency is enabled while in Mini-Player', async () => {
			const storage = new FakeSettingsStorage();
			const tracked = createWindowState(shell, storage);

			await tracked.toggleMiniPlayer();
			await tracked.setTransparencyEnabled(true);

			expect(tracked.transparencyEnabled).toBe(true);
			expect(tracked.isTransparencyActive).toBe(false);
			expect(shell.setTransparencyCalls).toEqual([false, false]);

			await tracked.restore();
			expect(tracked.isTransparencyActive).toBe(true);
			expect(shell.setTransparencyCalls).toEqual([false, false, true]);
		});

		it('should not enable transparency on restore when preference is disabled', async () => {
			const storage = new FakeSettingsStorage({ windowTransparencyEnabled: false });
			const tracked = createWindowState(shell, storage);

			await tracked.toggleMiniPlayer();
			await tracked.restore();

			expect(tracked.isTransparencyActive).toBe(false);
			expect(shell.setTransparencyCalls).toEqual([false]);
		});
	});
});
