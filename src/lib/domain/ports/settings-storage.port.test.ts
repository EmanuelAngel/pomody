import { describe, it, expect } from 'vitest';
import { FakeSettingsStorage } from '$tests/fakes/repositories/fake-settings-storage';
import { DEFAULT_TIMER_CONFIG } from '../timer/timer-fsm';
import {
	DEFAULT_ILLUSTRATION_SETTINGS,
	DEFAULT_USER_SETTINGS,
	THEMES,
	type ISettingsStorage
} from './settings-storage.port';

describe('Settings Storage Port & UserSettings Model', () => {
	describe('THEMES', () => {
		it('should include dark, dawn, and oled theme identifiers', () => {
			expect(THEMES).toEqual(['dark', 'dawn', 'oled']);
		});
	});

	describe('DEFAULT_USER_SETTINGS', () => {
		it('should match DEFAULT_TIMER_CONFIG, soundEnabled true, revitalizationEnabled true, block end time off, detector off, illustration off, and dark theme', () => {
			expect(DEFAULT_USER_SETTINGS).toEqual({
				timer: DEFAULT_TIMER_CONFIG,
				soundEnabled: true,
				revitalizationEnabled: true,
				distractionDetectorEnabled: false,
				discordPresenceEnabled: false,
				discordPresenceShowTask: false,
				blockNotificationsEnabled: true,
				blockEndTimeEnabled: false,
				windowTransparencyEnabled: false,
				theme: 'dark',
				illustration: {
					enabled: false,
					motionEnabled: true,
					hideWhileFocusing: false,
					selectedId: 'forest'
				}
			});
			expect(DEFAULT_USER_SETTINGS.timer).toBe(DEFAULT_TIMER_CONFIG);
			expect(DEFAULT_USER_SETTINGS.soundEnabled).toBe(true);
			expect(DEFAULT_USER_SETTINGS.revitalizationEnabled).toBe(true);
			expect(DEFAULT_USER_SETTINGS.distractionDetectorEnabled).toBe(false);
			expect(DEFAULT_USER_SETTINGS.blockNotificationsEnabled).toBe(true);
			expect(DEFAULT_USER_SETTINGS.blockEndTimeEnabled).toBe(false);
			expect(DEFAULT_USER_SETTINGS.windowTransparencyEnabled).toBe(false);
			expect(DEFAULT_USER_SETTINGS.theme).toBe('dark');
			expect(DEFAULT_USER_SETTINGS.illustration).toBe(DEFAULT_ILLUSTRATION_SETTINGS);
			expect(DEFAULT_USER_SETTINGS.illustration.enabled).toBe(false);
			expect(DEFAULT_USER_SETTINGS.illustration.motionEnabled).toBe(true);
			expect(DEFAULT_USER_SETTINGS.illustration.hideWhileFocusing).toBe(false);
			expect(DEFAULT_USER_SETTINGS.illustration.selectedId).toBe('forest');
		});

		it('should be frozen to prevent unintended mutations', () => {
			expect(Object.isFrozen(DEFAULT_USER_SETTINGS)).toBe(true);
			expect(Object.isFrozen(DEFAULT_USER_SETTINGS.timer)).toBe(true);
			expect(Object.isFrozen(DEFAULT_USER_SETTINGS.illustration)).toBe(true);
		});
	});

	describe('ISettingsStorage contract compilation', () => {
		it('should allow valid implementation satisfying the port contract', () => {
			const storage: ISettingsStorage = new FakeSettingsStorage();

			expect(storage.loadSettings()).toEqual(DEFAULT_USER_SETTINGS);

			storage.saveSettings({
				theme: 'dawn',
				soundEnabled: false,
				revitalizationEnabled: false,
				distractionDetectorEnabled: true,
				windowTransparencyEnabled: true
			});
			expect(storage.loadSettings().theme).toBe('dawn');
			expect(storage.loadSettings().soundEnabled).toBe(false);
			expect(storage.loadSettings().revitalizationEnabled).toBe(false);
			expect(storage.loadSettings().distractionDetectorEnabled).toBe(true);
			expect(storage.loadSettings().windowTransparencyEnabled).toBe(true);

			storage.resetSettings();
			expect(storage.loadSettings()).toEqual(DEFAULT_USER_SETTINGS);
		});
	});
});
