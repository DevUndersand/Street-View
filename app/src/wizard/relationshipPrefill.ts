/**
 * "Ask AI to pre-decide relationships" (GDD §04 step 7, TDD §09 Relationship
 * prefill): a two-phase background helper for the Relationships step.
 *
 * Phase 1 — deciding: one model call picks which unordered pairs of selected
 * major characters plausibly already know each other (`knownPairs`).
 * Phase 2 — summarizing pair N of M: for every chosen pair, one model call
 * writes both directions' status + one-sentence summary (`pairs`).
 *
 * The full RelationshipPrefillDto is:
 *   { knownPairs: { a, b }[], pairs: { a, b, aSeesB, bSeesA }[] }
 * Candidate pairs are unique unordered pairs of selected cast ids; direction
 * summaries are one sentence-ish (≤ 240 chars). Nothing is applied to the
 * wizard draft here — the Relationships step confirms before replacing manual
 * details and applies the completed result.
 */
import type { ChatMessage } from '@/ai/provider';
import { requestStructured } from '@/ai/modelRequest';
import { stripToJsonObject } from '@/ai/modelJson';
import { PROMPTS, renderPrompt } from '@/ai/prompts';
import type { EngineConnection } from '@/engine/connections';
import type { Settings } from '@/schemas';
import type { CharacterBible } from '@/characters/bible';
import { renderCharacterProfileMarkup } from '@/templates/characterProfile';
import {
  RELATIONSHIP_DETAILS_MAX,
  RELATIONSHIP_STATUSES,
  RELATIONSHIP_SUMMARY_MAX,
  isRelationshipStatus,
  normalizeRelationshipDetails,
  normalizeRelationshipSummary,
  type RelationshipSetting,
  type RelationshipStatus,
} from './setup';

export interface PrefillCastMember {
  id: string;
  name: string;
  bible: CharacterBible;
}

export interface RelationshipPairIds {
  a: string;
  b: string;
}

export interface RelationshipDecidedPair extends RelationshipPairIds {
  aStatus: RelationshipStatus;
  bStatus: RelationshipStatus;
}

export interface RelationshipPrefillPair extends RelationshipPairIds {
  aSeesB: RelationshipSetting;
  bSeesA: RelationshipSetting;
}

/** Full prefill result (TDD §09 RelationshipPrefillDto). */
export interface RelationshipPrefillResult {
  knownPairs: RelationshipDecidedPair[];
  pairs: RelationshipPrefillPair[];
}

export type RelationshipPrefillProgress =
  { phase: 'deciding' } | { phase: 'summarizing'; index: number; total: number };

/** Every unordered candidate pair among the unique selected cast ids. */
export function candidateRelationshipPairs(ids: readonly string[]): RelationshipPairIds[] {
  const unique = [...new Set(ids)];
  const pairs: RelationshipPairIds[] = [];
  for (let i = 0; i < unique.length; i += 1) {
    for (let j = i + 1; j < unique.length; j += 1) {
      pairs.push({ a: unique[i]!, b: unique[j]! });
    }
  }
  return pairs;
}

function pairKey(a: string, b: string): string {
  return a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
}

function parseJsonRecord(reply: string): Record<string, unknown> {
  let raw: unknown;
  try {
    raw = JSON.parse(stripToJsonObject(reply));
  } catch {
    throw new Error('The reply was not valid JSON.');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('The reply must be a JSON object.');
  }
  return raw as Record<string, unknown>;
}

const STATUS_LIST = RELATIONSHIP_STATUSES.join(', ');

/* ------------------------------------------------------------- phase 1: decide */

export function relationshipDecideSystemPrompt(): string {
  return renderPrompt(PROMPTS.relationshipPrefill.decideSystemPrompt, {
    statusList: STATUS_LIST,
  });
}

export function relationshipDecideRepairNote(): string {
  return renderPrompt(PROMPTS.relationshipPrefill.decideRepairNote, {
    statusList: STATUS_LIST,
  });
}

function characterMarkup(member: PrefillCastMember): string {
  return [
    `<!-- id: ${member.id} -->`,
    renderCharacterProfileMarkup(member.bible, { name: member.name }),
  ].join('\n');
}

export const RELATIONSHIP_DENSITY_MIN = 1;
export const RELATIONSHIP_DENSITY_MAX = 5;
export const DEFAULT_RELATIONSHIP_DENSITY = 3;

export interface RelationshipDensityMeta {
  level: number;
  label: string;
  description: string;
  minRatio: number;
  maxRatio: number;
}

export const RELATIONSHIP_DENSITY_LEVELS: Record<number, RelationshipDensityMeta> = {
  1: {
    level: 1,
    label: 'Sparse',
    description: 'Mostly strangers — keep only the strongest, most obvious existing ties.',
    minRatio: 0.1,
    maxRatio: 0.18,
  },
  2: {
    level: 2,
    label: 'Light',
    description: 'A few small pockets of characters who already know each other.',
    minRatio: 0.2,
    maxRatio: 0.3,
  },
  3: {
    level: 3,
    label: 'Balanced',
    description: 'A natural social web with overlapping friends, coworkers, rivals, and acquaintances.',
    minRatio: 0.32,
    maxRatio: 0.45,
  },
  4: {
    level: 4,
    label: 'Interconnected',
    description: 'A tight-knit community where most characters share multiple plausible ties.',
    minRatio: 0.5,
    maxRatio: 0.65,
  },
  5: {
    level: 5,
    label: 'Everyone knows everyone',
    description: 'Small-town energy — nearly everyone has history, overlap, or a strong impression of most others.',
    minRatio: 0.72,
    maxRatio: 0.9,
  },
};

export function normalizeRelationshipDensity(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_RELATIONSHIP_DENSITY;
  return Math.min(RELATIONSHIP_DENSITY_MAX, Math.max(RELATIONSHIP_DENSITY_MIN, Math.round(value)));
}

export function relationshipDensityMeta(value: number | undefined): RelationshipDensityMeta {
  const level = normalizeRelationshipDensity(value);
  return RELATIONSHIP_DENSITY_LEVELS[level] ?? RELATIONSHIP_DENSITY_LEVELS[DEFAULT_RELATIONSHIP_DENSITY]!;
}

/** Soft suggested pair-count window for a given density level and candidate pair count. */
export function relationshipDensityTargetRange(
  totalPairs: number,
  density: number | undefined,
): { min: number; max: number } {
  const total = Math.max(0, Math.trunc(totalPairs));
  if (total === 0) return { min: 0, max: 0 };
  const meta = relationshipDensityMeta(density);
  const min = Math.max(1, Math.min(total, Math.round(total * meta.minRatio)));
  const max = Math.max(min, Math.min(total, Math.round(total * meta.maxRatio)));
  return { min, max };
}

export interface RelationshipCityContext {
  cityName?: string;
  premise?: string;
  tone?: string;
  pace?: string;
}

function compactCharacterMarkup(member: PrefillCastMember): string {
  const name = member.bible.name.trim() || member.name.trim() || member.id;
  const metaParts: string[] = [];
  if (member.bible.age !== null && member.bible.age !== undefined) {
    metaParts.push(String(member.bible.age));
  }
  if (member.bible.pronouns.trim()) metaParts.push(member.bible.pronouns.trim());
  const header =
    metaParts.length > 0 ? `### ${name} (${metaParts.join(', ')})` : `### ${name}`;
  const lines = [`<!-- id: ${member.id} -->`, header];
  const bio = member.bible.bio.trim();
  const personality = member.bible.personality.trim();
  if (bio) lines.push(`* **Bio:** ${bio}`);
  if (personality) lines.push(`* **Personality:** ${personality}`);
  return lines.join('\n');
}

function cityContextMarkup(city: RelationshipCityContext | undefined): string {
  if (!city) return '';
  const lines: string[] = [];
  if (city.premise?.trim()) lines.push(`**Premise:** ${city.premise.trim()}`);
  if (city.tone?.trim()) lines.push(`**Tone:** ${city.tone.trim()}`);
  if (city.pace?.trim()) lines.push(`**Pace:** ${city.pace.trim()}`);
  if (lines.length === 0) return '';
  return ['## City & Style', '', ...lines].join('\n');
}

export function relationshipDecideUserMessage(
  cast: readonly PrefillCastMember[],
  allowedPairs: readonly RelationshipPairIds[],
  density: number = DEFAULT_RELATIONSHIP_DENSITY,
  city?: RelationshipCityContext,
): string {
  const charactersMarkup = cast.map(compactCharacterMarkup).join('\n\n');
  const allowedPairsMarkup = allowedPairs.map((pair) => `* a: ${pair.a} | b: ${pair.b}`).join('\n');
  const meta = relationshipDensityMeta(density);
  const target = relationshipDensityTargetRange(allowedPairs.length, density);
  const targetLine =
    allowedPairs.length > 0
      ? `Aim for roughly ${target.min}–${target.max} of the ${allowedPairs.length} allowed pairs when plausible (soft target, not a hard limit).`
      : '';
  const cityBlock = cityContextMarkup(city);
  return [
    ...(cityBlock ? [cityBlock, ''] : []),
    '## Selected Cast',
    '',
    charactersMarkup,
    '',
    '## Interconnectedness',
    '',
    `**Target:** ${meta.label} (${meta.level}/${RELATIONSHIP_DENSITY_MAX})`,
    meta.description,
    ...(targetLine ? [targetLine] : []),
    '',
    '## Allowed Pairs',
    '',
    allowedPairsMarkup,
  ].join('\n');
}

export function relationshipDecideMessages(
  cast: readonly PrefillCastMember[],
  allowedPairs: readonly RelationshipPairIds[],
  density: number = DEFAULT_RELATIONSHIP_DENSITY,
  city?: RelationshipCityContext,
): ChatMessage[] {
  return [
    { role: 'system', content: relationshipDecideSystemPrompt() },
    { role: 'user', content: relationshipDecideUserMessage(cast, allowedPairs, density, city) },
  ];
}

/**
 * Validate `{ "knownPairs": [{ a, b, aStatus, bStatus }] }` against the allowed candidate pairs.
 * Pairs come back in the allowed pair's orientation (swapping `aStatus`/`bStatus` when needed);
 * unknown ids/pairs, invalid statuses, self-pairs and duplicate unordered pairs are rejected.
 */
export function parseRelationshipDecide(
  reply: string,
  allowedPairs: readonly RelationshipPairIds[],
): RelationshipDecidedPair[] {
  const record = parseJsonRecord(reply);
  if (!Array.isArray(record.knownPairs)) {
    throw new Error('The reply must include a "knownPairs" array.');
  }
  const allowed = new Map<string, RelationshipPairIds>();
  for (const pair of allowedPairs) allowed.set(pairKey(pair.a, pair.b), pair);
  const seen = new Set<string>();
  const known: RelationshipDecidedPair[] = [];
  for (const item of record.knownPairs) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('Each known pair must be an object with "a", "b", "aStatus", and "bStatus".');
    }
    const entry = item as Record<string, unknown>;
    const a = typeof entry.a === 'string' ? entry.a.trim() : '';
    const b = typeof entry.b === 'string' ? entry.b.trim() : '';
    if (!a || !b || a === b) {
      throw new Error('Each known pair needs two different character ids.');
    }
    if (!isRelationshipStatus(entry.aStatus)) {
      throw new Error(`Pair ${a} / ${b} aStatus must be one of: ${STATUS_LIST}.`);
    }
    if (!isRelationshipStatus(entry.bStatus)) {
      throw new Error(`Pair ${a} / ${b} bStatus must be one of: ${STATUS_LIST}.`);
    }
    const key = pairKey(a, b);
    const canonical = allowed.get(key);
    if (!canonical) {
      throw new Error(`The pair ${a} / ${b} is not an allowed pair of selected characters.`);
    }
    if (seen.has(key)) {
      throw new Error(`The pair ${canonical.a} / ${canonical.b} was listed more than once.`);
    }
    seen.add(key);
    const swapped = a !== canonical.a;
    known.push({
      a: canonical.a,
      b: canonical.b,
      aStatus: (swapped ? entry.bStatus : entry.aStatus) as RelationshipStatus,
      bStatus: (swapped ? entry.aStatus : entry.bStatus) as RelationshipStatus,
    });
  }
  return known;
}

/* ------------------------------------------------------- phase 2: one pair */

export function relationshipPairSystemPrompt(): string {
  return renderPrompt(PROMPTS.relationshipPrefill.pairSystemPrompt, {
    statusList: STATUS_LIST,
    summaryMax: RELATIONSHIP_SUMMARY_MAX,
    detailsMax: RELATIONSHIP_DETAILS_MAX,
  });
}

export function relationshipPairRepairNote(): string {
  return renderPrompt(PROMPTS.relationshipPrefill.pairRepairNote, {
    statusList: STATUS_LIST,
    summaryMax: RELATIONSHIP_SUMMARY_MAX,
    detailsMax: RELATIONSHIP_DETAILS_MAX,
  });
}

export interface RelationshipPairContext {
  aStatus?: RelationshipStatus;
  bStatus?: RelationshipStatus;
  /** Compact summary lines of A's and B's other decided connections to avoid contradictions. */
  otherConnections?: readonly string[];
}

export function relationshipPairUserMessage(
  a: PrefillCastMember,
  b: PrefillCastMember,
  context: RelationshipPairContext = {},
): string {
  const sections = ['## Character A', '', characterMarkup(a), '', '## Character B', '', characterMarkup(b)];
  if (context.aStatus && context.bStatus) {
    sections.push(
      '',
      '## Assigned Statuses',
      '',
      `* **${a.name} → ${b.name}:** ${context.aStatus}`,
      `* **${b.name} → ${a.name}:** ${context.bStatus}`,
    );
  }
  if (context.otherConnections && context.otherConnections.length > 0) {
    sections.push('', '## Other Connections', '', ...context.otherConnections.map((line) => `* ${line}`));
  }
  return sections.join('\n');
}

export function relationshipPairMessages(
  a: PrefillCastMember,
  b: PrefillCastMember,
  context: RelationshipPairContext = {},
): ChatMessage[] {
  return [
    { role: 'system', content: relationshipPairSystemPrompt() },
    { role: 'user', content: relationshipPairUserMessage(a, b, context) },
  ];
}

function parseDirection(
  raw: unknown,
  label: string,
  lockedStatus?: RelationshipStatus,
): RelationshipSetting {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${label} must be an object with "status", "summary" and "details".`);
  }
  const record = raw as Record<string, unknown>;
  const status = lockedStatus ?? record.status;
  if (!isRelationshipStatus(status)) {
    throw new Error(`${label}.status must be one of: ${STATUS_LIST}.`);
  }
  if (record.summary !== undefined && typeof record.summary !== 'string') {
    throw new Error(`${label}.summary must be a string.`);
  }
  if (record.details !== undefined && typeof record.details !== 'string') {
    throw new Error(`${label}.details must be a string.`);
  }
  return {
    status: status as RelationshipStatus,
    summary: normalizeRelationshipSummary(record.summary ?? ''),
    details: normalizeRelationshipDetails(record.details ?? ''),
  };
}

/** Validate `{ "aSeesB": {...}, "bSeesA": {...} }` for one unordered pair. */
export function parseRelationshipPair(
  reply: string,
  pair: RelationshipPairIds & { aStatus?: RelationshipStatus; bStatus?: RelationshipStatus },
): RelationshipPrefillPair {
  const record = parseJsonRecord(reply);
  return {
    a: pair.a,
    b: pair.b,
    aSeesB: parseDirection(record.aSeesB, 'aSeesB', pair.aStatus),
    bSeesA: parseDirection(record.bSeesA, 'bSeesA', pair.bStatus),
  };
}

function otherConnectionsForPair(
  pair: RelationshipDecidedPair,
  allKnownPairs: readonly RelationshipDecidedPair[],
  byId: ReadonlyMap<string, PrefillCastMember>,
): string[] {
  const lines: string[] = [];
  for (const other of allKnownPairs) {
    if (other.a === pair.a && other.b === pair.b) continue;
    const nameOf = (id: string) => byId.get(id)?.name ?? id;
    if (other.a === pair.a || other.b === pair.a) {
      const targetId = other.a === pair.a ? other.b : other.a;
      const status = other.a === pair.a ? other.aStatus : other.bStatus;
      lines.push(`${nameOf(pair.a)} → ${nameOf(targetId)}: ${status}`);
    } else if (other.a === pair.b || other.b === pair.b) {
      const targetId = other.a === pair.b ? other.b : other.a;
      const status = other.a === pair.b ? other.aStatus : other.bStatus;
      lines.push(`${nameOf(pair.b)} → ${nameOf(targetId)}: ${status}`);
    }
  }
  return lines;
}

/* --------------------------------------------------------------- orchestration */

export interface PrefillRelationshipsParams {
  connection: EngineConnection;
  settings: Settings;
  /** Selected cast in library order; at least two distinct members expected. */
  cast: readonly PrefillCastMember[];
  /** Soft interconnectedness target (1 = Sparse, 3 = Balanced, 5 = Everyone knows everyone). */
  density?: number;
  /** Optional compact city/tone/pace context for Phase 1. */
  city?: RelationshipCityContext;
  signal: AbortSignal;
  onProgress?: (progress: RelationshipPrefillProgress) => void;
}

/**
 * Run the two-phase relationship prefill. Throws on model/network/validation
 * failure or abort; returns the full DTO with pairs in cast/candidate order.
 */
export async function prefillRelationships({
  connection,
  settings,
  cast,
  density = DEFAULT_RELATIONSHIP_DENSITY,
  city,
  signal,
  onProgress,
}: PrefillRelationshipsParams): Promise<RelationshipPrefillResult> {
  const ids = cast.map((member) => member.id);
  const allowedPairs = candidateRelationshipPairs(ids);
  if (allowedPairs.length === 0) return { knownPairs: [], pairs: [] };
  const byId = new Map(cast.map((member) => [member.id, member]));

  onProgress?.({ phase: 'deciding' });
  const knownPairs = await requestStructured<RelationshipDecidedPair[]>({
    connection,
    settings,
    signal,
    messages: relationshipDecideMessages(cast, allowedPairs, density, city),
    repairNote: relationshipDecideRepairNote(),
    parse: (reply) => parseRelationshipDecide(reply, allowedPairs),
  });

  const pairs: RelationshipPrefillPair[] = [];
  for (let index = 0; index < knownPairs.length; index += 1) {
    const pair = knownPairs[index]!;
    const a = byId.get(pair.a);
    const b = byId.get(pair.b);
    if (!a || !b) throw new Error('A proposed relationship references an unknown character.');
    onProgress?.({ phase: 'summarizing', index: index + 1, total: knownPairs.length });
    const otherConnections = otherConnectionsForPair(pair, knownPairs, byId);
    const parsed = await requestStructured<RelationshipPrefillPair>({
      connection,
      settings,
      signal,
      messages: relationshipPairMessages(a, b, {
        aStatus: pair.aStatus,
        bStatus: pair.bStatus,
        otherConnections,
      }),
      repairNote: relationshipPairRepairNote(),
      parse: (reply) => parseRelationshipPair(reply, pair),
    });
    pairs.push(parsed);
  }

  return { knownPairs: knownPairs.map((pair) => ({ ...pair })), pairs };
}

/**
 * Normalize a completed prefill result into the draft relationship map shape
 * (only selected cast ids; pairs orientation as returned). Used by Review/tests.
 */
export function relationshipsFromPrefill(
  result: RelationshipPrefillResult,
  selectedIds: readonly string[],
): Record<string, Record<string, RelationshipSetting>> {
  const selected = new Set(selectedIds);
  const map: Record<string, Record<string, RelationshipSetting>> = {};
  for (const pair of result.pairs) {
    if (!selected.has(pair.a) || !selected.has(pair.b) || pair.a === pair.b) continue;
    map[pair.a] = { ...(map[pair.a] ?? {}), [pair.b]: { ...pair.aSeesB } };
    map[pair.b] = { ...(map[pair.b] ?? {}), [pair.a]: { ...pair.bSeesA } };
  }
  return map;
}
