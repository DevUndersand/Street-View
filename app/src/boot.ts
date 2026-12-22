import { activeConnection, isConnectionConfigured } from '@/engine/connections';
import { loadSettings } from '@/repositories/settingsRepo';
import { loadUiSettings } from '@/repositories/uiSettingsRepo';
import { useSettings } from '@/store/settingsStore';
import { useUI } from '@/store/uiStore';

/**
 * App boot: load saved engine/role-play settings (including connections) and UI
 * color profiles from this browser, apply the active color profile to :root and
 * sync the connection dot from the active engine connection.
 * (The inline bootstrap in index.html already applied the profile before first paint.)
 */
export function bootApp(): void {
  const settings = loadSettings();
  useSettings.getState().hydrate(settings);
  useUI.getState().setEngineConnected(isConnectionConfigured(activeConnection(settings)));
  useUI.getState().hydrateUiSettings(loadUiSettings());
}
