/**
 * End-of-season rollover (Phase 2 runtime wiring).
 *
 * Detects when the in-game date has passed `snapshot.city.importantDatesGeneratedThrough`,
 * records a deterministic `SeasonSummary` recap for the finished season on
 * `save.seasonSummaries`, and generates the next season's local events (reusing
 * `PROMPTS.wizardSeasonEvents` + `validateGeneratedLocalEvents`) before advancing
 * `importantDatesGeneratedThrough`.
 */
import { requestStructured } from '@/ai/modelRequest';
import { stripToJsonObject } from '@/ai/modelJson';
import { PROMPTS, renderPrompt } from '@/ai/prompts';
import type { ChatMessage } from '@/ai/provider';
import { normalizeCalendarDate } from '@/characters/calendar';
import { dateForRunDay } from '@/characters/schedule';
import {
  IMPORTANT_DATE_LIMITS,
  SEASON_LABELS,
  activeSeasonNote,
  isSeasonId,
  mergeImportantDates,
  nextSeason,
  pickSeasonEventSlots,
  seasonForDate,
  seasonWindow,
  validateGeneratedLocalEvents,
  type AssignedEventSlot,
  type ImportantDate,
  type SeasonId,
  type SeasonSummary,
  type SeasonWindow,
} from '@/city/calendarDates';
import { isPublicPlace } from '@/city/city';
import { resolveCityTag } from '@/city/cityTag';
import type { EngineConnection } from '@/engine/connections';
import type { GameSave } from '@/repositories/saveRepo';
import type { Settings } from '@/schemas';

export const SEASON_SUMMARY_MAX = 800;

export interface SeasonRolloverPlan {
  previousSeason: SeasonId;
  previousYear: number;
  window: SeasonWindow;
  assignedSlots: AssignedEventSlot[];
  occupiedDates: ImportantDate[];
  priorTitles: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Normalize optional persisted `SeasonSummary[]` safely. */
export function normalizeSeasonSummaries(raw: unknown): SeasonSummary[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: SeasonSummary[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!isRecord(item)) continue;
    if (!isSeasonId(item.season)) continue;
    if (typeof item.year !== 'number' || !Number.isFinite(item.year)) continue;
    if (typeof item.summary !== 'string' || !item.summary.trim()) continue;
    const year = Math.trunc(item.year);
    const key = `${item.season}:${year}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      season: item.season,
      year,
      summary: item.summary.trim().slice(0, SEASON_SUMMARY_MAX),
    });
  }
  return out.length > 0 ? out : undefined;
}

/** Return a rollover plan when the current run date has passed `importantDatesGeneratedThrough`. */
export function needsSeasonRollover(save: GameSave): SeasonRolloverPlan | null {
  const generatedThrough = normalizeCalendarDate(
    save.snapshot.city.importantDatesGeneratedThrough,
  );
  if (!generatedThrough) return null;

  const currentDate = dateForRunDay(save.snapshot.startDate, save.clock.day);
  if (currentDate <= generatedThrough) return null;

  const previousSeason = seasonForDate(generatedThrough);
  const generatedYear = Number(generatedThrough.slice(0, 4)) || 2026;
  const previousYear =
    previousSeason === 'winter' && generatedThrough.slice(5, 7) !== '12'
      ? generatedYear - 1
      : generatedYear;

  const upcoming = nextSeason(previousSeason, previousYear);
  const currentSeason = seasonForDate(currentDate);
  const currentYear = Number(currentDate.slice(0, 4)) || upcoming.year;
  const targetYear =
    currentSeason === 'winter' && currentDate.slice(5, 7) !== '12'
      ? currentYear - 1
      : currentYear;
  const window = seasonWindow(currentSeason, targetYear);

  const cityName = save.snapshot.city.cityName;
  const existingDates = mergeImportantDates(
    save.snapshot.city.importantDates,
    save.snapshot.cast,
    cityName,
  );
  const assignedSlots = pickSeasonEventSlots(window.startDate, window.endDate, existingDates, {
    seed: `${save.id}:${window.season}:${window.year}`,
  });
  const priorTitles = (save.snapshot.city.importantDates ?? [])
    .filter((entry) => entry.kind === 'local_event')
    .map((entry) => entry.title)
    .filter(Boolean);

  return {
    previousSeason,
    previousYear,
    window,
    assignedSlots,
    occupiedDates: existingDates,
    priorTitles,
  };
}

/** Build a compact, deterministic recap for the season that just ended. */
export function buildSeasonSummary(
  save: GameSave,
  previousSeason: SeasonId,
  previousYear: number,
  cityName: string,
): SeasonSummary {
  const label = `${SEASON_LABELS[previousSeason]} ${previousYear}`;
  const parts: string[] = [`${label} in ${cityName} came to a close.`];

  const metCast = save.snapshot.castIds
    .map((id) => save.snapshot.cast[id])
    .filter((member): member is NonNullable<typeof member> => Boolean(member?.metProtagonist))
    .map((member) => resolveCityTag(member.name.trim(), cityName))
    .filter(Boolean);
  if (metCast.length > 0) {
    const names = metCast.slice(0, 4).join(', ');
    parts.push(`Key connections: ${names}${metCast.length > 4 ? ` (+${metCast.length - 4} more)` : ''}.`);
  }

  const facts = (save.storyFacts ?? [])
    .map((fact) => resolveCityTag(fact.trim(), cityName))
    .filter(Boolean)
    .slice(-3);
  if (facts.length > 0) {
    parts.push(`Notable moments: ${facts.join(' ')}`);
  } else if (save.lastSceneRecap?.trim()) {
    parts.push(`Most recently: ${resolveCityTag(save.lastSceneRecap.trim(), cityName)}`);
  }

  return {
    season: previousSeason,
    year: previousYear,
    summary: parts.join(' ').slice(0, SEASON_SUMMARY_MAX),
  };
}

/** Build the focused `wizardSeasonEvents` messages for a runtime season rollover. */
export function buildSeasonRolloverMessages(
  save: GameSave,
  plan: SeasonRolloverPlan,
): ChatMessage[] {
  const snapshot = save.snapshot;
  const cityName = snapshot.city.cityName.trim() || 'the city';
  const seasonLabel = SEASON_LABELS[plan.window.season];
  const note = activeSeasonNote(snapshot.city.seasonNotes, plan.window.startDate);

  const cityLines = [
    '## City & Style',
    '',
    `**Premise:** ${resolveCityTag(snapshot.city.premise, cityName)}`,
    `**Season:** ${seasonLabel} ${plan.window.year}`,
    ...(note ? [`**${seasonLabel} in ${cityName}:** ${resolveCityTag(note, cityName)}`] : []),
  ];

  const places = snapshot.city.places
    .filter((place) => isPublicPlace(place))
    .map(
      (place) =>
        `\`${place.id}\` — ${resolveCityTag(place.name, cityName)}: ${resolveCityTag(place.summary, cityName)}`,
    );

  const occupiedLines = plan.occupiedDates.map(
    (entry) => `${entry.month}/${entry.day} (${entry.scale}) — ${resolveCityTag(entry.title, cityName)}`,
  );

  const assignedLines = plan.assignedSlots.map(
    (slot) =>
      `${slot.date} (${slot.weekday}, ${slot.scale}${slot.isWeekend ? ' weekend' : ' midweek'})`,
  );

  const sections = [
    cityLines.join('\n'),
    `## Selected Places\n\n${places.length > 0 ? places.map((l) => `* ${l}`).join('\n') : 'None.'}`,
    `## Occupied Dates\n\n${occupiedLines.length > 0 ? occupiedLines.map((l) => `* ${l}`).join('\n') : 'None.'}`,
    `## Prior Event Titles\n\n${plan.priorTitles.length > 0 ? plan.priorTitles.map((l) => `* ${l}`).join('\n') : 'None.'}`,
    `## Assigned Dates\n\n${assignedLines.map((l) => `* ${l}`).join('\n')}`,
  ];

  return [
    {
      role: 'system',
      content: renderPrompt(PROMPTS.wizardSeasonEvents.systemPrompt, {
        titleMax: IMPORTANT_DATE_LIMITS.title,
        detailMax: IMPORTANT_DATE_LIMITS.detail,
      }),
    },
    {
      role: 'user',
      content: sections.join('\n\n'),
    },
  ];
}

/** Commit generated events, the advanced `importantDatesGeneratedThrough` cursor, and the season summary. */
export function applySeasonRollover(
  save: GameSave,
  plan: SeasonRolloverPlan,
  newEvents: readonly ImportantDate[],
  summary: SeasonSummary,
): GameSave {
  const existing = save.snapshot.city.importantDates ?? [];
  const seenIds = new Set(existing.map((entry) => entry.id));
  const mergedDates = [...existing];
  for (const event of newEvents) {
    if (seenIds.has(event.id)) continue;
    seenIds.add(event.id);
    mergedDates.push(event);
  }

  const prevSummaries = save.seasonSummaries ?? [];
  const alreadySummarized = prevSummaries.some(
    (item) => item.season === summary.season && item.year === summary.year,
  );
  const nextSummaries = alreadySummarized ? prevSummaries : [...prevSummaries, summary];

  return {
    ...save,
    snapshot: {
      ...save.snapshot,
      city: {
        ...save.snapshot.city,
        importantDates: mergedDates,
        importantDatesGeneratedThrough: plan.window.endDate,
      },
    },
    seasonSummaries: nextSummaries,
  };
}

export interface RunSeasonRolloverParams {
  save: GameSave;
  connection: EngineConnection;
  settings: Settings;
  signal: AbortSignal;
}

/**
 * Check if the run has crossed into a new season and roll over cleanly:
 * generates the new season's local events (with safe fallback on LLM error),
 * records the finished season's summary, and advances `importantDatesGeneratedThrough`.
 */
export async function runSeasonRolloverIfNeeded({
  save,
  connection,
  settings,
  signal,
}: RunSeasonRolloverParams): Promise<GameSave> {
  const plan = needsSeasonRollover(save);
  if (!plan) return save;

  const cityName = save.snapshot.city.cityName.trim() || 'the city';
  const summary = buildSeasonSummary(save, plan.previousSeason, plan.previousYear, cityName);
  const allowedPlaceIds = save.snapshot.city.places
    .filter((place) => isPublicPlace(place))
    .map((place) => place.id);

  let generatedEvents: ImportantDate[] = [];
  if (plan.assignedSlots.length > 0) {
    try {
      const response = await requestStructured<ImportantDate[]>({
        connection,
        settings,
        signal,
        messages: buildSeasonRolloverMessages(save, plan),
        repairNote: renderPrompt(PROMPTS.wizardSeasonEvents.repairNote, {
          titleMax: IMPORTANT_DATE_LIMITS.title,
          detailMax: IMPORTANT_DATE_LIMITS.detail,
        }),
        parse: (reply) => {
          const parsed = JSON.parse(stripToJsonObject(reply)) as unknown;
          if (!isRecord(parsed)) {
            throw new Error('The reply must be a JSON object.');
          }
          const result = validateGeneratedLocalEvents(
            parsed.events,
            plan.assignedSlots,
            allowedPlaceIds,
            cityName,
            plan.priorTitles,
          );
          if (result.errors.length > 0) {
            throw new Error(result.errors.join(' '));
          }
          return result.events;
        },
      });
      generatedEvents = response;
    } catch {
      if (signal.aborted) return save;
      // Fail safe: still advance the season window & record the recap so the
      // player is never blocked or stuck retrying on every home check-in.
      generatedEvents = [];
    }
  }

  return applySeasonRollover(save, plan, generatedEvents, summary);
}
