import { create } from 'zustand';
import {
  applyThemeToDocument,
  normalizeHex,
  resolveUiColors,
  type UiColors,
  type UiSettings,
} from '@/ui/theme';
import {
  createDefaultUiSettings,
  createProfile,
  deleteProfile as deleteProfilePure,
  getActiveProfile,
  normalizeUiSettings,
  renameProfile as renameProfilePure,
  resetToLantern as resetToLanternPure,
  saveProfileColors as saveProfileColorsPure,
  setActiveProfile as setActiveProfilePure,
  setShowSceneStageBorder as setShowSceneStageBorderPure,
  setUseLocationAccent as setUseLocationAccentPure,
} from '@/ui/uiSettings';
import { saveUiSettings } from '@/repositories/uiSettingsRepo';

/** Top-level screens of the app shell. */
export type AppScreen =
  'mainMenu' | 'setup' | 'load' | 'game' | 'authoringCity' | 'authoringCharacters' | 'codex';

export interface UIState {
  screen: AppScreen;
  /** Phone device visibility (in-game). */
  phoneVisible: boolean;
  /** Settings modal open (engine, role-play, UI). */
  settingsOpen: boolean;
  /** Whether a story-engine provider is connected (drives the Settings indicator). */
  engineConnected: boolean;
  /** True while a menu-level operation (load, delete, save) is running. */
  busy: boolean;
  /** Global UI color profiles (persisted in this browser, never in a save). */
  uiSettings: UiSettings;
  /**
   * Runtime accent color of the active location/place (not persisted). Only
   * affects the theme while uiSettings.useLocationAccent is on.
   */
  locationAccent: string | null;

  setScreen: (screen: AppScreen) => void;
  /** Set (or clear) the active location's accent color; re-applies the theme live. */
  setLocationAccent: (color: string | null) => void;
  setPhoneVisible: (visible: boolean) => void;
  openSettings: () => void;
  closeSettings: () => void;
  setEngineConnected: (connected: boolean) => void;
  setBusy: (busy: boolean) => void;

  /** Load persisted profiles and apply the active profile to the document. */
  hydrateUiSettings: (settings: UiSettings) => void;
  /** Switch the active profile (applies instantly and persists). */
  selectUiProfile: (profileId: string) => void;
  /** Persist previewed colors onto a custom profile. Throws UiProfileError for Lantern. */
  saveUiProfileColors: (profileId: string, colors: UiColors) => void;
  /** Create a custom profile from previewed colors, make it active, return its id. */
  createUiProfile: (name: string, colors: UiColors) => string;
  renameUiProfile: (profileId: string, name: string) => void;
  deleteUiProfile: (profileId: string) => void;
  resetUiToLantern: () => void;
  /** Toggle "Use Location Accent for UI" (applies live and persists). */
  setUseLocationAccent: (enabled: boolean) => void;
  /** Toggle the scene stage debug border (persists immediately). */
  setShowSceneStageBorder: (enabled: boolean) => void;
}

function applySavedTheme(settings: UiSettings, locationAccent: string | null): void {
  applyThemeToDocument(
    resolveUiColors(getActiveProfile(settings).colors, locationAccent, settings.useLocationAccent),
  );
}

function persistAndApply(next: UiSettings, locationAccent: string | null): UiSettings {
  applySavedTheme(next, locationAccent);
  saveUiSettings(next);
  return next;
}

export const useUI = create<UIState>((set, get) => ({
  screen: 'mainMenu',
  phoneVisible: true,
  settingsOpen: false,
  engineConnected: false,
  busy: false,
  uiSettings: createDefaultUiSettings(),
  locationAccent: null,

  setScreen: (screen) => set({ screen }),
  setLocationAccent: (color) => {
    const next = color ? normalizeHex(color) : null;
    const current = get();
    if (current.locationAccent === next) return;
    set({ locationAccent: next });
    applySavedTheme(current.uiSettings, next);
  },
  setPhoneVisible: (phoneVisible) => set({ phoneVisible }),
  openSettings: () => set({ settingsOpen: true }),
  closeSettings: () => set({ settingsOpen: false }),
  setEngineConnected: (engineConnected) => set({ engineConnected }),
  setBusy: (busy) => set({ busy }),

  hydrateUiSettings: (settings) => {
    const normalized = normalizeUiSettings(settings);
    applySavedTheme(normalized, get().locationAccent);
    set({ uiSettings: normalized });
  },
  selectUiProfile: (profileId) => {
    const next = setActiveProfilePure(get().uiSettings, profileId);
    set({ uiSettings: persistAndApply(next, get().locationAccent) });
  },
  saveUiProfileColors: (profileId, colors) => {
    const next = saveProfileColorsPure(get().uiSettings, profileId, colors);
    set({ uiSettings: persistAndApply(next, get().locationAccent) });
  },
  createUiProfile: (name, colors) => {
    const next = createProfile(get().uiSettings, name, colors);
    set({ uiSettings: persistAndApply(next, get().locationAccent) });
    return next.activeProfileId;
  },
  renameUiProfile: (profileId, name) => {
    const next = renameProfilePure(get().uiSettings, profileId, name);
    // Renaming never changes colors, so no theme re-apply is needed; persist only.
    saveUiSettings(next);
    set({ uiSettings: next });
  },
  deleteUiProfile: (profileId) => {
    const next = deleteProfilePure(get().uiSettings, profileId);
    set({ uiSettings: persistAndApply(next, get().locationAccent) });
  },
  resetUiToLantern: () => {
    const next = resetToLanternPure(get().uiSettings);
    set({ uiSettings: persistAndApply(next, get().locationAccent) });
  },
  setUseLocationAccent: (enabled) => {
    const next = setUseLocationAccentPure(get().uiSettings, enabled);
    set({ uiSettings: persistAndApply(next, get().locationAccent) });
  },
  setShowSceneStageBorder: (enabled) => {
    const next = setShowSceneStageBorderPure(get().uiSettings, enabled);
    saveUiSettings(next);
    set({ uiSettings: next });
  },
}));
