import { create } from 'zustand';
import { DEFAULT_SETTINGS, normalizeSettings, type Settings } from '@/schemas';
import {
  ConnectionError,
  createConnection as createConnectionPure,
  deleteConnection as deleteConnectionPure,
  renameConnection as renameConnectionPure,
  updateConnectionFields as updateConnectionFieldsPure,
  type ConnectionFields,
  type EngineConnection,
} from '@/engine/connections';
import { saveSettings } from '@/repositories/settingsRepo';

export interface SettingsState {
  /** Last saved engine + role-play settings (including saved connections). */
  settings: Settings;
  hydrated: boolean;
  hydrate: (settings: Settings) => void;
  /** Normalise, persist to this browser, update the store and return what was saved. */
  save: (settings: Settings) => Settings;

  // Connection operations (mirroring UI profile operations: each persists immediately).
  /** Switch the active connection (null = not connected). */
  selectConnection: (connectionId: string | null) => void;
  /** Persist draft fields onto a connection (custom: URL/Model/key; built-in: API key only). */
  updateConnectionFields: (connectionId: string, fields: ConnectionFields) => void;
  /** Create a custom connection from draft fields, make it active, return its id. */
  createConnection: (name: string, fields: ConnectionFields) => string;
  renameConnection: (connectionId: string, name: string) => void;
  /** Delete a custom connection; if it was active the engine becomes disconnected. */
  deleteConnection: (connectionId: string) => void;
}

export const useSettings = create<SettingsState>((set, get) => {
  const commitConnections = (
    connections: EngineConnection[],
    activeConnectionId: string | null,
  ): Settings => {
    const saved = saveSettings({ ...get().settings, connections, activeConnectionId });
    set({ settings: saved });
    return saved;
  };

  return {
    settings: DEFAULT_SETTINGS,
    hydrated: false,
    hydrate: (settings) => set({ settings: normalizeSettings(settings), hydrated: true }),
    save: (settings) => {
      const saved = saveSettings(settings);
      set({ settings: saved });
      return saved;
    },

    selectConnection: (connectionId) => {
      const { connections } = get().settings;
      if (connectionId !== null && !connections.some((c) => c.id === connectionId)) {
        throw new ConnectionError('That connection no longer exists.');
      }
      commitConnections(connections, connectionId);
    },
    updateConnectionFields: (connectionId, fields) => {
      const next = updateConnectionFieldsPure(get().settings.connections, connectionId, fields);
      commitConnections(next, get().settings.activeConnectionId);
    },
    createConnection: (name, fields) => {
      const { connections, connection } = createConnectionPure(
        get().settings.connections,
        name,
        fields,
      );
      commitConnections(connections, connection.id);
      return connection.id;
    },
    renameConnection: (connectionId, name) => {
      const next = renameConnectionPure(get().settings.connections, connectionId, name);
      commitConnections(next, get().settings.activeConnectionId);
    },
    deleteConnection: (connectionId) => {
      const next = deleteConnectionPure(get().settings.connections, connectionId);
      const activeConnectionId =
        get().settings.activeConnectionId === connectionId
          ? null
          : get().settings.activeConnectionId;
      commitConnections(next, activeConnectionId);
    },
  };
});
