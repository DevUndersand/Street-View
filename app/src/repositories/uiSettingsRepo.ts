import { platform } from '@/platform';
import { normalizeUiSettings } from '@/ui/uiSettings';
import type { UiSettings } from '@/ui/theme';

export const UI_SETTINGS_KEY = 'lantern.ui.v1';

/** Load UI color profiles from this browser; missing/invalid data falls back to Lantern. */
export function loadUiSettings(): UiSettings {
  const raw = platform.prefs.getItem(UI_SETTINGS_KEY);
  if (!raw) return normalizeUiSettings(null);
  try {
    return normalizeUiSettings(JSON.parse(raw));
  } catch {
    return normalizeUiSettings(null);
  }
}

export function saveUiSettings(settings: UiSettings): void {
  platform.prefs.setItem(UI_SETTINGS_KEY, JSON.stringify(settings));
}
