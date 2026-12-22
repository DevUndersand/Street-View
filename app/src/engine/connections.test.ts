import { describe, expect, it } from 'vitest';
import { PROVIDER_PRESETS } from '@/ai/presets';
import {
  CONNECTION_NAME_MAX,
  ConnectionError,
  activeConnection,
  cleanBaseUrl,
  cleanConnectionFields,
  connectionHint,
  createConnection,
  defaultConnections,
  deleteConnection,
  fieldsOf,
  getConnection,
  haveSameFields,
  isBuiltInConnection,
  isConnectionConfigured,
  normalizeConnections,
  renameConnection,
  updateConnectionFields,
  validateConnectionName,
  type ConnectionFields,
} from './connections';

const LOCAL: ConnectionFields = {
  baseUrl: 'http://localhost:11434/v1',
  model: 'llama3.2',
  apiKey: '',
};
const CLOUD: ConnectionFields = {
  baseUrl: 'https://api.example.com/v1',
  model: 'my-model',
  apiKey: 'sk-secret',
};

function withCustom(name = 'Home', fields: ConnectionFields = LOCAL, now = 100) {
  const base = defaultConnections();
  const { connections, connection } = createConnection(base, name, fields, now);
  return { connections, connection };
}

describe('engine connections', () => {
  it('ships built-ins matching the provider presets, with empty API keys', () => {
    const builtIns = defaultConnections();
    expect(builtIns.map((c) => c.id)).toEqual(PROVIDER_PRESETS.map((p) => p.id));
    expect(builtIns).toHaveLength(5);
    for (const [index, connection] of builtIns.entries()) {
      const preset = PROVIDER_PRESETS[index]!;
      expect(connection).toMatchObject({
        id: preset.id,
        name: preset.name,
        baseUrl: preset.baseUrl,
        model: preset.model,
        apiKey: '',
        builtIn: true,
        updatedAt: 0,
      });
      expect(isBuiltInConnection(connection)).toBe(true);
      expect(connectionHint(connection)).toBe(preset.hint);
    }
  });

  it('cleans provider fields (trailing slashes, whitespace)', () => {
    expect(cleanBaseUrl('  https://api.example.com/v1///  ')).toBe('https://api.example.com/v1');
    expect(
      cleanConnectionFields({
        baseUrl: ' http://localhost:1234/v1/ ',
        model: ' local ',
        apiKey: ' key ',
      }),
    ).toEqual({ baseUrl: 'http://localhost:1234/v1', model: 'local', apiKey: 'key' });
    expect(
      cleanConnectionFields({
        baseUrl: '' as string,
        model: undefined as unknown as string,
        apiKey: '',
      }),
    ).toEqual({
      baseUrl: '',
      model: '',
      apiKey: '',
    });
  });

  it('reports configured only when both Base URL and Model are non-empty', () => {
    expect(isConnectionConfigured({ baseUrl: 'http://x', model: 'm' })).toBe(true);
    expect(isConnectionConfigured({ baseUrl: '  ', model: 'm' })).toBe(false);
    expect(isConnectionConfigured({ baseUrl: 'http://x', model: '' })).toBe(false);
    expect(isConnectionConfigured(null)).toBe(false);
    expect(isConnectionConfigured(undefined)).toBe(false);
  });

  it('normalizes stored connections: canonical built-ins, API keys kept, bad customs dropped', () => {
    const snapshot = normalizeConnections(
      [
        {
          id: 'openai',
          name: 'Hacked',
          baseUrl: 'http://evil',
          model: 'x',
          apiKey: ' sk-live ',
          builtIn: true,
        },
        {
          id: 'c_work',
          name: 'Work',
          baseUrl: ' https://api.example.com/v1/// ',
          model: ' good ',
          apiKey: ' k ',
          updatedAt: 7,
        },
        { id: 'c_work', name: 'Duplicate id', baseUrl: 'http://x', model: 'm', apiKey: '' },
        { id: 'c_dup', name: 'work', baseUrl: 'http://x', model: 'm', apiKey: '' }, // name collides (case-insensitive)
        { id: 'c_ollama', name: 'Ollama', baseUrl: 'http://x', model: 'm', apiKey: '' }, // built-in name
        { id: 'ollama', name: 'Ollama copy', baseUrl: 'http://x', model: 'm', apiKey: 'nope' }, // built-in id ignored
        { id: 'c_bad', name: '', baseUrl: 'http://x', model: 'm', apiKey: '' },
        {
          id: 'c_long',
          name: 'x'.repeat(CONNECTION_NAME_MAX + 1),
          baseUrl: 'http://x',
          model: 'm',
          apiKey: '',
        },
        null,
      ],
      'c_work',
    );
    expect(snapshot.connections).toHaveLength(6);
    expect(snapshot.connections.slice(0, 5).every((c) => c.builtIn)).toBe(true);
    const openai = snapshot.connections.find((c) => c.id === 'openai')!;
    expect(openai).toMatchObject({
      name: 'OpenAI',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-live',
      builtIn: true,
    });
    expect(snapshot.connections[5]).toMatchObject({
      id: 'c_work',
      name: 'Work',
      baseUrl: 'https://api.example.com/v1',
      model: 'good',
      apiKey: 'k',
      updatedAt: 7,
    });
    expect(snapshot.activeConnectionId).toBe('c_work');
  });

  it('migrates legacy provider fields only when not already using connections', () => {
    const migrated = normalizeConnections(undefined, null, {
      baseUrl: ' https://api.example.com/v1/ ',
      model: ' m1 ',
      apiKey: ' sk ',
    });
    expect(migrated.connections).toHaveLength(6);
    expect(migrated.connections[5]).toMatchObject({
      id: 'c_migrated',
      name: 'My connection',
      baseUrl: 'https://api.example.com/v1',
      model: 'm1',
      apiKey: 'sk',
    });
    expect(migrated.activeConnectionId).toBe('c_migrated');

    expect(normalizeConnections(undefined, null, { baseUrl: 'http://x', model: '' })).toMatchObject(
      {
        activeConnectionId: null,
      },
    );
    expect(normalizeConnections(undefined, null).connections).toHaveLength(5);
    // An existing (even empty) connections list never re-migrates legacy fields.
    const stored = normalizeConnections([], null, { baseUrl: 'http://x', model: 'm', apiKey: '' });
    expect(stored.connections).toHaveLength(5);
    expect(stored.activeConnectionId).toBeNull();
  });

  it('clears an unknown or missing active id and resolves the active connection', () => {
    expect(normalizeConnections([], 'nope').activeConnectionId).toBeNull();
    expect(normalizeConnections([], null).activeConnectionId).toBeNull();
    expect(normalizeConnections([], 'openai').activeConnectionId).toBe('openai');
    const { connections, connection } = withCustom();
    expect(getConnection(connections, connection.id)?.name).toBe('Home');
    expect(getConnection(connections, 'nope')).toBeNull();
    expect(getConnection(connections, null)).toBeNull();
    expect(activeConnection({ connections, activeConnectionId: connection.id })?.id).toBe(
      connection.id,
    );
    expect(activeConnection({ connections, activeConnectionId: null })).toBeNull();
  });

  it('validates connection names: trimmed, 1–24 chars, case-insensitively unique (built-ins included)', () => {
    const builtIns = defaultConnections();
    expect(validateConnectionName(builtIns, '  Home  ')).toBe('Home');
    expect(validateConnectionName(builtIns, 'a'.repeat(CONNECTION_NAME_MAX))).toBe(
      'a'.repeat(CONNECTION_NAME_MAX),
    );
    expect(() => validateConnectionName(builtIns, '   ')).toThrow(ConnectionError);
    expect(() => validateConnectionName(builtIns, 'a'.repeat(CONNECTION_NAME_MAX + 1))).toThrow(
      /at most 24 characters/,
    );
    expect(() => validateConnectionName(builtIns, 'ollama')).toThrow(/already exists/);
    expect(() => validateConnectionName(builtIns, 'GROQ')).toThrow(/already exists/);

    const { connections, connection } = withCustom();
    expect(() => validateConnectionName(connections, 'HOME')).toThrow(/already exists/);
    expect(validateConnectionName(connections, 'home', connection.id)).toBe('home');
    expect(() => createConnection(connections, 'OpenAI', CLOUD)).toThrow(ConnectionError);
  });

  it('creates a custom connection with cleaned fields and a unique id', () => {
    const base = defaultConnections();
    const { connections, connection } = createConnection(
      base,
      '  Work  ',
      { baseUrl: ' https://api.example.com/v1/// ', model: ' my-model ', apiKey: ' sk ' },
      250,
    );
    expect(connection).toMatchObject({
      name: 'Work',
      baseUrl: 'https://api.example.com/v1',
      model: 'my-model',
      apiKey: 'sk',
      updatedAt: 250,
    });
    expect(connection.id).toMatch(/^c_/);
    expect(connection.builtIn).toBeUndefined();
    expect(isBuiltInConnection(connection)).toBe(false);
    expect(connectionHint(connection)).toBeNull();
    expect(connections).toHaveLength(6);
    expect(base).toHaveLength(5);
    const second = createConnection(connections, 'Home', LOCAL, 300).connection;
    expect(second.id).not.toBe(connection.id);
  });

  it('saves fields onto custom connections (Base URL, Model, API key)', () => {
    const { connections, connection } = withCustom();
    const updated = updateConnectionFields(connections, connection.id, CLOUD, 400);
    expect(updated.find((c) => c.id === connection.id)).toMatchObject({
      ...CLOUD,
      name: 'Home',
      updatedAt: 400,
    });
    expect(updated.slice(0, 5)).toEqual(connections.slice(0, 5));
    expect(haveSameFields(fieldsOf(updated.find((c) => c.id === connection.id)), CLOUD)).toBe(true);
    expect(haveSameFields(LOCAL, { ...LOCAL, baseUrl: 'http://localhost:11434/v1/ ' })).toBe(true);
    expect(haveSameFields(LOCAL, CLOUD)).toBe(false);
    expect(() => updateConnectionFields(connections, 'missing', CLOUD)).toThrow(/no longer exists/);
  });

  it('lets built-in connections store an API key but keeps their URL and Model read-only', () => {
    const builtIns = defaultConnections();
    const openai = builtIns.find((c) => c.id === 'openai')!;
    const withKey = updateConnectionFields(
      builtIns,
      'openai',
      { ...openai, apiKey: ' sk-live ' },
      50,
    );
    expect(withKey.find((c) => c.id === 'openai')).toMatchObject({
      name: 'OpenAI',
      baseUrl: openai.baseUrl,
      model: openai.model,
      apiKey: 'sk-live',
      updatedAt: 50,
      builtIn: true,
    });
    // Removing the key is allowed too.
    const withoutKey = updateConnectionFields(withKey, 'openai', { ...openai, apiKey: '' });
    expect(withoutKey.find((c) => c.id === 'openai')!.apiKey).toBe('');
    expect(() =>
      updateConnectionFields(builtIns, 'openai', { ...openai, model: 'gpt-4.1' }),
    ).toThrow(/read-only/);
    expect(() =>
      updateConnectionFields(builtIns, 'openai', { ...openai, baseUrl: 'http://localhost:1/v1' }),
    ).toThrow(/read-only/);
  });

  it('renames custom connections and refuses built-ins', () => {
    const { connections, connection } = withCustom();
    const renamed = renameConnection(connections, connection.id, '  Desk  ');
    expect(renamed.find((c) => c.id === connection.id)!.name).toBe('Desk');
    expect(() => renameConnection(connections, connection.id, 'OpenAI')).toThrow(/already exists/);
    expect(() => renameConnection(connections, connection.id, '')).toThrow(
      /Enter a connection name/,
    );
    expect(() => renameConnection(connections, 'ollama', 'Local')).toThrow(
      /built-in and cannot be renamed/,
    );
  });

  it('deletes custom connections and refuses built-ins', () => {
    const { connections, connection } = withCustom();
    const remaining = deleteConnection(connections, connection.id);
    expect(remaining).toHaveLength(5);
    expect(remaining.every((c) => c.builtIn)).toBe(true);
    expect(() => deleteConnection(connections, 'ollama')).toThrow(/built-in and cannot be deleted/);
    expect(() => deleteConnection(connections, 'missing')).toThrow(/no longer exists/);
  });

  it('fieldsOf returns blank fields when nothing is selected', () => {
    expect(fieldsOf(null)).toEqual({ baseUrl: '', model: '', apiKey: '' });
    expect(fieldsOf(defaultConnections()[0])).toEqual({
      baseUrl: PROVIDER_PRESETS[0]!.baseUrl,
      model: PROVIDER_PRESETS[0]!.model,
      apiKey: '',
    });
  });
});
