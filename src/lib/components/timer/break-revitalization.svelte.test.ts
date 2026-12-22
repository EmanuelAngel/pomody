import { describe, it, expect, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
// In isolation nothing pulls `app.css` in (only `+layout.svelte` does), so without this
// import the width utilities are no-ops and every pill would measure the same.
import '../../../app.css';
import BreakRevitalization from './break-revitalization.svelte';
import TaskPill from './task-pill.svelte';
import { createTasksState } from '$lib/state/tasks.svelte';
import { FakeTaskRepository } from '$tests/fakes/repositories/fake-task-repository';
import { createBreaksState } from '$lib/state/breaks.svelte';
import { localeState } from '$lib/state/locale.svelte';
import { createBreakActivity } from '$lib/domain/breaks/break-activity.entity';
import { FakeBreakActivityRepository } from '$tests/fakes/repositories/fake-break-activity-repository';

const physicalActivity = createBreakActivity({
	id: 'act-phys',
	title: 'Neck & Shoulder Release',
	category: 'physical',
	durationMinutes: 2,
	guide: '1. Tilt ear to shoulder.\n2. Repeat other side.\n3. Roll shoulders.'
});

const mindfulActivity = createBreakActivity({
	id: 'act-mind',
	title: 'Box Breathing Focus',
	category: 'mindful',
	durationMinutes: 3,
	guide: '1. Inhale 4s.\n2. Hold 4s.\n3. Exhale 4s.'
});

const hydrationActivity = createBreakActivity({
	id: 'act-hydr',
	title: 'Hydrate with Fresh Water',
	category: 'hydration',
	durationMinutes: 1,
	guide: '1. Pour fresh water.\n2. Drink mindfully.'
});

const activityWithoutGuide = createBreakActivity({
	id: 'act-no-guide',
	title: 'Quick Posture Reset',
	category: 'physical',
	durationMinutes: 1
});

describe('BreakRevitalization (Client Browser)', () => {
	it('renders fallback text when no active activity exists', async () => {
		const repo = new FakeBreakActivityRepository([]);
		const breaksState = createBreaksState(repo);
		await breaksState.load();

		const screen = await render(BreakRevitalization, {
			breaksState,
			mode: 'shortBreak',
			currentRound: 1,
			portalProps: { disabled: true }
		});

		await expect.element(screen.getByText('Rest and revitalize')).toBeVisible();
		await expect
			.element(screen.getByRole('button', { name: 'Shuffle break activity' }))
			.not.toBeInTheDocument();

		const trigger = screen.container.querySelector('[data-slot="break-revitalization"]');
		expect(trigger?.className).toContain('px-3');
		expect(trigger?.className).not.toContain('pl-1.5');
		expect(trigger?.className).not.toContain('pr-1');
	});

	it('renders physical activity with gold accent badge, icon and title', async () => {
		const repo = new FakeBreakActivityRepository([physicalActivity]);
		const breaksState = createBreaksState(repo);
		await breaksState.load();
		breaksState.suggestForBreak('shortBreak-1');

		const screen = await render(BreakRevitalization, {
			breaksState,
			mode: 'shortBreak',
			currentRound: 1,
			portalProps: { disabled: true }
		});

		await expect.element(screen.getByText('Neck & Shoulder Release')).toBeVisible();
		await expect.element(screen.getByText('Physical')).toBeVisible();

		const badge = screen.getByText('Physical').element().parentElement;
		expect(badge?.className).toContain('text-accent-gold');
		expect(badge?.className).toContain('bg-accent-gold/15');
		expect(badge?.className).toContain('border-transparent');
		expect(badge?.className).not.toContain('border-accent-gold');

		// The informational badge is borderless, but the interactive trigger pill it
		// lives in keeps its border affordance and concentric horizontal padding.
		const trigger = screen.container.querySelector('[data-slot="break-revitalization"]');
		expect(trigger?.className).toContain('border-border/40');
		expect(trigger?.className).toContain('pl-1.5');
		expect(trigger?.className).toContain('pr-1');
		expect(trigger?.className).not.toContain('px-3');
	});

	it('renders mindful activity with iris accent badge', async () => {
		const repo = new FakeBreakActivityRepository([mindfulActivity]);
		const breaksState = createBreaksState(repo);
		await breaksState.load();
		breaksState.suggestForBreak('shortBreak-1');

		const screen = await render(BreakRevitalization, {
			breaksState,
			mode: 'shortBreak',
			currentRound: 1,
			portalProps: { disabled: true }
		});

		await expect.element(screen.getByText('Box Breathing Focus')).toBeVisible();
		await expect.element(screen.getByText('Mindful')).toBeVisible();

		const badge = screen.getByText('Mindful').element().parentElement;
		expect(badge?.className).toContain('text-accent-iris');
		expect(badge?.className).toContain('bg-accent-iris/15');
		expect(badge?.className).toContain('border-transparent');
		expect(badge?.className).not.toContain('border-accent-iris');
	});

	it('renders hydration activity with foam accent badge', async () => {
		const repo = new FakeBreakActivityRepository([hydrationActivity]);
		const breaksState = createBreaksState(repo);
		await breaksState.load();
		breaksState.suggestForBreak('shortBreak-1');

		const screen = await render(BreakRevitalization, {
			breaksState,
			mode: 'shortBreak',
			currentRound: 1,
			portalProps: { disabled: true }
		});

		await expect.element(screen.getByText('Hydrate with Fresh Water')).toBeVisible();
		await expect.element(screen.getByText('Hydration')).toBeVisible();

		const badge = screen.getByText('Hydration').element().parentElement;
		expect(badge?.className).toContain('text-accent-foam');
		expect(badge?.className).toContain('bg-accent-foam/15');
		expect(badge?.className).toContain('border-transparent');
		expect(badge?.className).not.toContain('border-accent-foam');
	});

	it('opens guide popover on trigger click and shows step-by-step instructions', async () => {
		const repo = new FakeBreakActivityRepository([physicalActivity]);
		const breaksState = createBreaksState(repo);
		await breaksState.load();
		breaksState.suggestForBreak('shortBreak-1');

		const screen = await render(BreakRevitalization, {
			breaksState,
			mode: 'shortBreak',
			currentRound: 1,
			portalProps: { disabled: true }
		});

		const guideButton = screen.getByRole('button', {
			name: `View instructions for ${physicalActivity.title}`
		});
		await expect.element(guideButton).toBeVisible();

		await guideButton.click();

		await expect.element(screen.getByText(/1\. Tilt ear to shoulder/)).toBeVisible();
		await expect.element(screen.getByText(/2\. Repeat other side/)).toBeVisible();
		await expect.element(screen.getByText(/3\. Roll shoulders/)).toBeVisible();

		// The second informational badge (popover header) follows the same borderless
		// recipe as the pill badge: transparent border, accent tint and text intact.
		const popoverBadge = screen.getByText('Physical').nth(1).element();
		expect(popoverBadge.className).toContain('text-accent-gold');
		expect(popoverBadge.className).toContain('bg-accent-gold/15');
		expect(popoverBadge.className).toContain('border-transparent');
		expect(popoverBadge.className).not.toContain('border-accent-gold');
	});

	it('calls shuffle and updates active activity when shuffle button is clicked', async () => {
		const repo = new FakeBreakActivityRepository([physicalActivity, mindfulActivity]);
		const breaksState = createBreaksState(repo);
		await breaksState.load();
		breaksState.suggestForBreak('shortBreak-1');

		const initialTitle = breaksState.activeActivity?.title;

		const screen = await render(BreakRevitalization, {
			breaksState,
			mode: 'shortBreak',
			currentRound: 1,
			portalProps: { disabled: true }
		});

		const shuffleButton = screen.getByRole('button', { name: 'Shuffle break activity' });
		await expect.element(shuffleButton).toBeVisible();

		await shuffleButton.click();

		const newTitle = breaksState.activeActivity?.title;
		expect(newTitle).toBeDefined();
		expect(newTitle).not.toBe(initialTitle);
	});

	it('calls breaksState.load() on mount', async () => {
		const repo = new FakeBreakActivityRepository([physicalActivity]);
		const breaksState = createBreaksState(repo);
		const loadSpy = vi.spyOn(breaksState, 'load');

		await render(BreakRevitalization, {
			breaksState,
			mode: 'shortBreak',
			currentRound: 1,
			portalProps: { disabled: true }
		});

		expect(loadSpy).toHaveBeenCalled();
	});

	it('suggests an activity in $effect when mode and currentRound are provided', async () => {
		const repo = new FakeBreakActivityRepository([physicalActivity]);
		const breaksState = createBreaksState(repo);
		await breaksState.load();
		const suggestSpy = vi.spyOn(breaksState, 'suggestForBreak');

		await render(BreakRevitalization, {
			breaksState,
			mode: 'shortBreak',
			currentRound: 2,
			portalProps: { disabled: true }
		});

		expect(suggestSpy).toHaveBeenCalledWith('shortBreak-2');
	});

	it('reactively updates inactive state placeholder on locale change', async () => {
		const repo = new FakeBreakActivityRepository([]);
		const breaksState = createBreaksState(repo);
		await breaksState.load();

		const screen = await render(BreakRevitalization, {
			breaksState,
			mode: 'shortBreak',
			currentRound: 1,
			portalProps: { disabled: true }
		});

		// 1. Initial English copy
		await expect.element(screen.getByText('Rest and revitalize')).toBeVisible();

		// 2. Switch to Spanish
		localeState.setLocale('es');
		await expect.element(screen.getByText('Descansa y revitalízate')).toBeVisible();

		// 3. Switch back to English
		localeState.setLocale('en');
		await expect.element(screen.getByText('Rest and revitalize')).toBeVisible();
	});

	it('reactively updates category badges, popover trigger, empty guide, and shuffle button on locale change', async () => {
		const repo = new FakeBreakActivityRepository([activityWithoutGuide]);
		const breaksState = createBreaksState(repo);
		await breaksState.load();
		breaksState.suggestForBreak('shortBreak-1');

		const screen = await render(BreakRevitalization, {
			breaksState,
			mode: 'shortBreak',
			currentRound: 1,
			portalProps: { disabled: true }
		});

		// 1. Verify English copy
		await expect.element(screen.getByText('Physical')).toBeVisible();
		const guideBtnEn = screen.getByRole('button', {
			name: `View instructions for ${activityWithoutGuide.title}`
		});
		await expect.element(guideBtnEn).toBeVisible();

		const shuffleBtnEn = screen.getByRole('button', { name: 'Shuffle break activity' });
		await expect.element(shuffleBtnEn).toBeVisible();

		// Open popover to see fallback guide text
		await guideBtnEn.click();
		await expect
			.element(screen.getByText('No instructions available for this activity.'))
			.toBeVisible();

		// 2. Switch to Spanish
		localeState.setLocale('es');

		// Assert reactive updates in Spanish (both in the pill badge and in the open popover header)
		await expect.element(screen.getByText('Físico').first()).toBeVisible();
		await expect.element(screen.getByText('Físico').nth(1)).toBeVisible();
		await expect
			.element(
				screen.getByRole('button', {
					name: `Ver instrucciones de ${activityWithoutGuide.title}`
				})
			)
			.toBeVisible();
		await expect
			.element(screen.getByRole('button', { name: 'Mezclar actividad de descanso' }))
			.toBeVisible();
		await expect
			.element(screen.getByText('No hay instrucciones disponibles para esta actividad.'))
			.toBeVisible();

		// 3. Switch back to English
		localeState.setLocale('en');

		await expect.element(screen.getByText('Physical').first()).toBeVisible();
		await expect.element(screen.getByText('Physical').nth(1)).toBeVisible();
		await expect
			.element(
				screen.getByRole('button', {
					name: `View instructions for ${activityWithoutGuide.title}`
				})
			)
			.toBeVisible();
		await expect
			.element(screen.getByRole('button', { name: 'Shuffle break activity' }))
			.toBeVisible();
		await expect
			.element(screen.getByText('No instructions available for this activity.'))
			.toBeVisible();
	});

	it('reactively updates mindful category label on locale change', async () => {
		const repo = new FakeBreakActivityRepository([mindfulActivity]);
		const breaksState = createBreaksState(repo);
		await breaksState.load();
		breaksState.suggestForBreak('shortBreak-mindful');

		const screen = await render(BreakRevitalization, {
			breaksState,
			mode: 'shortBreak',
			currentRound: 1,
			portalProps: { disabled: true }
		});

		await expect.element(screen.getByText('Mindful')).toBeVisible();
		localeState.setLocale('es');
		await expect.element(screen.getByText('Mental')).toBeVisible();
		localeState.setLocale('en');
		await expect.element(screen.getByText('Mindful')).toBeVisible();
	});

	it('reactively updates hydration category label on locale change', async () => {
		const repo = new FakeBreakActivityRepository([hydrationActivity]);
		const breaksState = createBreaksState(repo);
		await breaksState.load();
		breaksState.suggestForBreak('shortBreak-hydration');

		const screen = await render(BreakRevitalization, {
			breaksState,
			mode: 'shortBreak',
			currentRound: 1,
			portalProps: { disabled: true }
		});

		await expect.element(screen.getByText('Hydration')).toBeVisible();
		localeState.setLocale('es');
		await expect.element(screen.getByText('Hidratación')).toBeVisible();
		localeState.setLocale('en');
		await expect.element(screen.getByText('Hydration')).toBeVisible();
	});

	it('reactively updates preset activity title and guide on locale change', async () => {
		const preset = createBreakActivity({
			id: 'preset-neck-shoulder-stretch',
			title: 'Neck & Shoulder Release',
			category: 'physical',
			durationMinutes: 2,
			isPreset: true,
			guide: '1. Tilt ear to shoulder.'
		});
		const repo = new FakeBreakActivityRepository([preset]);
		const breaksState = createBreaksState(repo);
		await breaksState.load();
		breaksState.suggestForBreak('shortBreak-preset');

		const screen = await render(BreakRevitalization, {
			breaksState,
			mode: 'shortBreak',
			currentRound: 1,
			portalProps: { disabled: true }
		});

		await expect.element(screen.getByText('Neck & Shoulder Release')).toBeVisible();
		localeState.setLocale('es');
		await expect.element(screen.getByText('Alivio de cuello y hombros')).toBeVisible();
		localeState.setLocale('en');
		await expect.element(screen.getByText('Neck & Shoulder Release')).toBeVisible();
	});

	it('keeps the same width as the task pill whatever activity it shows', async () => {
		const shortActivity = createBreakActivity({
			id: 'act-short',
			title: 'Walk',
			category: 'physical',
			durationMinutes: 1
		});
		const longActivity = createBreakActivity({
			id: 'act-long',
			title: 'Slow full-body stretch from the ankles up to the neck and shoulders',
			category: 'mindful',
			durationMinutes: 1
		});
		const breaksState = createBreaksState(
			new FakeBreakActivityRepository([shortActivity, longActivity])
		);
		await breaksState.load();
		const tasksState = createTasksState(new FakeTaskRepository());
		await tasksState.load();

		const breakScreen = await render(BreakRevitalization, {
			breaksState,
			mode: 'shortBreak',
			currentRound: 1,
			portalProps: { disabled: true }
		});
		const taskScreen = await render(TaskPill, {
			isRunning: false,
			tasksState,
			portalProps: { disabled: true }
		});
		const breakPill = breakScreen.container.querySelector<HTMLElement>(
			'[data-slot="break-revitalization"]'
		)!;
		const taskPill = taskScreen.container.querySelector<HTMLElement>('[data-slot="task-pill"]')!;
		await expect.element(taskScreen.getByText('Free focus')).toBeVisible();
		const width = taskPill.getBoundingClientRect().width;
		expect(width).toBeGreaterThan(0);

		const shuffleButton = breakScreen.getByRole('button', { name: 'Shuffle break activity' });
		for (const title of [shortActivity.title, longActivity.title]) {
			while (breaksState.activeActivity?.title !== title) {
				await shuffleButton.click();
			}
			await expect.element(breakScreen.getByText(title, { exact: true })).toBeInTheDocument();
			expect(breakPill.getBoundingClientRect().width).toBe(width);
		}
	});
});
