import { NoopBlockNotifier } from '../adapters/notification/noop-block-notifier';
import { SonnerBlockToast } from '../adapters/notification/sonner-block-toast';
import { TauriBlockNotifier } from '../adapters/notification/tauri-block-notifier';
import { LocalSettingsStorage } from '../adapters/storage/local-settings-storage';
import { isTauriRuntimeAvailable } from '../adapters/window/tauri-window-shell';
import type { BlockNotice, IBlockNotifier } from '../domain/ports/block-notifier.port';
import type { BlockToast, BlockToastHandle } from '../domain/ports/block-toast.port';
import type { ISettingsStorage } from '../domain/ports/settings-storage.port';
import {
	calculateNextCycleStep,
	type DomainEvent,
	type TimerConfig,
	type TimerMode,
	type TimerSnapshot,
	type Unsubscribe
} from '../domain/timer/timer-fsm';
import type { BlockCompletedEvent } from '../domain/events/block-completed.event';
import { formatSessionDuration, type SessionSummary } from '../domain/planning/session-summary';
import { t } from '$lib/state/locale.svelte';
import { windowState } from './windowState.svelte';
import { timerState } from './timer.svelte';
import { planningState } from './planning.svelte';

/**
 * The slice of the session plan this state needs: whether a completed block ends the session,
 * and when a session ends naturally. `PlanningState` satisfies it.
 */
export interface BlockNoticeSessionSource {
	endsSession(event: BlockCompletedEvent): boolean;
	onSessionCompleted(listener: (summary: SessionSummary) => void): () => void;
}

/**
 * The slice of the timer this state needs: when a block completed, how long the cycle is,
 * and when the timer leaves the completed state. Both `TimerFSM` and `TimerState` satisfy
 * it, so tests drive a real FSM.
 */
export interface BlockNoticeTimerSource {
	readonly config: Pick<TimerConfig, 'roundsBeforeLongBreak'>;
	readonly snapshot: TimerSnapshot;
	subscribe(subscriber: (snapshot: TimerSnapshot) => void): Unsubscribe;
	onEvent(subscriber: (event: DomainEvent) => void): Unsubscribe;
}

export interface BlockNoticeStateOptions {
	/** The timer whose completions are announced. Required: nothing else knows the cycle. */
	readonly timer: BlockNoticeTimerSource;
	readonly settingsStorage?: ISettingsStorage;
	readonly notifier?: IBlockNotifier;
	readonly toast?: BlockToast;
	/** True while the window is hidden or unfocused. Injected so Node tests never touch the DOM. */
	readonly isWindowUnattended?: () => boolean;
	/** True while the window stays on top (Mini-Player), where the phase change is already visible. */
	readonly isAlwaysOnTop?: () => boolean;
	/**
	 * The session plan whose natural end is announced. Optional: without it the state only
	 * announces block ends, exactly as before sessions existed.
	 */
	readonly session?: BlockNoticeSessionSource;
}

/** DOM-only predicate of "the user is not looking at Pomody" (spec S2). */
function isWindowUnattended(): boolean {
	if (typeof document === 'undefined') {
		return false;
	}

	return document.visibilityState === 'hidden' || !document.hasFocus();
}

/**
 * Reactive state of the block-end notifier (Svelte 5 Runes): the switch, the permission
 * outcome, and the announcement of a finished block.
 *
 * It owns no native logic and no persistence format: every read and write goes through the
 * injected ports, exactly like `DistractionState`. The rule it enforces is one line: a
 * natural completion notifies only while the user cannot see the window, and never while
 * an always-on-top window is already showing the phase change.
 *
 * The in-app toast joins this same state, so both channels share the switch and the
 * predicate instead of duplicating them, and the toast is the one that survives until the
 * user comes back: it is dismissed when the timer leaves `completed`.
 */
export class BlockNoticeState {
	private readonly settingsStorage: ISettingsStorage;
	private readonly notifier: IBlockNotifier;
	private readonly toast: BlockToast;
	private readonly timer: BlockNoticeTimerSource;
	private readonly isWindowUnattended: () => boolean;
	private readonly isAlwaysOnTop: () => boolean;
	private readonly session: BlockNoticeSessionSource | null;
	private readonly unsubscribe: Unsubscribe;
	private readonly unsubscribeSnapshot: Unsubscribe;
	private readonly unsubscribeSession: Unsubscribe | null;

	private _enabled = $state<boolean>(false);
	private _permissionDenied = $state<boolean>(false);

	/** Handle of the toast on screen, so the next transition can take it back. */
	private liveToast: BlockToastHandle | null = null;

	constructor(options: BlockNoticeStateOptions) {
		this.settingsStorage = options.settingsStorage ?? new LocalSettingsStorage();
		this.notifier = options.notifier ?? createDefaultBlockNotifier();
		this.toast = options.toast ?? new SonnerBlockToast();
		this.timer = options.timer;
		this.isWindowUnattended = options.isWindowUnattended ?? isWindowUnattended;
		this.isAlwaysOnTop = options.isAlwaysOnTop ?? (() => windowState.isAlwaysOnTop);

		// Seed the persisted switch eagerly, like `distractionState`: the Behavior panel
		// renders it on first paint, so a persisted OFF must be visible before any mount.
		this._enabled = this.settingsStorage.loadSettings().blockNotificationsEnabled;

		this.session = options.session ?? null;
		this.unsubscribe = this.timer.onEvent((event) => this.handleEvent(event));
		this.unsubscribeSnapshot = this.timer.subscribe((snapshot) => this.handleSnapshot(snapshot));
		this.unsubscribeSession =
			this.session?.onSessionCompleted((summary) => this.handleSessionCompleted(summary)) ?? null;
	}

	public get enabled(): boolean {
		return this._enabled;
	}

	/** True only after the user asked for notifications and the OS refused. */
	public get permissionDenied(): boolean {
		return this._permissionDenied;
	}

	/** Unsubscribes from the timer. The app has no use for it; tests keep them isolated. */
	public dispose(): void {
		this.unsubscribe();
		this.unsubscribeSnapshot();
		this.unsubscribeSession?.();
		this.dismissToast();
	}

	/**
	 * Persists the switch and, when turning it on, asks the OS for the permission.
	 *
	 * The switch moves immediately and snaps back if the OS refuses: a denial is not a soft
	 * failure (spec S5). Waiting for the answer first would leave the thumb still while the
	 * user already clicked, and a switch that stays on over a denied permission tells the
	 * user they will be notified when they will not.
	 */
	public setEnabled(enabled: boolean): void {
		if (!enabled) {
			this._enabled = false;
			this._permissionDenied = false;
			this.settingsStorage.saveSettings({ blockNotificationsEnabled: false });
			return;
		}

		this._enabled = true;
		this._permissionDenied = false;
		this.settingsStorage.saveSettings({ blockNotificationsEnabled: true });

		if (!this.notifier.isSupported) {
			// The web has no OS channel to ask for: the in-app toast is the whole story.
			return;
		}

		void this.confirmPermission();
	}

	/**
	 * Asks the OS once per user opt-in and reverts the switch when it refuses.
	 *
	 * `_enabled` is re-read after the await because the user may have turned the switch off
	 * while the dialog was open; a late denial must not resurrect the denial flag.
	 */
	private async confirmPermission(): Promise<void> {
		let granted: boolean;
		try {
			granted = await this.notifier.requestPermission();
		} catch {
			granted = false;
		}

		if (granted || !this._enabled) {
			return;
		}

		this._enabled = false;
		this._permissionDenied = true;
		this.settingsStorage.saveSettings({ blockNotificationsEnabled: false });
	}

	/**
	 * Announces a completed block through the OS channel (spec S1, S2, S6).
	 *
	 * `skip` emits `block-skipped` instead, so a skipped block never announces: the user
	 * is already there, choosing the next phase.
	 */
	private handleEvent(event: DomainEvent): void {
		if (event.type !== 'block-completed' || !this._enabled) {
			return;
		}

		// The last block of a plan ends the session: the session notice replaces its next-phase notice.
		if (this.session?.endsSession(event)) {
			return;
		}

		if (!this.canAnnounce()) {
			return;
		}

		const step = calculateNextCycleStep(
			event.mode,
			event.round,
			this.timer.config.roundsBeforeLongBreak
		);
		this.announce(buildNotice(event.mode, step.nextMode));
	}

	/**
	 * Announces a natural end of the session (spec S4), through the same channels and under the same
	 * gating as a block end. The session notice names the focus done, never a next phase.
	 */
	private handleSessionCompleted(summary: SessionSummary): void {
		if (!this.canAnnounce()) {
			return;
		}

		this.announce(buildSessionNotice(summary));
	}

	/** The one predicate both kinds of notice share: switch on, window unattended, not on top. */
	private canAnnounce(): boolean {
		return this._enabled && !this.isAlwaysOnTop() && this.isWindowUnattended();
	}

	private announce(notice: BlockNotice): void {
		this.showToast(notice);

		try {
			void Promise.resolve(this.notifier.notify(notice)).catch(() => {
				// A lost notice must never break the end of a block (spec S3).
			});
		} catch {
			// A backend that throws synchronously is just as lost, and even less loud.
		}
	}

	/**
	 * Takes the toast back as soon as the timer leaves `completed`.
	 *
	 * That single condition covers the three ways out: starting the next block, resetting
	 * the current one, and skipping it. Subscribing to the snapshot (and not to the events)
	 * is what makes `start` and `reset` dismiss a notice the events never announce.
	 */
	private handleSnapshot(snapshot: TimerSnapshot): void {
		if (this.liveToast !== null && snapshot.state !== 'completed') {
			this.dismissToast();
		}
	}

	private showToast(notice: BlockNotice): void {
		this.dismissToast();

		try {
			this.liveToast = this.toast.show(notice);
		} catch {
			// A toast that cannot be drawn is a lost toast, never a broken block.
			this.liveToast = null;
		}
	}

	private dismissToast(): void {
		const handle = this.liveToast;
		if (handle === null) {
			return;
		}

		this.liveToast = null;

		try {
			this.toast.dismiss(handle);
		} catch {
			// A stale handle is a no-op by contract; nothing to do if a backend disagrees.
		}
	}
}

/** Title names what ended; body names what the timer will start next (spec S6). */
function buildNotice(completed: TimerMode, next: TimerMode): BlockNotice {
	return {
		title: titleFor(completed),
		body: bodyFor(next)
	};
}

/**
 * Title names what ended the session; the body names what the user did in it. Every focus block
 * done reads as a count and a total time, a partial plan as done-of-total.
 */
function buildSessionNotice(summary: SessionSummary): BlockNotice {
	const duration = formatSessionDuration(summary.focusSeconds);
	let body: string;

	if (summary.focusDone < summary.focusTotal) {
		body = t.session_notice_body_partial({
			done: summary.focusDone,
			total: summary.focusTotal,
			duration
		});
	} else if (summary.focusTotal === 1) {
		body = t.session_notice_body_one({ duration });
	} else {
		body = t.session_notice_body_all({ count: summary.focusTotal, duration });
	}

	return { title: t.session_notice_title(), body };
}

function titleFor(mode: TimerMode): string {
	switch (mode) {
		case 'focus':
			return t.block_notice_title_focus();
		case 'shortBreak':
			return t.block_notice_title_short_break();
		case 'longBreak':
			return t.block_notice_title_long_break();
	}
}

function bodyFor(mode: TimerMode): string {
	switch (mode) {
		case 'focus':
			return t.block_notice_body_focus();
		case 'shortBreak':
			return t.block_notice_body_short_break();
		case 'longBreak':
			return t.block_notice_body_long_break();
	}
}

/**
 * Selects the notice channel matching the current runtime, mirroring
 * `createDefaultDistractionNotifier`.
 */
export function createDefaultBlockNotifier(): IBlockNotifier {
	return isTauriRuntimeAvailable() ? new TauriBlockNotifier() : new NoopBlockNotifier();
}

/** Factory for isolated instances (tests, sub-contexts). */
export function createBlockNoticeState(options: BlockNoticeStateOptions): BlockNoticeState {
	return new BlockNoticeState(options);
}

/**
 * Global singleton consumed by the Behavior panel and, from PR 2, by the toast host.
 * It is wired to `timerState` here and nowhere else: the app already has one timer.
 */
export const blockNoticeState = createBlockNoticeState({
	timer: timerState,
	session: planningState
});
