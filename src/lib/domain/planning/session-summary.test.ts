import { describe, it, expect } from 'vitest';
import {
	calculateSessionBudgetByBlocks,
	updateBlockStatus,
	type SessionPlan
} from './session-plan.entity';
import { formatSessionDuration, summarizeSession } from './session-summary';
import type { TimerConfig } from '../timer/timer-fsm';

const config: TimerConfig = {
	focusDurationSeconds: 1500,
	shortBreakDurationSeconds: 300,
	longBreakDurationSeconds: 900,
	roundsBeforeLongBreak: 4
};

function fourFocusPlan(): SessionPlan {
	return calculateSessionBudgetByBlocks({ blockCount: 4, sessionConfig: config });
}

describe('summarizeSession', () => {
	it('counts only focus blocks, never the breaks between them', () => {
		const summary = summarizeSession(fourFocusPlan());

		expect(summary.focusTotal).toBe(4);
		expect(summary.focusDone).toBe(0);
		expect(summary.focusSeconds).toBe(0);
	});

	it('counts completed focus blocks and sums their planned seconds', () => {
		let plan = fourFocusPlan();
		for (const index of [0, 1, 2, 3, 4, 5, 6]) {
			plan = updateBlockStatus(plan, index, 'completed');
		}

		expect(summarizeSession(plan)).toEqual({
			focusDone: 4,
			focusTotal: 4,
			focusSeconds: 6000
		});
	});

	it('leaves skipped focus blocks out of the done count and the duration', () => {
		let plan = fourFocusPlan();
		plan = updateBlockStatus(plan, 0, 'skipped');
		plan = updateBlockStatus(plan, 1, 'completed');
		plan = updateBlockStatus(plan, 2, 'completed');
		plan = updateBlockStatus(plan, 3, 'completed');
		plan = updateBlockStatus(plan, 4, 'completed');
		plan = updateBlockStatus(plan, 5, 'completed');
		plan = updateBlockStatus(plan, 6, 'completed');

		expect(summarizeSession(plan)).toEqual({
			focusDone: 3,
			focusTotal: 4,
			focusSeconds: 4500
		});
	});

	it('counts the durations of the blocks actually completed, not the planned total', () => {
		const plan = calculateSessionBudgetByBlocks({
			blockCount: 2,
			sessionConfig: { ...config, focusDurationSeconds: 600 }
		});
		const done = updateBlockStatus(plan, 0, 'completed');

		expect(summarizeSession(done)).toEqual({ focusDone: 1, focusTotal: 2, focusSeconds: 600 });
	});
});

describe('formatSessionDuration', () => {
	it('formats whole minutes below an hour', () => {
		expect(formatSessionDuration(25 * 60)).toBe('25 min');
	});

	it('formats hours and the remaining minutes', () => {
		expect(formatSessionDuration(100 * 60)).toBe('1 h 40 min');
	});

	it('omits the minutes when the duration is a whole number of hours', () => {
		expect(formatSessionDuration(2 * 3600)).toBe('2 h');
	});

	it('rounds to the nearest minute', () => {
		expect(formatSessionDuration(89)).toBe('1 min');
		expect(formatSessionDuration(90)).toBe('2 min');
	});

	it('never shows less than one minute', () => {
		expect(formatSessionDuration(0)).toBe('1 min');
		expect(formatSessionDuration(20)).toBe('1 min');
	});

	it('rolls minutes that round up to a full hour into hours', () => {
		expect(formatSessionDuration(3599)).toBe('1 h');
	});
});
