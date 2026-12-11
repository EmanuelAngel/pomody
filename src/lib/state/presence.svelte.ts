import { NoopPresenceProvider } from '../adapters/presence/noop-presence-provider';
import { TauriPresenceProvider } from '../adapters/presence/tauri-presence-provider';
import { LocalSettingsStorage } from '../adapters/storage/local-settings-storage';
import { isTauriRuntimeAvailable } from '../adapters/window/tauri-window-shell';
import type {
	IPresenceProvider,
	PresenceActivity,
	PresenceConnectionStatus
} from '../domain/ports/presence-provider.port';
import type { ISettingsStorage } from '../domain/ports/settings-storage.port';
import type { Unsubscribe } from '../domain/timer/timer-fsm';
import { t } from './locale.svelte';
import { tasksState as defaultTasksState, type TasksState } from './tasks.svelte';
import { timerState as defaultTimerState, type TimerState } from './timer.svelte';

/** Debounce before forwarding changes to Discord IPC (~1 s to absorb rapid skips). */
const PRESENCE_DEBOUNCE_MS = 1000;

/** Tolerance for `blockEndsAt` jitter across normal 1-second ticks. */
const ENDS_AT_TOLERANCE_MS = 2000;

export interface PresenceStateOptions {
	readonly provider?: IPresenceProvider;
	readonly settingsStorage?: ISettingsStorage;
	readonly timer?: Pick<TimerState, 'snapshot' | 'blockEndsAt' | 'subscribe'>;
	readonly tasks?: Pick<TasksState, 'activeTask'>;
}

function isSameActivity(a: PresenceActivity | null, b: PresenceActivity | null): boolean {
	if (a === null || b === null) {
		return a === b;
	}
	return (
		a.details === b.details &&
		a.state === b.state &&
		Math.abs(a.endsAtMs - b.endsAtMs) <= ENDS_AT_TOLERANCE_MS
	);
}

/**
 * Reactive state coordinating Discord Rich Presence with the timer, active task, and locale.
 * Off by default and hidden outside Windows desktop (`isSupported === false`).
 */
export class PresenceState {
	private readonly provider: IPresenceProvider;
	private readonly settingsStorage: ISettingsStorage;
	private readonly timer: Pick<TimerState, 'snapshot' | 'blockEndsAt' | 'subscribe'>;
	private readonly tasks: Pick<TasksState, 'activeTask'>;

	private _enabled = $state(false);
	private _showTask = $state(false);
	private _status = $state<PresenceConnectionStatus>('idle');

	private unsubscribeTimer: Unsubscribe | null = null;
	private debounceHandle: ReturnType<typeof setTimeout> | null = null;
	private hasSynced = false;
	private lastDesired: PresenceActivity | null = null;
	private revision = 0;

	constructor(options: PresenceStateOptions = {}) {
		this.provider =
			options.provider ??
			(isTauriRuntimeAvailable() ? new TauriPresenceProvider() : new NoopPresenceProvider());
		this.settingsStorage = options.settingsStorage ?? new LocalSettingsStorage();
		this.timer = options.timer ?? defaultTimerState;
		this.tasks = options.tasks ?? defaultTasksState;

		const settings = this.settingsStorage.loadSettings();
		this._enabled = settings.discordPresenceEnabled;
		this._showTask = settings.discordPresenceShowTask;
	}

	public get isSupported(): boolean {
		return this.provider.isSupported;
	}

	public get enabled(): boolean {
		return this._enabled;
	}

	public get showTask(): boolean {
		return this._showTask;
	}

	public get status(): PresenceConnectionStatus {
		return this._status;
	}

	public setEnabled(enabled: boolean): void {
		if (this._enabled === enabled) return;
		this._enabled = enabled;
		this.settingsStorage.saveSettings({ discordPresenceEnabled: enabled });

		if (!this.isSupported) return;

		if (!enabled) {
			this.teardownSession();
			return;
		}

		this.sync(true);
	}

	public setShowTask(showTask: boolean): void {
		if (this._showTask === showTask) return;
		this._showTask = showTask;
		this.settingsStorage.saveSettings({ discordPresenceShowTask: showTask });

		if (this._enabled && this.isSupported) {
			this.sync(true);
		}
	}

	public start(): void {
		if (!this.isSupported || this.unsubscribeTimer !== null) return;
		this.unsubscribeTimer = this.timer.subscribe(() => {
			this.sync();
		});
		if (this._enabled) {
			this.sync();
		}
	}

	public stop(): void {
		if (this.unsubscribeTimer !== null) {
			this.unsubscribeTimer();
			this.unsubscribeTimer = null;
		}
		if (this.isSupported) {
			this.teardownSession();
		}
	}

	public async refreshStatus(): Promise<void> {
		if (!this.isSupported || !this._enabled) return;
		const rev = this.revision;
		const next = await this.provider.getStatus();
		if (rev === this.revision && this._enabled) {
			this._status = next;
		}
	}

	/**
	 * Evaluates the current `(state, mode, blockEndsAt, visibleTask, locale)` tuple and
	 * schedules a debounced IPC update only when the payload actually changed.
	 */
	public sync(immediate = false): void {
		if (!this.isSupported || !this._enabled) return;

		const next = this.buildDesiredActivity();
		if (this.hasSynced && isSameActivity(next, this.lastDesired)) {
			return;
		}

		this.hasSynced = true;
		this.lastDesired = next;
		this.cancelDebounce();

		if (immediate) {
			void this.flush(next);
			return;
		}

		this.debounceHandle = setTimeout(() => {
			this.debounceHandle = null;
			void this.flush(next);
		}, PRESENCE_DEBOUNCE_MS);
	}

	private buildDesiredActivity(): PresenceActivity | null {
		const snapshot = this.timer.snapshot;
		const endsAtMs = this.timer.blockEndsAt;

		if (snapshot.state !== 'running' || endsAtMs === null) {
			return null;
		}

		if (snapshot.mode === 'focus') {
			const focusLabel = t.presence_focus();
			if (this._showTask) {
				const taskTitle = this.tasks.activeTask?.title.trim() ?? '';
				if (taskTitle.length > 0) {
					return { details: taskTitle, state: focusLabel, endsAtMs };
				}
			}
			return { details: focusLabel, endsAtMs };
		}

		return { details: t.presence_break(), endsAtMs };
	}

	private async flush(activity: PresenceActivity | null): Promise<void> {
		const rev = ++this.revision;
		const nextStatus =
			activity !== null
				? await this.provider.setActivity(activity)
				: await this.provider.clearActivity();

		if (rev === this.revision && this._enabled) {
			this._status = nextStatus;
		}
	}

	private teardownSession(): void {
		this.cancelDebounce();
		this.revision += 1;
		this.hasSynced = false;
		this.lastDesired = null;
		this._status = 'idle';
		void this.provider.disconnect();
	}

	private cancelDebounce(): void {
		if (this.debounceHandle !== null) {
			clearTimeout(this.debounceHandle);
			this.debounceHandle = null;
		}
	}
}

export const presenceState = new PresenceState();
