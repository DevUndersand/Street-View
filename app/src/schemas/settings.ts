import { z } from 'zod';
import { normalizeConnections } from '@/engine/connections';
import appSettings from '../../config/settings.json';
import comfyUiConfig from '../../config/comfyui.json';

/** Bounds and steps for the numeric engine settings (shown in Settings → Engine). */
export const TEMPERATURE_RANGE = {
  min: 0,
  max: 1.5,
  step: 0.05,
  fallback: appSettings.engine.temperature,
} as const;
export const MAX_TOKENS_RANGE = {
  min: 128,
  max: 32000,
  step: 1,
  fallback: appSettings.engine.maxTokens,
} as const;
export const TIMEOUT_RANGE = {
  min: 5,
  max: 3600,
  step: 5,
  fallback: appSettings.engine.timeoutSeconds,
} as const;
/** Delay between retries after a provider HTTP 429 response. */
export const RETRY_DELAY_RANGE = {
  min: 0,
  max: 30000,
  step: 100,
  fallback: appSettings.engine.retryDelayMs,
} as const;
/** Maximum number of retry attempts after a provider HTTP 429 response. */
export const MAX_RETRY_ATTEMPTS_RANGE = {
  min: 0,
  max: 10,
  step: 1,
  fallback: appSettings.engine.maxRetryAttempts,
} as const;

export const EngineConnectionSchema = z.object({
  id: z.string(),
  name: z.string(),
  baseUrl: z.string(),
  model: z.string(),
  apiKey: z.string(),
  builtIn: z.boolean().optional(),
  updatedAt: z.number(),
});

/**
 * Engine + role-play settings (stored in localStorage under `lantern.settings.v1`).
 * Provider details live in saved `connections` (built-ins + custom); one is
 * `activeConnectionId` (null = not connected). Sampling and role-play flags are
 * global preferences.
 */
export const ComfyUiSettingsSchema = z.object({
  baseUrl: z.string().default(comfyUiConfig.baseUrl),
});

export const SettingsSchema = z.object({
  connections: z.array(EngineConnectionSchema),
  activeConnectionId: z.string().nullable(),
  comfyui: ComfyUiSettingsSchema.default({ baseUrl: comfyUiConfig.baseUrl }),
  temperature: z
    .number()
    .min(TEMPERATURE_RANGE.min)
    .max(TEMPERATURE_RANGE.max)
    .default(TEMPERATURE_RANGE.fallback),
  maxTokens: z
    .number()
    .int()
    .min(MAX_TOKENS_RANGE.min)
    .max(MAX_TOKENS_RANGE.max)
    .default(MAX_TOKENS_RANGE.fallback),
  timeoutSeconds: z
    .number()
    .int()
    .min(TIMEOUT_RANGE.min)
    .max(TIMEOUT_RANGE.max)
    .default(TIMEOUT_RANGE.fallback),
  retryDelayMs: z
    .number()
    .int()
    .min(RETRY_DELAY_RANGE.min)
    .max(RETRY_DELAY_RANGE.max)
    .default(RETRY_DELAY_RANGE.fallback),
  maxRetryAttempts: z
    .number()
    .int()
    .min(MAX_RETRY_ATTEMPTS_RANGE.min)
    .max(MAX_RETRY_ATTEMPTS_RANGE.max)
    .default(MAX_RETRY_ATTEMPTS_RANGE.fallback),
  nsfw: z.boolean().default(false),
  suggestedReplies: z.boolean().default(true),
  previewSummaries: z.boolean().default(false),
});

export type Settings = z.infer<typeof SettingsSchema>;

/** The non-connection part of the settings (sampling + role-play draft). */
export type EnginePrefs = Omit<Settings, 'connections' | 'activeConnectionId'>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  integer: boolean,
): number {
  let n: number;
  if (typeof value === 'number') n = value;
  else if (typeof value === 'string' && value.trim() !== '') n = Number(value);
  else n = Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  const clamped = Math.min(max, Math.max(min, n));
  return integer ? Math.round(clamped) : Math.round(clamped * 100) / 100;
}

/**
 * Backward-compatible normalisation: missing/garbage fields fall back to defaults,
 * numbers are clamped to their ranges (temperature 0-1.50, max tokens 128-32000,
 * timeout 5–3600 s, retry delay 0-30000 ms, max retry attempts 0-10), connections
 * are parsed by `normalizeConnections`, and legacy
 * top-level provider fields (`baseUrl` / `model` / `apiKey`) migrate into a custom
 * "My connection". Never throws.
 */
export function normalizeSettings(raw: unknown): Settings {
  const src = isRecord(raw) ? raw : {};
  const { connections, activeConnectionId } = normalizeConnections(
    src.connections,
    src.activeConnectionId,
    { baseUrl: src.baseUrl, model: src.model, apiKey: src.apiKey },
  );
  const rawComfy = isRecord(src.comfyui) ? src.comfyui : {};
  const comfyBaseUrl =
    typeof rawComfy.baseUrl === 'string' && rawComfy.baseUrl.trim()
      ? rawComfy.baseUrl.trim()
      : comfyUiConfig.baseUrl;
  return {
    connections,
    activeConnectionId,
    comfyui: { baseUrl: comfyBaseUrl },
    temperature: clampNumber(
      src.temperature,
      TEMPERATURE_RANGE.fallback,
      TEMPERATURE_RANGE.min,
      TEMPERATURE_RANGE.max,
      false,
    ),
    maxTokens: clampNumber(
      src.maxTokens,
      MAX_TOKENS_RANGE.fallback,
      MAX_TOKENS_RANGE.min,
      MAX_TOKENS_RANGE.max,
      true,
    ),
    timeoutSeconds: clampNumber(
      src.timeoutSeconds,
      TIMEOUT_RANGE.fallback,
      TIMEOUT_RANGE.min,
      TIMEOUT_RANGE.max,
      true,
    ),
    retryDelayMs: clampNumber(
      src.retryDelayMs,
      RETRY_DELAY_RANGE.fallback,
      RETRY_DELAY_RANGE.min,
      RETRY_DELAY_RANGE.max,
      true,
    ),
    maxRetryAttempts: clampNumber(
      src.maxRetryAttempts,
      MAX_RETRY_ATTEMPTS_RANGE.fallback,
      MAX_RETRY_ATTEMPTS_RANGE.min,
      MAX_RETRY_ATTEMPTS_RANGE.max,
      true,
    ),
    nsfw: typeof src.nsfw === 'boolean' ? src.nsfw : appSettings.rolePlay.nsfw,
    suggestedReplies:
      typeof src.suggestedReplies === 'boolean'
        ? src.suggestedReplies
        : appSettings.rolePlay.suggestedReplies,
    previewSummaries:
      typeof src.previewSummaries === 'boolean'
        ? src.previewSummaries
        : appSettings.rolePlay.previewSummaries,
  };
}

export const DEFAULT_SETTINGS: Settings = normalizeSettings({});
