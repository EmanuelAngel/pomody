import { DEFAULT_TIMER_CONFIG, type TimerConfig } from '../timer/timer-fsm';
import { DEFAULT_ILLUSTRATION_ID, type IllustrationId } from '../illustration/illustration-catalog';

export type Theme = 'dark' | 'dawn' | 'oled';

export const THEMES: readonly Theme[] = ['dark', 'dawn', 'oled'] as const;

/**
 * Preferences of the living companion illustration shown behind the timer.
 */
export interface IllustrationSettings {
	/** Master switch. Off by default: the illustration is opt-in. */
	readonly enabled: boolean;
	/** Ambient motion switch. When off, the scene stays static. */
	readonly motionEnabled: boolean;
	/** Hides the illustration while a focus block is running. */
	readonly hideWhileFocusing: boolean;
	readonly selectedId: IllustrationId;
}

export const DEFAULT_ILLUSTRATION_SETTINGS: IllustrationSettings = Object.freeze({
	enabled: false,
	motionEnabled: true,
	hideWhileFocusing: false,
	selectedId: DEFAULT_ILLUSTRATION_ID
});

/**
 * User configuration preferences for Pomody.
 */
export interface UserSettings {
	readonly timer: TimerConfig;
	readonly soundEnabled: boolean;
	readonly revitalizationEnabled: boolean;
	/** Global switch of the distraction detector. Off by default: the user opts in. */
	readonly distractionDetectorEnabled: boolean;
	/** Opt-in switch for Discord Rich Presence (Windows desktop only). Off by default. */
	readonly discordPresenceEnabled: boolean;
	/** Whether Discord Rich Presence includes the active task title during focus. Off by default. */
	readonly discordPresenceShowTask: boolean;
	/**
	 * Whether a finished block announces itself while the user is elsewhere. On by default:
	 * the audio chime alone is lost when Pomody is behind another window.
	 */
	readonly blockNotificationsEnabled: boolean;
	/**
	 * Whether the main view shows the estimated wall-clock end time of the current block.
	 * Off by default: the label is opt-in, and payloads stored before this setting existed stay off.
	 */
	readonly blockEndTimeEnabled: boolean;
	/**
	 * Whether native Windows Acrylic transparency is enabled for the main desktop window.
	 * Off by default, desktop-only, and never applied while the Mini-Player is active.
	 */
	readonly windowTransparencyEnabled: boolean;
	readonly theme: Theme;
	readonly illustration: IllustrationSettings;
}

/**
 * Default fallback configuration for user settings.
 */
export const DEFAULT_USER_SETTINGS: UserSettings = Object.freeze({
	timer: DEFAULT_TIMER_CONFIG,
	soundEnabled: true,
	revitalizationEnabled: true,
	distractionDetectorEnabled: false,
	discordPresenceEnabled: false,
	discordPresenceShowTask: false,
	blockNotificationsEnabled: true,
	blockEndTimeEnabled: false,
	windowTransparencyEnabled: false,
	theme: 'dark',
	illustration: DEFAULT_ILLUSTRATION_SETTINGS
});

/**
 * Pure domain port defining operations to load, save, and reset user preferences.
 */
export interface ISettingsStorage {
	/**
	 * Loads persisted user settings, falling back to defaults for any missing/corrupt values.
	 */
	loadSettings(): UserSettings;

	/**
	 * Persists a partial or full set of user settings.
	 */
	saveSettings(patch: Partial<UserSettings>): void;

	/**
	 * Clears stored settings and restores defaults.
	 */
	resetSettings(): void;
}
