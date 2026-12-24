import type { CharacterBible } from '@/characters/bible';
import {
  PROTAGONIST_CALENDAR_OWNER,
  extractLegacyRecurringEvents,
  normalizeCalendar,
  reconcileCalendarMap,
  type CharacterCalendarEvent,
} from '@/characters/calendar';
import {
  normalizeWeeklySchedule,
  weeklyScheduleFromLegacyEvents,
  type WeeklySchedule,
} from '@/characters/schedule';
import { platform } from '@/platform';
import {
  WIZARD_STEPS,
  normalizeRelationshipSetting,
  normalizeStartDate,
  resolveOpeningMessages,
  syncCharacterHomePlaces,
  type RelationshipSetting,
  type SetupDraft,
} from '@/wizard/setup';

/** Persisted in-progress New Game setup, stored in this browser. */
export const SETUP_SESSION_KEY = 'lantern.setupSession.v1';
export const SETUP_SESSION_SCHEMA_VERSION = 1 as const;

export interface SetupSession {
  schemaVersion: typeof SETUP_SESSION_SCHEMA_VERSION;
  draft: SetupDraft;
  /** 0-based wizard step index to resume at. */
  stepIndex: number;
  focusedPlaceId: string | null;
  selectedCastId: string | null;
  /** Whether every Generate task completed (so Review/Next stay unlocked). */
  generateDone: boolean;
  /** Individual Generate tasks that have finished and can be opened/edited. */
  completedTaskIds: string[];
}

export type SetupSessionInput = Omit<SetupSession, 'schemaVersion'>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSavedDraft(raw: unknown): raw is SetupDraft {
  if (!isRecord(raw)) return false;
  return (
    isRecord(raw.city) &&
    Array.isArray(raw.placeIds) &&
    isRecord(raw.places) &&
    isRecord(raw.apartment) &&
    Array.isArray(raw.characterIds) &&
    isRecord(raw.characters) &&
    isRecord(raw.characterHomes) &&
    isRecord(raw.protagonist) &&
    isRecord(raw.stats) &&
    Array.isArray(raw.skills) &&
    typeof raw.startDate === 'string' &&
    typeof raw.tone === 'string' &&
    typeof raw.customTone === 'string' &&
    typeof raw.pace === 'string' &&
    typeof raw.customPace === 'string' &&
    isRecord(raw.meters) &&
    isRecord(raw.relationships) &&
    typeof raw.saveTitle === 'string' &&
    typeof raw.saveTitleEdited === 'boolean'
  );
}

/** Load the saved wizard session; missing, corrupt or incompatible data returns null. */
export function loadSetupSession(): SetupSession | null {
  const rawText = platform.prefs.getItem(SETUP_SESSION_KEY);
  if (!rawText) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(rawText) as unknown;
  } catch {
    return null;
  }
  if (!isRecord(raw)) return null;
  if (raw.schemaVersion !== SETUP_SESSION_SCHEMA_VERSION) return null;
  if (!isSavedDraft(raw.draft)) return null;
  const stepIndex =
    typeof raw.stepIndex === 'number' && Number.isInteger(raw.stepIndex) ? raw.stepIndex : -1;
  if (stepIndex < 0 || stepIndex >= WIZARD_STEPS.length) return null;
  const draft = raw.draft;
  const rawDraft = draft as unknown as Record<string, unknown>;
  const rawCalendars = isRecord(rawDraft.characterCalendars)
    ? (rawDraft.characterCalendars as Record<string, unknown>)
    : {};
  const rawSummaries = isRecord(rawDraft.characterSummaries)
    ? (rawDraft.characterSummaries as Record<string, unknown>)
    : {};
  const rawSchedules = isRecord(rawDraft.characterSchedules)
    ? (rawDraft.characterSchedules as Record<string, unknown>)
    : {};
  const characterSummaries: Record<string, string> = {};
  const characterSchedules: Record<string, WeeklySchedule> = {};
  const characterCalendars: Record<string, CharacterCalendarEvent[]> = {};
  const sessionStartDate = normalizeStartDate(
    typeof draft.startDate === 'string' ? draft.startDate : '',
  );
  const calendarOwners = [
    PROTAGONIST_CALENDAR_OWNER,
    ...[...new Set(draft.characterIds)].filter((id) => id !== PROTAGONIST_CALENDAR_OWNER),
  ];
  for (const id of draft.characterIds) {
    characterSummaries[id] = typeof rawSummaries[id] === 'string' ? rawSummaries[id] : '';
  }
  for (const id of draft.characterIds) {
    if (Array.isArray(rawCalendars[id])) {
      const legacyRecurring = extractLegacyRecurringEvents(rawCalendars[id]);
      characterSchedules[id] = isRecord(rawSchedules[id])
        ? normalizeWeeklySchedule(rawSchedules[id])
        : weeklyScheduleFromLegacyEvents(legacyRecurring);
      characterCalendars[id] = normalizeCalendar(rawCalendars[id], {
        ownerId: id,
        startDate: sessionStartDate,
        allowedAttendees: calendarOwners,
      });
      continue;
    }
    // Older saved sessions kept a weekly schedule on each run-only bible.
    const rawBible = isRecord(draft.characters[id])
      ? (draft.characters[id] as unknown as Record<string, unknown>)
      : null;
    characterSchedules[id] = isRecord(rawSchedules[id])
      ? normalizeWeeklySchedule(rawSchedules[id])
      : weeklyScheduleFromLegacyEvents(rawBible?.schedule);
    characterCalendars[id] = [];
  }
  const rawSessionCalendars: Record<string, CharacterCalendarEvent[]> = {
    [PROTAGONIST_CALENDAR_OWNER]: Array.isArray(rawDraft.protagonistCalendar)
      ? (rawDraft.protagonistCalendar as CharacterCalendarEvent[])
      : [],
    ...characterCalendars,
  };
  const syncedSessionCalendars = reconcileCalendarMap(
    rawSessionCalendars,
    calendarOwners,
    sessionStartDate,
  );
  for (const id of draft.characterIds) {
    characterCalendars[id] = syncedSessionCalendars[id] ?? [];
  }
  const protagonistCalendar = syncedSessionCalendars[PROTAGONIST_CALENDAR_OWNER] ?? [];
  // Strip the legacy schedule field from run-only bibles while loading them.
  let characters = draft.characters;
  if (
    Object.values(draft.characters).some(
      (bible) => isRecord(bible) && Object.prototype.hasOwnProperty.call(bible, 'schedule'),
    )
  ) {
    characters = Object.fromEntries(
      Object.entries(draft.characters).map(([id, bible]) => {
        if (!isRecord(bible)) return [id, bible];
        const rest = { ...bible };
        delete rest.schedule;
        return [id, rest as unknown as CharacterBible];
      }),
    );
  }
  // Older saved sessions may still carry the removed protagonist background field.
  const rawProtagonist = isRecord(rawDraft.protagonist) ? rawDraft.protagonist : {};
  const protagonist = { ...rawProtagonist };
  delete protagonist.background;
  const legacyOpening =
    typeof rawDraft.openingNarration === 'string' ? rawDraft.openingNarration : undefined;
  const openingMessages = resolveOpeningMessages(legacyOpening, rawDraft.openingMessages);
  const draftBase = { ...rawDraft };
  delete draftBase.openingNarration;
  const relationships: Record<string, Record<string, RelationshipSetting>> = {};
  for (const [fromId, row] of Object.entries(draft.relationships)) {
    if (!isRecord(row)) continue;
    const normalizedRow: Record<string, RelationshipSetting> = {};
    for (const [toId, rawSetting] of Object.entries(row)) {
      normalizedRow[toId] = normalizeRelationshipSetting(
        isRecord(rawSetting) ? (rawSetting as Partial<RelationshipSetting>) : undefined,
      );
    }
    relationships[fromId] = normalizedRow;
  }
  return {
    schemaVersion: SETUP_SESSION_SCHEMA_VERSION,
    // Older saved sessions predate the generated opening narration and
    // per-character calendars.
    draft: syncCharacterHomePlaces({
      ...(draftBase as unknown as SetupDraft),
      protagonist: protagonist as unknown as SetupDraft['protagonist'],
      characters,
      relationships,
      allowOverStatMax: rawDraft.allowOverStatMax === true,
      openingMessages,
      characterSchedules,
      characterCalendars,
      characterSummaries,
      protagonistCalendar,
    }),
    stepIndex,
    focusedPlaceId: typeof raw.focusedPlaceId === 'string' ? raw.focusedPlaceId : null,
    selectedCastId: typeof raw.selectedCastId === 'string' ? raw.selectedCastId : null,
    generateDone: raw.generateDone === true,
    completedTaskIds: Array.isArray(raw.completedTaskIds)
      ? [...new Set(raw.completedTaskIds.filter((id): id is string => typeof id === 'string'))]
      : [],
  };
}

/** Save the current wizard state (draft + position) for Resume New Game. */
export function saveSetupSession(session: SetupSessionInput): void {
  const payload: SetupSession = {
    schemaVersion: SETUP_SESSION_SCHEMA_VERSION,
    draft: session.draft,
    stepIndex: Math.max(0, Math.min(WIZARD_STEPS.length - 1, Math.trunc(session.stepIndex))),
    focusedPlaceId: session.focusedPlaceId,
    selectedCastId: session.selectedCastId,
    generateDone: session.generateDone === true,
    completedTaskIds: [...new Set(session.completedTaskIds.filter((id) => typeof id === 'string'))],
  };
  platform.prefs.setItem(SETUP_SESSION_KEY, JSON.stringify(payload));
}

/** Forget any saved wizard session (starting a fresh New Game). */
export function clearSetupSession(): void {
  platform.prefs.removeItem(SETUP_SESSION_KEY);
}
