import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { BlockCompletedEvent } from '../domain/events/block-completed.event';
import { FakeSessionPlanRepository } from '$tests/fakes/repositories/fake-session-plan-repository';
import { FakeTicker } from '$tests/fakes/engine/fake-ticker';
import { FakeAudioNotifier } from '$tests/fakes/engine/fake-audio-notifier';
import { FakeTaskRepository } from '$tests/fakes/repositories/fake-task-repository';
import { FakeTimerStateRepository } from '$tests/fakes/repositories/fake-timer-state-repository';
import { PlanningState, createPlanningState, planningState } from './planning.svelte';
import {
	calculateSessionBudgetByBlocks,
	updateBlockStatus
} from '../domain/planning/session-plan.entity';
import { TimerState } from './timer.svelte';
import { TasksState } from './tasks.svelte';

describe('PlanningState', () => {
	let repo: FakeSessionPlanRepository;
	let state: PlanningState;
	let timer: TimerState;
	let ticker: FakeTicker;
	let tasks: TasksState;

	beforeEach(() => {
		repo = new FakeSessionPlanRepository();
		ticker = new FakeTicker();
		timer = new TimerState(undefined, ticker, new FakeAudioNotifier());
		tasks = new TasksState(new FakeTaskRepository());
		state = createPlanningState(repo, timer, tasks);
	});

	describe('Initial defaults', () => {
		it('should initialize with standard default draft values', () => {
			expect(state.targetMode).toBe('blocks');
			expect(state.blockCount).toBe(4);
			expect(state.focusMinutes).toBe(25);
			expect(state.shortBreakMinutes).toBe(5);
			expect(state.longBreakMinutes).toBe(15);
			expect(state.longBreakInterval).toBe(4);
			expect(state.scheduledStartTime).toBe('now');
			expect(typeof state.targetEndTime).toBe('string');
			expect(state.targetEndTime).toMatch(/^\d{2}:\d{2}$/);
			expect(state.draftTaskAssignments.size).toBe(0);
			expect(state.activePlan).toBeNull();
			expect(state.activeBlockIndex).toBe(0);
			expect(state.activeBlock).toBeNull();
			expect(state.isSessionActive).toBe(false);
			expect(state.isPlanCompleted).toBe(false);
			expect(state.isLoading).toBe(false);
			expect(state.isLoaded).toBe(false);
		});

		it('should derive currentSessionConfig from draft minutes in seconds', () => {
			expect(state.currentSessionConfig).toEqual({
				focusDurationSeconds: 1500,
				shortBreakDurationSeconds: 300,
				longBreakDurationSeconds: 900,
				roundsBeforeLongBreak: 4
			});
		});

		it('should derive a valid projectedPlan with alternating blocks ending on focus', () => {
			const projected = state.projectedPlan;
			expect(projected.targetMode).toBe('blocks');
			// 4 focus blocks + 3 short breaks = 7 blocks
			expect(projected.blocks).toHaveLength(7);
			expect(projected.blocks[0].mode).toBe('focus');
			expect(projected.blocks[1].mode).toBe('shortBreak');
			expect(projected.blocks[6].mode).toBe('focus');
			expect(projected.blocks.every((b) => b.status === 'pending')).toBe(true);
		});
	});

	describe('Setters with boundary clamping', () => {
		it('should set targetMode between blocks and end_time', () => {
			state.setTargetMode('end_time');
			expect(state.targetMode).toBe('end_time');

			state.setTargetMode('blocks');
			expect(state.targetMode).toBe('blocks');
		});

		it('should clamp blockCount between 1 and 24', () => {
			state.setBlockCount(0);
			expect(state.blockCount).toBe(1);

			state.setBlockCount(30);
			expect(state.blockCount).toBe(24);

			state.setBlockCount(8);
			expect(state.blockCount).toBe(8);
		});

		it('should clamp focusMinutes between 1 and 120', () => {
			state.setFocusMinutes(0);
			expect(state.focusMinutes).toBe(1);

			state.setFocusMinutes(200);
			expect(state.focusMinutes).toBe(120);

			state.setFocusMinutes(50);
			expect(state.focusMinutes).toBe(50);
		});

		it('should clamp shortBreakMinutes between 1 and 60', () => {
			state.setShortBreakMinutes(-5);
			expect(state.shortBreakMinutes).toBe(1);

			state.setShortBreakMinutes(90);
			expect(state.shortBreakMinutes).toBe(60);

			state.setShortBreakMinutes(10);
			expect(state.shortBreakMinutes).toBe(10);
		});

		it('should clamp longBreakMinutes between 1 and 90', () => {
			state.setLongBreakMinutes(0);
			expect(state.longBreakMinutes).toBe(1);

			state.setLongBreakMinutes(120);
			expect(state.longBreakMinutes).toBe(90);

			state.setLongBreakMinutes(30);
			expect(state.longBreakMinutes).toBe(30);
		});

		it('should clamp longBreakInterval between 1 and 12', () => {
			state.setLongBreakInterval(0);
			expect(state.longBreakInterval).toBe(1);

			state.setLongBreakInterval(20);
			expect(state.longBreakInterval).toBe(12);

			state.setLongBreakInterval(3);
			expect(state.longBreakInterval).toBe(3);
		});

		it('should update targetEndTime and scheduledStartTime strings', () => {
			state.setTargetEndTime('19:45');
			expect(state.targetEndTime).toBe('19:45');

			state.setScheduledStartTime('08:30');
			expect(state.scheduledStartTime).toBe('08:30');
		});

		it('should detect when session crosses midnight (UX-08)', () => {
			state.setScheduledStartTime('23:00');
			state.setFocusMinutes(50);
			state.setShortBreakMinutes(10);
			state.setBlockCount(2);
			expect(state.isCrossesMidnight).toBe(true);

			state.setScheduledStartTime('09:00');
			expect(state.isCrossesMidnight).toBe(false);
		});
	});

	describe('Task slotting in draft mode', () => {
		it('should assign and unassign task to draft block', () => {
			state.assignTaskToBlock(0, 'task-123');
			expect(state.draftTaskAssignments.get(0)).toBe('task-123');
			expect(state.projectedPlan.blocks[0].assignedTaskId).toBe('task-123');

			state.unassignTaskFromBlock(0);
			expect(state.draftTaskAssignments.has(0)).toBe(false);
			expect(state.projectedPlan.blocks[0].assignedTaskId).toBeUndefined();
		});

		it('should not assign task to non-focus block in draft', () => {
			// Block 1 is a shortBreak
			state.assignTaskToBlock(1, 'task-break');
			expect(state.draftTaskAssignments.has(1)).toBe(false);
			expect(state.projectedPlan.blocks[1].assignedTaskId).toBeUndefined();
		});

		it('should slot task into next available focus block sequentially', () => {
			// 4 focus blocks exist at indices 0, 2, 4, 6
			const b1 = state.slotTaskIntoNextAvailableBlock('task-a');
			expect(b1).toBe(0);
			expect(state.draftTaskAssignments.get(0)).toBe('task-a');

			const b2 = state.slotTaskIntoNextAvailableBlock('task-b');
			expect(b2).toBe(2);
			expect(state.draftTaskAssignments.get(2)).toBe('task-b');

			const b3 = state.slotTaskIntoNextAvailableBlock('task-c');
			expect(b3).toBe(4);

			const b4 = state.slotTaskIntoNextAvailableBlock('task-d');
			expect(b4).toBe(6);

			// All 4 focus blocks are slotted
			const b5 = state.slotTaskIntoNextAvailableBlock('task-overflow');
			expect(b5).toBeNull();
		});
	});

	describe('startSession', () => {
		it('should start session without external timer and tasks state', async () => {
			const isolatedState = createPlanningState(repo);
			isolatedState.assignTaskToBlock(0, 'task-init');

			const plan = await isolatedState.startSession();

			expect(isolatedState.isSessionActive).toBe(true);
			expect(isolatedState.activePlan).not.toBeNull();
			expect(isolatedState.activeBlockIndex).toBe(0);
			expect(isolatedState.activeBlock?.status).toBe('in_progress');
			expect(isolatedState.activeBlock?.assignedTaskId).toBe('task-init');
			expect(repo.saveActivePlanCallCount).toBe(1);
			expect(plan.id).toBe(isolatedState.activePlan?.id);
		});

		it('should configure and start timerState and set active task on tasksState', async () => {
			await tasks.createTask('Focus Task 1');
			const pending = tasks.pendingTasks;
			const taskId = pending[0].id;

			state.assignTaskToBlock(0, taskId);

			const startSpy = vi.spyOn(timer, 'start');
			const updateConfigSpy = vi.spyOn(timer, 'updateConfig');
			const setActiveTaskSpy = vi.spyOn(tasks, 'setActiveTask');

			await state.startSession();

			expect(updateConfigSpy).toHaveBeenCalledWith(state.currentSessionConfig);
			expect(setActiveTaskSpy).toHaveBeenCalledWith(taskId);
			expect(startSpy).toHaveBeenCalled();
			expect(state.isSessionActive).toBe(true);
		});

		it('should accept custom timerState and tasksState overrides', async () => {
			const customTimer = new TimerState(undefined, new FakeTicker(), new FakeAudioNotifier());
			const customTasks = new TasksState(new FakeTaskRepository());
			await customTasks.createTask('Custom Task');
			const customTaskId = customTasks.pendingTasks[0].id;

			state.assignTaskToBlock(0, customTaskId);

			const customTimerSpy = vi.spyOn(customTimer, 'start');
			const customTasksSpy = vi.spyOn(customTasks, 'setActiveTask');

			await state.startSession(customTimer, customTasks);

			expect(customTimerSpy).toHaveBeenCalled();
			expect(customTasksSpy).toHaveBeenCalledWith(customTaskId);
		});

		it('should unconditionally reset a running or dirty timer when starting a new session (#153)', async () => {
			timer.start();
			timer.skip();
			timer.start();
			ticker.simulateTick(1000);
			expect(timer.mode).toBe('shortBreak');
			expect(timer.remainingMs).toBeLessThan(timer.durationMs);

			await state.startSession();

			expect(timer.state).toBe('running');
			expect(timer.mode).toBe('focus');
			expect(timer.currentRound).toBe(1);
			expect(timer.remainingMs).toBe(state.activePlan!.blocks[0].durationSeconds * 1000);
			expect(timer.durationMs).toBe(state.activePlan!.blocks[0].durationSeconds * 1000);
		});
	});

	describe('onTimerBlockCompleted', () => {
		it('should advance from block 0 to block 1 and persist update', async () => {
			await state.startSession();
			expect(state.activeBlockIndex).toBe(0);
			expect(state.activeBlock?.status).toBe('in_progress');

			await state.onTimerBlockCompleted('focus');

			expect(state.activeBlockIndex).toBe(1);
			expect(state.activePlan?.blocks[0].status).toBe('completed');
			expect(state.activePlan?.blocks[1].status).toBe('in_progress');
			expect(repo.saveActivePlanCallCount).toBeGreaterThanOrEqual(2);
		});

		it('should advance to next focus block and update active task on tasksState', async () => {
			await tasks.createTask('Task for Block 2');
			const taskId = tasks.pendingTasks[0].id;
			state.assignTaskToBlock(2, taskId);

			await state.startSession();

			// Complete block 0 (focus) -> moves to block 1 (short break)
			await state.onTimerBlockCompleted('focus');
			expect(state.activeBlockIndex).toBe(1);

			const setActiveTaskSpy = vi.spyOn(tasks, 'setActiveTask');

			// Complete block 1 (short break) -> moves to block 2 (focus with task)
			await state.onTimerBlockCompleted('shortBreak');
			expect(state.activeBlockIndex).toBe(2);
			expect(state.activeBlock?.mode).toBe('focus');
			expect(setActiveTaskSpy).toHaveBeenCalledWith(taskId);
		});

		it('should complete plan when the last block completes', async () => {
			state.setBlockCount(1); // 1 focus block only, 0 breaks
			await state.startSession();

			expect(state.isSessionActive).toBe(true);
			expect(state.isPlanCompleted).toBe(false);

			await state.onTimerBlockCompleted('focus');

			expect(state.activePlan?.blocks[0].status).toBe('completed');
			expect(state.isPlanCompleted).toBe(true);
			expect(state.isSessionActive).toBe(false);
		});
	});

	describe('sessionProgress', () => {
		it('is null while no session is active', () => {
			expect(state.sessionProgress).toBeNull();
		});

		it('counts focus blocks only, not the breaks between them', async () => {
			await state.startSession();

			// 4 focus blocks are 7 plan blocks (F B F B F B F).
			expect(state.activePlan?.blocks).toHaveLength(7);
			expect(state.sessionProgress).toEqual({ current: 1, total: 4 });
		});

		it('keeps the focus block just finished while on the break after it', async () => {
			await state.startSession();
			await state.onTimerBlockCompleted('focus');

			expect(state.activeBlock?.mode).toBe('shortBreak');
			expect(state.sessionProgress).toEqual({ current: 1, total: 4 });

			await state.onTimerBlockCompleted('shortBreak');

			expect(state.sessionProgress).toEqual({ current: 2, total: 4 });
		});

		it('is null once the last block completes', async () => {
			state.setBlockCount(1);
			await state.startSession();
			expect(state.sessionProgress).toEqual({ current: 1, total: 1 });

			await state.onTimerBlockCompleted('focus');

			expect(state.sessionProgress).toBeNull();
		});

		it('is null after the session is ended', async () => {
			await state.startSession();
			await state.endSession();

			expect(state.sessionProgress).toBeNull();
		});
	});

	describe('endSession', () => {
		it('should clear active plan from repository, reset state, and reset timer', async () => {
			await state.startSession();
			expect(state.isSessionActive).toBe(true);

			const resetSpy = vi.spyOn(timer, 'reset');

			await state.endSession();

			expect(state.activePlan).toBeNull();
			expect(state.activeBlockIndex).toBe(0);
			expect(state.isSessionActive).toBe(false);
			expect(repo.clearActivePlanCallCount).toBe(1);
			expect(resetSpy).toHaveBeenCalled();
		});

		it('should reset the whole session including assigned tasks and draft assignments (#154)', async () => {
			await tasks.createTask('Task 1');
			await tasks.createTask('Task 2');
			const task1 = tasks.pendingTasks[0];
			const task2 = tasks.pendingTasks[1];

			state.assignTaskToBlock(0, task1.id);
			state.assignTaskToBlock(2, task2.id);
			expect(state.draftTaskAssignments.size).toBe(2);

			await state.startSession();
			expect(tasks.activeTaskId).toBe(task1.id);
			expect(state.isSessionActive).toBe(true);

			await state.endSession();

			expect(state.isSessionActive).toBe(false);
			expect(state.activePlan).toBeNull();
			expect(state.activeBlockIndex).toBe(0);
			expect(state.draftTaskAssignments.size).toBe(0);
			expect(tasks.activeTaskId).toBeNull();

			expect(tasks.tasks.length).toBe(2);
			expect(tasks.tasks[0].id).toBe(task1.id);
			expect(tasks.tasks[1].id).toBe(task2.id);
		});
	});

	describe('load', () => {
		it('should restore active plan and state from repository', async () => {
			const savedPlan = calculateSessionBudgetByBlocks({
				blockCount: 3,
				sessionConfig: {
					focusDurationSeconds: 3000, // 50 min
					shortBreakDurationSeconds: 600, // 10 min
					longBreakDurationSeconds: 1200, // 20 min
					roundsBeforeLongBreak: 3
				}
			});
			const inProgressPlan = updateBlockStatus(savedPlan, 1, 'in_progress');
			await repo.saveActivePlan(inProgressPlan);

			const newState = createPlanningState(repo);
			expect(newState.isLoaded).toBe(false);

			await newState.load();

			expect(newState.isLoaded).toBe(true);
			expect(newState.activePlan?.id).toBe(savedPlan.id);
			expect(newState.focusMinutes).toBe(50);
			expect(newState.shortBreakMinutes).toBe(10);
			expect(newState.longBreakMinutes).toBe(20);
			expect(newState.longBreakInterval).toBe(3);
			expect(newState.blockCount).toBe(3);
			expect(newState.activeBlockIndex).toBe(1);
		});

		it('should handle empty repository gracefully during load', async () => {
			const newState = createPlanningState(repo);
			await newState.load();

			expect(newState.isLoaded).toBe(true);
			expect(newState.activePlan).toBeNull();
		});
	});

	describe('Forward-only updates during active session', () => {
		it('should prevent mutating past blocks during an active session', async () => {
			await state.startSession();
			// Complete block 0, now at block 1
			await state.onTimerBlockCompleted('focus');
			expect(state.activeBlockIndex).toBe(1);

			// Attempt assigning task to past block 0
			state.assignTaskToBlock(0, 'task-past');
			expect(state.activePlan?.blocks[0].assignedTaskId).toBeUndefined();

			// Assigning to upcoming block 2 succeeds
			state.assignTaskToBlock(2, 'task-future');
			expect(state.activePlan?.blocks[2].assignedTaskId).toBe('task-future');
		});

		it('should unassign task from current or upcoming blocks only', async () => {
			state.assignTaskToBlock(2, 'task-2');
			await state.startSession();

			state.unassignTaskFromBlock(2);
			expect(state.activePlan?.blocks[2].assignedTaskId).toBeUndefined();
		});

		it('should slot task into next available upcoming block during active session', async () => {
			state.assignTaskToBlock(0, 'task-current');
			await state.startSession();
			// Block 0 is active and assigned. Next unassigned focus block is index 2
			const slotted = state.slotTaskIntoNextAvailableBlock('task-next');
			expect(slotted).toBe(2);
			expect(state.activePlan?.blocks[2].assignedTaskId).toBe('task-next');
		});

		it('should recalculate future block durations without altering past or active block', async () => {
			await state.startSession();
			// At block 0 (focus: 1500s)
			await state.onTimerBlockCompleted('focus');
			// Now at block 1 (short break: 300s)
			expect(state.activeBlockIndex).toBe(1);

			await state.updateUpcomingPlanForwardOnly({
				focusDurationSeconds: 1800, // 30 min
				shortBreakDurationSeconds: 420 // 7 min
			});

			const blocks = state.activePlan!.blocks;
			// Block 0 (past focus): unchanged (1500s)
			expect(blocks[0].durationSeconds).toBe(1500);
			// Block 1 (active short break): unchanged (300s)
			expect(blocks[1].durationSeconds).toBe(300);
			// Block 2 (future focus): updated to 1800s
			expect(blocks[2].durationSeconds).toBe(1800);
			// Block 3 (future short break): updated to 420s
			expect(blocks[3].durationSeconds).toBe(420);
			// Block 4 (future focus): updated to 1800s
			expect(blocks[4].durationSeconds).toBe(1800);
		});
	});

	describe('3-metric strip derived calculations', () => {
		it('should calculate totalFocusMinutes and totalBreakMinutes correctly', () => {
			state.setBlockCount(4);
			state.setFocusMinutes(25);
			state.setShortBreakMinutes(5);

			// 4 focus blocks of 25m = 100m
			expect(state.totalFocusMinutes).toBe(100);
			// 3 short break blocks of 5m = 15m
			expect(state.totalBreakMinutes).toBe(15);
			expect(state.freeMarginMinutes).toBe(0);
		});

		it('should calculate freeMarginMinutes in end_time mode', () => {
			state.setTargetMode('end_time');
			state.setScheduledStartTime('10:00');
			state.setTargetEndTime('12:00'); // 120 min window
			state.setFocusMinutes(25);
			state.setShortBreakMinutes(5);

			// 4 focus blocks (100m) + 3 breaks (15m) = 115m. 5m free margin.
			expect(state.totalFocusMinutes).toBe(100);
			expect(state.totalBreakMinutes).toBe(15);
			expect(state.freeMarginMinutes).toBe(5);
		});

		it('should format estimatedFinishTime as HH:mm string', () => {
			state.setScheduledStartTime('10:00');
			expect(state.estimatedFinishTime).toMatch(/^\d{2}:\d{2}$/);
		});
	});

	describe('Factory and singleton exports', () => {
		it('should export createPlanningState factory', () => {
			const instance = createPlanningState();
			expect(instance).toBeInstanceOf(PlanningState);
		});

		it('should export default planningState singleton', () => {
			expect(planningState).toBeInstanceOf(PlanningState);
		});
	});

	describe('Planning & Timer / Tasks Synchronization Specification', () => {
		it('should advance active block and mark block as skipped on timer.skip() domain event', async () => {
			await state.startSession();
			expect(state.activeBlockIndex).toBe(0);
			expect(state.activeBlock?.status).toBe('in_progress');

			// Skip block 0 (focus) via timer
			timer.skip();

			expect(state.activeBlockIndex).toBe(1);
			expect(state.activePlan?.blocks[0].status).toBe('skipped');
			expect(state.activePlan?.blocks[1].status).toBe('in_progress');
			expect(state.activeBlock?.mode).toBe('shortBreak');
		});

		it('should advance active block and mark block as completed on block-completed domain event', async () => {
			await state.startSession();
			expect(state.activeBlockIndex).toBe(0);

			await state.handleTimerDomainEvent({
				type: 'block-completed',
				mode: 'focus',
				round: 1,
				totalRoundsCompleted: 1,
				durationMs: 1500 * 1000,
				elapsedMs: 1500 * 1000,
				completedAt: new Date()
			});

			expect(state.activeBlockIndex).toBe(1);
			expect(state.activePlan?.blocks[0].status).toBe('completed');
			expect(state.activePlan?.blocks[1].status).toBe('in_progress');
		});

		it('should pause timer and complete plan when the last block is completed', async () => {
			state.setBlockCount(1); // 1 focus block
			await state.startSession();

			const pauseSpy = vi.spyOn(timer, 'pause');

			await state.handleTimerDomainEvent({
				type: 'block-completed',
				mode: 'focus',
				round: 1,
				totalRoundsCompleted: 1,
				durationMs: 1500 * 1000,
				elapsedMs: 1500 * 1000,
				completedAt: new Date()
			});

			expect(pauseSpy).toHaveBeenCalled();
			expect(state.activePlan?.blocks[0].status).toBe('completed');
			expect(state.isPlanCompleted).toBe(true);
			expect(state.isSessionActive).toBe(false);
		});

		it('should pause timer and complete plan when the last block is skipped', async () => {
			state.setBlockCount(1); // 1 focus block
			await state.startSession();

			const pauseSpy = vi.spyOn(timer, 'pause');

			timer.skip();

			expect(pauseSpy).toHaveBeenCalled();
			expect(state.activePlan?.blocks[0].status).toBe('skipped');
			expect(state.isPlanCompleted).toBe(true);
			expect(state.isSessionActive).toBe(false);
		});

		it('should ignore block-abandoned domain events and leave the plan untouched', async () => {
			await state.startSession();

			await state.handleTimerDomainEvent({
				type: 'block-abandoned',
				mode: 'focus',
				round: 1,
				totalRoundsCompleted: 0,
				durationMs: 1500 * 1000,
				elapsedMs: 600 * 1000,
				abandonedAt: new Date()
			});

			expect(state.activeBlockIndex).toBe(0);
			expect(state.activePlan?.blocks[0].status).toBe('in_progress');
			expect(state.isSessionActive).toBe(true);
		});

		it('should accurately evaluate isPlanCompleted with mixed completed and skipped blocks', async () => {
			state.setBlockCount(2); // 3 blocks: focus, shortBreak, focus
			await state.startSession();

			// Skip block 0 (focus)
			timer.skip();
			expect(state.isPlanCompleted).toBe(false);

			// Complete block 1 (shortBreak)
			await state.handleTimerDomainEvent({
				type: 'block-completed',
				mode: 'shortBreak',
				round: 1,
				totalRoundsCompleted: 0,
				durationMs: 300 * 1000,
				elapsedMs: 300 * 1000,
				completedAt: new Date()
			});
			expect(state.isPlanCompleted).toBe(false);

			// Skip block 2 (focus - last block)
			timer.skip();

			expect(state.isPlanCompleted).toBe(true);
			expect(state.activePlan?.blocks[0].status).toBe('skipped');
			expect(state.activePlan?.blocks[1].status).toBe('completed');
			expect(state.activePlan?.blocks[2].status).toBe('skipped');
		});

		it('should sync active task in draft mode to block 0', async () => {
			await tasks.createTask('Draft Focus Task');
			const taskId = tasks.pendingTasks[0].id;

			// Pin task in tasksState
			tasks.setActiveTask(taskId);

			expect(state.draftTaskAssignments.get(0)).toBe(taskId);
			expect(state.projectedPlan.blocks[0].assignedTaskId).toBe(taskId);

			// Unpin task in tasksState
			tasks.setActiveTask(null);

			expect(state.draftTaskAssignments.has(0)).toBe(false);
			expect(state.projectedPlan.blocks[0].assignedTaskId).toBeUndefined();
		});

		it('should sync active task to focus block during active session', async () => {
			await tasks.createTask('Session Task 1');
			await tasks.createTask('Session Task 2');
			const [task1, task2] = tasks.pendingTasks;

			await state.startSession();
			expect(state.activeBlockIndex).toBe(0);
			expect(state.activeBlock?.mode).toBe('focus');

			// Pin task 1
			tasks.setActiveTask(task1.id);
			expect(state.activeBlock?.assignedTaskId).toBe(task1.id);
			expect(state.activePlan?.blocks[0].assignedTaskId).toBe(task1.id);

			// Change to task 2 via TaskPill
			tasks.setActiveTask(task2.id);
			expect(state.activeBlock?.assignedTaskId).toBe(task2.id);
			expect(state.activePlan?.blocks[0].assignedTaskId).toBe(task2.id);

			// Free focus (unassign)
			tasks.setActiveTask(null);
			expect(state.activeBlock?.assignedTaskId).toBeUndefined();
			expect(state.activePlan?.blocks[0].assignedTaskId).toBeUndefined();
		});

		it('should sync active task to next focus block when currently in break', async () => {
			await tasks.createTask('Break Planning Task');
			const taskId = tasks.pendingTasks[0].id;

			await state.startSession();
			// Advance to block 1 (short break)
			timer.skip();
			expect(state.activeBlockIndex).toBe(1);
			expect(state.activeBlock?.mode).toBe('shortBreak');

			// Pin task while in break
			tasks.setActiveTask(taskId);

			// Break block must NOT receive assignedTaskId
			expect(state.activePlan?.blocks[1].assignedTaskId).toBeUndefined();
			// Next focus block (index 2) must receive assignedTaskId
			expect(state.activePlan?.blocks[2].assignedTaskId).toBe(taskId);

			// Unpin task while in break
			tasks.setActiveTask(null);
			expect(state.activePlan?.blocks[2].assignedTaskId).toBeUndefined();
		});

		it('should update tasksState active task when timeline assigns/unassigns on active block', async () => {
			await tasks.createTask('Timeline Task');
			const taskId = tasks.pendingTasks[0].id;

			// In draft mode
			state.assignTaskToBlock(0, taskId);
			expect(tasks.activeTaskId).toBe(taskId);

			state.unassignTaskFromBlock(0);
			expect(tasks.activeTaskId).toBeNull();

			// In active session
			await state.startSession();
			state.assignTaskToBlock(0, taskId);
			expect(tasks.activeTaskId).toBe(taskId);

			state.unassignTaskFromBlock(0);
			expect(tasks.activeTaskId).toBeNull();
		});

		it('should automatically set active task when advancing into a focus block with assigned task', async () => {
			await tasks.createTask('Assigned Next Task');
			const taskId = tasks.pendingTasks[0].id;

			// Assign task to block 2
			state.assignTaskToBlock(2, taskId);
			await state.startSession();

			// Currently in block 0 (free focus)
			expect(tasks.activeTaskId).toBeNull();

			// Skip block 0 -> shortBreak (block 1)
			timer.skip();
			expect(state.activeBlockIndex).toBe(1);

			// Skip block 1 (shortBreak) -> focus block 2 (assigned)
			timer.skip();
			expect(state.activeBlockIndex).toBe(2);
			expect(state.activeBlock?.mode).toBe('focus');
			expect(tasks.activeTaskId).toBe(taskId);
		});

		it('should clear active task when advancing into a focus block without assigned task (Free Focus)', async () => {
			await tasks.createTask('First Task');
			const taskId = tasks.pendingTasks[0].id;

			state.assignTaskToBlock(0, taskId);
			await state.startSession();
			expect(tasks.activeTaskId).toBe(taskId);

			// Skip block 0 -> block 1 (break)
			timer.skip();
			// Skip block 1 -> block 2 (focus, unassigned)
			timer.skip();
			expect(state.activeBlockIndex).toBe(2);
			expect(state.activeBlock?.mode).toBe('focus');
			expect(state.activeBlock?.assignedTaskId).toBeUndefined();
			expect(tasks.activeTaskId).toBeNull();
		});
	});

	describe('TimerConfig Synchronization (TASK-2)', () => {
		it('should align initial draft state immediately with connected timer config', () => {
			const customTimer = new TimerState(
				{
					focusDurationSeconds: 45 * 60,
					shortBreakDurationSeconds: 8 * 60,
					longBreakDurationSeconds: 20 * 60,
					roundsBeforeLongBreak: 3
				},
				new FakeTicker(),
				new FakeAudioNotifier()
			);

			const customState = createPlanningState(repo, customTimer, tasks);
			expect(customState.focusMinutes).toBe(45);
			expect(customState.shortBreakMinutes).toBe(8);
			expect(customState.longBreakMinutes).toBe(20);
			expect(customState.longBreakInterval).toBe(3);
		});

		it('should synchronize timer config changes to draft state and recalculate projected plan and stats', () => {
			const initialEstimate = state.estimatedFinishTime;
			expect(state.focusMinutes).toBe(25);
			expect(state.totalFocusMinutes).toBe(100);

			timer.updateConfig({
				focusDurationSeconds: 30 * 60,
				shortBreakDurationSeconds: 10 * 60,
				longBreakDurationSeconds: 20 * 60,
				roundsBeforeLongBreak: 2
			});

			expect(state.focusMinutes).toBe(30);
			expect(state.shortBreakMinutes).toBe(10);
			expect(state.longBreakMinutes).toBe(20);
			expect(state.longBreakInterval).toBe(2);

			expect(state.totalFocusMinutes).toBe(120);
			expect(state.totalBreakMinutes).toBe(40);

			expect(state.projectedPlan.blocks[0].durationSeconds).toBe(30 * 60);
			expect(state.projectedPlan.blocks[1].mode).toBe('shortBreak');
			expect(state.projectedPlan.blocks[1].durationSeconds).toBe(10 * 60);
			expect(state.projectedPlan.blocks[3].mode).toBe('longBreak');
			expect(state.projectedPlan.blocks[3].durationSeconds).toBe(20 * 60);

			expect(state.estimatedFinishTime).not.toBe(initialEstimate);
		});

		it('should reset draft inputs when timer settings are reset', () => {
			timer.updateConfig({
				focusDurationSeconds: 40 * 60,
				shortBreakDurationSeconds: 7 * 60
			});
			expect(state.focusMinutes).toBe(40);
			expect(state.shortBreakMinutes).toBe(7);

			timer.resetSettings();

			expect(state.focusMinutes).toBe(25);
			expect(state.shortBreakMinutes).toBe(5);
			expect(state.longBreakMinutes).toBe(15);
			expect(state.longBreakInterval).toBe(4);
		});

		it('should recalculate upcoming blocks forward-only in active session, preserving past/current blocks', async () => {
			await state.startSession();

			// Advance to block 1 (short break)
			timer.skip();
			expect(state.activeBlockIndex).toBe(1);
			expect(state.activeBlock?.mode).toBe('shortBreak');
			const initialActiveBlockDuration = state.activeBlock?.durationSeconds;
			const initialEstimatedFinish = state.estimatedFinishTime;

			// Update timer config during active session
			timer.updateConfig({
				focusDurationSeconds: 40 * 60,
				shortBreakDurationSeconds: 10 * 60,
				longBreakDurationSeconds: 20 * 60,
				roundsBeforeLongBreak: 2
			});

			const activePlan = state.activePlan!;
			expect(activePlan).not.toBeNull();

			// Past block 0: focus, preserved
			expect(activePlan.blocks[0].durationSeconds).toBe(25 * 60);
			expect(activePlan.blocks[0].status).toBe('skipped');

			// Current active block 1: shortBreak, preserved
			expect(activePlan.blocks[1].durationSeconds).toBe(initialActiveBlockDuration);
			expect(activePlan.blocks[1].mode).toBe('shortBreak');
			expect(activePlan.blocks[1].status).toBe('in_progress');

			// Future block 2: focus, updated to 40m
			expect(activePlan.blocks[2].durationSeconds).toBe(40 * 60);
			expect(activePlan.blocks[2].mode).toBe('focus');

			// Future block 3: break. Preceding focus blocks: block 0 and block 2 (count = 2).
			// 2 % 2 === 0 => Mode changed to longBreak! Duration is 20m.
			expect(activePlan.blocks[3].mode).toBe('longBreak');
			expect(activePlan.blocks[3].durationSeconds).toBe(20 * 60);

			// Future block 4: focus, updated to 40m
			expect(activePlan.blocks[4].durationSeconds).toBe(40 * 60);

			// Future block 5: break. Preceding focus blocks count = 3. 3 % 2 !== 0 => shortBreak, 10m.
			expect(activePlan.blocks[5].mode).toBe('shortBreak');
			expect(activePlan.blocks[5].durationSeconds).toBe(10 * 60);

			// Future block 6: focus, updated to 40m
			expect(activePlan.blocks[6].durationSeconds).toBe(40 * 60);

			expect(state.estimatedFinishTime).not.toBe(initialEstimatedFinish);
			expect(repo.saveActivePlanCallCount).toBeGreaterThanOrEqual(2);
		});

		it('should prevent circular loops between TimerState and PlanningState with equality guards', async () => {
			await state.startSession();

			const timerUpdateSpy = vi.spyOn(timer, 'updateConfig');
			const planUpdateSpy = vi.spyOn(state, 'updateUpcomingPlanForwardOnly');

			// 1. TimerState initiates config change
			timer.updateConfig({
				focusDurationSeconds: 35 * 60
			});

			expect(planUpdateSpy).toHaveBeenCalledTimes(1);
			expect(timerUpdateSpy).toHaveBeenCalledTimes(1);

			// 2. PlanningState initiates updateUpcomingPlanForwardOnly directly
			await state.updateUpcomingPlanForwardOnly({
				shortBreakDurationSeconds: 8 * 60
			});

			expect(timerUpdateSpy).toHaveBeenCalledTimes(2);
			expect(planUpdateSpy).toHaveBeenCalledTimes(2);
		});

		it('should stop receiving timer config changes after unsubscribe', () => {
			const disconnect = state.connectTimer(timer);
			disconnect();

			timer.updateConfig({
				focusDurationSeconds: 50 * 60
			});

			expect(state.focusMinutes).not.toBe(50);
		});
	});

	describe('Bidirectional Draft Sync & Initial Load Alignment (TASK-3)', () => {
		it('should update connected timer focusDurationSeconds to 2700 when setFocusMinutes(45) is called in draft mode', () => {
			expect(timer.config.focusDurationSeconds).toBe(25 * 60);

			state.setFocusMinutes(45);

			expect(state.focusMinutes).toBe(45);
			expect(timer.config.focusDurationSeconds).toBe(2700);
		});

		it('should update connected timer shortBreakDurationSeconds to 480 when setShortBreakMinutes(8) is called in draft mode', () => {
			expect(timer.config.shortBreakDurationSeconds).toBe(5 * 60);

			state.setShortBreakMinutes(8);

			expect(state.shortBreakMinutes).toBe(8);
			expect(timer.config.shortBreakDurationSeconds).toBe(480);
		});

		it('should update connected timer longBreakDurationSeconds to 1200 when setLongBreakMinutes(20) is called in draft mode', () => {
			expect(timer.config.longBreakDurationSeconds).toBe(15 * 60);

			state.setLongBreakMinutes(20);

			expect(state.longBreakMinutes).toBe(20);
			expect(timer.config.longBreakDurationSeconds).toBe(1200);
		});

		it('should update connected timer roundsBeforeLongBreak to 6 when setLongBreakInterval(6) is called in draft mode', () => {
			expect(timer.config.roundsBeforeLongBreak).toBe(4);

			state.setLongBreakInterval(6);

			expect(state.longBreakInterval).toBe(6);
			expect(timer.config.roundsBeforeLongBreak).toBe(6);
		});

		it('should not cause infinite loops when draft setters trigger timerState.updateConfig', () => {
			const timerUpdateSpy = vi.spyOn(timer, 'updateConfig');

			state.setFocusMinutes(50);
			expect(timerUpdateSpy).toHaveBeenCalledTimes(1);

			state.setShortBreakMinutes(10);
			expect(timerUpdateSpy).toHaveBeenCalledTimes(2);

			state.setLongBreakMinutes(25);
			expect(timerUpdateSpy).toHaveBeenCalledTimes(3);

			state.setLongBreakInterval(5);
			expect(timerUpdateSpy).toHaveBeenCalledTimes(4);

			// Calling with identical values shouldn't re-trigger timer updateConfig
			state.setFocusMinutes(50);
			expect(timerUpdateSpy).toHaveBeenCalledTimes(4);
		});

		it('should align draft inputs with connected timerState.config when load() is called with no active plan', async () => {
			const customTimer = new TimerState(
				{
					focusDurationSeconds: 33 * 60,
					shortBreakDurationSeconds: 6 * 60,
					longBreakDurationSeconds: 22 * 60,
					roundsBeforeLongBreak: 2
				},
				new FakeTicker(),
				new FakeAudioNotifier()
			);

			const emptyRepo = new FakeSessionPlanRepository(null);
			const testState = createPlanningState(emptyRepo, customTimer, tasks);

			await testState.load();

			expect(testState.activePlan).toBeNull();
			expect(testState.focusMinutes).toBe(33);
			expect(testState.shortBreakMinutes).toBe(6);
			expect(testState.longBreakMinutes).toBe(22);
			expect(testState.longBreakInterval).toBe(2);
		});
	});

	describe('Active session duration setters (forward-only)', () => {
		it('should invoke updateUpcomingPlanForwardOnly and update future focus blocks when setFocusMinutes is called during active session', async () => {
			await state.startSession();

			// Advance to block 1 (short break)
			timer.skip();
			expect(state.activeBlockIndex).toBe(1);
			expect(state.activeBlock?.mode).toBe('shortBreak');

			const initialBlock0Duration = state.activePlan!.blocks[0].durationSeconds;
			const initialBlock1Duration = state.activePlan!.blocks[1].durationSeconds;
			const initialTotalFocus = state.totalFocusMinutes;

			const updateSpy = vi.spyOn(state, 'updateUpcomingPlanForwardOnly');

			state.setFocusMinutes(45);

			expect(updateSpy).toHaveBeenCalledWith({
				focusDurationSeconds: 45 * 60,
				shortBreakDurationSeconds: 5 * 60,
				longBreakDurationSeconds: 15 * 60,
				roundsBeforeLongBreak: 4
			});
			expect(state.focusMinutes).toBe(45);
			expect(timer.config.focusDurationSeconds).toBe(45 * 60);

			const activePlan = state.activePlan!;
			// Past block preserved
			expect(activePlan.blocks[0].durationSeconds).toBe(initialBlock0Duration);
			// Currently active block preserved
			expect(activePlan.blocks[1].durationSeconds).toBe(initialBlock1Duration);
			// Future focus blocks updated to 45m
			expect(activePlan.blocks[2].durationSeconds).toBe(45 * 60);
			expect(activePlan.blocks[4].durationSeconds).toBe(45 * 60);
			expect(activePlan.blocks[6].durationSeconds).toBe(45 * 60);

			// Derived session stats updated: block 0 (25m) + blocks 2,4,6 (3 * 45m) = 25 + 135 = 160m
			expect(state.totalFocusMinutes).toBe(160);
			expect(state.totalFocusMinutes).not.toBe(initialTotalFocus);
		});

		it('should invoke updateUpcomingPlanForwardOnly and update future break blocks when setShortBreakMinutes is called during active session', async () => {
			await state.startSession();
			expect(state.activeBlockIndex).toBe(0);

			const updateSpy = vi.spyOn(state, 'updateUpcomingPlanForwardOnly');

			state.setShortBreakMinutes(10);

			expect(updateSpy).toHaveBeenCalledWith({
				focusDurationSeconds: 25 * 60,
				shortBreakDurationSeconds: 10 * 60,
				longBreakDurationSeconds: 15 * 60,
				roundsBeforeLongBreak: 4
			});
			expect(state.shortBreakMinutes).toBe(10);
			expect(timer.config.shortBreakDurationSeconds).toBe(10 * 60);

			const activePlan = state.activePlan!;
			// Active focus block 0 preserved
			expect(activePlan.blocks[0].durationSeconds).toBe(25 * 60);
			// Future short break blocks updated to 10m
			expect(activePlan.blocks[1].durationSeconds).toBe(10 * 60);
			expect(activePlan.blocks[3].durationSeconds).toBe(10 * 60);
			expect(activePlan.blocks[5].durationSeconds).toBe(10 * 60);
			// Derived total break minutes updated (3 short breaks * 10m = 30m)
			expect(state.totalBreakMinutes).toBe(30);
		});

		it('should invoke updateUpcomingPlanForwardOnly and update future long break when setLongBreakMinutes is called during active session', async () => {
			state.setLongBreakInterval(2);
			await state.startSession();

			const updateSpy = vi.spyOn(state, 'updateUpcomingPlanForwardOnly');

			state.setLongBreakMinutes(30);

			expect(updateSpy).toHaveBeenCalledWith({
				focusDurationSeconds: 25 * 60,
				shortBreakDurationSeconds: 5 * 60,
				longBreakDurationSeconds: 30 * 60,
				roundsBeforeLongBreak: 2
			});
			expect(state.longBreakMinutes).toBe(30);
			expect(timer.config.longBreakDurationSeconds).toBe(30 * 60);

			const activePlan = state.activePlan!;
			// Block 3 is longBreak (preceded by 2 focus blocks: 0 and 2)
			expect(activePlan.blocks[3].mode).toBe('longBreak');
			expect(activePlan.blocks[3].durationSeconds).toBe(30 * 60);
		});

		it('should invoke updateUpcomingPlanForwardOnly and recompute break modes when setLongBreakInterval is called during active session', async () => {
			// Initially interval is 4. Plan has 4 focus blocks (0, 2, 4, 6), breaks are 1, 3, 5.
			await state.startSession();
			expect(state.activePlan!.blocks[3].mode).toBe('shortBreak');

			const updateSpy = vi.spyOn(state, 'updateUpcomingPlanForwardOnly');

			state.setLongBreakInterval(2);

			expect(updateSpy).toHaveBeenCalledWith({
				focusDurationSeconds: 25 * 60,
				shortBreakDurationSeconds: 5 * 60,
				longBreakDurationSeconds: 15 * 60,
				roundsBeforeLongBreak: 2
			});
			expect(state.longBreakInterval).toBe(2);
			expect(timer.config.roundsBeforeLongBreak).toBe(2);

			// Preceding focus count for block 3 is 2 (blocks 0 and 2). 2 % 2 === 0 => now longBreak!
			expect(state.activePlan!.blocks[3].mode).toBe('longBreak');
		});

		it('should clamp values properly when duration setters are called during active session', async () => {
			await state.startSession();

			state.setFocusMinutes(0); // Clamped to 1
			expect(state.focusMinutes).toBe(1);
			expect(timer.config.focusDurationSeconds).toBe(60);

			state.setFocusMinutes(999); // Clamped to 120
			expect(state.focusMinutes).toBe(120);
			expect(timer.config.focusDurationSeconds).toBe(120 * 60);

			state.setShortBreakMinutes(-5); // Clamped to 1
			expect(state.shortBreakMinutes).toBe(1);
			expect(timer.config.shortBreakDurationSeconds).toBe(60);

			state.setShortBreakMinutes(100); // Clamped to 60
			expect(state.shortBreakMinutes).toBe(60);
			expect(timer.config.shortBreakDurationSeconds).toBe(60 * 60);

			state.setLongBreakMinutes(0); // Clamped to 1
			expect(state.longBreakMinutes).toBe(1);
			expect(timer.config.longBreakDurationSeconds).toBe(60);

			state.setLongBreakMinutes(200); // Clamped to 90
			expect(state.longBreakMinutes).toBe(90);
			expect(timer.config.longBreakDurationSeconds).toBe(90 * 60);

			state.setLongBreakInterval(0); // Clamped to 1
			expect(state.longBreakInterval).toBe(1);
			expect(timer.config.roundsBeforeLongBreak).toBe(1);

			state.setLongBreakInterval(50); // Clamped to 12
			expect(state.longBreakInterval).toBe(12);
			expect(timer.config.roundsBeforeLongBreak).toBe(12);
		});

		it('should adjust targetEndTime to minimum viable window when in end_time mode', () => {
			state.setTargetMode('end_time');
			state.setScheduledStartTime('10:00');
			state.setFocusMinutes(25);
			// Set target end time to only 10 minutes later (insufficient for 25m focus)
			state.setTargetEndTime('10:10');

			expect(state.projectedPlan.blocks.length).toBe(0);

			state.adjustTargetEndTimeToMinimum();

			// Default minimum duration is Math.max(30, 25) = 30 minutes -> 10:30
			expect(state.targetEndTime).toBe('10:30');
			expect(state.projectedPlan.blocks.length).toBeGreaterThanOrEqual(1);
			expect(state.projectedPlan.blocks[0].mode).toBe('focus');
		});

		it('should adjust targetEndTime to accommodate larger focus duration', () => {
			state.setTargetMode('end_time');
			state.setScheduledStartTime('14:00');
			state.setFocusMinutes(45);
			state.setTargetEndTime('14:15');

			expect(state.projectedPlan.blocks.length).toBe(0);

			state.adjustTargetEndTimeToMinimum();

			// Math.max(30, 45) = 45 minutes -> 14:45
			expect(state.targetEndTime).toBe('14:45');
			expect(state.projectedPlan.blocks.length).toBe(1);
		});
	});
});

describe('PlanningState session completion (T2)', () => {
	let repo: FakeSessionPlanRepository;
	let ticker: FakeTicker;
	let audio: FakeAudioNotifier;
	let timer: TimerState;
	let state: PlanningState;

	beforeEach(() => {
		repo = new FakeSessionPlanRepository();
		ticker = new FakeTicker();
		audio = new FakeAudioNotifier();
		timer = new TimerState(undefined, ticker, audio);
		state = createPlanningState(repo, timer);
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	/** Runs the timer's current block to its natural end, starting it first when it is waiting. */
	function finishBlock(): void {
		if (timer.state !== 'running') {
			timer.start();
		}
		ticker.tick(timer.remainingMs);
	}

	describe('onSessionCompleted', () => {
		it('fires once with the summary when the last block completes naturally', async () => {
			const listener = vi.fn();
			state.onSessionCompleted(listener);
			state.setBlockCount(2);
			await state.startSession();

			finishBlock(); // focus 1
			finishBlock(); // short break
			expect(listener).not.toHaveBeenCalled();

			finishBlock(); // focus 2, the last block

			expect(listener).toHaveBeenCalledTimes(1);
			expect(listener).toHaveBeenCalledWith({
				focusDone: 2,
				focusTotal: 2,
				focusSeconds: 3000
			});
		});

		it('is silent for a block that completes in the middle of the plan', async () => {
			const listener = vi.fn();
			state.onSessionCompleted(listener);
			state.setBlockCount(4);
			await state.startSession();

			finishBlock();
			finishBlock();

			expect(state.activeBlockIndex).toBe(2);
			expect(listener).not.toHaveBeenCalled();
		});

		it('is silent when the last block is skipped instead of completed', async () => {
			const listener = vi.fn();
			state.onSessionCompleted(listener);
			state.setBlockCount(1);
			await state.startSession();

			timer.skip();

			expect(state.isSessionActive).toBe(false);
			expect(listener).not.toHaveBeenCalled();
		});

		it('summarizes only the focus blocks actually done when an earlier one was skipped', async () => {
			const listener = vi.fn();
			state.onSessionCompleted(listener);
			state.setBlockCount(2);
			await state.startSession();

			timer.skip(); // focus 1 skipped
			finishBlock(); // short break
			finishBlock(); // focus 2, the last block

			expect(listener).toHaveBeenCalledTimes(1);
			expect(listener).toHaveBeenCalledWith({
				focusDone: 1,
				focusTotal: 2,
				focusSeconds: 1500
			});
		});

		it('stays silent for free-run blocks after the plan has finished', async () => {
			const listener = vi.fn();
			state.onSessionCompleted(listener);
			state.setBlockCount(1);
			await state.startSession();
			finishBlock();

			finishBlock();

			expect(listener).toHaveBeenCalledTimes(1);
		});

		it('stops calling a listener once it has been unsubscribed', async () => {
			const listener = vi.fn();
			const unsubscribe = state.onSessionCompleted(listener);
			unsubscribe();
			state.setBlockCount(1);
			await state.startSession();

			finishBlock();

			expect(listener).not.toHaveBeenCalled();
		});
	});

	describe('endsSession', () => {
		function captureBlockCompletions(target: TimerState): BlockCompletedEvent[] {
			const events: BlockCompletedEvent[] = [];
			target.onEvent((event) => {
				if (event.type === 'block-completed') {
					events.push(event);
				}
			});
			return events;
		}

		it('answers true only for the final block, whichever subscriber runs first', async () => {
			const otherTicker = new FakeTicker();
			const otherTimer = new TimerState(undefined, otherTicker, new FakeAudioNotifier());
			let otherState: PlanningState | null = null;
			const beforeAdvance: boolean[] = [];
			const afterAdvance: boolean[] = [];

			// Subscribed before the planning state exists, so it runs ahead of the advance.
			otherTimer.onEvent((event) => {
				if (event.type === 'block-completed') {
					beforeAdvance.push(otherState!.endsSession(event));
				}
			});
			otherState = createPlanningState(new FakeSessionPlanRepository(), otherTimer);
			otherTimer.onEvent((event) => {
				if (event.type === 'block-completed') {
					afterAdvance.push(otherState!.endsSession(event));
				}
			});
			otherState.setBlockCount(2);
			await otherState.startSession();

			for (let i = 0; i < 3; i++) {
				if (otherTimer.state !== 'running') {
					otherTimer.start();
				}
				otherTicker.tick(otherTimer.remainingMs);
			}

			expect(beforeAdvance).toEqual([false, false, true]);
			expect(afterAdvance).toEqual([false, false, true]);
		});

		it('answers false for a free-run completion after the plan has finished', async () => {
			vi.useFakeTimers({ toFake: ['Date'] });
			vi.setSystemTime(new Date('2026-06-01T10:00:00Z'));
			const events = captureBlockCompletions(timer);
			state.setBlockCount(1);
			await state.startSession();
			finishBlock();
			vi.setSystemTime(new Date('2026-06-01T10:30:00Z'));

			finishBlock(); // free-run block after the plan finished

			expect(events).toHaveLength(2);
			expect(state.endsSession(events[0])).toBe(true);
			expect(state.endsSession(events[1])).toBe(false);
		});

		it('forgets the recorded end once the session is ended', async () => {
			const events = captureBlockCompletions(timer);
			state.setBlockCount(1);
			await state.startSession();
			finishBlock();
			const ended = events[0];
			expect(state.endsSession(ended)).toBe(true);

			await state.endSession();

			expect(state.endsSession(ended)).toBe(false);
		});

		it('forgets the recorded end when a new session starts', async () => {
			const events = captureBlockCompletions(timer);
			state.setBlockCount(1);
			await state.startSession();
			finishBlock();
			const ended = events[0];

			state.setBlockCount(2);
			await state.startSession();

			expect(state.endsSession(ended)).toBe(false);
		});
	});

	describe('session end probe on the timer', () => {
		it('routes the final block to the session chime and every other block to its own chime', async () => {
			state.setBlockCount(2);
			await state.startSession();

			finishBlock();
			finishBlock();
			finishBlock();

			expect(audio.notifyBlockCompletedCalls).toEqual(['focus', 'shortBreak']);
			expect(audio.notifySessionCompletedCalls).toBe(1);
		});

		it('stops answering for a timer the planning state was reconnected away from', async () => {
			const otherAudio = new FakeAudioNotifier();
			const other = new TimerState(undefined, new FakeTicker(), otherAudio);
			state.setBlockCount(1);
			await state.startSession();

			state.connectTimer(other);
			finishBlock();

			expect(audio.notifySessionCompletedCalls).toBe(0);
			expect(audio.notifyBlockCompletedCalls).toEqual(['focus']);
		});

		it('hands the final chime back to the block chime once the planning state disconnects', async () => {
			const disconnect = state.connectTimer(timer);
			disconnect();
			state.setBlockCount(1);
			await state.startSession();

			finishBlock();

			expect(audio.notifySessionCompletedCalls).toBe(0);
			expect(audio.notifyBlockCompletedCalls).toEqual(['focus']);
		});
	});
});

describe('PlanningState timer persistence wiring', () => {
	const NOW = 1_700_000_000_000;
	let repo: FakeSessionPlanRepository;
	let timerRepo: FakeTimerStateRepository;
	let ticker: FakeTicker;
	let timer: TimerState;
	let tasks: TasksState;
	let state: PlanningState;
	let writeLog: string[];

	beforeEach(() => {
		repo = new FakeSessionPlanRepository();
		timerRepo = new FakeTimerStateRepository();
		ticker = new FakeTicker();
		timer = new TimerState(
			undefined,
			ticker,
			new FakeAudioNotifier(),
			undefined,
			timerRepo,
			() => NOW
		);
		tasks = new TasksState(new FakeTaskRepository());
		state = createPlanningState(repo, timer, tasks);

		writeLog = [];
		const savePlan = repo.saveActivePlan.bind(repo);
		vi.spyOn(repo, 'saveActivePlan').mockImplementation(async (plan) => {
			writeLog.push('plan');
			await savePlan(plan);
		});
		const saveSnapshot = timerRepo.save.bind(timerRepo);
		vi.spyOn(timerRepo, 'save').mockImplementation(async (snapshot) => {
			writeLog.push('timer');
			await saveSnapshot(snapshot);
		});
	});

	it('binds the timer to the new session and persists a running snapshot', async () => {
		await state.startSession();

		expect(timerRepo.peek()).toMatchObject({
			state: 'running',
			planId: state.activePlan?.id,
			blockIndex: 0
		});
	});

	it('writes the plan before the timer snapshot when a block completes', async () => {
		await state.startSession();
		writeLog.length = 0;

		ticker.tick(1_500_000);
		await vi.waitFor(() => expect(writeLog).toEqual(['plan', 'timer']));

		expect(state.activeBlockIndex).toBe(1);
		expect(timerRepo.peek()).toMatchObject({ blockIndex: 0, planId: state.activePlan?.id });
	});

	it('binds the next block once the timer advances to it', async () => {
		await state.startSession();
		ticker.tick(1_500_000);
		await vi.waitFor(() => expect(state.activeBlockIndex).toBe(1));

		timer.start();

		expect(timerRepo.peek()).toMatchObject({ blockIndex: 1 });
	});

	it('persists the completed block index, not the next one', async () => {
		await state.startSession();
		ticker.tick(1_500_000);
		await vi.waitFor(() => expect(timerRepo.peek()?.state).toBe('completed'));

		expect(timer.state).toBe('completed');
		expect(timerRepo.peek()).toMatchObject({ state: 'completed', blockIndex: 0 });
	});

	it('clears the timer snapshot when the session ends', async () => {
		await state.startSession();

		await state.endSession();

		expect(await timerRepo.load()).toBeNull();
		expect(timerRepo.clearCallCount).toBe(1);
	});

	it('unbinds the timer when the session ends', async () => {
		await state.startSession();
		await state.endSession();

		timer.start();

		expect(timerRepo.peek()).toMatchObject({ planId: null, blockIndex: null });
	});

	it('loads the persisted plan only once', async () => {
		await state.load();
		await state.load();

		expect(repo.getActivePlanCallCount).toBe(1);
	});

	it('binds the timer after loading an active plan', async () => {
		const savedPlan = calculateSessionBudgetByBlocks({
			blockCount: 3,
			sessionConfig: {
				focusDurationSeconds: 1500,
				shortBreakDurationSeconds: 300,
				longBreakDurationSeconds: 900,
				roundsBeforeLongBreak: 4
			}
		});
		await repo.saveActivePlan(updateBlockStatus(savedPlan, 1, 'in_progress'));

		const freshTimer = new TimerState(
			undefined,
			ticker,
			new FakeAudioNotifier(),
			undefined,
			timerRepo,
			() => NOW
		);
		const freshState = createPlanningState(repo, freshTimer, tasks);
		await freshState.load();
		freshTimer.start();

		expect(timerRepo.peek()).toMatchObject({ planId: savedPlan.id, blockIndex: 1 });
	});

	describe('applyCadence', () => {
		const DEEP_WORK_CADENCE = {
			focusMinutes: 45,
			shortBreakMinutes: 15,
			longBreakMinutes: 30,
			longBreakInterval: 3
		};

		it('should apply all four values to the state and the timer in a single update', () => {
			const updateSpy = vi.spyOn(timer, 'updateConfig');

			const applied = state.applyCadence(DEEP_WORK_CADENCE);

			expect(applied).toBe(true);
			expect(state.focusMinutes).toBe(45);
			expect(state.shortBreakMinutes).toBe(15);
			expect(state.longBreakMinutes).toBe(30);
			expect(state.longBreakInterval).toBe(3);
			expect(timer.config).toEqual({
				focusDurationSeconds: 2700,
				shortBreakDurationSeconds: 900,
				longBreakDurationSeconds: 1800,
				roundsBeforeLongBreak: 3
			});
			expect(updateSpy).toHaveBeenCalledTimes(1);
			expect(repo.saveActivePlanCallCount).toBe(0);
		});

		it('should not touch the timer when the cadence is already applied', () => {
			state.applyCadence(DEEP_WORK_CADENCE);
			const updateSpy = vi.spyOn(timer, 'updateConfig');

			const applied = state.applyCadence(DEEP_WORK_CADENCE);

			expect(applied).toBe(true);
			expect(updateSpy).not.toHaveBeenCalled();
		});

		it('should reject a cadence outside the supported ranges without touching anything', () => {
			const updateSpy = vi.spyOn(timer, 'updateConfig');

			expect(state.applyCadence({ ...DEEP_WORK_CADENCE, focusMinutes: 0 })).toBe(false);
			expect(state.applyCadence({ ...DEEP_WORK_CADENCE, focusMinutes: 45.5 })).toBe(false);
			expect(state.applyCadence({ ...DEEP_WORK_CADENCE, shortBreakMinutes: 61 })).toBe(false);
			expect(state.applyCadence({ ...DEEP_WORK_CADENCE, longBreakMinutes: 91 })).toBe(false);
			expect(state.applyCadence({ ...DEEP_WORK_CADENCE, longBreakInterval: 13 })).toBe(false);

			expect(state.focusMinutes).toBe(25);
			expect(state.shortBreakMinutes).toBe(5);
			expect(state.longBreakMinutes).toBe(15);
			expect(state.longBreakInterval).toBe(4);
			expect(updateSpy).not.toHaveBeenCalled();
		});

		it('should update only upcoming blocks when a session is active', async () => {
			state.setBlockCount(4);
			await state.startSession();
			const saveCallsBefore = repo.saveActivePlanCallCount;

			const applied = state.applyCadence(DEEP_WORK_CADENCE);

			expect(applied).toBe(true);

			const blocks = state.activePlan?.blocks ?? [];
			expect(blocks).toHaveLength(7);

			// The running block is never mutated.
			expect(blocks[0]).toMatchObject({
				index: 0,
				mode: 'focus',
				durationSeconds: 1500,
				status: 'in_progress'
			});

			// Upcoming blocks take the new durations and the new break rhythm.
			expect(blocks[1]).toMatchObject({ mode: 'shortBreak', durationSeconds: 900 });
			expect(blocks[2]).toMatchObject({ mode: 'focus', durationSeconds: 2700 });
			expect(blocks[3]).toMatchObject({ mode: 'shortBreak', durationSeconds: 900 });
			expect(blocks[4]).toMatchObject({ mode: 'focus', durationSeconds: 2700 });
			expect(blocks[5]).toMatchObject({ mode: 'longBreak', durationSeconds: 1800 });
			expect(blocks[6]).toMatchObject({ mode: 'focus', durationSeconds: 2700 });

			expect(state.focusMinutes).toBe(45);
			expect(state.longBreakInterval).toBe(3);
			expect(timer.config.roundsBeforeLongBreak).toBe(3);
			expect(repo.saveActivePlanCallCount).toBe(saveCallsBefore + 1);
		});

		it('should leave past and active blocks untouched while a session advances', async () => {
			state.setBlockCount(4);
			await state.startSession();
			timer.skip();

			const applied = state.applyCadence(DEEP_WORK_CADENCE);

			expect(applied).toBe(true);

			const blocks = state.activePlan?.blocks ?? [];
			expect(blocks[0]).toMatchObject({ durationSeconds: 1500, status: 'skipped' });
			expect(blocks[1]).toMatchObject({ durationSeconds: 300, status: 'in_progress' });
			expect(blocks[2]).toMatchObject({ mode: 'focus', durationSeconds: 2700 });
		});

		it('should keep a single setter from disturbing the other three values', () => {
			state.setFocusMinutes(45);

			expect(state.focusMinutes).toBe(45);
			expect(state.shortBreakMinutes).toBe(5);
			expect(state.longBreakMinutes).toBe(15);
			expect(state.longBreakInterval).toBe(4);
			expect(timer.config).toEqual({
				focusDurationSeconds: 2700,
				shortBreakDurationSeconds: 300,
				longBreakDurationSeconds: 900,
				roundsBeforeLongBreak: 4
			});
		});

		it('should ignore non-finite setter input', () => {
			state.setFocusMinutes(Number.NaN);
			state.setShortBreakMinutes(Number.POSITIVE_INFINITY);
			state.setLongBreakMinutes(Number.NEGATIVE_INFINITY);
			state.setLongBreakInterval(Number.NaN);

			expect(state.focusMinutes).toBe(25);
			expect(state.shortBreakMinutes).toBe(5);
			expect(state.longBreakMinutes).toBe(15);
			expect(state.longBreakInterval).toBe(4);
		});

		it('should keep each setter clamping to its own range', () => {
			state.setFocusMinutes(24.6);
			expect(state.focusMinutes).toBe(25);

			state.setFocusMinutes(200);
			expect(state.focusMinutes).toBe(120);

			state.setShortBreakMinutes(0.4);
			expect(state.shortBreakMinutes).toBe(1);

			state.setLongBreakMinutes(120);
			expect(state.longBreakMinutes).toBe(90);

			state.setLongBreakInterval(20);
			expect(state.longBreakInterval).toBe(12);
		});
	});
});
