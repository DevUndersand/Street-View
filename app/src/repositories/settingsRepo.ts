import { platform } from '@/platform';
import { normalizeSettings, type Settings } from '@/schemas';

export const SETTINGS_KEY = 'lantern.settings.v1';

/** Load engine + role-play settings from this browser (never throws). */
export function loadSettings(): Settings {
  const raw = platform.prefs.getItem(SETTINGS_KEY);
  if (!raw) return normalizeSettings({});
  try {
    return normalizeSettings(JSON.parse(raw));
  } catch {
    return normalizeSettings({});
  }
}

/** Persist settings after normalising (trims provider fields, clamps numbers). */
export function saveSettings(settings: Settings): Settings {
  const next = normalizeSettings(settings);
  platform.prefs.setItem(SETTINGS_KEY, JSON.stringify(next));
  return next;
}
