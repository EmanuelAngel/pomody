<script lang="ts">
	import type { TimerMode } from '$lib/domain/timer/timer-fsm';
	import { t } from '$lib/state/locale.svelte';
	import { badgeVariants } from '$lib/components/ui/badge';
	import ListChecks from '@lucide/svelte/icons/list-checks';
	import SimpleTooltip from '$lib/components/common/simple-tooltip.svelte';
	import type { SessionProgress } from '$lib/state/planning.svelte';

	interface Props {
		formattedTime: string;
		mode: TimerMode;
		currentRound: number;
		roundsBeforeLongBreak?: number;
		/** Focus-block progress of the active session; `null` (or omitted) draws no chip. */
		session?: SessionProgress | null;
	}

	let {
		formattedTime,
		mode = 'focus',
		currentRound = 1,
		roundsBeforeLongBreak = 4,
		session = null
	}: Props = $props();

	const modeLabel = $derived.by(() => {
		switch (mode) {
			case 'focus':
				return t.timer_mode_focus();
			case 'shortBreak':
				return t.timer_mode_short_break();
			case 'longBreak':
				return t.timer_mode_long_break();
			default:
				return t.timer_mode_focus();
		}
	});

	const modeColor = $derived.by(() => {
		switch (mode) {
			case 'focus':
				return 'var(--accent-foam)';
			case 'shortBreak':
				return 'var(--accent-pine)';
			case 'longBreak':
				return 'var(--accent-iris)';
			default:
				return 'var(--accent-foam)';
		}
	});

	const modeTextColor = $derived.by(() => {
		switch (mode) {
			case 'shortBreak':
				return 'var(--mode-short-break-text)';
			case 'longBreak':
				return 'var(--mode-long-break-text)';
			default:
				return 'var(--mode-focus-text)';
		}
	});

	const safeRoundsBeforeLongBreak = $derived(Math.max(1, Math.floor(roundsBeforeLongBreak || 4)));

	/**
	 * What the dots count. Free focus counts the rounds of the cycle up to the long break; a
	 * session counts its own focus blocks, so the dots show the whole plan, not one cycle of it.
	 */
	const dotTotal = $derived(session !== null ? session.total : safeRoundsBeforeLongBreak);

	/**
	 * Dots drawn as done. In a session `current` is the focus block being run, or the one just
	 * finished while on the break after it, which is why a break counts it and a focus does not.
	 */
	const completedInCycle = $derived.by(() => {
		if (session !== null) {
			return mode === 'focus' ? Math.max(0, session.current - 1) : session.current;
		}
		if (mode === 'focus') {
			return Math.max(0, currentRound - 1);
		}
		if (mode === 'shortBreak') {
			return currentRound;
		}
		return safeRoundsBeforeLongBreak;
	});

	const label = $derived(t.timer_session_chip());

	/** A long plan shrinks its dots so they stay on one row inside the arc (up to 24 blocks). */
	const compactDots = $derived(dotTotal > 10);
	const dotSize = $derived(compactDots ? 'size-1.5' : 'size-2 sm:size-2.5');
</script>

<div class="flex flex-col items-center justify-center text-center">
	<!-- Mode label above time -->
	<span
		class="mb-2 text-xs font-semibold tracking-[0.25em] uppercase transition-colors duration-300 sm:text-sm"
		style:color={modeTextColor}
	>
		{modeLabel}
	</span>

	<!--
		The timer face. `clock-figures` carries the dotted zero (`cv07`) and the
		tabular figures together, so neither can be set without the other.
	-->
	<div
		role="timer"
		aria-label={t.timer_time_remaining({ time: formattedTime })}
		class="font-mono clock-figures text-[clamp(4.25rem,14vw,6.5rem)] leading-none font-normal tracking-tight text-foreground select-none sm:text-[clamp(5.5rem,15vw,7.5rem)]"
	>
		{formattedTime}
	</div>

	<!-- Round dots (●●○○) below time -->
	<div
		role="status"
		aria-label={t.timer_cycle_status({
			completed: completedInCycle,
			total: dotTotal
		})}
		class={[
			'mt-3 flex h-2.5 items-center justify-center sm:mt-4',
			compactDots ? 'gap-1' : 'gap-2 sm:gap-2.5'
		]}
	>
		{#each Array.from({ length: dotTotal }, (_, i) => i) as index (index)}
			{#if index < completedInCycle}
				<!-- Completed round dot (filled with mode accent) -->
				<span
					class={[dotSize, 'rounded-full transition-all duration-300']}
					style:background-color={modeColor}
				></span>
			{:else if index === completedInCycle && mode === 'focus'}
				<!-- Active focus round in progress -->
				<span
					class={[dotSize, 'rounded-full border-2 transition-all duration-300']}
					style:border-color={modeColor}
					style:background-color="color-mix(in srgb, {modeColor} 35%, transparent)"
				></span>
			{:else}
				<!-- Upcoming round dot (dimmed track) -->
				<span class={[dotSize, 'rounded-full bg-border/80 transition-all duration-300']}></span>
			{/if}
		{/each}
	</div>

	<!--
		Session marker: the Planning icon, with a tooltip. The row is always there, so the clock
		never moves when a session starts or ends; the icon only exists while a session is active.
	-->
	<div class="mt-3 grid h-6 place-items-center sm:mt-4">
		{#if session !== null}
			<SimpleTooltip text={label} side="bottom">
				{#snippet children({ props })}
					<button
						{...props}
						data-session-chip
						type="button"
						aria-label={label}
						class={badgeVariants({
							variant: 'secondary',
							class:
								'h-6 cursor-default px-3 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50'
						})}
						style="color: {modeTextColor}; background-color: color-mix(in srgb, {modeColor} 12%, transparent);"
					>
						<ListChecks class="size-3.5" aria-hidden="true" />
					</button>
				{/snippet}
			</SimpleTooltip>
		{/if}
	</div>
</div>
