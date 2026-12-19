import { isBlockEndedEvent } from '../domain/events/block-completed.event';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { FakeTicker } from '$tests/fakes/engine/fake-ticker';
import { FakeAudioNotifier } from '$tests/fakes/engine/fake-audio-notifier';
import { FakeSettingsStorage } from '$tests/fakes/repositories/fake-settings-storage';
import { FakeTimerStateRepository } from '$tests/fakes/repositories/fake-timer-state-repository';
import { InMemoryStorage } from '../adapters/storage/in-memory-storage';
import {
	LocalSettingsStorage,
	SETTINGS_STORAGE_KEY
} from '../adapters/storage/local-settings-storage';
import { TimerState, createTimerState, formatTime, timerState } from './timer.svelte';
import { DEFAULT_TIMER_CONFIG, TimerFSM, type DomainEvent } from '../domain/timer/timer-fsm';

describe('formatTime', () => {
	it('should format full standard Pomodoro duration as 25:00', () => {
		expect(formatTime(1500000)).toBe('25:00');
	});

	it('should format short break duration as 05:00', () => {
		expect(formatTime(300000)).toBe('05:00');
	});

	it('should use ceiling so initial millisecond elapsed does not drop a full second immediately', () => {
		expect(formatTime(1500000)).toBe('25:00');
		expect(formatTime(1499500)).toBe('25:00');
		expect(formatTime(1499001)).toBe('25:00');
		expect(formatTime(1498999)).toBe('24:59');
	});

	it('should format small remaining milliseconds as 00:01 until 0', () => {
		expect(formatTime(1000)).toBe('00:01');
		expect(formatTime(500)).toBe('00:01');
		expect(formatTime(1)).toBe('00:01');
		expect(formatTime(0)).toBe('00:00');
	});

	it('should defensively guard negative milliseconds as 00:00', () => {
		expect(formatTime(-100)).toBe('00:00');
	});
});

describe('TimerState Composition Root', () => {
	let mockTicker: FakeTicker;

	beforeEach(() => {
		mockTicker = new FakeTicker();
	});

	it('should initialize with default Pomodoro state and idle status', () => {
		const timer = createTimerState(undefined, mockTicker);

		expect(timer.state).toBe('idle');
		expect(timer.mode).toBe('focus');
		expect(timer.remainingMs).toBe(1500000);
		expect(timer.durationMs).toBe(1500000);
		expect(timer.currentRound).toBe(1);
		expect(timer.totalRoundsCompleted).toBe(0);
		expect(timer.progress).toBe(0);
		expect(timer.formattedRemainingTime).toBe('25:00');
		expect(timer.formattedTime).toBe('25:00');
		expect(timer.isRunning).toBe(false);
	});

	it('should support custom configuration', () => {
		const timer = createTimerState(
			{
				focusDurationSeconds: 10,
				shortBreakDurationSeconds: 5,
				longBreakDurationSeconds: 20,
				roundsBeforeLongBreak: 2
			},
			mockTicker
		);

		expect(timer.remainingMs).toBe(10000);
		expect(timer.formattedRemainingTime).toBe('00:10');
	});

	it('should start ticking when start() is called from idle', () => {
		const timer = createTimerState({ focusDurationSeconds: 10 }, mockTicker);

		timer.start();

		expect(timer.state).toBe('running');
		expect(timer.isRunning).toBe(true);
		expect(mockTicker.startCallCount).toBe(1);
		expect(mockTicker.isRunning).toBe(true);

		// Advance 3 seconds
		mockTicker.simulateTick(3000);
		expect(timer.remainingMs).toBe(7000);
		expect(timer.formattedTime).toBe('00:07');
		expect(timer.progress).toBe(0.3);
	});

	it('should pause and stop ticker on pause(), and resume on resume()', () => {
		const timer = createTimerState({ focusDurationSeconds: 10 }, mockTicker);

		timer.start();
		mockTicker.simulateTick(2000);
		expect(timer.remainingMs).toBe(8000);

		timer.pause();
		expect(timer.state).toBe('paused');
		expect(timer.isRunning).toBe(false);
		expect(mockTicker.isRunning).toBe(false);

		// Ticks while paused should not affect remaining time
		mockTicker.simulateTick(2000);
		expect(timer.remainingMs).toBe(8000);

		timer.resume();
		expect(timer.state).toBe('running');
		expect(timer.isRunning).toBe(true);
		expect(mockTicker.isRunning).toBe(true);

		mockTicker.simulateTick(3000);
		expect(timer.remainingMs).toBe(5000);
	});

	it('should reset timer back to initial duration and idle state on reset()', () => {
		const timer = createTimerState({ focusDurationSeconds: 10 }, mockTicker);

		timer.start();
		mockTicker.simulateTick(4000);
		expect(timer.remainingMs).toBe(6000);

		timer.reset();
		expect(timer.state).toBe('idle');
		expect(timer.remainingMs).toBe(10000);
		expect(timer.formattedTime).toBe('00:10');
		expect(timer.progress).toBe(0);
		expect(mockTicker.isRunning).toBe(false);
	});

	it('should reset timer completely back to initial focus state on resetToInitial()', () => {
		const timer = createTimerState(
			{ focusDurationSeconds: 10, shortBreakDurationSeconds: 5 },
			mockTicker
		);

		timer.start();
		timer.skip();
		expect(timer.mode).toBe('shortBreak');

		timer.start();
		mockTicker.simulateTick(2000);
		expect(timer.isRunning).toBe(true);

		timer.resetToInitial();
		expect(timer.state).toBe('idle');
		expect(timer.mode).toBe('focus');
		expect(timer.currentRound).toBe(1);
		expect(timer.remainingMs).toBe(10000);
		expect(timer.isRunning).toBe(false);
		expect(mockTicker.isRunning).toBe(false);
	});

	it('should emit exactly one block-abandoned event when reset() discards a running block', () => {
		const timer = createTimerState({ focusDurationSeconds: 10 }, mockTicker);
		const events: DomainEvent[] = [];
		timer.onEvent((event) => isBlockEndedEvent(event) && events.push(event));

		timer.start();
		mockTicker.simulateTick(4000);
		timer.reset();

		expect(events).toHaveLength(1);
		expect(events[0]).toMatchObject({
			type: 'block-abandoned',
			mode: 'focus',
			round: 1,
			durationMs: 10000,
			elapsedMs: 4000
		});
	});

	it('should emit exactly one block-abandoned event when resetToInitial() discards a running block', () => {
		const timer = createTimerState({ focusDurationSeconds: 10 }, mockTicker);
		const events: DomainEvent[] = [];
		timer.onEvent((event) => isBlockEndedEvent(event) && events.push(event));

		timer.start();
		mockTicker.simulateTick(4000);
		timer.resetToInitial();

		expect(events.filter((e) => e.type === 'block-abandoned')).toHaveLength(1);
		expect(events).toHaveLength(1);
	});

	it('should emit no block-abandoned event when resetToInitial() runs on an idle timer', () => {
		const timer = createTimerState({ focusDurationSeconds: 10 }, mockTicker);
		const events: DomainEvent[] = [];
		timer.onEvent((event) => isBlockEndedEvent(event) && events.push(event));

		timer.resetToInitial();

		expect(events).toHaveLength(0);
	});

	it('should advance to next mode on skip()', () => {
		const timer = createTimerState(
			{
				focusDurationSeconds: 10,
				shortBreakDurationSeconds: 5,
				roundsBeforeLongBreak: 4
			},
			mockTicker
		);

		timer.start();
		mockTicker.simulateTick(2000);

		timer.skip();
		expect(timer.state).toBe('idle');
		expect(timer.mode).toBe('shortBreak');
		expect(timer.remainingMs).toBe(5000);
		expect(timer.formattedTime).toBe('00:05');
		expect(mockTicker.isRunning).toBe(false);
	});

	it('should transition to completed and stop ticker when time reaches 0', () => {
		const timer = createTimerState(
			{
				focusDurationSeconds: 4,
				shortBreakDurationSeconds: 2,
				roundsBeforeLongBreak: 2
			},
			mockTicker
		);

		timer.start();
		mockTicker.simulateTick(4000);

		expect(timer.state).toBe('completed');
		expect(timer.remainingMs).toBe(0);
		expect(timer.formattedTime).toBe('00:00');
		expect(timer.progress).toBe(1.0);
		expect(timer.totalRoundsCompleted).toBe(1);
		expect(mockTicker.isRunning).toBe(false);

		// Starting from completed advances to next mode (shortBreak) and runs
		timer.start();
		expect(timer.state).toBe('running');
		expect(timer.mode).toBe('shortBreak');
		expect(timer.remainingMs).toBe(2000);
		expect(mockTicker.isRunning).toBe(true);
	});

	it('should clean up ticker resources on destroy()', () => {
		const timer = createTimerState(undefined, mockTicker);
		timer.start();
		timer.destroy();

		expect(mockTicker.destroyCallCount).toBe(1);
		expect(mockTicker.isRunning).toBe(false);
	});

	it('should instantiate successfully with default WebWorkerTimerTicker in Node/Vitest without crashing', () => {
		const timer = new TimerState();
		expect(timer.state).toBe('idle');
		expect(timer.formattedTime).toBe('25:00');
		timer.destroy();
	});

	it('should not restart ticker if start() or resume() is called while already running (JD-03)', () => {
		const timer = createTimerState({ focusDurationSeconds: 10 }, mockTicker);

		timer.start();
		expect(mockTicker.startCallCount).toBe(1);

		// Redundant start() while running
		timer.start();
		expect(mockTicker.startCallCount).toBe(1);

		// Redundant resume() while running
		timer.resume();
		expect(mockTicker.startCallCount).toBe(1);

		timer.destroy();
	});

	it('should execute FSM unsubscribe callback on destroy() (JD-04)', () => {
		const unsubscribeMock = vi.fn();
		const originalSubscribe = TimerFSM.prototype.subscribe;
		const subscribeSpy = vi.spyOn(TimerFSM.prototype, 'subscribe').mockImplementation(function (
			this: TimerFSM,
			subscriber
		) {
			const realUnsub = originalSubscribe.call(this, subscriber);
			return () => {
				realUnsub();
				unsubscribeMock();
			};
		});

		const timer = createTimerState(undefined, mockTicker);
		expect(unsubscribeMock).not.toHaveBeenCalled();

		timer.destroy();
		expect(unsubscribeMock).toHaveBeenCalledTimes(1);

		subscribeSpy.mockRestore();
	});

	it('should export a valid global timerState instance', () => {
		expect(timerState).toBeInstanceOf(TimerState);
		expect(timerState.state).toBe('idle');
	});

	it('should expose current config via config getter', () => {
		const timer = createTimerState(
			{
				focusDurationSeconds: 1200,
				shortBreakDurationSeconds: 240,
				longBreakDurationSeconds: 600,
				roundsBeforeLongBreak: 3
			},
			mockTicker
		);

		expect(timer.config).toEqual({
			focusDurationSeconds: 1200,
			shortBreakDurationSeconds: 240,
			longBreakDurationSeconds: 600,
			roundsBeforeLongBreak: 3
		});
		timer.destroy();
	});

	it('should update config and reactive snapshot when updateConfig is called in idle state', () => {
		const timer = createTimerState(undefined, mockTicker);
		expect(timer.remainingMs).toBe(1500000);
		expect(timer.formattedTime).toBe('25:00');

		timer.updateConfig({ focusDurationSeconds: 1800 });

		expect(timer.config.focusDurationSeconds).toBe(1800);
		expect(timer.durationMs).toBe(1800000);
		expect(timer.remainingMs).toBe(1800000);
		expect(timer.formattedTime).toBe('30:00');
		timer.destroy();
	});

	it('should update config but preserve active durationMs and remainingMs when updateConfig is called while running', () => {
		const timer = createTimerState({ focusDurationSeconds: 10 }, mockTicker);
		timer.start();
		mockTicker.simulateTick(3000); // 7000ms remaining
		expect(timer.remainingMs).toBe(7000);

		timer.updateConfig({ focusDurationSeconds: 20 });

		expect(timer.config.focusDurationSeconds).toBe(20);
		// Active block duration is preserved while running
		expect(timer.durationMs).toBe(10000);
		expect(timer.remainingMs).toBe(7000);
		expect(timer.formattedTime).toBe('00:07');
		timer.destroy();
	});

	it('should reactively update config property when FSM subscriber notification fires (JD-5)', () => {
		const timer = createTimerState(undefined, mockTicker);
		expect(timer.config.focusDurationSeconds).toBe(1500);

		timer.updateConfig({ focusDurationSeconds: 1200 });
		expect(timer.config.focusDurationSeconds).toBe(1200);

		timer.destroy();
	});

	it('should propagate validation errors on invalid updateConfig calls', () => {
		const timer = createTimerState(undefined, mockTicker);
		expect(() => timer.updateConfig({ focusDurationSeconds: 0 })).toThrow();
		expect(timer.config.focusDurationSeconds).toBe(1500);
		timer.destroy();
	});

	describe('IAudioNotifier & soundEnabled wiring', () => {
		let mockAudioNotifier: FakeAudioNotifier;

		beforeEach(() => {
			mockAudioNotifier = new FakeAudioNotifier();
		});

		describe('session end probe (T2, S5)', () => {
			it('plays the session chime instead of the block chime when the probe says the block ends the session', () => {
				const timer = createTimerState(undefined, mockTicker, mockAudioNotifier);
				timer.setSessionEndProbe(() => true);
				timer.start();

				mockTicker.simulateTick(1500000);

				expect(timer.state).toBe('completed');
				expect(mockAudioNotifier.notifySessionCompletedCalls).toBe(1);
				expect(mockAudioNotifier.notifyBlockCompletedCalls).toEqual([]);

				timer.destroy();
			});

			it('hands the completed block to the probe as a block-completed event', () => {
				const timer = createTimerState(undefined, mockTicker, mockAudioNotifier);
				const probed: string[] = [];
				timer.setSessionEndProbe((event) => {
					probed.push(`${event.type}:${event.mode}`);
					return false;
				});
				timer.start();

				mockTicker.simulateTick(1500000);

				expect(probed).toEqual(['block-completed:focus']);

				timer.destroy();
			});

			it('plays the block chime when the probe says the block does not end the session', () => {
				const timer = createTimerState(undefined, mockTicker, mockAudioNotifier);
				timer.setSessionEndProbe(() => false);
				timer.start();

				mockTicker.simulateTick(1500000);

				expect(mockAudioNotifier.notifyBlockCompletedCalls).toEqual(['focus']);
				expect(mockAudioNotifier.notifySessionCompletedCalls).toBe(0);

				timer.destroy();
			});

			it('keeps the block chime when no session is bound (existing behavior)', () => {
				const timer = createTimerState(undefined, mockTicker, mockAudioNotifier);
				timer.start();

				mockTicker.simulateTick(1500000);

				expect(mockAudioNotifier.notifyBlockCompletedCalls).toEqual(['focus']);
				expect(mockAudioNotifier.notifySessionCompletedCalls).toBe(0);

				timer.destroy();
			});

			it('goes back to the block chime once the probe is cleared', () => {
				const timer = createTimerState(undefined, mockTicker, mockAudioNotifier);
				timer.setSessionEndProbe(() => true);
				timer.setSessionEndProbe(null);
				timer.start();

				mockTicker.simulateTick(1500000);

				expect(mockAudioNotifier.notifyBlockCompletedCalls).toEqual(['focus']);
				expect(mockAudioNotifier.notifySessionCompletedCalls).toBe(0);

				timer.destroy();
			});

			it('plays nothing when sound is off, even if the probe says the block ends the session', () => {
				const timer = createTimerState(undefined, mockTicker, mockAudioNotifier);
				timer.setSoundEnabled(false);
				timer.setSessionEndProbe(() => true);
				timer.start();

				mockTicker.simulateTick(1500000);

				expect(timer.state).toBe('completed');
				expect(mockAudioNotifier.notifySessionCompletedCalls).toBe(0);
				expect(mockAudioNotifier.notifyBlockCompletedCalls).toEqual([]);

				timer.destroy();
			});

			it('is never asked about a skipped block', () => {
				const timer = createTimerState(undefined, mockTicker, mockAudioNotifier);
				const probe = vi.fn(() => true);
				timer.setSessionEndProbe(probe);
				timer.start();

				timer.skip();

				expect(probe).not.toHaveBeenCalled();
				expect(mockAudioNotifier.notifySessionCompletedCalls).toBe(0);

				timer.destroy();
			});
		});

		it('should default soundEnabled to true', () => {
			const timer = createTimerState(undefined, mockTicker, mockAudioNotifier);
			expect(timer.soundEnabled).toBe(true);
			timer.destroy();
		});

		it('should update soundEnabled reactively via setSoundEnabled and toggleSound', () => {
			const timer = createTimerState(undefined, mockTicker, mockAudioNotifier);
			expect(timer.soundEnabled).toBe(true);

			timer.setSoundEnabled(false);
			expect(timer.soundEnabled).toBe(false);

			timer.toggleSound();
			expect(timer.soundEnabled).toBe(true);

			timer.toggleSound();
			expect(timer.soundEnabled).toBe(false);

			timer.destroy();
		});

		it('should default revitalizationEnabled to true', () => {
			const timer = createTimerState(undefined, mockTicker, mockAudioNotifier);
			expect(timer.revitalizationEnabled).toBe(true);
			timer.destroy();
		});

		it('should update revitalizationEnabled reactively via setRevitalizationEnabled and toggleRevitalization', () => {
			const timer = createTimerState(undefined, mockTicker, mockAudioNotifier);
			expect(timer.revitalizationEnabled).toBe(true);

			timer.setRevitalizationEnabled(false);
			expect(timer.revitalizationEnabled).toBe(false);

			timer.toggleRevitalization();
			expect(timer.revitalizationEnabled).toBe(true);

			timer.toggleRevitalization();
			expect(timer.revitalizationEnabled).toBe(false);

			timer.destroy();
		});

		it('should call mockAudioNotifier.notifyBlockCompleted with "focus" when focus block completes', () => {
			const timer = createTimerState(undefined, mockTicker, mockAudioNotifier);
			timer.start();

			expect(mockAudioNotifier.notifyBlockCompletedCalls).toHaveLength(0);

			mockTicker.simulateTick(1500000);

			expect(timer.state).toBe('completed');
			expect(mockAudioNotifier.notifyBlockCompletedCalls).toEqual(['focus']);

			timer.destroy();
		});

		it('should NOT call mockAudioNotifier.notifyBlockCompleted when soundEnabled is false', () => {
			const timer = createTimerState(undefined, mockTicker, mockAudioNotifier);
			timer.setSoundEnabled(false);
			timer.start();

			mockTicker.simulateTick(1500000);

			expect(timer.state).toBe('completed');
			expect(mockAudioNotifier.notifyBlockCompletedCalls).toHaveLength(0);

			timer.destroy();
		});

		it('should call mockAudioNotifier.unlock() when start() is called', () => {
			const timer = createTimerState(undefined, mockTicker, mockAudioNotifier);
			expect(mockAudioNotifier.unlockCallCount).toBe(0);

			timer.start();

			expect(mockAudioNotifier.unlockCallCount).toBe(1);

			timer.destroy();
		});

		it('should call mockAudioNotifier.unlock() when resume() is called', () => {
			const timer = createTimerState(undefined, mockTicker, mockAudioNotifier);
			timer.start();
			expect(mockAudioNotifier.unlockCallCount).toBe(1);

			timer.pause();
			timer.resume();

			expect(mockAudioNotifier.unlockCallCount).toBe(2);

			timer.destroy();
		});

		it('should call mockAudioNotifier.notifyBlockCompleted with break mode when break block completes', () => {
			const timer = createTimerState(
				{ focusDurationSeconds: 1, shortBreakDurationSeconds: 2 },
				mockTicker,
				mockAudioNotifier
			);
			timer.start();
			mockTicker.simulateTick(1000); // completes focus
			expect(mockAudioNotifier.notifyBlockCompletedCalls).toEqual(['focus']);

			timer.start(); // starts shortBreak
			mockTicker.simulateTick(2000); // completes shortBreak
			expect(mockAudioNotifier.notifyBlockCompletedCalls).toEqual(['focus', 'shortBreak']);

			timer.destroy();
		});

		it('should unsubscribe from FSM domain events on destroy()', () => {
			const unsubscribeEventsMock = vi.fn();
			const originalOnEvent = TimerFSM.prototype.onEvent;
			const onEventSpy = vi.spyOn(TimerFSM.prototype, 'onEvent').mockImplementation(function (
				this: TimerFSM,
				subscriber
			) {
				const realUnsub = originalOnEvent.call(this, subscriber);
				return () => {
					realUnsub();
					unsubscribeEventsMock();
				};
			});

			const timer = createTimerState(undefined, mockTicker, mockAudioNotifier);
			expect(unsubscribeEventsMock).not.toHaveBeenCalled();

			timer.destroy();
			expect(unsubscribeEventsMock).toHaveBeenCalledTimes(1);

			onEventSpy.mockRestore();
		});
	});

	describe('ISettingsStorage persistence', () => {
		let mockStorage: FakeSettingsStorage;

		beforeEach(() => {
			mockStorage = new FakeSettingsStorage({
				timer: {
					focusDurationSeconds: 1200,
					shortBreakDurationSeconds: 240,
					longBreakDurationSeconds: 600,
					roundsBeforeLongBreak: 3
				},
				soundEnabled: false,
				revitalizationEnabled: false
			});
		});

		it('should load custom timer intervals and soundEnabled: false on initialization with storage', () => {
			const loadSpy = vi.spyOn(mockStorage, 'loadSettings');
			const timer = createTimerState(undefined, mockTicker, undefined, mockStorage);

			expect(loadSpy).toHaveBeenCalledTimes(1);
			expect(timer.config).toEqual({
				focusDurationSeconds: 1200,
				shortBreakDurationSeconds: 240,
				longBreakDurationSeconds: 600,
				roundsBeforeLongBreak: 3
			});
			expect(timer.remainingMs).toBe(1200000);
			expect(timer.durationMs).toBe(1200000);
			expect(timer.formattedTime).toBe('20:00');
			expect(timer.soundEnabled).toBe(false);
			expect(timer.revitalizationEnabled).toBe(false);

			timer.destroy();
		});

		it('should allow explicit config parameter to merge over storage values', () => {
			const timer = createTimerState(
				{ focusDurationSeconds: 1800 },
				mockTicker,
				undefined,
				mockStorage
			);

			expect(timer.config).toEqual({
				focusDurationSeconds: 1800,
				shortBreakDurationSeconds: 240,
				longBreakDurationSeconds: 600,
				roundsBeforeLongBreak: 3
			});
			expect(timer.remainingMs).toBe(1800000);
			expect(timer.soundEnabled).toBe(false);
			expect(timer.revitalizationEnabled).toBe(false);

			timer.destroy();
		});

		it('should call storage.saveSettings with updated timer when updateConfig is called', () => {
			const timer = createTimerState(undefined, mockTicker, undefined, mockStorage);

			timer.updateConfig({ focusDurationSeconds: 1500 });

			expect(mockStorage.saveSettingsCalls).toEqual([
				{
					timer: {
						focusDurationSeconds: 1500,
						shortBreakDurationSeconds: 240,
						longBreakDurationSeconds: 600,
						roundsBeforeLongBreak: 3
					}
				}
			]);

			timer.destroy();
		});

		it('should call storage.saveSettings with updated soundEnabled when setSoundEnabled is called', () => {
			const timer = createTimerState(undefined, mockTicker, undefined, mockStorage);
			expect(timer.soundEnabled).toBe(false);

			timer.setSoundEnabled(true);
			expect(timer.soundEnabled).toBe(true);
			expect(mockStorage.saveSettingsCalls).toEqual([{ soundEnabled: true }]);

			timer.setSoundEnabled(false);
			expect(timer.soundEnabled).toBe(false);
			expect(mockStorage.saveSettingsCalls).toEqual([
				{ soundEnabled: true },
				{ soundEnabled: false }
			]);

			timer.destroy();
		});

		it('should call storage.saveSettings with toggled soundEnabled when toggleSound is called', () => {
			const timer = createTimerState(undefined, mockTicker, undefined, mockStorage);
			expect(timer.soundEnabled).toBe(false);

			timer.toggleSound();
			expect(timer.soundEnabled).toBe(true);
			expect(mockStorage.saveSettingsCalls).toEqual([{ soundEnabled: true }]);

			timer.toggleSound();
			expect(timer.soundEnabled).toBe(false);
			expect(mockStorage.saveSettingsCalls).toEqual([
				{ soundEnabled: true },
				{ soundEnabled: false }
			]);

			timer.destroy();
		});

		it('should call storage.saveSettings with updated revitalizationEnabled when setRevitalizationEnabled is called', () => {
			const timer = createTimerState(undefined, mockTicker, undefined, mockStorage);
			expect(timer.revitalizationEnabled).toBe(false);

			timer.setRevitalizationEnabled(true);
			expect(timer.revitalizationEnabled).toBe(true);
			expect(mockStorage.saveSettingsCalls).toEqual([{ revitalizationEnabled: true }]);

			timer.setRevitalizationEnabled(false);
			expect(timer.revitalizationEnabled).toBe(false);
			expect(mockStorage.saveSettingsCalls).toEqual([
				{ revitalizationEnabled: true },
				{ revitalizationEnabled: false }
			]);

			timer.destroy();
		});

		it('should call storage.saveSettings with toggled revitalizationEnabled when toggleRevitalization is called', () => {
			const timer = createTimerState(undefined, mockTicker, undefined, mockStorage);
			expect(timer.revitalizationEnabled).toBe(false);

			timer.toggleRevitalization();
			expect(timer.revitalizationEnabled).toBe(true);
			expect(mockStorage.saveSettingsCalls).toEqual([{ revitalizationEnabled: true }]);

			timer.toggleRevitalization();
			expect(timer.revitalizationEnabled).toBe(false);
			expect(mockStorage.saveSettingsCalls).toEqual([
				{ revitalizationEnabled: true },
				{ revitalizationEnabled: false }
			]);

			timer.destroy();
		});

		it('should reset all settings back to defaults when resetSettings is called', () => {
			const timer = createTimerState(undefined, mockTicker, undefined, mockStorage);
			expect(timer.soundEnabled).toBe(false);
			expect(timer.revitalizationEnabled).toBe(false);

			timer.resetSettings();

			expect(timer.soundEnabled).toBe(true);
			expect(timer.revitalizationEnabled).toBe(true);
			expect(timer.config).toEqual(DEFAULT_TIMER_CONFIG);
			expect(mockStorage.saveSettingsCalls).toEqual([
				{
					timer: DEFAULT_TIMER_CONFIG,
					soundEnabled: true,
					revitalizationEnabled: true,
					blockEndTimeEnabled: false
				}
			]);

			timer.destroy();
		});

		it('should safely operate without throwing when storage is undefined', () => {
			const timer = createTimerState(undefined, mockTicker);
			expect(() => timer.updateConfig({ focusDurationSeconds: 1800 })).not.toThrow();
			expect(() => timer.setSoundEnabled(false)).not.toThrow();
			expect(() => timer.toggleSound()).not.toThrow();
			expect(() => timer.setRevitalizationEnabled(false)).not.toThrow();
			expect(() => timer.toggleRevitalization()).not.toThrow();
			expect(() => timer.setBlockEndTimeEnabled(false)).not.toThrow();
			expect(() => timer.toggleBlockEndTime()).not.toThrow();
			expect(() => timer.resetSettings()).not.toThrow();
			timer.destroy();
		});
	});

	describe('onConfigChange configuration subscription', () => {
		it('registers a callback that receives updated TimerConfig when updateConfig is called', () => {
			const timer = createTimerState(undefined, mockTicker);
			const subscriber = vi.fn();

			timer.onConfigChange(subscriber);
			timer.updateConfig({ focusDurationSeconds: 1800 });

			expect(subscriber).toHaveBeenCalledTimes(1);
			expect(subscriber).toHaveBeenCalledWith(
				expect.objectContaining({
					focusDurationSeconds: 1800,
					shortBreakDurationSeconds: DEFAULT_TIMER_CONFIG.shortBreakDurationSeconds,
					longBreakDurationSeconds: DEFAULT_TIMER_CONFIG.longBreakDurationSeconds,
					roundsBeforeLongBreak: DEFAULT_TIMER_CONFIG.roundsBeforeLongBreak
				})
			);

			timer.destroy();
		});

		it('removes the callback when calling the returned unsubscribe function so it no longer receives updates', () => {
			const timer = createTimerState(undefined, mockTicker);
			const subscriber = vi.fn();

			const unsubscribe = timer.onConfigChange(subscriber);
			timer.updateConfig({ focusDurationSeconds: 1800 });
			expect(subscriber).toHaveBeenCalledTimes(1);

			unsubscribe();
			timer.updateConfig({ focusDurationSeconds: 1200 });
			expect(subscriber).toHaveBeenCalledTimes(1);

			timer.destroy();
		});

		it('notifies registered subscribers with the default configuration when resetSettings is called', () => {
			const timer = createTimerState({ focusDurationSeconds: 1800 }, mockTicker);
			const subscriber = vi.fn();

			timer.onConfigChange(subscriber);
			timer.resetSettings();

			expect(subscriber).toHaveBeenCalledTimes(1);
			expect(subscriber).toHaveBeenCalledWith(DEFAULT_TIMER_CONFIG);

			timer.destroy();
		});

		it('clears subscribers when destroy is called', () => {
			const timer = createTimerState(undefined, mockTicker);
			const subscriber = vi.fn();

			timer.onConfigChange(subscriber);
			timer.destroy();

			timer.updateConfig({ focusDurationSeconds: 1800 });
			expect(subscriber).not.toHaveBeenCalled();
		});
	});

	describe('subscribe snapshot subscription', () => {
		it('notifies subscribers with the new snapshot on every transition', () => {
			const timer = createTimerState(undefined, mockTicker);
			const subscriber = vi.fn();

			timer.subscribe(subscriber);
			timer.start();
			timer.pause();
			timer.reset();

			expect(subscriber).toHaveBeenCalledTimes(3);
			expect(subscriber.mock.calls[0][0].state).toBe('running');
			expect(subscriber.mock.calls[1][0].state).toBe('paused');
			expect(subscriber.mock.calls[2][0].state).toBe('idle');

			timer.destroy();
		});

		it('does not emit the current snapshot on subscription', () => {
			const timer = createTimerState(undefined, mockTicker);
			const subscriber = vi.fn();

			timer.subscribe(subscriber);

			expect(subscriber).not.toHaveBeenCalled();

			timer.destroy();
		});

		it('stops notifying after the returned unsubscribe runs', () => {
			const timer = createTimerState(undefined, mockTicker);
			const subscriber = vi.fn();

			const unsubscribe = timer.subscribe(subscriber);
			timer.start();
			unsubscribe();
			timer.pause();

			expect(subscriber).toHaveBeenCalledTimes(1);

			timer.destroy();
		});
	});
});

describe('TimerState persistence', () => {
	const NOW = 1_700_000_000_000;
	let ticker: FakeTicker;
	let repository: FakeTimerStateRepository;
	let storage: FakeSettingsStorage;

	beforeEach(() => {
		ticker = new FakeTicker();
		repository = new FakeTimerStateRepository();
		storage = new FakeSettingsStorage();
	});

	function createState() {
		return new TimerState(
			undefined,
			ticker,
			new FakeAudioNotifier(),
			storage,
			repository,
			() => NOW
		);
	}

	it('persists a running block with an absolute endsAt', () => {
		const state = createState();
		state.start();

		const snapshot = repository.peek();
		expect(snapshot).toMatchObject({ state: 'running', endsAt: NOW + 1_500_000 });
		expect(snapshot?.remainingMs).toBeUndefined();
	});

	it('never persists on ticks', () => {
		const state = createState();
		state.start();
		const writesAfterStart = repository.saveCallCount;

		ticker.step(20, 250);

		expect(repository.saveCallCount).toBe(writesAfterStart);
	});

	it('persists a paused block with its frozen remaining time', () => {
		const state = createState();
		state.start();
		ticker.tick(60_000);
		state.pause();

		const snapshot = repository.peek();
		expect(snapshot?.state).toBe('paused');
		expect(snapshot?.remainingMs).toBe(1_440_000);
		expect(snapshot?.endsAt).toBeUndefined();
	});

	it('persists a free-running completion', () => {
		const state = createState();
		state.start();
		ticker.tick(1_500_000);

		expect(repository.peek()).toMatchObject({
			state: 'completed',
			remainingMs: 0,
			planId: null,
			blockIndex: null
		});
	});

	it('defers a bound completion to the session owner', () => {
		const state = createState();
		state.setPlanBinding({ planId: 'plan-1', activeBlockIndex: 0, completedBlockIndex: null });
		state.start();
		const writesBeforeCompletion = repository.saveCallCount;

		ticker.tick(1_500_000);

		expect(repository.saveCallCount).toBe(writesBeforeCompletion);
	});

	it('persists the plan binding on transitions', () => {
		const state = createState();
		state.setPlanBinding({ planId: 'plan-1', activeBlockIndex: 2, completedBlockIndex: null });
		state.start();

		expect(repository.peek()).toMatchObject({ planId: 'plan-1', blockIndex: 2 });
	});

	it('maps a completed bound block to the block that finished', () => {
		const state = createState();
		state.setPlanBinding({ planId: 'plan-1', activeBlockIndex: 2, completedBlockIndex: 1 });
		state.start();
		ticker.tick(1_500_000);
		state.persistNow();

		expect(repository.peek()).toMatchObject({
			state: 'completed',
			planId: 'plan-1',
			blockIndex: 1
		});
	});

	it('clears the persisted snapshot on demand', async () => {
		const state = createState();
		state.start();

		await state.clearPersistedState();

		expect(repository.peek()).toBeNull();
	});

	it('applies a running restore decision and resumes the ticker', () => {
		const state = createState();

		state.applyRestoreDecision(
			{
				kind: 'adopt',
				planId: 'plan-1',
				blockIndex: 2,
				state: 'running',
				mode: 'focus',
				durationMs: 1_500_000,
				remainingMs: 600_000,
				currentRound: 3,
				totalRoundsCompleted: 2
			},
			{ focusDurationSeconds: 1500 }
		);

		expect(state.state).toBe('running');
		expect(state.remainingMs).toBe(600_000);
		expect(state.currentRound).toBe(3);
		expect(ticker.isRunning).toBe(true);
	});

	it('anchors an idle block to the active plan block', () => {
		const state = createState();

		state.applyRestoreDecision(
			{
				kind: 'anchor',
				planId: 'plan-1',
				blockIndex: 4,
				mode: 'longBreak',
				durationMs: 900_000,
				currentRound: 4,
				totalRoundsCompleted: 3,
				reason: 'expired'
			},
			{ longBreakDurationSeconds: 900 }
		);

		expect(state.state).toBe('idle');
		expect(state.mode).toBe('longBreak');
		expect(state.remainingMs).toBe(900_000);
		expect(state.currentRound).toBe(4);
	});

	it('falls back to a fresh idle focus block', () => {
		const state = createState();

		state.applyRestoreDecision({ kind: 'fresh' });

		expect(state.state).toBe('idle');
		expect(state.mode).toBe('focus');
		expect(state.remainingMs).toBe(1_500_000);
	});

	it('does not write user settings when adopting the session config', () => {
		const state = createState();
		const writesBefore = storage.saveSettingsCalls.length;

		state.applyRestoreDecision(
			{
				kind: 'anchor',
				planId: 'plan-1',
				blockIndex: 0,
				mode: 'focus',
				durationMs: 600_000,
				currentRound: 1,
				totalRoundsCompleted: 0,
				reason: 'missing-snapshot'
			},
			{ focusDurationSeconds: 600 }
		);

		expect(storage.saveSettingsCalls.length).toBe(writesBefore);
		expect(state.config.focusDurationSeconds).toBe(600);
	});

	it('persists without a repository configured', () => {
		const state = new TimerState(undefined, ticker, new FakeAudioNotifier(), storage);

		expect(() => state.persistNow()).not.toThrow();
	});
});

describe('TimerState waitingSince', () => {
	const NOW = 1_700_000_000_000;
	let ticker: FakeTicker;
	let clock: number;

	beforeEach(() => {
		ticker = new FakeTicker();
		clock = NOW;
	});

	function createState(config?: Parameters<typeof createTimerState>[0]) {
		return createTimerState(
			config,
			ticker,
			new FakeAudioNotifier(),
			undefined,
			undefined,
			() => clock
		);
	}

	it('has no waiting anchor while the block is running or idle', () => {
		const state = createState({ focusDurationSeconds: 10 });

		expect(state.waitingSince).toBeNull();
		state.start();
		expect(state.waitingSince).toBeNull();
	});

	it('anchors the pause instant when the block is paused, and drops it on resume', () => {
		const state = createState({ focusDurationSeconds: 10 });

		state.start();
		ticker.simulateTick(2000);
		clock = NOW + 45_000;
		state.pause();

		expect(state.state).toBe('paused');
		expect(state.waitingSince).toBe(clock);

		clock = NOW + 120_000;
		state.resume();

		expect(state.state).toBe('running');
		expect(state.waitingSince).toBeNull();
	});

	it('anchors the completion instant when the block finishes', () => {
		const state = createState({ focusDurationSeconds: 4 });

		state.start();
		clock = NOW + 4000;
		ticker.simulateTick(4000);

		expect(state.state).toBe('completed');
		expect(state.waitingSince).toBe(clock);
	});

	it('drops the anchor on start, skip and reset', () => {
		const state = createState({ focusDurationSeconds: 4 });

		state.start();
		ticker.simulateTick(4000);
		expect(state.waitingSince).not.toBeNull();
		state.start();
		expect(state.waitingSince).toBeNull();

		state.pause();
		expect(state.waitingSince).toBe(clock);
		state.skip();
		expect(state.waitingSince).toBeNull();

		state.start();
		state.pause();
		expect(state.waitingSince).toBe(clock);
		state.reset();
		expect(state.waitingSince).toBeNull();
	});

	it('anchors a restored pause at the persisted write instant, not at the reload instant', () => {
		const state = createState();

		clock = NOW + 600_000;
		state.applyRestoreDecision({
			kind: 'adopt',
			planId: null,
			blockIndex: null,
			state: 'paused',
			mode: 'focus',
			durationMs: 1_500_000,
			remainingMs: 900_000,
			currentRound: 1,
			totalRoundsCompleted: 0,
			waitingSince: NOW - 300_000
		});

		expect(state.state).toBe('paused');
		expect(state.waitingSince).toBe(NOW - 300_000);
	});
});

describe('TimerState blockEndsAt', () => {
	const NOW = 1_700_000_000_000;
	const MINUTE = 60_000;
	let ticker: FakeTicker;
	let clock: number;

	beforeEach(() => {
		ticker = new FakeTicker();
		clock = NOW;
	});

	function createState(config?: Parameters<typeof createTimerState>[0]) {
		return createTimerState(
			config,
			ticker,
			new FakeAudioNotifier(),
			undefined,
			undefined,
			() => clock
		);
	}

	/**
	 * Moves wall clock and timer forward together, the way a real running block behaves: the
	 * ticker reports the same elapsed time the clock advanced.
	 */
	function advance(ms: number) {
		clock += ms;
		ticker.simulateTick(ms);
	}

	it('projects the end from the current instant while idle', () => {
		const state = createState({ focusDurationSeconds: 1500 });

		expect(state.state).toBe('idle');
		expect(state.blockEndsAt).toBe(NOW + 1_500_000);

		clock = NOW + 5 * MINUTE;
		expect(state.blockEndsAt).toBe(clock + 1_500_000);
	});

	it('keeps the end fixed while the block runs without pauses', () => {
		const state = createState({ focusDurationSeconds: 1500 });

		state.start();
		expect(state.blockEndsAt).toBe(NOW + 1_500_000);

		advance(5 * MINUTE);
		expect(state.blockEndsAt).toBe(NOW + 1_500_000);
	});

	it('pushes the end forward by every minute that passes while paused', () => {
		const state = createState({ focusDurationSeconds: 1500 });

		state.start();
		advance(MINUTE);
		state.pause();
		expect(state.state).toBe('paused');
		expect(state.blockEndsAt).toBe(NOW + 1_500_000);

		clock += 10 * MINUTE;
		// The block had spent one of its 25 minutes: 24 left, paused for ten minutes.
		expect(state.blockEndsAt).toBe(NOW + 11 * MINUTE + 1_440_000);
	});

	it('freezes the pushed-back end once the block resumes', () => {
		const state = createState({ focusDurationSeconds: 1500 });

		state.start();
		advance(MINUTE);
		state.pause();
		clock += 10 * MINUTE;
		const pausedEnd = state.blockEndsAt;

		state.resume();
		expect(state.state).toBe('running');
		expect(state.blockEndsAt).toBe(pausedEnd);

		advance(3 * MINUTE);
		expect(state.blockEndsAt).toBe(pausedEnd);
	});

	it('reprojects the end when the block resets or its duration changes', () => {
		const state = createState({ focusDurationSeconds: 1500 });

		state.start();
		advance(5 * MINUTE);
		state.reset();

		expect(state.state).toBe('idle');
		expect(state.blockEndsAt).toBe(clock + 1_500_000);

		state.updateConfig({ focusDurationSeconds: 600 });
		expect(state.durationMs).toBe(600_000);
		expect(state.blockEndsAt).toBe(clock + 600_000);
	});

	it('reports an end time for breaks as well as for focus blocks', () => {
		const state = createState();

		state.skip();
		expect(state.mode).toBe('shortBreak');
		expect(state.blockEndsAt).toBe(clock + 300_000);

		state.updateConfig({ shortBreakDurationSeconds: 120 });
		expect(state.blockEndsAt).toBe(clock + 120_000);
	});

	it('has no end time left once the block completed', () => {
		const state = createState({ focusDurationSeconds: 4 });

		state.start();
		advance(4000);

		expect(state.state).toBe('completed');
		expect(state.blockEndsAt).toBeNull();
	});

	it('advances the wall-clock signal for the labels that outlive the ticker', () => {
		const state = createState({ focusDurationSeconds: 1500 });

		state.start();
		advance(MINUTE);
		state.pause();
		clock += 10 * MINUTE;

		expect(state.wallClockTick).toBe(0);
		state.tickWallClock();
		expect(state.wallClockTick).toBe(1);
		expect(state.blockEndsAt).toBe(NOW + 11 * MINUTE + 1_440_000);
	});
});

describe('TimerState blockEndTimeEnabled', () => {
	const ticker = () => new FakeTicker();

	it('hides the block end time by default when no settings are stored', () => {
		const state = createTimerState(undefined, ticker(), new FakeAudioNotifier());

		expect(state.blockEndTimeEnabled).toBe(false);

		state.destroy();
	});

	it('loads a persisted preference that opts in', () => {
		const state = createTimerState(
			undefined,
			ticker(),
			new FakeAudioNotifier(),
			new FakeSettingsStorage({ blockEndTimeEnabled: true })
		);

		expect(state.blockEndTimeEnabled).toBe(true);

		state.destroy();
	});

	it('defaults to hidden when the stored settings predate the preference', () => {
		const storage = new InMemoryStorage();
		storage.setItem(
			SETTINGS_STORAGE_KEY,
			JSON.stringify({ version: 1, timer: DEFAULT_TIMER_CONFIG, soundEnabled: true, theme: 'dark' })
		);

		const state = createTimerState(
			undefined,
			ticker(),
			new FakeAudioNotifier(),
			new LocalSettingsStorage(storage)
		);

		expect(state.blockEndTimeEnabled).toBe(false);

		state.destroy();
	});

	it('persists the preference and toggles it reactively', () => {
		const storage = new FakeSettingsStorage();
		const state = createTimerState(undefined, ticker(), new FakeAudioNotifier(), storage);

		state.setBlockEndTimeEnabled(true);
		expect(state.blockEndTimeEnabled).toBe(true);
		expect(storage.loadSettings().blockEndTimeEnabled).toBe(true);

		state.toggleBlockEndTime();
		expect(state.blockEndTimeEnabled).toBe(false);
		expect(storage.loadSettings().blockEndTimeEnabled).toBe(false);

		state.toggleBlockEndTime();
		expect(state.blockEndTimeEnabled).toBe(true);
		expect(storage.saveSettingsCalls).toEqual([
			{ blockEndTimeEnabled: true },
			{ blockEndTimeEnabled: false },
			{ blockEndTimeEnabled: true }
		]);

		state.destroy();
	});

	it('restores the default when the settings are reset', () => {
		const storage = new FakeSettingsStorage({ blockEndTimeEnabled: true });
		const state = createTimerState(undefined, ticker(), new FakeAudioNotifier(), storage);
		expect(state.blockEndTimeEnabled).toBe(true);

		state.resetSettings();

		expect(state.blockEndTimeEnabled).toBe(false);
		expect(storage.loadSettings().blockEndTimeEnabled).toBe(false);

		state.destroy();
	});
});
