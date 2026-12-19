import { SvelteDate, SvelteMap, SvelteSet } from 'svelte/reactivity';
import type {
	PlanTargetMode,
	PlanBlock,
	SessionPlan
} from '../domain/planning/session-plan.entity';
import {
	calculateSessionBudgetByBlocks,
	calculateSessionBudgetByEndTime,
	assignTaskToBlock,
	unassignTaskFromBlock,
	updateBlockStatus,
	validateSessionPlan
} from '../domain/planning/session-plan.entity';
import type { DomainEvent, TimerConfig, TimerMode } from '../domain/timer/timer-fsm';
import { validateTimerConfig } from '../domain/timer/timer-fsm';
import {
	clampCadence,
	isCadenceWithinLimits,
	type CadenceValues
} from '../domain/planning/cadence-preset.entity';
import type { ISessionPlanRepository } from '../domain/ports/session-plan-repository.port';
import { LocalStoragePlanRepository } from '../adapters/storage/local-session-plan-repository';
import type { IActivityRecorder } from '../domain/ports/activity-log-repository.port';
import { formatCadence } from '../domain/activity/activity-log-entry.entity';
import type { BlockCompletedEvent } from '../domain/events/block-completed.event';
import { summarizeSession, type SessionSummary } from '../domain/planning/session-summary';
import { TimerState, timerState as defaultTimerState } from './timer.svelte';
import { TasksState, tasksState as defaultTasksState } from './tasks.svelte';

export interface PlanningStateDependencies {
	repository?: ISessionPlanRepository;
	timerState?: TimerState;
	tasksState?: TasksState;
}

/**
 * Computes default target end time string (2 hours from now) formatted as HH:mm.
 */
function getDefaultTargetEndTime(now = new SvelteDate()): string {
	const target = new SvelteDate(now.getTime() + 2 * 60 * 60 * 1000);
	const hours = String(target.getHours()).padStart(2, '0');
	const minutes = String(target.getMinutes()).padStart(2, '0');
	return `${hours}:${minutes}`;
}

/**
 * Parses an HH:mm string into a timestamp for the base date.
 */
function parseTimeToTimestamp(timeStr: string, baseDate = new SvelteDate()): number {
	const trimmed = timeStr.trim();
	const parts = trimmed.split(':');
	let hours = parseInt(parts[0], 10);
	let minutes = parseInt(parts[1], 10);
	if (!Number.isFinite(hours) || hours < 0 || hours > 23) {
		hours = 0;
	}
	if (!Number.isFinite(minutes) || minutes < 0 || minutes > 59) {
		minutes = 0;
	}
	const d = new SvelteDate(baseDate.getTime());
	d.setHours(hours, minutes, 0, 0);
	return d.getTime();
}

/** Position of the active session in its focus blocks: `current` of `total`. */
export interface SessionProgress {
	readonly current: number;
	readonly total: number;
}

export type { SessionSummary };

/**
 * Reactive state store managing Session Planning and Timer Lifecycle orchestration
 * with Svelte 5 Runes ($state, $derived).
 */
export class PlanningState {
	private readonly repository: ISessionPlanRepository;
	private timerState?: TimerState;
	private tasksState?: TasksState;
	private _timerUnsubscribe?: () => void;
	private _tasksUnsubscribe?: () => void;

	private _targetMode = $state<PlanTargetMode>('blocks');
	private _blockCount = $state<number>(4);
	private _focusMinutes = $state<number>(25);
	private _shortBreakMinutes = $state<number>(5);
	private _longBreakMinutes = $state<number>(15);
	private _longBreakInterval = $state<number>(4);
	private _targetEndTime = $state<string>(getDefaultTargetEndTime());
	private _scheduledStartTime = $state<string>('now');
	private _draftTaskAssignments = $state<Map<number, string>>(new SvelteMap());
	private _activePlan = $state<SessionPlan | null>(null);
	private _isLoading = $state<boolean>(false);
	private _isLoaded = $state<boolean>(false);
	private _activeBlockIndex = $state<number>(0);
	private _completedBlockIndex: number | null = null;
	/**
	 * The last block-completed event the plan settled, with its answer taken before the plan
	 * advanced. Lets every subscriber ask `endsSession` after the fact, whichever runs first.
	 * Matched by identity: the timer hands the same event object to all of its subscribers.
	 */
	private _settledCompletion: {
		readonly event: BlockCompletedEvent;
		readonly endsSession: boolean;
	} | null = null;
	private readonly sessionCompletedListeners = new SvelteSet<(summary: SessionSummary) => void>();

	public readonly targetMode = $derived.by<PlanTargetMode>(() => this._targetMode);
	public readonly blockCount = $derived.by<number>(() => this._blockCount);
	public readonly focusMinutes = $derived.by<number>(() => this._focusMinutes);
	public readonly shortBreakMinutes = $derived.by<number>(() => this._shortBreakMinutes);
	public readonly longBreakMinutes = $derived.by<number>(() => this._longBreakMinutes);
	public readonly longBreakInterval = $derived.by<number>(() => this._longBreakInterval);
	public readonly targetEndTime = $derived.by<string>(() => this._targetEndTime);
	public readonly scheduledStartTime = $derived.by<string>(() => this._scheduledStartTime);
	public readonly draftTaskAssignments = $derived.by<ReadonlyMap<number, string>>(
		() => this._draftTaskAssignments
	);
	public readonly isLoading = $derived.by<boolean>(() => this._isLoading);
	public readonly isLoaded = $derived.by<boolean>(() => this._isLoaded);

	public readonly activePlan = $derived.by<SessionPlan | null>(() => this._activePlan);

	public readonly isPlanCompleted = $derived.by<boolean>(() => {
		if (this._activePlan === null || this._activePlan.blocks.length === 0) {
			return false;
		}
		return this._activePlan.blocks.every((b) => b.status === 'completed' || b.status === 'skipped');
	});

	public readonly isSessionActive = $derived.by<boolean>(() => {
		return this._activePlan !== null && !this.isPlanCompleted;
	});

	public readonly activeBlockIndex = $derived.by<number>(() => this._activeBlockIndex);

	public readonly activeBlock = $derived.by<PlanBlock | null>(() => {
		if (this._activePlan === null || this._activePlan.blocks.length === 0) {
			return null;
		}
		return this._activePlan.blocks[this._activeBlockIndex] ?? null;
	});

	/**
	 * Where the active session stands, counted in focus blocks only (a plan lists its breaks as
	 * blocks of their own, so 4 focus blocks are 7 plan blocks). `current` is the focus block
	 * being run, or the one just finished while the session sits on the break after it.
	 * `null` whenever no session is active: a completed plan is not a session in progress.
	 */
	public readonly sessionProgress = $derived.by<SessionProgress | null>(() => {
		const plan = this._activePlan;
		if (plan === null || !this.isSessionActive) {
			return null;
		}

		const focusBlocks = plan.blocks.filter((block) => block.mode === 'focus');
		const finished = focusBlocks.filter(
			(block) => block.status === 'completed' || block.status === 'skipped'
		).length;
		const running = this.activeBlock?.mode === 'focus' ? 1 : 0;

		return {
			current: Math.min(finished + running, focusBlocks.length),
			total: focusBlocks.length
		};
	});

	public readonly currentSessionConfig = $derived.by<TimerConfig>(() => ({
		focusDurationSeconds: this._focusMinutes * 60,
		shortBreakDurationSeconds: this._shortBreakMinutes * 60,
		longBreakDurationSeconds: this._longBreakMinutes * 60,
		roundsBeforeLongBreak: this._longBreakInterval
	}));

	public readonly projectedPlan = $derived.by<SessionPlan>(() => {
		if (this._activePlan !== null) {
			return this._activePlan;
		}
		return this.buildPlanFromDraft();
	});

	public readonly totalFocusMinutes = $derived.by<number>(() => {
		const plan = this.projectedPlan;
		const focusSeconds = plan.blocks
			.filter((b) => b.mode === 'focus')
			.reduce((acc, b) => acc + b.durationSeconds, 0);
		return Math.round(focusSeconds / 60);
	});

	public readonly totalBreakMinutes = $derived.by<number>(() => {
		const plan = this.projectedPlan;
		const breakSeconds = plan.blocks
			.filter((b) => b.mode !== 'focus')
			.reduce((acc, b) => acc + b.durationSeconds, 0);
		return Math.round(breakSeconds / 60);
	});

	public readonly estimatedFinishTimestamp = $derived.by<number>(() => {
		const plan = this.projectedPlan;
		return (
			plan.targetEndTimestamp ??
			(plan.scheduledStartTimestamp ?? Date.now()) +
				plan.blocks.reduce((acc, b) => acc + b.durationSeconds, 0) * 1000 +
				plan.freeMarginSeconds * 1000
		);
	});

	public readonly isCrossesMidnight = $derived.by<boolean>(() => {
		const plan = this.projectedPlan;
		const startMs = plan.scheduledStartTimestamp ?? Date.now();
		const endMs = this.estimatedFinishTimestamp;
		const startDate = new SvelteDate(startMs);
		const endDate = new SvelteDate(endMs);
		return (
			endDate.getDate() !== startDate.getDate() ||
			endDate.getMonth() !== startDate.getMonth() ||
			endDate.getFullYear() !== startDate.getFullYear() ||
			endMs - startMs >= 24 * 60 * 60 * 1000
		);
	});

	public readonly estimatedFinishTime = $derived.by<string>(() => {
		const d = new SvelteDate(this.estimatedFinishTimestamp);
		const hours = String(d.getHours()).padStart(2, '0');
		const minutes = String(d.getMinutes()).padStart(2, '0');
		return `${hours}:${minutes}`;
	});

	public readonly freeMarginMinutes = $derived.by<number>(() => {
		return Math.round(this.projectedPlan.freeMarginSeconds / 60);
	});

	/** Set by the activity log at start-up; null keeps isolated instances (tests) silent. */
	public activity: IActivityRecorder | null = null;

	constructor(
		repositoryOrDeps?: ISessionPlanRepository | PlanningStateDependencies,
		timerState?: TimerState,
		tasksState?: TasksState
	) {
		if (
			repositoryOrDeps &&
			('getActivePlan' in repositoryOrDeps ||
				'saveActivePlan' in repositoryOrDeps ||
				'clearActivePlan' in repositoryOrDeps)
		) {
			this.repository = repositoryOrDeps as ISessionPlanRepository;
			this.timerState = timerState;
			this.tasksState = tasksState;
		} else if (repositoryOrDeps && typeof repositoryOrDeps === 'object') {
			const deps = repositoryOrDeps as PlanningStateDependencies;
			this.repository = deps.repository ?? new LocalStoragePlanRepository();
			this.timerState = deps.timerState;
			this.tasksState = deps.tasksState;
		} else {
			this.repository = new LocalStoragePlanRepository();
			this.timerState = timerState;
			this.tasksState = tasksState;
		}

		if (this.timerState) {
			this.connectTimer(this.timerState);
		}
		if (this.tasksState) {
			this.connectTasks(this.tasksState);
		}
	}

	/**
	 * Connects and subscribes to a TimerState instance for domain events.
	 */
	private recordTaskActivity(kind: 'task-assigned' | 'task-unassigned', taskId: string): void {
		const title = this.tasksState?.tasks.find((task) => task.id === taskId)?.title;
		this.activity?.record(kind, title ? { detail: title } : {});
	}

	public connectTimer(timer: TimerState): () => void {
		this._timerUnsubscribe?.();
		if (this.timerState && this.timerState !== timer) {
			this.timerState.setSessionEndProbe(null);
		}
		this.timerState = timer;
		this.syncTimerBinding();
		const unsubEvents = timer.onEvent((event) => {
			void this.handleTimerDomainEvent(event);
		});
		const unsubConfig = timer.onConfigChange((config) => {
			void this.handleTimerConfigChange(config);
		});
		this._timerUnsubscribe = () => {
			unsubEvents();
			unsubConfig();
		};
		timer.setSessionEndProbe((event) => this.endsSession(event));

		if (!this._activePlan) {
			void this.handleTimerConfigChange(timer.config);
		}

		return () => {
			this._timerUnsubscribe?.();
			this._timerUnsubscribe = undefined;
			timer.setSessionEndProbe(null);
		};
	}

	/**
	 * Subscribes to the natural end of the session: fires once, when the last block completes.
	 * A skipped last block does not end the session naturally and stays silent.
	 */
	public onSessionCompleted(listener: (summary: SessionSummary) => void): () => void {
		this.sessionCompletedListeners.add(listener);
		return () => {
			this.sessionCompletedListeners.delete(listener);
		};
	}

	/**
	 * Answers whether a block-completed event is the one that ends the active session naturally.
	 *
	 * Once the plan has settled the event, the answer recorded then is returned, so a subscriber
	 * that runs after the advance gets the same answer as one that ran before it. An event the plan
	 * has not settled yet still sits on the block it completes: that is the last block still in
	 * progress.
	 */
	public endsSession(event: BlockCompletedEvent): boolean {
		const settled = this._settledCompletion;
		if (settled !== null && settled.event === event) {
			return settled.endsSession;
		}

		const plan = this._activePlan;
		return (
			this.isSessionActive &&
			plan !== null &&
			this._activeBlockIndex === plan.blocks.length - 1 &&
			this.activeBlock?.status === 'in_progress'
		);
	}

	/**
	 * Connects and subscribes to a TasksState instance for bidirectional task synchronization.
	 */
	public connectTasks(tasks: TasksState): () => void {
		this._tasksUnsubscribe?.();
		this.tasksState = tasks;
		this._tasksUnsubscribe = tasks.onActiveTaskChange((taskId) => {
			this.handleActiveTaskChange(taskId);
		});
		return () => {
			this._tasksUnsubscribe?.();
			this._tasksUnsubscribe = undefined;
		};
	}

	/**
	 * Handles domain events from the TimerFSM.
	 */
	public async handleTimerDomainEvent(event: DomainEvent): Promise<void> {
		if (!this.isSessionActive || !this._activePlan) {
			return;
		}
		if (event.type === 'block-completed') {
			this._settledCompletion = { event, endsSession: this.endsSession(event) };
			await this.onTimerBlockCompleted(event.mode);
		} else if (event.type === 'block-skipped') {
			await this.onTimerBlockSkipped(event.mode);
		}
	}

	/**
	 * Handles timer configuration changes (e.g. from SettingsDrawer or TimerState updates).
	 * If active session: applies forward-only update to upcoming blocks if config differs.
	 * If draft mode: aligns draft minutes and interval, automatically updating projected plan & stats.
	 */
	public async handleTimerConfigChange(config: TimerConfig): Promise<void> {
		if (this.isSessionActive && this._activePlan) {
			const current = this._activePlan.sessionConfig;
			if (
				current.focusDurationSeconds !== config.focusDurationSeconds ||
				current.shortBreakDurationSeconds !== config.shortBreakDurationSeconds ||
				current.longBreakDurationSeconds !== config.longBreakDurationSeconds ||
				current.roundsBeforeLongBreak !== config.roundsBeforeLongBreak
			) {
				await this.updateUpcomingPlanForwardOnly(config);
			}
		} else {
			const focusM = Math.round(config.focusDurationSeconds / 60);
			const shortM = Math.round(config.shortBreakDurationSeconds / 60);
			const longM = Math.round(config.longBreakDurationSeconds / 60);
			const interval = config.roundsBeforeLongBreak;

			if (this._focusMinutes !== focusM) {
				this._focusMinutes = focusM;
			}
			if (this._shortBreakMinutes !== shortM) {
				this._shortBreakMinutes = shortM;
			}
			if (this._longBreakMinutes !== longM) {
				this._longBreakMinutes = longM;
			}
			if (this._longBreakInterval !== interval) {
				this._longBreakInterval = interval;
			}
		}
	}

	/**
	 * Handles changes to active task in TasksState (from TaskPill or Backlog Pin/Unpin).
	 * Enforces rules:
	 * - During active session in focus mode: assigns to active block.
	 * - During active session in break mode: assigns to first subsequent focus block.
	 * - In draft mode: assigns to block 0 (first focus block).
	 * - When cleared (null): unassigns from the corresponding block.
	 * - Uses equality guards to avoid circular loops.
	 */
	public handleActiveTaskChange(taskId: string | null): void {
		if (this.isSessionActive && this._activePlan) {
			const activeBlock = this.activeBlock;
			if (!activeBlock) return;

			if (activeBlock.mode === 'focus') {
				if (taskId !== null) {
					if (activeBlock.assignedTaskId === taskId) return;
					this.assignTaskToBlock(this._activeBlockIndex, taskId);
				} else {
					if (!activeBlock.assignedTaskId) return;
					this.unassignTaskFromBlock(this._activeBlockIndex);
				}
			} else {
				// During break: find first subsequent focus block in timeline
				const nextFocusBlock = this._activePlan.blocks
					.slice(this._activeBlockIndex + 1)
					.find((b) => b.mode === 'focus');
				if (!nextFocusBlock) return;

				if (taskId !== null) {
					if (nextFocusBlock.assignedTaskId === taskId) return;
					this.assignTaskToBlock(nextFocusBlock.index, taskId);
				} else {
					if (!nextFocusBlock.assignedTaskId) return;
					this.unassignTaskFromBlock(nextFocusBlock.index);
				}
			}
		} else if (!this._activePlan) {
			// In draft mode: target first focus block (block 0)
			if (taskId !== null) {
				const currentAssignment = this._draftTaskAssignments.get(0);
				if (currentAssignment === taskId) return;
				this.assignTaskToBlock(0, taskId);
			} else {
				if (!this._draftTaskAssignments.has(0)) return;
				this.unassignTaskFromBlock(0);
			}
		}
	}

	/**
	 * Cleans up timer and tasks event listeners.
	 */
	public destroy(): void {
		this._timerUnsubscribe?.();
		this._timerUnsubscribe = undefined;
		this._tasksUnsubscribe?.();
		this._tasksUnsubscribe = undefined;
	}

	private buildPlanFromDraft(): SessionPlan {
		const scheduledStartTimestamp =
			this._scheduledStartTime === 'now'
				? Date.now()
				: parseTimeToTimestamp(this._scheduledStartTime);

		let plan: SessionPlan;

		if (this._targetMode === 'blocks') {
			plan = calculateSessionBudgetByBlocks({
				blockCount: this._blockCount,
				sessionConfig: this.currentSessionConfig,
				scheduledStartTimestamp
			});
		} else {
			let targetEnd = parseTimeToTimestamp(
				this._targetEndTime,
				new SvelteDate(scheduledStartTimestamp)
			);
			if (targetEnd <= scheduledStartTimestamp) {
				targetEnd += 24 * 60 * 60 * 1000;
			}
			plan = calculateSessionBudgetByEndTime({
				scheduledStartTimestamp,
				targetEndTimestamp: targetEnd,
				sessionConfig: this.currentSessionConfig
			});
		}

		if (this._draftTaskAssignments.size > 0 && plan.blocks.length > 0) {
			for (const [blockIndex, taskId] of this._draftTaskAssignments.entries()) {
				if (
					blockIndex < plan.blocks.length &&
					plan.blocks[blockIndex].mode === 'focus' &&
					taskId &&
					taskId.trim().length > 0
				) {
					try {
						plan = assignTaskToBlock(plan, blockIndex, taskId);
					} catch {
						// Ignore incompatible assignments in draft
					}
				}
			}
		}

		return plan;
	}

	/**
	 * Loads activePlan from repository and restores planning state if present.
	 * Idempotent: bootstrap owns the first load; opening Planning never re-reads it.
	 */
	public async load(): Promise<void> {
		if (this._isLoaded) {
			return;
		}
		this._isLoading = true;
		try {
			const plan = await this.repository.getActivePlan();
			if (plan) {
				this._activePlan = plan;
				this._targetMode = plan.targetMode;
				this._focusMinutes = Math.round(plan.sessionConfig.focusDurationSeconds / 60);
				this._shortBreakMinutes = Math.round(plan.sessionConfig.shortBreakDurationSeconds / 60);
				this._longBreakMinutes = Math.round(plan.sessionConfig.longBreakDurationSeconds / 60);
				this._longBreakInterval = plan.sessionConfig.roundsBeforeLongBreak;
				const focusBlocks = plan.blocks.filter((b) => b.mode === 'focus');
				this._blockCount = Math.max(1, focusBlocks.length);

				const inProgressIndex = plan.blocks.findIndex((b) => b.status === 'in_progress');
				if (inProgressIndex !== -1) {
					this._activeBlockIndex = inProgressIndex;
				} else {
					const firstPending = plan.blocks.findIndex((b) => b.status === 'pending');
					this._activeBlockIndex = firstPending !== -1 ? firstPending : 0;
				}

				const draftMap = new SvelteMap<number, string>();
				for (const b of plan.blocks) {
					if (b.assignedTaskId) {
						draftMap.set(b.index, b.assignedTaskId);
					}
				}
				this._draftTaskAssignments = draftMap;
			} else {
				this._activePlan = null;
				if (this.timerState) {
					await this.handleTimerConfigChange(this.timerState.config);
				}
			}
			this._completedBlockIndex = null;
			this.syncTimerBinding();
			this._isLoaded = true;
		} finally {
			this._isLoading = false;
		}
	}

	/**
	 * Mirrors the plan position into the timer binding so persisted snapshots can be
	 * validated against the block the FSM actually executes.
	 */
	private syncTimerBinding(): void {
		const plan = this._activePlan;
		this.timerState?.setPlanBinding(
			plan
				? {
						planId: plan.id,
						activeBlockIndex: this._activeBlockIndex,
						completedBlockIndex: this._completedBlockIndex
					}
				: null
		);
	}

	public setTargetMode(mode: PlanTargetMode): void {
		if (mode === 'blocks' || mode === 'end_time') {
			this._targetMode = mode;
		}
	}

	public setBlockCount(count: number): void {
		if (typeof count === 'number' && Number.isFinite(count)) {
			this._blockCount = Math.max(1, Math.min(24, Math.round(count)));
		}
	}

	public setFocusMinutes(minutes: number): void {
		if (typeof minutes === 'number' && Number.isFinite(minutes)) {
			this.applyCadence(clampCadence({ ...this.currentCadence, focusMinutes: minutes }));
		}
	}

	public setShortBreakMinutes(minutes: number): void {
		if (typeof minutes === 'number' && Number.isFinite(minutes)) {
			this.applyCadence(clampCadence({ ...this.currentCadence, shortBreakMinutes: minutes }));
		}
	}

	public setLongBreakMinutes(minutes: number): void {
		if (typeof minutes === 'number' && Number.isFinite(minutes)) {
			this.applyCadence(clampCadence({ ...this.currentCadence, longBreakMinutes: minutes }));
		}
	}

	public setLongBreakInterval(interval: number): void {
		if (typeof interval === 'number' && Number.isFinite(interval)) {
			this.applyCadence(clampCadence({ ...this.currentCadence, longBreakInterval: interval }));
		}
	}

	/**
	 * The four cadence values currently configured, in the shape the cadence helpers consume.
	 */
	public get currentCadence(): CadenceValues {
		return {
			focusMinutes: this._focusMinutes,
			shortBreakMinutes: this._shortBreakMinutes,
			longBreakMinutes: this._longBreakMinutes,
			longBreakInterval: this._longBreakInterval
		};
	}

	/**
	 * Applies a complete cadence atomically: every value is clamped into its declared range, then
	 * the whole config is written at once.
	 *
	 * In an active session the update is forward-only — the running and past blocks keep their
	 * durations — and the plan is persisted exactly once. In draft mode the four values and the
	 * timer config are updated together, and the timer is only written when something differs.
	 *
	 * Returns false, mutating nothing, when the incoming values fall outside the supported ranges.
	 */
	public applyCadence(cadence: CadenceValues): boolean {
		if (!isCadenceWithinLimits(cadence)) {
			return false;
		}

		const config: TimerConfig = {
			focusDurationSeconds: cadence.focusMinutes * 60,
			shortBreakDurationSeconds: cadence.shortBreakMinutes * 60,
			longBreakDurationSeconds: cadence.longBreakMinutes * 60,
			roundsBeforeLongBreak: cadence.longBreakInterval
		};

		if (this.isSessionActive && this._activePlan) {
			void this.updateUpcomingPlanForwardOnly(config);
			return true;
		}

		this._focusMinutes = cadence.focusMinutes;
		this._shortBreakMinutes = cadence.shortBreakMinutes;
		this._longBreakMinutes = cadence.longBreakMinutes;
		this._longBreakInterval = cadence.longBreakInterval;

		const timer = this.timerState;
		if (timer) {
			const current = timer.config;
			const hasDifference =
				current.focusDurationSeconds !== config.focusDurationSeconds ||
				current.shortBreakDurationSeconds !== config.shortBreakDurationSeconds ||
				current.longBreakDurationSeconds !== config.longBreakDurationSeconds ||
				current.roundsBeforeLongBreak !== config.roundsBeforeLongBreak;

			if (hasDifference) {
				timer.updateConfig(config);
			}
		}

		return true;
	}

	public setTargetEndTime(timeStr: string): void {
		if (typeof timeStr === 'string' && timeStr.trim().length > 0) {
			this._targetEndTime = timeStr.trim();
		}
	}

	/**
	 * Adjusts targetEndTime so the time window accommodates at least one focus block.
	 * If scheduledStartTime is 'now', base timestamp is current time; otherwise parsed scheduledStartTime.
	 * Target end time is set to scheduledStart + additionalMinutes (defaults to Math.max(30, focusMinutes)).
	 */
	public adjustTargetEndTimeToMinimum(additionalMinutes?: number): void {
		const startMs =
			this._scheduledStartTime === 'now'
				? Date.now()
				: parseTimeToTimestamp(this._scheduledStartTime);
		const durationMinutes = additionalMinutes ?? Math.max(30, this._focusMinutes);
		const targetDate = new SvelteDate(startMs + durationMinutes * 60 * 1000);
		const hours = String(targetDate.getHours()).padStart(2, '0');
		const minutes = String(targetDate.getMinutes()).padStart(2, '0');
		this.setTargetEndTime(`${hours}:${minutes}`);
	}

	public setScheduledStartTime(timeStr: string): void {
		if (typeof timeStr === 'string' && timeStr.trim().length > 0) {
			this._scheduledStartTime = timeStr.trim();
		}
	}

	/**
	 * Assigns a task to a block. In draft mode, updates draft assignments.
	 * In active session, applies forward-only assignment.
	 */
	public assignTaskToBlock(blockIndex: number, taskId: string): void {
		if (typeof taskId !== 'string' || taskId.trim().length === 0) {
			return;
		}

		if (this._activePlan === null) {
			const targetBlock = this.projectedPlan.blocks[blockIndex];
			if (targetBlock && targetBlock.mode !== 'focus') {
				return;
			}
			const trimmed = taskId.trim();
			if (this._draftTaskAssignments.get(blockIndex) === trimmed) {
				return;
			}
			const updated = new SvelteMap(this._draftTaskAssignments);
			updated.set(blockIndex, trimmed);
			this._draftTaskAssignments = updated;
			this.recordTaskActivity('task-assigned', trimmed);

			if (blockIndex === 0 && this.tasksState) {
				this.tasksState.setActiveTask(trimmed);
			}
			return;
		}

		if (blockIndex < this._activeBlockIndex || blockIndex >= this._activePlan.blocks.length) {
			return;
		}

		const targetBlock = this._activePlan.blocks[blockIndex];
		if (targetBlock.mode !== 'focus') {
			return;
		}

		const trimmed = taskId.trim();
		if (targetBlock.assignedTaskId === trimmed) {
			return;
		}

		this._activePlan = assignTaskToBlock(this._activePlan, blockIndex, trimmed);
		void this.repository.saveActivePlan(this._activePlan);
		this.recordTaskActivity('task-assigned', trimmed);

		if (blockIndex === this._activeBlockIndex && this.tasksState) {
			this.tasksState.setActiveTask(trimmed);
		}
	}

	/**
	 * Unassigns a task from a block. In draft mode, updates draft assignments.
	 * In active session, applies forward-only unassignment.
	 */
	public unassignTaskFromBlock(blockIndex: number): void {
		if (this._activePlan === null) {
			if (!this._draftTaskAssignments.has(blockIndex)) {
				return;
			}
			const removedTaskId = this._draftTaskAssignments.get(blockIndex);
			const updated = new SvelteMap(this._draftTaskAssignments);
			updated.delete(blockIndex);
			this._draftTaskAssignments = updated;
			if (removedTaskId) this.recordTaskActivity('task-unassigned', removedTaskId);

			if (blockIndex === 0 && this.tasksState) {
				this.tasksState.setActiveTask(null);
			}
			return;
		}

		if (blockIndex < this._activeBlockIndex || blockIndex >= this._activePlan.blocks.length) {
			return;
		}

		const targetBlock = this._activePlan.blocks[blockIndex];
		if (!targetBlock.assignedTaskId) {
			return;
		}

		this._activePlan = unassignTaskFromBlock(this._activePlan, blockIndex);
		void this.repository.saveActivePlan(this._activePlan);
		this.recordTaskActivity('task-unassigned', targetBlock.assignedTaskId);

		if (blockIndex === this._activeBlockIndex && this.tasksState) {
			this.tasksState.setActiveTask(null);
		}
	}

	/**
	 * Finds first available focus block without an assigned task, slots taskId into it,
	 * and returns the block index (or null if none found).
	 */
	public slotTaskIntoNextAvailableBlock(taskId: string): number | null {
		if (typeof taskId !== 'string' || taskId.trim().length === 0) {
			return null;
		}

		if (this._activePlan === null) {
			const plan = this.projectedPlan;
			for (const block of plan.blocks) {
				if (block.mode === 'focus' && !this._draftTaskAssignments.has(block.index)) {
					this.assignTaskToBlock(block.index, taskId);
					return block.index;
				}
			}
			return null;
		}

		for (let i = this._activeBlockIndex; i < this._activePlan.blocks.length; i++) {
			const block = this._activePlan.blocks[i];
			if (block.mode === 'focus' && !block.assignedTaskId) {
				this.assignTaskToBlock(block.index, taskId);
				return block.index;
			}
		}

		return null;
	}

	/**
	 * Starts the session from current draft inputs:
	 * Marks block 0 as 'in_progress', persists to repository,
	 * optionally configures and starts timerState, and sets active task on tasksState.
	 */
	public async startSession(
		customTimerState?: TimerState,
		customTasksState?: TasksState
	): Promise<SessionPlan> {
		if (customTimerState && customTimerState !== this.timerState) {
			this.connectTimer(customTimerState);
		}
		if (customTasksState && customTasksState !== this.tasksState) {
			this.connectTasks(customTasksState);
		}

		let plan = this.buildPlanFromDraft();

		if (plan.blocks.length > 0) {
			plan = updateBlockStatus(plan, 0, 'in_progress');
		}

		this._activePlan = plan;
		this._activeBlockIndex = 0;
		this._completedBlockIndex = null;
		this._settledCompletion = null;
		this.syncTimerBinding();

		await this.repository.saveActivePlan(this._activePlan);
		this.activity?.record('session-started', { detail: String(plan.blocks.length) });

		const timer = customTimerState ?? this.timerState;
		const tasks = customTasksState ?? this.tasksState;

		if (plan.blocks.length > 0 && tasks) {
			if (plan.blocks[0].assignedTaskId) {
				tasks.setActiveTask(plan.blocks[0].assignedTaskId);
			} else {
				tasks.setActiveTask(null);
			}
		}

		if (timer) {
			timer.resetToInitial();
			timer.updateConfig(plan.sessionConfig);
			timer.start();
		}

		return plan;
	}

	/**
	 * Ends the active session: resets the timer, clears the active plan, drops the timer
	 * binding and removes the persisted timer snapshot so a reload starts clean.
	 */
	public async endSession(customTimerState?: TimerState): Promise<void> {
		const timer = customTimerState ?? this.timerState;
		timer?.resetToInitial();
		if (this._activePlan) this.activity?.record('session-ended');

		await this.repository.clearActivePlan();
		this._activePlan = null;
		this._activeBlockIndex = 0;
		this._completedBlockIndex = null;
		this._settledCompletion = null;
		this._draftTaskAssignments.clear();

		const tasks = this.tasksState;
		if (tasks) {
			tasks.setActiveTask(null);
		}

		this.syncTimerBinding();
		await timer?.clearPersistedState();
	}

	/**
	 * Advances the active block upon natural timer block completion or manual skip.
	 * Marks current block with targetStatus ('completed' | 'skipped').
	 * If there is a next block:
	 *   - Increments activeBlockIndex by 1.
	 *   - Marks next block as 'in_progress'.
	 *   - If next block is 'focus' and has assignedTaskId, sets active task on tasksState.
	 *   - If next block is 'focus' and has no assignedTaskId, clears active task on tasksState.
	 * If last block completed or skipped:
	 *   - Pauses the timer to prevent infinite cycles outside the plan budget.
	 * Persists updated plan to repository.
	 */
	private async advanceActiveBlock(
		targetStatus: 'completed' | 'skipped',
		customTimerState?: TimerState,
		customTasksState?: TasksState
	): Promise<void> {
		if (!this._activePlan || this._activePlan.blocks.length === 0) {
			return;
		}

		if (this._activeBlockIndex >= this._activePlan.blocks.length) {
			return;
		}

		let updatedPlan = updateBlockStatus(this._activePlan, this._activeBlockIndex, targetStatus);
		const timer = customTimerState ?? this.timerState;
		const tasks = customTasksState ?? this.tasksState;
		const completedIndex = this._activeBlockIndex;
		let isLastBlock = false;

		if (this._activeBlockIndex + 1 < updatedPlan.blocks.length) {
			this._activeBlockIndex++;
			updatedPlan = updateBlockStatus(updatedPlan, this._activeBlockIndex, 'in_progress');

			const nextBlock = updatedPlan.blocks[this._activeBlockIndex];
			if (nextBlock.mode === 'focus') {
				if (nextBlock.assignedTaskId && tasks) {
					tasks.setActiveTask(nextBlock.assignedTaskId);
				} else if (tasks) {
					tasks.setActiveTask(null);
				}
			}
		} else {
			isLastBlock = true;
		}

		this._activePlan = updatedPlan;
		this._completedBlockIndex = completedIndex;
		this.syncTimerBinding();

		if (isLastBlock && targetStatus === 'completed') {
			this.emitSessionCompleted(updatedPlan);
		}

		if (isLastBlock && timer) {
			timer.pause();
		}

		// The plan settles before the timer snapshot, so a persisted `completed` snapshot
		// points at the block that just finished, not at the one the plan advanced to.
		await this.repository.saveActivePlan(this._activePlan);

		timer?.persistNow();
	}

	/**
	 * Tells every session-completed listener about the finished plan. A listener that throws must
	 * not stop the plan from settling or the other listeners from hearing about it.
	 */
	private emitSessionCompleted(plan: SessionPlan): void {
		const summary = summarizeSession(plan);
		for (const listener of [...this.sessionCompletedListeners]) {
			try {
				listener(summary);
			} catch {
				// A broken listener is that listener's problem, not the plan's
			}
		}
	}

	/**
	 * Handles timer block completion:
	 * Marks current block completed, advances activeBlockIndex to next block if available,
	 * sets in_progress on new block, updates task on tasksState if new block is focus,
	 * or pauses timer if session plan is finished, and persists updated plan.
	 */
	public async onTimerBlockCompleted(
		completedMode?: TimerMode,
		customTimerState?: TimerState,
		customTasksState?: TasksState
	): Promise<void> {
		await this.advanceActiveBlock('completed', customTimerState, customTasksState);
	}

	/**
	 * Handles timer block skip:
	 * Marks current block skipped, advances activeBlockIndex to next block if available,
	 * sets in_progress on new block, updates task on tasksState if new block is focus,
	 * or pauses timer if session plan is finished, and persists updated plan.
	 */
	public async onTimerBlockSkipped(
		skippedMode?: TimerMode,
		customTimerState?: TimerState,
		customTasksState?: TasksState
	): Promise<void> {
		await this.advanceActiveBlock('skipped', customTimerState, customTasksState);
	}

	/**
	 * In an active session, updates config and recalculates future blocks (index > activeBlockIndex)
	 * forward-only without mutating past or active blocks.
	 */
	public async updateUpcomingPlanForwardOnly(newConfig: Partial<TimerConfig>): Promise<void> {
		if (!this._activePlan || this.isPlanCompleted) {
			return;
		}

		const updatedConfig: TimerConfig = {
			...this._activePlan.sessionConfig,
			...newConfig
		};
		validateTimerConfig(updatedConfig);
		this.activity?.record('plan-modified', { detail: formatCadence(updatedConfig) });

		if (newConfig.focusDurationSeconds !== undefined) {
			this._focusMinutes = Math.round(newConfig.focusDurationSeconds / 60);
		}
		if (newConfig.shortBreakDurationSeconds !== undefined) {
			this._shortBreakMinutes = Math.round(newConfig.shortBreakDurationSeconds / 60);
		}
		if (newConfig.longBreakDurationSeconds !== undefined) {
			this._longBreakMinutes = Math.round(newConfig.longBreakDurationSeconds / 60);
		}
		if (newConfig.roundsBeforeLongBreak !== undefined) {
			this._longBreakInterval = newConfig.roundsBeforeLongBreak;
		}

		const newBlocks = this._activePlan.blocks.map((b) => {
			if (b.index <= this._activeBlockIndex) {
				return b;
			}

			if (b.mode === 'focus') {
				const newDuration = updatedConfig.focusDurationSeconds;
				return Object.freeze({
					...b,
					durationSeconds: newDuration
				});
			}

			const precedingFocusCount = this._activePlan!.blocks.slice(0, b.index).filter(
				(x) => x.mode === 'focus'
			).length;
			const isLongBreak = precedingFocusCount % updatedConfig.roundsBeforeLongBreak === 0;
			const newMode = isLongBreak ? 'longBreak' : 'shortBreak';
			const newDuration = isLongBreak
				? updatedConfig.longBreakDurationSeconds
				: updatedConfig.shortBreakDurationSeconds;

			return Object.freeze({
				...b,
				mode: newMode,
				durationSeconds: newDuration
			});
		});

		let targetEndTimestamp = this._activePlan.targetEndTimestamp;
		let freeMarginSeconds = this._activePlan.freeMarginSeconds;

		if (this._activePlan.targetMode === 'blocks') {
			if (this._activePlan.scheduledStartTimestamp !== undefined) {
				const totalDuration = newBlocks.reduce((acc, b) => acc + b.durationSeconds, 0);
				targetEndTimestamp = this._activePlan.scheduledStartTimestamp + totalDuration * 1000;
			}
		} else {
			if (
				this._activePlan.scheduledStartTimestamp !== undefined &&
				targetEndTimestamp !== undefined
			) {
				const windowSeconds = Math.floor(
					(targetEndTimestamp - this._activePlan.scheduledStartTimestamp) / 1000
				);
				const totalAllocated = newBlocks.reduce((acc, b) => acc + b.durationSeconds, 0);
				freeMarginSeconds = Math.max(0, windowSeconds - totalAllocated);
			}
		}

		const updatedPlan: SessionPlan = Object.freeze({
			...this._activePlan,
			sessionConfig: Object.freeze(updatedConfig),
			blocks: Object.freeze(newBlocks),
			targetEndTimestamp,
			freeMarginSeconds
		});

		validateSessionPlan(updatedPlan);
		this._activePlan = updatedPlan;

		const timer = this.timerState;
		if (timer) {
			const tc = timer.config;
			const hasDifference =
				(newConfig.focusDurationSeconds !== undefined &&
					tc.focusDurationSeconds !== newConfig.focusDurationSeconds) ||
				(newConfig.shortBreakDurationSeconds !== undefined &&
					tc.shortBreakDurationSeconds !== newConfig.shortBreakDurationSeconds) ||
				(newConfig.longBreakDurationSeconds !== undefined &&
					tc.longBreakDurationSeconds !== newConfig.longBreakDurationSeconds) ||
				(newConfig.roundsBeforeLongBreak !== undefined &&
					tc.roundsBeforeLongBreak !== newConfig.roundsBeforeLongBreak);

			if (hasDifference) {
				timer.updateConfig(newConfig);
			}
		}

		await this.repository.saveActivePlan(this._activePlan);
	}
}

/**
 * Factory function to create isolated PlanningState instances.
 */
export function createPlanningState(
	repositoryOrDeps?: ISessionPlanRepository | PlanningStateDependencies,
	timerState?: TimerState,
	tasksState?: TasksState
): PlanningState {
	return new PlanningState(repositoryOrDeps, timerState, tasksState);
}

/**
 * Global singleton reactive planning state instance for the application.
 */
export const planningState = new PlanningState(
	new LocalStoragePlanRepository(),
	defaultTimerState,
	defaultTasksState
);
