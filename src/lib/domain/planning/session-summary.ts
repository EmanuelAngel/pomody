import type { SessionPlan } from './session-plan.entity';

/**
 * What a session achieved, counted in focus blocks only: a plan lists its breaks as blocks of
 * their own, but the user thinks of the focus blocks as the work.
 */
export interface SessionSummary {
	/** Focus blocks that completed. Skipped focus blocks do not count. */
	readonly focusDone: number;
	/** Every focus block in the plan. */
	readonly focusTotal: number;
	/** Planned seconds of the focus blocks that completed. */
	readonly focusSeconds: number;
}

/**
 * Reads the focus outcome of a plan. Pure: the caller decides when a plan counts as finished.
 */
export function summarizeSession(plan: SessionPlan): SessionSummary {
	const focusBlocks = plan.blocks.filter((block) => block.mode === 'focus');
	const completed = focusBlocks.filter((block) => block.status === 'completed');

	return {
		focusDone: completed.length,
		focusTotal: focusBlocks.length,
		focusSeconds: completed.reduce((acc, block) => acc + block.durationSeconds, 0)
	};
}

/**
 * Formats a duration for the session notice: "25 min", "1 h 40 min", "2 h". Rounds to the
 * nearest minute and never goes below one minute, so a finished block always reads as time spent.
 */
export function formatSessionDuration(seconds: number): string {
	const totalMinutes = Math.max(1, Math.round(seconds / 60));
	const hours = Math.floor(totalMinutes / 60);
	const minutes = totalMinutes % 60;

	if (hours === 0) {
		return `${minutes} min`;
	}
	if (minutes === 0) {
		return `${hours} h`;
	}
	return `${hours} h ${minutes} min`;
}
