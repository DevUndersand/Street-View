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

export interface RelationshipPrefillPair extends RelationshipPairIds {
  aSeesB: RelationshipSetting;
  bSeesA: RelationshipSetting;
}

/** Full prefill result (TDD §09 RelationshipPrefillDto). */
export interface RelationshipPrefillResult {
  knownPairs: RelationshipPairIds[];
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
  return PROMPTS.relationshipPrefill.decideSystemPrompt;
}

function characterMarkup(member: PrefillCastMember): string {
  return [
    `<!-- id: ${member.id} -->`,
    renderCharacterProfileMarkup(member.bible, { name: member.name }),
  ].join('\n');
}

export function relationshipDecideUserMessage(
  cast: readonly PrefillCastMember[],
  allowedPairs: readonly RelationshipPairIds[],
): string {
  const charactersMarkup = cast.map(characterMarkup).join('\n\n');
  const allowedPairsMarkup = allowedPairs.map((pair) => `* a: ${pair.a} | b: ${pair.b}`).join('\n');
  return [
    '## Selected Cast',
    '',
    charactersMarkup,
    '',
    '## Allowed Pairs',
    '',
    allowedPairsMarkup,
  ].join('\n');
}

export function relationshipDecideMessages(
  cast: readonly PrefillCastMember[],
  allowedPairs: readonly RelationshipPairIds[],
): ChatMessage[] {
  return [
    { role: 'system', content: relationshipDecideSystemPrompt() },
    { role: 'user', content: relationshipDecideUserMessage(cast, allowedPairs) },
  ];
}

/**
 * Validate `{ "knownPairs": [{ a, b }] }` against the allowed candidate pairs.
 * Pairs come back in the allowed pair's orientation; unknown ids/pairs,
 * self-pairs and duplicate unordered pairs are rejected.
 */
export function parseRelationshipDecide(
  reply: string,
  allowedPairs: readonly RelationshipPairIds[],
): RelationshipPairIds[] {
  const record = parseJsonRecord(reply);
  if (!Array.isArray(record.knownPairs)) {
    throw new Error('The reply must include a "knownPairs" array.');
  }
  const allowed = new Map<string, RelationshipPairIds>();
  for (const pair of allowedPairs) allowed.set(pairKey(pair.a, pair.b), pair);
  const seen = new Set<string>();
  const known: RelationshipPairIds[] = [];
  for (const item of record.knownPairs) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('Each known pair must be an object with "a" and "b".');
    }
    const entry = item as Record<string, unknown>;
    const a = typeof entry.a === 'string' ? entry.a.trim() : '';
    const b = typeof entry.b === 'string' ? entry.b.trim() : '';
    if (!a || !b || a === b) {
      throw new Error('Each known pair needs two different character ids.');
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
    known.push({ ...canonical });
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
    summaryMax: RELATIONSHIP_SUMMARY_MAX,
    detailsMax: RELATIONSHIP_DETAILS_MAX,
  });
}

export function relationshipPairUserMessage(a: PrefillCastMember, b: PrefillCastMember): string {
  return [
    '## Character A',
    '',
    characterMarkup(a),
    '',
    '## Character B',
    '',
    characterMarkup(b),
  ].join('\n');
}

export function relationshipPairMessages(
  a: PrefillCastMember,
  b: PrefillCastMember,
): ChatMessage[] {
  return [
    { role: 'system', content: relationshipPairSystemPrompt() },
    { role: 'user', content: relationshipPairUserMessage(a, b) },
  ];
}

function parseDirection(raw: unknown, label: string): RelationshipSetting {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${label} must be an object with "status", "summary" and "details".`);
  }
  const record = raw as Record<string, unknown>;
  if (!isRelationshipStatus(record.status)) {
    throw new Error(`${label}.status must be one of: ${STATUS_LIST}.`);
  }
  if (record.summary !== undefined && typeof record.summary !== 'string') {
    throw new Error(`${label}.summary must be a string.`);
  }
  if (record.details !== undefined && typeof record.details !== 'string') {
    throw new Error(`${label}.details must be a string.`);
  }
  return {
    status: record.status as RelationshipStatus,
    summary: normalizeRelationshipSummary(record.summary ?? ''),
    details: normalizeRelationshipDetails(record.details ?? ''),
  };
}

/** Validate `{ "aSeesB": {...}, "bSeesA": {...} }` for one unordered pair. */
export function parseRelationshipPair(
  reply: string,
  pair: RelationshipPairIds,
): RelationshipPrefillPair {
  const record = parseJsonRecord(reply);
  return {
    a: pair.a,
    b: pair.b,
    aSeesB: parseDirection(record.aSeesB, 'aSeesB'),
    bSeesA: parseDirection(record.bSeesA, 'bSeesA'),
  };
}

/* --------------------------------------------------------------- orchestration */

export interface PrefillRelationshipsParams {
  connection: EngineConnection;
  settings: Settings;
  /** Selected cast in library order; at least two distinct members expected. */
  cast: readonly PrefillCastMember[];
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
  signal,
  onProgress,
}: PrefillRelationshipsParams): Promise<RelationshipPrefillResult> {
  const ids = cast.map((member) => member.id);
  const allowedPairs = candidateRelationshipPairs(ids);
  if (allowedPairs.length === 0) return { knownPairs: [], pairs: [] };
  const byId = new Map(cast.map((member) => [member.id, member]));

  onProgress?.({ phase: 'deciding' });
  const knownPairs = await requestStructured<RelationshipPairIds[]>({
    connection,
    settings,
    signal,
    messages: relationshipDecideMessages(cast, allowedPairs),
    repairNote: PROMPTS.relationshipPrefill.decideRepairNote,
    parse: (reply) => parseRelationshipDecide(reply, allowedPairs),
  });

  const pairs: RelationshipPrefillPair[] = [];
  for (let index = 0; index < knownPairs.length; index += 1) {
    const pair = knownPairs[index]!;
    const a = byId.get(pair.a);
    const b = byId.get(pair.b);
    if (!a || !b) throw new Error('A proposed relationship references an unknown character.');
    onProgress?.({ phase: 'summarizing', index: index + 1, total: knownPairs.length });
    const parsed = await requestStructured<RelationshipPrefillPair>({
      connection,
      settings,
      signal,
      messages: relationshipPairMessages(a, b),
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
