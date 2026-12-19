import { MINI_WINDOW_DIMENSIONS, type IWindowShell } from '../domain/ports/window-shell.port';
import type { ISettingsStorage } from '../domain/ports/settings-storage.port';
import { LocalSettingsStorage } from '../adapters/storage/local-settings-storage';
import { TauriWindowShell, isTauriRuntimeAvailable } from '../adapters/window/tauri-window-shell';
import { WebWindowShell } from '../adapters/window/web-window-shell';

/**
 * Reactive state managing the compact Mini-Player window mode with Svelte 5 Runes ($state).
 * Owns no native logic: every window mutation is delegated to the injected IWindowShell,
 * and the flags only flip once the shell call resolves.
 */
export class WindowState {
	private readonly storage?: ISettingsStorage;
	public isMiniPlayer = $state(false);
	public isAlwaysOnTop = $state(false);
	public isMaximized = $state(false);
	private _transparencyEnabled = $state(false);

	public readonly isTransparencyActive = $derived(
		this.isSupported && this._transparencyEnabled && !this.isMiniPlayer
	);

	constructor(
		public readonly shell: IWindowShell,
		storage?: ISettingsStorage
	) {
		this.storage = storage;
		this._transparencyEnabled = storage?.loadSettings().windowTransparencyEnabled ?? false;
	}

	/** User preference for native Windows Acrylic transparency (off by default). */
	public get transparencyEnabled(): boolean {
		return this._transparencyEnabled;
	}

	/**
	 * Whether the current platform can manipulate the native window at all.
	 * `false` on the web build, where the shell is a safe no-op. UI that offers a
	 * window control must gate on this, otherwise it renders a control that
	 * visibly does nothing.
	 */
	public get isSupported(): boolean {
		return this.shell.isSupported;
	}

	/**
	 * Enters mini mode when in main window mode, and restores the main window otherwise.
	 * No-ops when the platform does not support native window manipulation.
	 */
	public async toggleMiniPlayer(): Promise<void> {
		if (!this.shell.isSupported) return;

		if (this.isMiniPlayer) {
			await this.restore();
			return;
		}

		// Mini-Player is never transparent: clear the native effect before shrinking.
		await this.shell.setTransparency(false);
		await this.shell.enterMiniPlayer(MINI_WINDOW_DIMENSIONS);
		this.isMiniPlayer = true;
		this.isAlwaysOnTop = true;
	}

	/**
	 * Restores the main window. Idempotent: does nothing when not in mini mode.
	 */
	public async restore(): Promise<void> {
		if (!this.isMiniPlayer) return;

		await this.shell.restoreMainWindow();
		this.isMiniPlayer = false;
		this.isAlwaysOnTop = false;

		if (this._transparencyEnabled) {
			await this.shell.setTransparency(true);
		}
	}

	/**
	 * Updates the transparency preference, persists it, and syncs the native window effect.
	 * While in Mini-Player or on unsupported platforms, the native effect stays off.
	 */
	public async setTransparencyEnabled(enabled: boolean): Promise<void> {
		this._transparencyEnabled = enabled;
		this.storage?.saveSettings({ windowTransparencyEnabled: enabled });
		await this.shell.setTransparency(this.isTransparencyActive);
	}

	/**
	 * Synchronizes the native transparency effect with the current reactive state.
	 * Intended to be called once on desktop startup.
	 */
	public async syncTransparency(): Promise<void> {
		await this.shell.setTransparency(this.isTransparencyActive);
	}

	/**
	 * Sends the window to the taskbar. No-ops when the platform cannot manipulate the window.
	 */
	public async minimize(): Promise<void> {
		if (!this.shell.isSupported) return;

		await this.shell.minimize();
	}

	/**
	 * Toggles the window between maximized and restored, and mirrors the resulting state.
	 *
	 * The state is read back after the toggle instead of being flipped locally: the OS is
	 * the owner of the answer (a maximize can be refused while the mini window is
	 * non-resizable), and the read also covers a dropped native event.
	 */
	public async toggleMaximize(): Promise<void> {
		if (!this.shell.isSupported) return;

		await this.shell.toggleMaximize();
		this.isMaximized = await this.shell.isMaximized();
	}

	/**
	 * Requests a close. On the desktop the Rust side turns it into hide-to-tray, so this
	 * never terminates the app on its own.
	 */
	public async close(): Promise<void> {
		if (!this.shell.isSupported) return;

		await this.shell.close();
	}

	/**
	 * Keeps {@link isMaximized} in sync with the native window and returns the unsubscribe.
	 *
	 * The OS can maximize or restore without the app asking (`Win+Up`, drag-to-snap, the
	 * native double-click), so the strip cannot rely on its own buttons to know the state.
	 * The current value is read on subscribe; later changes arrive through the shell.
	 *
	 * Returns a no-op unsubscribe when the platform cannot manipulate the window.
	 */
	public async watchMaximizedState(): Promise<() => void> {
		if (!this.shell.isSupported) return () => {};

		this.isMaximized = await this.shell.isMaximized();

		return this.shell.onMaximizedChange((maximized) => {
			this.isMaximized = maximized;
		});
	}
}

/**
 * Selects the shell matching the current runtime: Tauri on desktop, safe no-op on the web.
 */
export function createDefaultWindowShell(): IWindowShell {
	return isTauriRuntimeAvailable() ? new TauriWindowShell() : new WebWindowShell();
}

/**
 * Factory function to create isolated WindowState instances (useful for testing or sub-contexts).
 */
export function createWindowState(
	shell: IWindowShell = createDefaultWindowShell(),
	storage?: ISettingsStorage
): WindowState {
	return new WindowState(shell, storage);
}

/**
 * Global singleton reactive window state instance for the application.
 */
export const windowState = createWindowState(
	createDefaultWindowShell(),
	new LocalSettingsStorage()
);
