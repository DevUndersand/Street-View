/**
 * Central LLM prompt templates.
 *
 * Built-in defaults live in `config/prompts.json` (system prompts, repair notes
 * and shared prompt text). User customizations are stored as a sparse JSON
 * override map under `PROMPTS_OVERRIDES_KEY` via `platform.prefs` and applied
 * live to `PROMPTS` so every caller picks them up immediately without reload.
 * Code renders templates with `<<variable>>` placeholders; literal `{{city}}`
 * tokens stay untouched for the city-tag system.
 */
import defaultPromptsConfig from '../../config/prompts.default.json';
import promptsConfig from '../../config/prompts.json';
import appSettings from '../../config/settings.json';
import { platform } from '@/platform';

export type PromptVars = Record<string, string | number>;
export type PromptOverrides = Record<string, string>;

export interface PromptEntry {
  path: string;
  /** Top-level collapsible category (e.g. `Scenes`, `Setup Wizard`). */
  category: string;
  /** Subsection label within the category (e.g. `Start`, `Opening`). */
  section: string;
  /** Prompt field label (e.g. `System Prompt`, `Repair Note`). */
  label: string;
  defaultValue: string;
}

export const PROMPTS_OVERRIDES_KEY = 'lantern.prompts.overrides.v1';

/** Immutable snapshot of the built-in defaults from `config/prompts.default.json`. */
export const DEFAULT_PROMPTS: typeof defaultPromptsConfig = JSON.parse(
  JSON.stringify(defaultPromptsConfig),
) as typeof defaultPromptsConfig;

/** Live prompt tree (`config/prompts.json` merged with any saved user JSON overrides). */
export const PROMPTS: typeof promptsConfig = JSON.parse(
  JSON.stringify(promptsConfig),
) as typeof promptsConfig;

export const APP_SETTINGS = appSettings;

const CATEGORY_MAP: Record<string, { category: string; section: string }> = {
  shared: { category: 'Core & Shared', section: 'Shared Rules' },
  bible: { category: 'Characters & Places', section: 'Character Bible' },
  character: { category: 'Characters & Places', section: 'Character' },
  place: { category: 'Characters & Places', section: 'Place' },
  minorCharacters: { category: 'Characters & Places', section: 'Place Regulars (City Editor)' },
  relationshipPrefill: { category: 'Setup Wizard', section: 'Relationship Prefill' },
  wizardMinorCharacters: { category: 'Setup Wizard', section: 'Minor Cast (New Game)' },
  wizardHome: { category: 'Setup Wizard', section: 'Homes' },
  wizardSeasonEvents: { category: 'Setup Wizard', section: 'Season Events' },
  wizardSpecialDays: { category: 'Setup Wizard', section: 'Special Days' },
  wizardCalendar: { category: 'Setup Wizard', section: 'Calendar' },
  wizardCastSummary: { category: 'Setup Wizard', section: 'Cast Summary' },
  wizardOpening: { category: 'Setup Wizard', section: 'Opening' },
  sceneContext: { category: 'Scenes', section: 'Context Selection' },
  sceneNewPlace: { category: 'Scenes', section: 'New Place' },
  sceneStart: { category: 'Scenes', section: 'Start Scene' },
  sceneNext: { category: 'Scenes', section: 'Next Beat' },
  sceneEnd: { category: 'Scenes', section: 'End Scene' },
  homeCheckIn: { category: 'Home Hub & Messaging', section: 'Home Check-In' },
  messageReply: { category: 'Home Hub & Messaging', section: 'Message Reply' },
  messageHistory: { category: 'Home Hub & Messaging', section: 'Message History' },
  spriteAppearanceTags: { category: 'Image Generation', section: 'Sprite Appearance' },
  spriteOutfitTags: { category: 'Image Generation', section: 'Sprite Outfit' },
  placeBackgroundTags: { category: 'Image Generation', section: 'Place Background' },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function humanizeSegment(segment: string): string {
  return segment
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/^./, (ch) => ch.toUpperCase());
}

function walkPromptLeaves(
  obj: Record<string, unknown>,
  prefix: string,
  out: PromptEntry[],
): void {
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') {
      const top = path.split('.')[0] ?? key;
      const rest = path.split('.').slice(1);
      const meta = CATEGORY_MAP[top];
      out.push({
        path,
        category: meta?.category ?? humanizeSegment(top),
        section: meta?.section ?? humanizeSegment(top),
        label: rest.map(humanizeSegment).join(' · ') || humanizeSegment(key),
        defaultValue: value,
      });
    } else if (isRecord(value)) {
      walkPromptLeaves(value, path, out);
    }
  }
}

/** Flat ordered list of every editable prompt leaf in `config/prompts.json`. */
export const PROMPT_ENTRIES: readonly PromptEntry[] = (() => {
  const entries: PromptEntry[] = [];
  walkPromptLeaves(DEFAULT_PROMPTS as unknown as Record<string, unknown>, '', entries);
  return entries;
})();

const DEFAULT_VALUE_BY_PATH: ReadonlyMap<string, string> = new Map(
  PROMPT_ENTRIES.map((entry) => [entry.path, entry.defaultValue]),
);

function setByPath(target: Record<string, unknown>, path: string, value: string): void {
  const parts = path.split('.');
  let cursor: Record<string, unknown> = target;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const next = cursor[parts[i]!];
    if (!isRecord(next)) return;
    cursor = next;
  }
  const leaf = parts[parts.length - 1]!;
  if (typeof cursor[leaf] === 'string') cursor[leaf] = value;
}

/** Drop unknown keys and entries equal to the built-in default. */
export function normalizePromptOverrides(raw: unknown): PromptOverrides {
  if (!isRecord(raw)) return {};
  const out: PromptOverrides = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string') continue;
    const def = DEFAULT_VALUE_BY_PATH.get(key);
    if (def === undefined || value === def) continue;
    out[key] = value;
  }
  return out;
}

/**
 * Parse imported JSON into normalized prompt overrides.
 * Accepts either a sparse dot-path map (`{ "sceneStart.systemPrompt": "..." }`)
 * or a nested `prompts.json`-shaped object.
 */
export function parsePromptOverridesJson(rawJson: string): PromptOverrides {
  const parsed: unknown = JSON.parse(rawJson);
  if (!isRecord(parsed)) {
    throw new Error('Prompt JSON must be an object.');
  }
  const flat: Record<string, unknown> = {};
  const flatten = (obj: Record<string, unknown>, prefix: string): void => {
    for (const [key, value] of Object.entries(obj)) {
      const path = prefix ? `${prefix}.${key}` : key;
      if (typeof value === 'string') flat[path] = value;
      else if (isRecord(value)) flatten(value, path);
    }
  };
  flatten(parsed, '');
  return normalizePromptOverrides(flat);
}

/** Apply overrides onto the live `PROMPTS` object (resetting unspecified keys to defaults). */
export function applyPromptOverrides(overrides: PromptOverrides): void {
  const normalized = normalizePromptOverrides(overrides);
  const target = PROMPTS as unknown as Record<string, unknown>;
  for (const entry of PROMPT_ENTRIES) {
    setByPath(target, entry.path, normalized[entry.path] ?? entry.defaultValue);
  }
}

/** Load saved prompt overrides from `platform.prefs` (never throws). */
export function loadPromptOverrides(): PromptOverrides {
  try {
    const raw = platform.prefs.getItem(PROMPTS_OVERRIDES_KEY);
    if (!raw) return {};
    return normalizePromptOverrides(JSON.parse(raw));
  } catch {
    return {};
  }
}

/** Save prompt overrides as JSON and apply them immediately to `PROMPTS`. */
export function savePromptOverrides(overrides: PromptOverrides): PromptOverrides {
  const normalized = normalizePromptOverrides(overrides);
  if (Object.keys(normalized).length === 0) {
    platform.prefs.removeItem(PROMPTS_OVERRIDES_KEY);
  } else {
    platform.prefs.setItem(PROMPTS_OVERRIDES_KEY, JSON.stringify(normalized, null, 2));
  }
  applyPromptOverrides(normalized);
  return normalized;
}

/** Restore every prompt back to its built-in default and clear persisted JSON. */
export function resetAllPromptOverrides(): void {
  savePromptOverrides({});
}

/** Build the effective prompt text map (default + override) for editing. */
export function getEffectivePromptsMap(
  overrides: PromptOverrides = loadPromptOverrides(),
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of PROMPT_ENTRIES) {
    out[entry.path] = overrides[entry.path] ?? entry.defaultValue;
  }
  return out;
}

/** Build a nested JSON object mirroring `config/prompts.json` (for export). */
export function buildPromptsExportObject(
  overrides: PromptOverrides = loadPromptOverrides(),
): typeof promptsConfig {
  const copy = JSON.parse(JSON.stringify(DEFAULT_PROMPTS)) as typeof promptsConfig;
  const target = copy as unknown as Record<string, unknown>;
  const normalized = normalizePromptOverrides(overrides);
  for (const [path, value] of Object.entries(normalized)) {
    setByPath(target, path, value);
  }
  return copy;
}

/** List unique `<<placeholder>>` names appearing in a prompt template. */
export function extractPromptPlaceholders(template: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const match of template.matchAll(/<<([a-zA-Z0-9_]+)>>/g)) {
    const name = match[1]!;
    if (seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

// Apply any persisted user overrides immediately on module initialization.
applyPromptOverrides(loadPromptOverrides());

function sharedPromptVars(): PromptVars {
  return {
    cityTagRule: PROMPTS.shared.cityTagRule,
    jsonOnlyRule: PROMPTS.shared.jsonOnlyRule,
    noMetaRule: PROMPTS.shared.noMetaRule,
    proseRule: PROMPTS.shared.proseRule,
  };
}

/** Replace `<<name>>` placeholders with variable values (leaves `{{city}}` alone). */
export function renderPrompt(template: string, vars: PromptVars = {}): string {
  const merged: PromptVars = { ...sharedPromptVars(), ...vars };
  return template.replace(/<<([a-zA-Z0-9_]+)>>/g, (match, key: string) => {
    const value = merged[key];
    return value === undefined ? match : String(value);
  });
}

export function characterContentRule(nsfw: boolean): string {
  return nsfw ? PROMPTS.shared.contentRules.mature : PROMPTS.shared.contentRules.pg13;
}
