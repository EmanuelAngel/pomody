import { describe, it, expect } from 'vitest';
import { TimerFSM } from '$lib/domain/timer/timer-fsm';
import * as m from '$lib/paraglide/messages';
import { FakeBlockNotifier } from '$tests/fakes/platform/fake-block-notifier';
import { FakeBlockToast } from '$tests/fakes/platform/fake-block-toast';
import { FakeSettingsStorage } from '$tests/fakes/repositories/fake-settings-storage';
import { createBlockNoticeState } from './block-notice.svelte';
import { createPlanningState } from './planning.svelte';
import { TimerState } from './timer.svelte';
import { FakeTicker } from '$tests/fakes/engine/fake-ticker';
import { FakeAudioNotifier } from '$tests/fakes/engine/fake-audio-notifier';
import { FakeSessionPlanRepository } from '$tests/fakes/repositories/fake-session-plan-repository';

/** Lets the promises the state fires without awaiting settle before the assertion. */
async function flush(): Promise<void> {
	await Promise.resolve();
	await Promise.resolve();
}

function createHarness(
	options: {
		enabled?: boolean;
		notifier?: FakeBlockNotifier;
		unattended?: boolean;
		alwaysOnTop?: boolean;
		roundsBeforeLongBreak?: number;
	} = {}
) {
	const settingsStorage = new FakeSettingsStorage({
		blockNotificationsEnabled: options.enabled ?? true
	});
	const notifier = options.notifier ?? new FakeBlockNotifier();
	const toast = new FakeBlockToast();
	const timer = new TimerFSM({ roundsBeforeLongBreak: options.roundsBeforeLongBreak ?? 4 });
	const state = createBlockNoticeState({
		settingsStorage,
		notifier,
		toast,
		timer,
		isWindowUnattended: () => options.unattended ?? true,
		isAlwaysOnTop: () => options.alwaysOnTop ?? false
	});

	return { state, notifier, toast, settingsStorage, timer };
}

/** Runs one block of the timer to its natural end, which is what emits `block-completed`. */
function completeBlock(timer: TimerFSM): void {
	timer.start();
	timer.tick(timer.durationMs);
}

function createSessionHarness(
	options: {
		enabled?: boolean;
		unattended?: boolean;
		alwaysOnTop?: boolean;
		blockCount?: number;
		/** Subscribes the notice to the timer before the planning state does. */
		noticeSubscribesFirst?: boolean;
	} = {}
) {
	const ticker = new FakeTicker();
	const timer = new TimerState(undefined, ticker, new FakeAudioNotifier());
	const settingsStorage = new FakeSettingsStorage({
		blockNotificationsEnabled: options.enabled ?? true
	});
	const notifier = new FakeBlockNotifier();
	const toast = new FakeBlockToast();
	const planning = options.noticeSubscribesFirst
		? createPlanningState(new FakeSessionPlanRepository())
		: createPlanningState(new FakeSessionPlanRepository(), timer);
	const state = createBlockNoticeState({
		settingsStorage,
		notifier,
		toast,
		timer,
		session: planning,
		isWindowUnattended: () => options.unattended ?? true,
		isAlwaysOnTop: () => options.alwaysOnTop ?? false
	});
	if (options.noticeSubscribesFirst) {
		planning.connectTimer(timer);
	}
	planning.setBlockCount(options.blockCount ?? 1);

	return { ticker, timer, planning, state, notifier, toast };
}

/** Runs the timer's current block to its natural end, starting it first when it is waiting. */
function finishBlock(harness: ReturnType<typeof createSessionHarness>): void {
	if (harness.timer.state !== 'running') {
		harness.timer.start();
	}
	harness.ticker.tick(harness.timer.remainingMs);
}

const SESSION_TITLE = 'Session completed';

describe('BlockNoticeState session end (T2, S4)', () => {
	it('shows only the session notice for the final block, on the OS channel and in the toast', async () => {
		const harness = createSessionHarness({ blockCount: 1 });
		await harness.planning.startSession();

		finishBlock(harness);
		await flush();

		expect(harness.notifier.notifyCalls).toEqual([
			{ title: SESSION_TITLE, body: 'You did 1 focus block · 25 min' }
		]);
		expect(harness.toast.shown).toEqual(harness.notifier.notifyCalls);
	});

	it('keeps the regular next-phase notice when no session is bound (existing behavior)', async () => {
		const { notifier, timer } = createHarness();

		completeBlock(timer);
		await flush();

		expect(notifier.notifyCalls).toEqual([
			{ title: m.block_notice_title_focus(), body: m.block_notice_body_short_break() }
		]);
	});

	it('never says "back to focus" when the plan ends', async () => {
		const harness = createSessionHarness({ blockCount: 1 });
		await harness.planning.startSession();

		finishBlock(harness);
		await flush();

		expect(harness.notifier.notifyCalls.map((notice) => notice.body)).not.toContain(
			m.block_notice_body_focus()
		);
		expect(harness.toast.shown.map((notice) => notice.title)).not.toContain(
			m.block_notice_title_focus()
		);
	});

	it('keeps the regular next-phase notice for a block that is not the last', async () => {
		const harness = createSessionHarness({ blockCount: 2 });
		await harness.planning.startSession();

		finishBlock(harness);
		await flush();

		expect(harness.notifier.notifyCalls).toEqual([
			{ title: m.block_notice_title_focus(), body: m.block_notice_body_short_break() }
		]);
	});

	it('uses the partial copy when a focus block was skipped earlier in the plan', async () => {
		const harness = createSessionHarness({ blockCount: 2 });
		await harness.planning.startSession();

		harness.timer.skip();
		finishBlock(harness); // short break
		finishBlock(harness); // focus 2, the last block
		await flush();

		expect(harness.notifier.notifyCalls.at(-1)).toEqual({
			title: SESSION_TITLE,
			body: 'You did 1 of 2 focus blocks · 25 min'
		});
	});

	it('uses the plural copy with the total focus time when every focus block is done', async () => {
		const harness = createSessionHarness({ blockCount: 4 });
		await harness.planning.startSession();

		for (let i = 0; i < 7; i++) {
			finishBlock(harness);
		}
		await flush();

		expect(harness.notifier.notifyCalls.at(-1)).toEqual({
			title: SESSION_TITLE,
			body: 'You did 4 focus blocks · 1 h 40 min'
		});
	});

	it('says nothing while the switch is off', async () => {
		const harness = createSessionHarness({ blockCount: 1, enabled: false });
		await harness.planning.startSession();

		finishBlock(harness);
		await flush();

		expect(harness.notifier.notifyCalls).toEqual([]);
		expect(harness.toast.shown).toEqual([]);
	});

	it('says nothing while the window is in front', async () => {
		const harness = createSessionHarness({ blockCount: 1, unattended: false });
		await harness.planning.startSession();

		finishBlock(harness);
		await flush();

		expect(harness.notifier.notifyCalls).toEqual([]);
		expect(harness.toast.shown).toEqual([]);
	});

	it('says nothing while an always-on-top window is showing', async () => {
		const harness = createSessionHarness({ blockCount: 1, alwaysOnTop: true });
		await harness.planning.startSession();

		finishBlock(harness);
		await flush();

		expect(harness.notifier.notifyCalls).toEqual([]);
		expect(harness.toast.shown).toEqual([]);
	});

	it('dismisses the session toast when the timer leaves completed', async () => {
		const harness = createSessionHarness({ blockCount: 1 });
		await harness.planning.startSession();
		finishBlock(harness);

		harness.timer.reset();

		expect(harness.toast.shown).toHaveLength(1);
		expect(harness.toast.dismissed).toEqual([1]);
	});

	it('stops announcing the session once disposed', async () => {
		const harness = createSessionHarness({ blockCount: 1 });
		await harness.planning.startSession();

		harness.state.dispose();
		finishBlock(harness);
		await flush();

		expect(harness.notifier.notifyCalls).toEqual([]);
		expect(harness.toast.shown).toEqual([]);
	});

	it.each([
		['the notice subscribes to the timer first', true],
		['the planning state subscribes to the timer first', false]
	])('shows the session notice once, not the block notice, when %s', async (_label, first) => {
		const harness = createSessionHarness({ blockCount: 2, noticeSubscribesFirst: first });
		await harness.planning.startSession();

		finishBlock(harness); // focus 1
		finishBlock(harness); // short break
		await flush();
		expect(harness.notifier.notifyCalls).toHaveLength(2);

		finishBlock(harness); // focus 2, the last block
		await flush();

		expect(harness.notifier.notifyCalls).toHaveLength(3);
		expect(harness.notifier.notifyCalls.at(-1)).toEqual({
			title: SESSION_TITLE,
			body: 'You did 2 focus blocks · 50 min'
		});
	});
});

describe('BlockNoticeState', () => {
	describe('seeding', () => {
		it('should start enabled when the persisted preference is on', () => {
			const { state } = createHarness({ enabled: true });

			expect(state.enabled).toBe(true);
			expect(state.permissionDenied).toBe(false);
		});

		it('should start disabled when the persisted preference is off', () => {
			const { state } = createHarness({ enabled: false });

			expect(state.enabled).toBe(false);
		});
	});

	describe('setEnabled', () => {
		it('should keep the switch on and persist it when the OS grants the permission', async () => {
			const { state, notifier, settingsStorage } = createHarness({ enabled: false });

			state.setEnabled(true);
			await flush();

			expect(notifier.requestPermissionCalls).toBe(1);
			expect(state.enabled).toBe(true);
			expect(state.permissionDenied).toBe(false);
			expect(settingsStorage.loadSettings().blockNotificationsEnabled).toBe(true);
		});

		it('should turn the switch back off and flag the denial when the OS refuses', async () => {
			const notifier = new FakeBlockNotifier({ permissionGranted: false });
			const { state, settingsStorage } = createHarness({ enabled: false, notifier });

			state.setEnabled(true);
			await flush();

			expect(state.enabled).toBe(false);
			expect(state.permissionDenied).toBe(true);
			expect(settingsStorage.loadSettings().blockNotificationsEnabled).toBe(false);
		});

		it('should not ask for a permission the platform cannot grant', async () => {
			const web = new FakeBlockNotifier({ isSupported: false });
			const { state, settingsStorage } = createHarness({ enabled: false, notifier: web });

			state.setEnabled(true);
			await flush();

			expect(web.requestPermissionCalls).toBe(0);
			expect(state.enabled).toBe(true);
			expect(state.permissionDenied).toBe(false);
			expect(settingsStorage.loadSettings().blockNotificationsEnabled).toBe(true);
		});

		it('should clear the denial flag once the OS grants the permission on a later attempt', async () => {
			const notifier = new FakeBlockNotifier({ permissionGranted: false });
			const { state } = createHarness({ enabled: false, notifier });

			state.setEnabled(true);
			await flush();

			notifier.permissionGranted = true;
			state.setEnabled(true);
			await flush();

			expect(state.enabled).toBe(true);
			expect(state.permissionDenied).toBe(false);
		});

		it('should persist the switch off and clear the denial flag when the user disables it', async () => {
			const notifier = new FakeBlockNotifier({ permissionGranted: false });
			const { state, settingsStorage } = createHarness({ enabled: false, notifier });
			state.setEnabled(true);
			await flush();

			state.setEnabled(false);

			expect(state.enabled).toBe(false);
			expect(state.permissionDenied).toBe(false);
			expect(settingsStorage.loadSettings().blockNotificationsEnabled).toBe(false);
		});
	});

	describe('in-app toast', () => {
		it('should show the same notice in the toast as on the OS channel', async () => {
			const { notifier, toast, timer } = createHarness();

			completeBlock(timer);
			await flush();

			expect(toast.shown).toEqual(notifier.notifyCalls);
		});

		it('should dismiss the toast when the next block starts', async () => {
			const { toast, timer } = createHarness();
			completeBlock(timer);

			timer.start();

			expect(toast.dismissed).toEqual([1]);
		});

		it('should dismiss the toast when the timer resets', async () => {
			const { toast, timer } = createHarness();
			completeBlock(timer);

			timer.reset();

			expect(toast.dismissed).toEqual([1]);
		});

		it('should dismiss the toast when the completed block is skipped', async () => {
			const { toast, timer } = createHarness();
			completeBlock(timer);

			timer.skip();

			expect(toast.dismissed).toEqual([1]);
		});

		it('should not stack notices: a new one replaces the previous toast', async () => {
			const { toast, timer } = createHarness();
			completeBlock(timer);
			timer.start();

			completeBlock(timer);

			expect(toast.shown).toHaveLength(2);
			expect(toast.dismissed).toEqual([1]);
		});

		it('should say nothing while the window is in front', async () => {
			const { toast, timer } = createHarness({ unattended: false });

			completeBlock(timer);

			expect(toast.shown).toEqual([]);
		});

		it('should say nothing while an always-on-top window shows the phase change', async () => {
			const { toast, timer } = createHarness({ alwaysOnTop: true });

			completeBlock(timer);

			expect(toast.shown).toEqual([]);
		});

		it('should say nothing while the switch is off', async () => {
			const { toast, timer } = createHarness({ enabled: false });

			completeBlock(timer);

			expect(toast.shown).toEqual([]);
		});

		it('should survive a failing toast without touching the timer', async () => {
			const { toast, timer } = createHarness();
			toast.show = () => {
				throw new Error('toast host exploded');
			};

			expect(() => completeBlock(timer)).not.toThrow();
			expect(timer.state).toBe('completed');
		});
	});

	describe('block completion', () => {
		it('should notify the finished focus block and the short break that follows', async () => {
			const { notifier, timer } = createHarness();

			completeBlock(timer);
			await flush();

			expect(notifier.notifyCalls).toEqual([
				{ title: m.block_notice_title_focus(), body: m.block_notice_body_short_break() }
			]);
		});

		it('should notify the long break when the finished focus round closes the cycle', async () => {
			const { notifier, timer } = createHarness({ roundsBeforeLongBreak: 1 });

			completeBlock(timer);
			await flush();

			expect(notifier.notifyCalls).toEqual([
				{ title: m.block_notice_title_focus(), body: m.block_notice_body_long_break() }
			]);
		});

		it('should notify the way back to focus when a short break completes', async () => {
			const { notifier, timer } = createHarness();
			completeBlock(timer);

			completeBlock(timer);
			await flush();

			expect(notifier.notifyCalls[1]).toEqual({
				title: m.block_notice_title_short_break(),
				body: m.block_notice_body_focus()
			});
		});

		it('should notify the way back to focus when a long break completes', async () => {
			const { notifier, timer } = createHarness({ roundsBeforeLongBreak: 1 });
			completeBlock(timer);

			completeBlock(timer);
			await flush();

			expect(notifier.notifyCalls[1]).toEqual({
				title: m.block_notice_title_long_break(),
				body: m.block_notice_body_focus()
			});
		});

		it('should say nothing while the window is in front', async () => {
			const { notifier, timer } = createHarness({ unattended: false });

			completeBlock(timer);
			await flush();

			expect(notifier.notifyCalls).toEqual([]);
		});

		it('should say nothing while an always-on-top window shows the phase change', async () => {
			const { notifier, timer } = createHarness({ alwaysOnTop: true });

			completeBlock(timer);
			await flush();

			expect(notifier.notifyCalls).toEqual([]);
		});

		it('should say nothing while the switch is off', async () => {
			const { notifier, timer } = createHarness({ enabled: false });

			completeBlock(timer);
			await flush();

			expect(notifier.notifyCalls).toEqual([]);
		});

		it('should say nothing when the block is skipped instead of completing', async () => {
			const { notifier, timer } = createHarness();

			timer.start();
			timer.skip();
			await flush();

			expect(notifier.notifyCalls).toEqual([]);
		});

		it('should say nothing when a block in progress is abandoned with a reset', async () => {
			const { notifier, timer } = createHarness();

			timer.start();
			timer.tick(1000);
			timer.reset();
			await flush();

			expect(notifier.notifyCalls).toEqual([]);
		});

		it('should survive a failing notifier without touching the timer', async () => {
			const { notifier, timer } = createHarness();
			notifier.notify = async () => {
				throw new Error('toast backend exploded');
			};

			expect(() => completeBlock(timer)).not.toThrow();
			await flush();

			expect(timer.state).toBe('completed');
		});
	});
});
