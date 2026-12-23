import { beforeEach, describe, expect, it } from 'vitest';
import { bootApp } from './boot';
import { activeConnection } from '@/engine/connections';
import { normalizeSettings } from '@/schemas';
import { useSettings } from '@/store/settingsStore';
import { useUI } from '@/store/uiStore';
import { createDefaultUiSettings } from '@/ui/uiSettings';

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute('style');
  useSettings.setState({ settings: normalizeSettings({}), hydrated: false });
  useUI.setState({
    uiSettings: createDefaultUiSettings(),
    locationAccent: null,
    engineConnected: false,
    settingsOpen: false,
  });
});

describe('bootApp', () => {
  it('falls back to defaults with no stored values', () => {
    bootApp();
    const settings = useSettings.getState().settings;
    expect(useSettings.getState().hydrated).toBe(true);
    expect(settings.connections).toHaveLength(5);
    expect(settings.activeConnectionId).toBeNull();
    expect(useUI.getState().engineConnected).toBe(false);
    expect(useUI.getState().uiSettings.activeProfileId).toBe('kinetic');
    expect(useUI.getState().uiSettings.profiles.map((p) => p.name)).toEqual([
      'Kinetic',
      'Lantern',
      'Daylight',
      'Ocean',
      'Dusk',
    ]);
    expect(document.documentElement.style.getPropertyValue('--amber')).toBe('#38bdf8');
    expect(document.documentElement.style.getPropertyValue('--secondary')).toBe('#f43f5e');
    expect(document.documentElement.style.getPropertyValue('--action')).toBe('#a3e635');
  });

  it('loads stored settings, migrates legacy provider fields, and applies the stored active color profile', () => {
    window.localStorage.setItem(
      'lantern.settings.v1',
      JSON.stringify({
        baseUrl: 'http://localhost:11434/v1',
        model: 'llama3.2',
        temperature: 9,
      }),
    );
    window.localStorage.setItem(
      'lantern.ui.v1',
      JSON.stringify({
        schemaVersion: 1,
        activeProfileId: 'p_harbor',
        profiles: [
          {
            id: 'p_harbor',
            name: 'Harbor',
            colors: { primary: '#06202b', accent: '#38bdf8', text: '#e6f4fb' },
            updatedAt: 1,
          },
        ],
      }),
    );

    bootApp();

    const settings = useSettings.getState().settings;
    expect(settings.temperature).toBe(1.5);
    expect(activeConnection(settings)).toMatchObject({
      name: 'My connection',
      baseUrl: 'http://localhost:11434/v1',
      model: 'llama3.2',
    });
    expect(useUI.getState().engineConnected).toBe(true);
    expect(useUI.getState().uiSettings.activeProfileId).toBe('p_harbor');
    expect(useUI.getState().uiSettings.profiles.map((p) => p.name)).toEqual([
      'Kinetic',
      'Lantern',
      'Daylight',
      'Ocean',
      'Dusk',
      'Harbor',
    ]);
    expect(document.documentElement.style.getPropertyValue('--bg')).toBe('#06202b');
    expect(document.documentElement.style.getPropertyValue('--amber')).toBe('#38bdf8');
    expect(document.documentElement.style.getPropertyValue('--ink')).toBe('#e6f4fb');
  });

  it('loads saved connections (built-in API key, active connection) and a built-in active profile', () => {
    window.localStorage.setItem(
      'lantern.settings.v1',
      JSON.stringify({
        connections: [
          {
            id: 'openai',
            name: 'OpenAI',
            baseUrl: 'https://api.openai.com/v1',
            model: 'gpt-4.1-mini',
            apiKey: 'sk-live',
            builtIn: true,
            updatedAt: 0,
          },
        ],
        activeConnectionId: 'openai',
        temperature: 0.7,
      }),
    );
    window.localStorage.setItem(
      'lantern.ui.v1',
      JSON.stringify({ schemaVersion: 1, activeProfileId: 'daylight', profiles: [] }),
    );

    bootApp();

    const settings = useSettings.getState().settings;
    expect(settings.temperature).toBe(0.7);
    expect(activeConnection(settings)).toMatchObject({ id: 'openai', apiKey: 'sk-live' });
    expect(settings.connections).toHaveLength(5);
    expect(useUI.getState().engineConnected).toBe(true);
    expect(useUI.getState().uiSettings.activeProfileId).toBe('daylight');
    expect(document.documentElement.style.getPropertyValue('--bg')).toBe('#f4efe6');
    expect(document.documentElement.style.getPropertyValue('--amber')).toBe('#b4531f');
  });

  it('an active connection without URL/model counts as not connected', () => {
    window.localStorage.setItem(
      'lantern.settings.v1',
      JSON.stringify({
        connections: [
          { id: 'c_blank', name: 'Blank', baseUrl: '', model: '', apiKey: '', updatedAt: 0 },
        ],
        activeConnectionId: 'c_blank',
      }),
    );
    bootApp();
    expect(activeConnection(useSettings.getState().settings)?.name).toBe('Blank');
    expect(useUI.getState().engineConnected).toBe(false);
  });

  it('survives corrupted stored JSON', () => {
    window.localStorage.setItem('lantern.settings.v1', '{not json');
    window.localStorage.setItem('lantern.ui.v1', '{also not json');
    expect(() => bootApp()).not.toThrow();
    expect(useSettings.getState().settings.activeConnectionId).toBeNull();
    expect(useUI.getState().uiSettings.activeProfileId).toBe('kinetic');
  });
});
