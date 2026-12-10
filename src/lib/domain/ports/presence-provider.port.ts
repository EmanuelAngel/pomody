/**
 * Connection status reported by the presence bridge for the discrete Settings status line.
 * - `idle`: presence is disabled or has not attempted a connection yet.
 * - `connected`: IPC handshake with Discord succeeded.
 * - `disconnected`: Discord is not running or the IPC connection failed.
 */
export type PresenceConnectionStatus = 'idle' | 'connected' | 'disconnected';

/**
 * Payload sent to the presence provider while a focus or break block is running.
 * Countdown (`endsAtMs`) is always included; text follows the active app locale.
 */
export interface PresenceActivity {
	/** Primary line shown in Discord (task title when opted in, otherwise mode label). */
	readonly details: string;
	/** Optional secondary line (mode label when `details` carries the active task title). */
	readonly state?: string;
	/** Unix timestamp in milliseconds when the current block ends (`blockEndsAt`). */
	readonly endsAtMs: number;
}

/**
 * Outbound port for Rich Presence integrations (Discord RPC).
 *
 * The Web adapter reports `isSupported = false` and degrades every call to a safe no-op
 * without throwing. Failures on desktop never propagate to the timer.
 */
export interface IPresenceProvider {
	/** True only on desktop platforms where Discord IPC is supported (Windows). */
	readonly isSupported: boolean;

	/** Publishes or updates the active presence and returns the latest connection status. */
	setActivity(activity: PresenceActivity): Promise<PresenceConnectionStatus>;

	/** Clears the active presence (e.g. paused, idle, or waiting) without closing the session. */
	clearActivity(): Promise<PresenceConnectionStatus>;

	/** Clears presence, closes the IPC connection, and shuts down the background worker. */
	disconnect(): Promise<void>;

	/** Returns the current connection status of the background worker. */
	getStatus(): Promise<PresenceConnectionStatus>;
}
