<script lang="ts">
	import Plus from '@lucide/svelte/icons/plus';
	import Minus from '@lucide/svelte/icons/minus';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import MoreVertical from '@lucide/svelte/icons/more-vertical';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import * as Popover from '$lib/components/ui/popover';
	import * as ToggleGroup from '$lib/components/ui/toggle-group';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { cn } from '$lib/utils';
	import {
		planningState as defaultPlanningState,
		type PlanningState
	} from '$lib/state/planning.svelte';
	import {
		cadencePresetsState as defaultCadencePresetsState,
		type CadencePresetMutationError,
		type CadencePresetsState
	} from '$lib/state/cadence-presets.svelte';
	import {
		BUILT_IN_CADENCE_PRESETS,
		findActiveCadenceId,
		formatCadenceShort,
		type BuiltInCadencePreset,
		type CadenceValues
	} from '$lib/domain/planning/cadence-preset.entity';
	import { t } from '$lib/state/locale.svelte';
	import SimpleTooltip from '$lib/components/common/simple-tooltip.svelte';

	interface Props {
		planningState?: PlanningState;
		presetsState?: CadencePresetsState;
		class?: string;
	}

	let {
		planningState = defaultPlanningState,
		presetsState = defaultCadencePresetsState,
		class: className = ''
	}: Props = $props();

	let isCustomOpen = $state(false);

	/** Editor popover for a new preset: null when closed. */
	let isCreateOpen = $state(false);
	let createName = $state('');
	let createError = $state<CadencePresetMutationError | null>(null);

	/** Per-chip popover: which preset's menu is open, and whether it is showing the rename form. */
	let openPresetId = $state<string | null>(null);
	let isRenameMode = $state(false);
	let renameName = $state('');
	let renameError = $state<CadencePresetMutationError | null>(null);

	const currentCadence = $derived.by<CadenceValues>(() => ({
		focusMinutes: planningState.focusMinutes,
		shortBreakMinutes: planningState.shortBreakMinutes,
		longBreakMinutes: planningState.longBreakMinutes,
		longBreakInterval: planningState.longBreakInterval
	}));

	const activePresetId = $derived.by<string | null>(() =>
		findActiveCadenceId(currentCadence, presetsState.presets)
	);

	function getBuiltInLabel(preset: BuiltInCadencePreset): string {
		switch (preset.labelKey) {
			case 'classic':
				return t.planning_cadence_preset_classic();
			case 'deep-focus':
				return t.planning_cadence_preset_deep_focus();
			case 'ultradian':
				return t.planning_cadence_preset_ultradian();
		}
	}

	function getBuiltInShortName(preset: BuiltInCadencePreset): string {
		return `${preset.focusMinutes}/${preset.shortBreakMinutes}`;
	}

	function getErrorMessage(reason: CadencePresetMutationError): string {
		switch (reason) {
			case 'empty_name':
				return t.planning_cadence_preset_error_empty();
			case 'name_too_long':
				return t.planning_cadence_preset_error_too_long();
			case 'duplicate_name':
				return t.planning_cadence_preset_error_duplicate_name();
			case 'duplicate_values':
				return t.planning_cadence_preset_error_duplicate_values();
			case 'limit_reached':
				return t.planning_cadence_preset_error_limit();
			case 'out_of_range':
			case 'unknown_preset':
				return t.planning_cadence_preset_error_generic();
		}
	}

	function applyPreset(preset: CadenceValues): void {
		planningState.applyCadence(preset);
	}

	function applyPresetById(id: string): void {
		const builtIn = BUILT_IN_CADENCE_PRESETS.find((preset) => preset.id === id);
		const custom = presetsState.presets.find((preset) => preset.id === id);
		if (builtIn) applyPreset(builtIn);
		else if (custom) applyPreset(custom);
	}

	function openCreateEditor(): void {
		createName = '';
		createError = null;
	}

	async function savePreset(): Promise<void> {
		const result = await presetsState.savePreset(currentCadence, createName);
		if (!result.ok) {
			createError = result.reason;
			return;
		}

		createError = null;
		isCreateOpen = false;
	}

	function openPresetMenu(name: string): void {
		isRenameMode = false;
		renameName = name;
		renameError = null;
	}

	async function renamePreset(presetId: string): Promise<void> {
		const result = await presetsState.renamePreset(presetId, renameName);
		if (!result.ok) {
			renameError = result.reason;
			return;
		}

		renameError = null;
		openPresetId = null;
	}

	async function deletePreset(presetId: string): Promise<void> {
		await presetsState.deletePreset(presetId);
		openPresetId = null;
	}
	// Writable derived: bits-ui deselects when clicking the active chip, so `onValueChange`
	// restores the override; external cadence changes sync through the derivation.
	let presetGroupValue = $derived<string>(activePresetId ?? '');
</script>

<div class={cn('mt-4 space-y-3.5 rounded-xl border border-border/40 bg-muted/20 p-3', className)}>
	{#if planningState.isSessionActive}
		<div class="text-[11px] font-medium text-muted-foreground/80 italic">
			{t.planning_cadence_session_active_notice()}
		</div>
	{/if}

	<!-- Presets & Primary Controls -->
	<div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
		<!-- Preset Chips -->
		<div class="space-y-1.5">
			<span class="text-[11px] font-medium text-muted-foreground"
				>{t.planning_cadence_preset_heading()}</span
			>
			{#key presetsState.presets.length}
				<ToggleGroup.Root
					type="single"
					bind:value={presetGroupValue}
					onValueChange={(id) => {
						if (id === '') {
							// bits-ui deselects when clicking the active chip; keep the active preset
							presetGroupValue = activePresetId ?? '';
						} else {
							applyPresetById(id);
						}
					}}
					aria-label={t.planning_cadence_presets_aria()}
					class="flex flex-wrap items-center gap-1.5"
				>
					{#each BUILT_IN_CADENCE_PRESETS as preset (preset.id)}
						<ToggleGroup.Item
							value={preset.id}
							aria-label={t.planning_cadence_select_preset_aria({
								name: getBuiltInShortName(preset),
								label: getBuiltInLabel(preset)
							})}
							class="flex h-auto min-w-0 pressable cursor-pointer items-center gap-1.5 rounded-lg border border-border/60 bg-background px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted/50 hover:text-foreground data-[state=on]:border-primary/50 data-[state=on]:bg-primary/10 data-[state=on]:text-primary data-[state=on]:shadow-xs"
						>
							<span class="font-semibold">{getBuiltInShortName(preset)}</span>
							<span class="text-[10px] opacity-80">{getBuiltInLabel(preset)}</span>
						</ToggleGroup.Item>
					{/each}

					{#each presetsState.presets as preset (preset.id)}
						{@const isSelected = activePresetId === preset.id}
						<div
							class={cn(
								'flex items-center rounded-lg border text-xs font-medium interactive',
								isSelected
									? 'border-primary/50 bg-primary/10 text-primary shadow-xs'
									: 'border-border/60 bg-background text-muted-foreground hover:bg-muted/50 hover:text-foreground'
							)}
						>
							<ToggleGroup.Item
								value={preset.id}
								aria-label={t.planning_cadence_select_preset_aria({
									name: preset.name,
									label: formatCadenceShort(preset)
								})}
								class="flex h-auto min-w-0 pressable cursor-pointer items-center gap-1.5 rounded-l-lg py-1.5 pr-1.5 pl-2.5 hover:bg-transparent hover:text-inherit"
							>
								<span class="font-semibold">{preset.name}</span>
								<span class="text-[10px] opacity-80">{formatCadenceShort(preset)}</span>
							</ToggleGroup.Item>

							<Popover.Root
								open={openPresetId === preset.id}
								onOpenChange={(open) => {
									if (open) {
										openPresetId = preset.id;
										openPresetMenu(preset.name);
									} else if (openPresetId === preset.id) {
										openPresetId = null;
									}
								}}
							>
								<Popover.Trigger
									aria-label={t.planning_cadence_preset_menu_aria({ name: preset.name })}
									class="flex cursor-pointer items-center rounded-r-lg border-l border-current/20 py-1.5 pr-1.5 pl-1.5 opacity-70 transition-opacity hover:opacity-100"
								>
									<MoreVertical class="size-3" />
								</Popover.Trigger>
								<Popover.Content
									side="bottom"
									sideOffset={6}
									align="start"
									class="z-50 w-56 rounded-xl border border-border/60 bg-popover/95 p-2 text-popover-foreground shadow-lg backdrop-blur-md"
								>
									{#if isRenameMode}
										<form
											class="flex flex-col gap-2"
											onsubmit={(event) => {
												event.preventDefault();
												void renamePreset(preset.id);
											}}
										>
											<label
												class="text-[11px] font-medium text-muted-foreground"
												for={`cadence-preset-rename-${preset.id}`}
											>
												{t.planning_cadence_preset_name_label()}
											</label>
											<Input
												id={`cadence-preset-rename-${preset.id}`}
												bind:value={renameName}
												aria-invalid={renameError !== null}
												class="h-8 text-xs"
											/>
											{#if renameError !== null}
												<p role="alert" class="text-[11px] text-destructive">
													{getErrorMessage(renameError)}
												</p>
											{/if}
											<Button type="submit" size="sm" class="h-8 text-xs">
												{t.planning_cadence_preset_rename_button()}
											</Button>
										</form>
									{:else}
										<div class="flex flex-col gap-0.5">
											<Button
												variant="ghost"
												size="sm"
												class="justify-start text-xs"
												onclick={() => {
													isRenameMode = true;
													renameError = null;
												}}
											>
												{t.planning_cadence_preset_rename_button()}
											</Button>
											<Button
												variant="ghost"
												size="sm"
												class="justify-start text-xs text-destructive"
												onclick={() => void deletePreset(preset.id)}
											>
												{t.planning_cadence_preset_delete_button()}
											</Button>
										</div>
									{/if}
								</Popover.Content>
							</Popover.Root>
						</div>
					{/each}

					<Popover.Root
						open={isCreateOpen}
						onOpenChange={(open) => {
							isCreateOpen = open;
							if (open) {
								openCreateEditor();
							}
						}}
					>
						<Popover.Trigger disabled={!presetsState.canSaveMore}>
							{#snippet child({ props: popoverProps })}
								<SimpleTooltip
									text={!presetsState.canSaveMore
										? t.planning_cadence_preset_error_limit()
										: undefined}
								>
									{#snippet children({ props })}
										<span {...props} class="inline-flex">
											<button
												{...popoverProps}
												disabled={!presetsState.canSaveMore}
												aria-label={t.planning_cadence_preset_save_aria()}
												class="flex pressable cursor-pointer items-center rounded-lg border border-dashed border-border/60 bg-background px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted/50 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
											>
												<Plus class="size-3" />
											</button>
										</span>
									{/snippet}
								</SimpleTooltip>
							{/snippet}
						</Popover.Trigger>
						<Popover.Content
							side="bottom"
							sideOffset={6}
							align="start"
							class="z-50 w-56 rounded-xl border border-border/60 bg-popover/95 p-2 text-popover-foreground shadow-lg backdrop-blur-md"
						>
							<form
								class="flex flex-col gap-2"
								onsubmit={(event) => {
									event.preventDefault();
									void savePreset();
								}}
							>
								<span class="text-[11px] font-semibold text-foreground">
									{t.planning_cadence_preset_save_title()}
								</span>
								<span class="text-[11px] text-muted-foreground">
									{formatCadenceShort(currentCadence)}
								</span>
								<label
									class="text-[11px] font-medium text-muted-foreground"
									for="cadence-preset-name"
								>
									{t.planning_cadence_preset_name_label()}
								</label>
								<Input
									id="cadence-preset-name"
									bind:value={createName}
									aria-invalid={createError !== null}
									class="h-8 text-xs"
								/>
								{#if createError !== null}
									<p role="alert" class="text-[11px] text-destructive">
										{getErrorMessage(createError)}
									</p>
								{/if}
								<Button type="submit" size="sm" class="h-8 text-xs">
									{t.planning_cadence_preset_save_button()}
								</Button>
							</form>
						</Popover.Content>
					</Popover.Root>
				</ToggleGroup.Root>
			{/key}
		</div>

		<!-- Primary Variable in Blocks mode: Block Count -->
		{#if planningState.targetMode === 'blocks'}
			<div class="flex flex-col gap-1 sm:items-end">
				<span class="text-[11px] font-medium text-muted-foreground"
					>{t.planning_cadence_blocks_heading()}</span
				>
				<div class="flex items-center gap-1">
					<button
						type="button"
						aria-label={t.planning_cadence_decrease_blocks_aria()}
						disabled={planningState.isSessionActive || planningState.blockCount <= 1}
						onclick={() => planningState.setBlockCount(planningState.blockCount - 1)}
						class="flex size-7 pressable cursor-pointer items-center justify-center rounded-md border border-border/60 bg-background text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
					>
						<Minus class="size-3" />
					</button>
					<span class="min-w-8 text-center text-xs font-semibold text-foreground">
						{planningState.blockCount}
					</span>
					<button
						type="button"
						aria-label={t.planning_cadence_increase_blocks_aria()}
						disabled={planningState.isSessionActive || planningState.blockCount >= 24}
						onclick={() => planningState.setBlockCount(planningState.blockCount + 1)}
						class="flex size-7 pressable cursor-pointer items-center justify-center rounded-md border border-border/60 bg-background text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
					>
						<Plus class="size-3" />
					</button>
				</div>
			</div>
		{/if}
	</div>

	<!-- Primary Variables in End Time mode -->
	{#if planningState.targetMode === 'end_time'}
		<div class="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
			<!-- Target Finish Time Input -->
			<div class="flex flex-col gap-1">
				<div class="flex items-center justify-between">
					<label for="target-end-time" class="text-[11px] font-medium text-muted-foreground">
						{t.planning_cadence_target_finish_time()}
					</label>
					{#if planningState.isCrossesMidnight}
						<SimpleTooltip text={t.planning_cadence_next_day_title()}>
							{#snippet children({ props })}
								<span
									{...props}
									class="rounded bg-accent-gold/15 px-1.5 py-0.5 text-[10px] font-semibold text-accent-gold"
								>
									{t.planning_cadence_next_day_badge()}
								</span>
							{/snippet}
						</SimpleTooltip>
					{/if}
				</div>
				<Input
					id="target-end-time"
					type="time"
					aria-label={t.planning_cadence_target_finish_time_aria()}
					disabled={planningState.isSessionActive}
					value={planningState.targetEndTime}
					oninput={(e) => planningState.setTargetEndTime(e.currentTarget.value)}
					class="h-8.5 rounded-lg px-2.5 text-xs focus-visible:ring-1"
				/>
			</div>

			<!-- Scheduled Start Time Input / Toggle -->
			<div class="flex flex-col gap-1">
				<label for="scheduled-start-time" class="text-[11px] font-medium text-muted-foreground">
					{t.planning_cadence_scheduled_start()}
				</label>
				<div class="flex items-center gap-1.5">
					<button
						type="button"
						disabled={planningState.isSessionActive}
						onclick={() => planningState.setScheduledStartTime('now')}
						class={cn(
							'h-8.5 pressable cursor-pointer rounded-lg border px-2.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50',
							planningState.scheduledStartTime === 'now'
								? 'border-primary/40 bg-primary/10 text-primary'
								: 'border-border/60 bg-background text-muted-foreground hover:text-foreground'
						)}
					>
						{t.planning_cadence_scheduled_start_now()}
					</button>
					<Input
						id="scheduled-start-time"
						type="time"
						aria-label={t.planning_cadence_scheduled_start_aria()}
						disabled={planningState.isSessionActive}
						value={planningState.scheduledStartTime === 'now'
							? ''
							: planningState.scheduledStartTime}
						oninput={(e) => planningState.setScheduledStartTime(e.currentTarget.value || 'now')}
						class="h-8.5 flex-1 rounded-lg px-2.5 text-xs focus-visible:ring-1"
					/>
				</div>
			</div>
		</div>
	{/if}

	<!-- Progressive Disclosure Toggle -->
	<div class="border-t border-border/30 pt-2">
		<button
			type="button"
			aria-expanded={isCustomOpen}
			aria-controls="custom-cadence-panel"
			onclick={() => (isCustomOpen = !isCustomOpen)}
			class="flex pressable cursor-pointer items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
		>
			<SlidersHorizontal class="size-3 text-muted-foreground/70" />
			<span>{t.planning_cadence_customize_toggle()}</span>
			<ChevronDown
				class={cn('size-3.5 transition-transform duration-200', isCustomOpen && 'rotate-180')}
			/>
			{#if activePresetId === null}
				<span class="ml-1 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
					{t.planning_cadence_custom_badge()}
				</span>
			{/if}
		</button>
	</div>

	<!-- Collapsible Manual Duration Steppers Panel -->
	{#if isCustomOpen}
		<div id="custom-cadence-panel" class="grid grid-cols-2 gap-3 pt-1 sm:grid-cols-4">
			<!-- Focus Stepper -->
			<div class="flex flex-col gap-1">
				<span class="text-[11px] font-medium text-muted-foreground"
					>{t.planning_cadence_stepper_focus()}</span
				>
				<div class="flex items-center gap-1">
					<button
						type="button"
						aria-label={t.planning_cadence_decrease_focus_aria()}
						disabled={planningState.focusMinutes <= 5}
						onclick={() => planningState.setFocusMinutes(planningState.focusMinutes - 5)}
						class="flex size-7 pressable cursor-pointer items-center justify-center rounded-md border border-border/60 bg-background text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
					>
						<Minus class="size-3" />
					</button>
					<span class="flex-1 text-center text-xs font-semibold text-foreground">
						{planningState.focusMinutes}m
					</span>
					<button
						type="button"
						aria-label={t.planning_cadence_increase_focus_aria()}
						disabled={planningState.focusMinutes >= 120}
						onclick={() => planningState.setFocusMinutes(planningState.focusMinutes + 5)}
						class="flex size-7 pressable cursor-pointer items-center justify-center rounded-md border border-border/60 bg-background text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
					>
						<Plus class="size-3" />
					</button>
				</div>
			</div>

			<!-- Short Break Stepper -->
			<div class="flex flex-col gap-1">
				<span class="text-[11px] font-medium text-muted-foreground"
					>{t.planning_cadence_stepper_short_break()}</span
				>
				<div class="flex items-center gap-1">
					<button
						type="button"
						aria-label={t.planning_cadence_decrease_short_break_aria()}
						disabled={planningState.shortBreakMinutes <= 1}
						onclick={() => planningState.setShortBreakMinutes(planningState.shortBreakMinutes - 1)}
						class="flex size-7 pressable cursor-pointer items-center justify-center rounded-md border border-border/60 bg-background text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
					>
						<Minus class="size-3" />
					</button>
					<span class="flex-1 text-center text-xs font-semibold text-foreground">
						{planningState.shortBreakMinutes}m
					</span>
					<button
						type="button"
						aria-label={t.planning_cadence_increase_short_break_aria()}
						disabled={planningState.shortBreakMinutes >= 60}
						onclick={() => planningState.setShortBreakMinutes(planningState.shortBreakMinutes + 1)}
						class="flex size-7 pressable cursor-pointer items-center justify-center rounded-md border border-border/60 bg-background text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
					>
						<Plus class="size-3" />
					</button>
				</div>
			</div>

			<!-- Long Break Stepper -->
			<div class="flex flex-col gap-1">
				<span class="text-[11px] font-medium text-muted-foreground"
					>{t.planning_cadence_stepper_long_break()}</span
				>
				<div class="flex items-center gap-1">
					<button
						type="button"
						aria-label={t.planning_cadence_decrease_long_break_aria()}
						disabled={planningState.longBreakMinutes <= 5}
						onclick={() => planningState.setLongBreakMinutes(planningState.longBreakMinutes - 5)}
						class="flex size-7 pressable cursor-pointer items-center justify-center rounded-md border border-border/60 bg-background text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
					>
						<Minus class="size-3" />
					</button>
					<span class="flex-1 text-center text-xs font-semibold text-foreground">
						{planningState.longBreakMinutes}m
					</span>
					<button
						type="button"
						aria-label={t.planning_cadence_increase_long_break_aria()}
						disabled={planningState.longBreakMinutes >= 90}
						onclick={() => planningState.setLongBreakMinutes(planningState.longBreakMinutes + 5)}
						class="flex size-7 pressable cursor-pointer items-center justify-center rounded-md border border-border/60 bg-background text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
					>
						<Plus class="size-3" />
					</button>
				</div>
			</div>

			<!-- Long Break Interval Stepper -->
			<div class="flex flex-col gap-1">
				<span class="text-[11px] font-medium text-muted-foreground"
					>{t.planning_cadence_stepper_interval()}</span
				>
				<div class="flex items-center gap-1">
					<button
						type="button"
						aria-label={t.planning_cadence_decrease_interval_aria()}
						disabled={planningState.longBreakInterval <= 1}
						onclick={() => planningState.setLongBreakInterval(planningState.longBreakInterval - 1)}
						class="flex size-7 pressable cursor-pointer items-center justify-center rounded-md border border-border/60 bg-background text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
					>
						<Minus class="size-3" />
					</button>
					<span class="flex-1 text-center text-xs font-semibold text-foreground">
						{planningState.longBreakInterval}
					</span>
					<button
						type="button"
						aria-label={t.planning_cadence_increase_interval_aria()}
						disabled={planningState.longBreakInterval >= 12}
						onclick={() => planningState.setLongBreakInterval(planningState.longBreakInterval + 1)}
						class="flex size-7 pressable cursor-pointer items-center justify-center rounded-md border border-border/60 bg-background text-muted-foreground hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
					>
						<Plus class="size-3" />
					</button>
				</div>
			</div>
		</div>
	{/if}
</div>
