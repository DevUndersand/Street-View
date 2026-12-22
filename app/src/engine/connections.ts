/**
 * Saved engine connections — the provider counterpart to UI color profiles.
 *
 * A connection is a named OpenAI-compatible provider setup: Base URL, Model and
 * API key. The provider presets (Ollama, LM Studio, OpenAI, OpenRouter, Groq,
 * DeepSeek) ship as built-in connections: their name, Base URL and Model are
 * read-only, but an API key can be attached to them. Custom connections are
 * created with "Save as new connection…" and can be saved, renamed and deleted.
 *
 * Pure helpers only (no React, storage or DOM) — unit-tested directly.
 */
import { PROVIDER_PRESETS } from '@/ai/presets';

export interface ConnectionFields {
  baseUrl: string;
  model: string;
  apiKey: string;
}

export interface EngineConnection extends ConnectionFields {
  id: string;
  name: string;
  builtIn?: boolean;
  updatedAt: number;
}

export interface ConnectionsSnapshot {
  connections: EngineConnection[];
  activeConnectionId: string | null;
}

export const CONNECTION_NAME_MAX = 24;

export const BUILT_IN_CONNECTION_IDS: ReadonlySet<string> = new Set(
  PROVIDER_PRESETS.map((preset) => preset.id),
);

/** Player-facing validation / rule error for connection operations. */
export class ConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConnectionError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Trim whitespace and strip trailing slashes from a provider base URL. */
export function cleanBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

export function cleanConnectionFields(fields: ConnectionFields): ConnectionFields {
  return {
    baseUrl: cleanBaseUrl(typeof fields.baseUrl === 'string' ? fields.baseUrl : ''),
    model: (typeof fields.model === 'string' ? fields.model : '').trim(),
    apiKey: (typeof fields.apiKey === 'string' ? fields.apiKey : '').trim(),
  };
}

export function emptyConnectionFields(): ConnectionFields {
  return { baseUrl: '', model: '', apiKey: '' };
}

/** The draft fields for a connection (blank fields when nothing is selected). */
export function fieldsOf(connection: EngineConnection | null | undefined): ConnectionFields {
  return connection
    ? { baseUrl: connection.baseUrl, model: connection.model, apiKey: connection.apiKey }
    : emptyConnectionFields();
}

/** A connection is "connected" (configured) when both Base URL and Model are non-empty. */
export function isConnectionConfigured(
  connection: Pick<ConnectionFields, 'baseUrl' | 'model'> | null | undefined,
): boolean {
  return !!connection && connection.baseUrl.trim().length > 0 && connection.model.trim().length > 0;
}

export function haveSameFields(a: ConnectionFields, b: ConnectionFields): boolean {
  const ca = cleanConnectionFields(a);
  const cb = cleanConnectionFields(b);
  return ca.baseUrl === cb.baseUrl && ca.model === cb.model && ca.apiKey === cb.apiKey;
}

export function isBuiltInConnection(connection: Pick<EngineConnection, 'id' | 'builtIn'>): boolean {
  return connection.builtIn === true || BUILT_IN_CONNECTION_IDS.has(connection.id);
}

/** Built-in connections with empty API keys (or the supplied per-id keys). */
export function builtInConnections(apiKeys: Record<string, string> = {}): EngineConnection[] {
  return PROVIDER_PRESETS.map((preset) => ({
    id: preset.id,
    name: preset.name,
    baseUrl: preset.baseUrl,
    model: preset.model,
    apiKey: typeof apiKeys[preset.id] === 'string' ? apiKeys[preset.id]!.trim() : '',
    builtIn: true,
    updatedAt: 0,
  }));
}

export function defaultConnections(): EngineConnection[] {
  return builtInConnections();
}

/** Hint text for a built-in connection, or null for custom ones. */
export function connectionHint(connection: EngineConnection | null | undefined): string | null {
  if (!connection || !isBuiltInConnection(connection)) return null;
  const preset = PROVIDER_PRESETS.find((item) => item.id === connection.id);
  return preset ? preset.hint : null;
}

export function getConnection(
  connections: EngineConnection[],
  id: string | null | undefined,
): EngineConnection | null {
  if (!id) return null;
  return connections.find((connection) => connection.id === id) ?? null;
}

export function activeConnection(snapshot: ConnectionsSnapshot): EngineConnection | null {
  return getConnection(snapshot.connections, snapshot.activeConnectionId);
}

/**
 * Robust parse of stored connections: built-ins are always present first with
 * canonical name/URL/model (keeping any stored API key); malformed, duplicate,
 * duplicate-named or built-in-id custom entries are dropped. When no stored list
 * exists, legacy top-level provider fields (baseUrl/model/apiKey) migrate into a
 * custom "My connection" and become active.
 */
export function normalizeConnections(
  rawConnections: unknown,
  rawActiveId: unknown,
  legacy?: { baseUrl?: unknown; model?: unknown; apiKey?: unknown },
): ConnectionsSnapshot {
  const builtInKeys: Record<string, string> = {};
  if (Array.isArray(rawConnections)) {
    for (const item of rawConnections) {
      if (!isRecord(item)) continue;
      if (typeof item.id === 'string' && BUILT_IN_CONNECTION_IDS.has(item.id)) {
        builtInKeys[item.id] = typeof item.apiKey === 'string' ? item.apiKey.trim() : '';
      }
    }
  }
  const connections = builtInConnections(builtInKeys);

  if (!Array.isArray(rawConnections)) {
    const baseUrl = typeof legacy?.baseUrl === 'string' ? cleanBaseUrl(legacy.baseUrl) : '';
    const model = typeof legacy?.model === 'string' ? legacy.model.trim() : '';
    const apiKey = typeof legacy?.apiKey === 'string' ? legacy.apiKey.trim() : '';
    if (baseUrl && model) {
      connections.push({
        id: 'c_migrated',
        name: 'My connection',
        baseUrl,
        model,
        apiKey,
        updatedAt: 0,
      });
      return { connections, activeConnectionId: 'c_migrated' };
    }
    return { connections, activeConnectionId: null };
  }

  const seenIds = new Set<string>(BUILT_IN_CONNECTION_IDS);
  const seenNames = new Set<string>(PROVIDER_PRESETS.map((preset) => preset.name.toLowerCase()));

  for (const item of rawConnections) {
    if (!isRecord(item)) continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!id || BUILT_IN_CONNECTION_IDS.has(id)) continue;
    if (name.length < 1 || name.length > CONNECTION_NAME_MAX) continue;
    const nameKey = name.toLowerCase();
    if (seenIds.has(id) || seenNames.has(nameKey)) continue;
    seenIds.add(id);
    seenNames.add(nameKey);
    connections.push({
      id,
      name,
      baseUrl: typeof item.baseUrl === 'string' ? cleanBaseUrl(item.baseUrl) : '',
      model: typeof item.model === 'string' ? item.model.trim() : '',
      apiKey: typeof item.apiKey === 'string' ? item.apiKey.trim() : '',
      updatedAt:
        typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt) ? item.updatedAt : 0,
    });
  }

  const activeId = typeof rawActiveId === 'string' ? rawActiveId : '';
  const activeConnectionId = connections.some((connection) => connection.id === activeId)
    ? activeId
    : null;
  return { connections, activeConnectionId };
}

/** Validate and normalise a connection name (trimmed, 1–24 chars, case-insensitively unique). */
export function validateConnectionName(
  connections: EngineConnection[],
  rawName: string,
  exceptId?: string,
): string {
  const name = rawName.trim();
  if (name.length < 1) throw new ConnectionError('Enter a connection name.');
  if (name.length > CONNECTION_NAME_MAX) {
    throw new ConnectionError(`Connection names can be at most ${CONNECTION_NAME_MAX} characters.`);
  }
  const key = name.toLowerCase();
  const taken = connections.some(
    (connection) => connection.id !== exceptId && connection.name.toLowerCase() === key,
  );
  if (taken) throw new ConnectionError(`A connection named “${name}” already exists.`);
  return name;
}

function generateConnectionId(existing: EngineConnection[]): string {
  const cryptoObj = globalThis.crypto as Crypto | undefined;
  const seed =
    cryptoObj && typeof cryptoObj.randomUUID === 'function'
      ? cryptoObj.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  const base = `c_${seed}`;
  let id = base;
  let counter = 1;
  while (existing.some((connection) => connection.id === id)) id = `${base}_${counter++}`;
  return id;
}

/** Create a custom connection from the draft fields (it becomes active via the caller). */
export function createConnection(
  connections: EngineConnection[],
  rawName: string,
  fields: ConnectionFields,
  now: number = Date.now(),
): { connections: EngineConnection[]; connection: EngineConnection } {
  const name = validateConnectionName(connections, rawName);
  const connection: EngineConnection = {
    id: generateConnectionId(connections),
    name,
    ...cleanConnectionFields(fields),
    updatedAt: now,
  };
  return {
    connections: [...connections.map(cloneConnection), connection],
    connection,
  };
}

/**
 * Persist draft fields onto a connection. Custom connections take Base URL,
 * Model and API key; built-in connections only accept an API key (their URL and
 * Model are read-only and throw if changed).
 */
export function updateConnectionFields(
  connections: EngineConnection[],
  id: string,
  fields: ConnectionFields,
  now: number = Date.now(),
): EngineConnection[] {
  const target = connections.find((connection) => connection.id === id);
  if (!target) throw new ConnectionError('That connection no longer exists.');
  const cleaned = cleanConnectionFields(fields);
  if (isBuiltInConnection(target)) {
    if (cleaned.baseUrl !== target.baseUrl || cleaned.model !== target.model) {
      throw new ConnectionError(
        `${target.name} is built-in: its Base URL and Model are read-only. Use “Save as new connection…” to keep your changes.`,
      );
    }
    return connections.map((connection) =>
      connection.id === id
        ? { ...cloneConnection(connection), apiKey: cleaned.apiKey, updatedAt: now }
        : cloneConnection(connection),
    );
  }
  return connections.map((connection) =>
    connection.id === id
      ? { ...connection, ...cleaned, updatedAt: now }
      : cloneConnection(connection),
  );
}

export function renameConnection(
  connections: EngineConnection[],
  id: string,
  rawName: string,
): EngineConnection[] {
  const target = connections.find((connection) => connection.id === id);
  if (!target) throw new ConnectionError('That connection no longer exists.');
  if (isBuiltInConnection(target)) {
    throw new ConnectionError(`${target.name} is built-in and cannot be renamed.`);
  }
  const name = validateConnectionName(connections, rawName, id);
  return connections.map((connection) =>
    connection.id === id ? { ...cloneConnection(connection), name } : cloneConnection(connection),
  );
}

/** Delete a custom connection; the caller clears activeConnectionId if it was active. */
export function deleteConnection(connections: EngineConnection[], id: string): EngineConnection[] {
  const target = connections.find((connection) => connection.id === id);
  if (!target) throw new ConnectionError('That connection no longer exists.');
  if (isBuiltInConnection(target)) {
    throw new ConnectionError(`${target.name} is built-in and cannot be deleted.`);
  }
  return connections.filter((connection) => connection.id !== id).map(cloneConnection);
}

function cloneConnection(connection: EngineConnection): EngineConnection {
  return { ...connection };
}
