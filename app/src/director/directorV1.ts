/**
 * Director V1 (MVP) — pure, deterministic scene/outreach evaluator.
 *
 * Feeds a compact `## Director Brief` into `homeCheckIn` so the game gets
 * proactive NPC texts, structured hangout invites, and seasonal/date awareness
 * with zero extra LLM calls. Also manages persisted cooldown/tracking state on
 * `GameSave.director` and produces a full `DirectorDebugTrace` for inspection.
 */
import {
  PROTAGONIST_CALENDAR_OWNER,
  createCalendarEventId,
  normalizeCalendarDate,
  reconcileCalendarMap,
  replaceCalendarForOwner,
  shiftCalendarDate,
  type CalendarOwnerMap,
  type OnceCalendarEvent,
} from '@/characters/calendar';
import {
  dateForRunDay,
  resolveCharacterLocation,
  resolveSpecialDayOverride,
} from '@/characters/schedule';
import {
  IMPORTANT_DATE_LOOKAHEAD_DAYS,
  SEASON_LABELS,
  activeSeasonNote,
  importantDatesInRange,
  importantDatesOnDate,
  mergeImportantDates,
  seasonForDate,
  type ImportantDateOccurrence,
  type SeasonId,
} from '@/city/calendarDates';
import { resolveCityTag, tagCityName } from '@/city/cityTag';
import { TIME_OF_DAY_IDS, TIME_OF_DAY_LABELS, isTimeOfDayId, type TimeOfDayId } from '@/city/timeOfDay';
import { getThreadMessages } from '@/messaging/messages';
import type { GameSave, GameSaveClock } from '@/repositories/saveRepo';
import { clampMeter, type RelationshipStatus, type SnapshotCastMember } from '@/wizard/setup';

export const INCOMING_MESSAGE_REASONS = [
  'invite',
  'follow_up',
  'check_in',
  'friendly_chat',
] as const;
export type IncomingMessageReason = (typeof INCOMING_MESSAGE_REASONS)[number];

export const DIRECTOR_SLOT_CAP = 2;
export const DIRECTOR_INVITE_TITLE_MAX = 80;

export const MAJOR_LOOKAHEAD_DAYS = IMPORTANT_DATE_LOOKAHEAD_DAYS; // 3 days
export const MEDIUM_LOOKAHEAD_DAYS = 2;
export const FOLLOW_UP_MAX_DAYS = 2;
export const CHECK_IN_MIN_AFFINITY = 10;
export const CHECK_IN_DAYS_CLOSE = 5;
export const CHECK_IN_DAYS_ACQUAINTANCE = 10;
export const CHECK_IN_COOLDOWN_DAYS = 5;
export const FRIENDLY_CHAT_MIN_AFFINITY = 30;
export const FRIENDLY_CHAT_COOLDOWN_DAYS = 2;

export const UNANSWERED_DIP_INVITE = -2;
export const UNANSWERED_DIP_CASUAL = -1;

const CLOSE_STATUSES: ReadonlySet<RelationshipStatus> = new Set(['Friend', 'Lover', 'Family']);

export const REASON_PRIORITY: Record<IncomingMessageReason, number> = {
  follow_up: 40,
  invite: 30,
  check_in: 20,
  friendly_chat: 10,
};

export interface IncomingMessageInvite {
  date: string;
  time: TimeOfDayId;
  title: string;
  locationId: string | null;
  newLocation?: boolean;
}

export interface DirectorPerContactState {
  lastContactDay?: number;
  lastCheckInDay?: number;
  lastFriendlyChatDay?: number;
  lastFollowUpSceneId?: string;
}

export interface DirectorPendingUnanswered {
  messageId: string;
  reason: IncomingMessageReason;
  day: number;
  slot: TimeOfDayId;
  invite?: IncomingMessageInvite;
}

export interface DirectorState {
  lastPushClock?: GameSaveClock;
  pushesToday?: number;
  lastSceneId?: string;
  lastSceneDay?: number;
  lastSceneCastIds?: string[];
  perContact?: Record<string, DirectorPerContactState>;
  pendingUnanswered?: Record<string, DirectorPendingUnanswered>;
}

export interface DirectorDateSummary {
  id: string;
  date: string;
  title: string;
  detail: string;
  scale: 'major' | 'medium' | 'minor';
  kind: string;
  locationId?: string;
  daysAway: number;
}

export interface DirectorCandidate {
  contactId: string;
  contactName: string;
  reason: IncomingMessageReason;
  priority: number;
  tieBreak: number;
  rationale: string;
  suggestedInvite?: IncomingMessageInvite;
}

export interface DirectorGuardrailCheck {
  passed: boolean;
  detail: string;
}

export interface DirectorReasonTrace {
  reason: IncomingMessageReason;
  qualified: boolean;
  priority: number;
  detail: string;
}

export interface DirectorContactTrace {
  contactId: string;
  contactName: string;
  passedGate: boolean;
  gateSkipReason?: 'not_met' | 'no_contact_info' | 'pending_unanswered';
  reasons: DirectorReasonTrace[];
  selectedReason?: IncomingMessageReason;
}

export interface DirectorDebugTrace {
  world: {
    date: string;
    day: number;
    slot: TimeOfDayId;
    season: SeasonId;
    seasonNoteInjected: boolean;
    todayDates: DirectorDateSummary[];
    upcomingDates: DirectorDateSummary[];
  };
  guardrails: {
    planned_event: DirectorGuardrailCheck;
    slot_cap: DirectorGuardrailCheck;
    no_eligible_contacts: DirectorGuardrailCheck;
  };
  tieBreakKey: string;
  contacts: DirectorContactTrace[];
  selected: {
    contactId: string;
    contactName: string;
    reason: IncomingMessageReason;
    priority: number;
    tieBreak: number;
  }[];
  quietRollSkipped?: boolean;
}

export interface DirectorBrief {
  date: string;
  day: number;
  slot: TimeOfDayId;
  season: SeasonId;
  seasonLabel: string;
  seasonNote?: string;
  todayDates: DirectorDateSummary[];
  upcomingDates: DirectorDateSummary[];
  proactiveAllowed: boolean;
  candidates: DirectorCandidate[];
  promptNotes: string;
  debug: DirectorDebugTrace;
}

export interface EmittedDirectorMessage {
  contactId: string;
  messageId: string;
  reason: IncomingMessageReason;
  invite?: IncomingMessageInvite;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Deterministic FNV-1a 32-bit hash for stable per-(day, slot) tie-breaking. */
function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function isIncomingMessageReason(value: unknown): value is IncomingMessageReason {
  return (
    typeof value === 'string' &&
    (INCOMING_MESSAGE_REASONS as readonly string[]).includes(value)
  );
}

/**
 * Validate and normalize an optional structured invite payload coming from
 * `homeCheckIn` or `messageReply`. Throws an Error with a concise message if
 * the payload is present but invalid.
 */
export function parseIncomingMessageInvite(
  raw: unknown,
  allowedPlaceIds: ReadonlySet<string> | readonly string[],
  cityName: string,
  label = 'invite',
): IncomingMessageInvite {
  if (!isRecord(raw)) {
    throw new Error(`${label} must be a JSON object.`);
  }
  const date = normalizeCalendarDate(raw.date);
  if (!date) {
    throw new Error(`${label}.date must be a valid YYYY-MM-DD date.`);
  }
  if (!isTimeOfDayId(raw.time)) {
    throw new Error(`${label}.time must be one of ${TIME_OF_DAY_IDS.join(', ')}.`);
  }
  if (typeof raw.title !== 'string' || !raw.title.trim()) {
    throw new Error(`${label}.title must be a non-empty string.`);
  }
  const title = tagCityName(raw.title.trim(), cityName).slice(0, DIRECTOR_INVITE_TITLE_MAX);
  const allowed =
    allowedPlaceIds instanceof Set ? allowedPlaceIds : new Set(allowedPlaceIds);
  let locationId: string | null = null;
  let newLocation = raw.newLocation === true;
  if (typeof raw.locationId === 'string' && raw.locationId.trim()) {
    const cleaned = raw.locationId.trim().replace(/^place:/, '');
    if (allowed.has(cleaned)) {
      locationId = cleaned;
      newLocation = false;
    } else {
      locationId = null;
      newLocation = true;
    }
  } else if (raw.locationId === null || raw.locationId === undefined) {
    locationId = null;
    newLocation = true;
  } else {
    throw new Error(`${label}.locationId must be a string or null.`);
  }
  return {
    date,
    time: raw.time,
    title,
    locationId,
    ...(newLocation ? { newLocation: true } : null),
  };
}

/** Leniently normalize a stored `IncomingMessageInvite` from a save record. */
export function normalizeStoredInvite(raw: unknown): IncomingMessageInvite | undefined {
  if (!isRecord(raw)) return undefined;
  const date = normalizeCalendarDate(raw.date);
  if (!date || !isTimeOfDayId(raw.time)) return undefined;
  if (typeof raw.title !== 'string' || !raw.title.trim()) return undefined;
  const locationId =
    typeof raw.locationId === 'string' && raw.locationId.trim()
      ? raw.locationId.trim().replace(/^place:/, '')
      : null;
  const newLocation = raw.newLocation === true || locationId === null;
  return {
    date,
    time: raw.time,
    title: raw.title.trim().slice(0, DIRECTOR_INVITE_TITLE_MAX),
    locationId,
    ...(newLocation ? { newLocation: true } : null),
  };
}

/** Normalize optional persisted `DirectorState` safely. */
export function normalizeDirectorState(raw: unknown): DirectorState | undefined {
  if (!isRecord(raw)) return undefined;
  const state: DirectorState = {};
  if (
    isRecord(raw.lastPushClock) &&
    typeof raw.lastPushClock.day === 'number' &&
    Number.isFinite(raw.lastPushClock.day) &&
    isTimeOfDayId(raw.lastPushClock.slot)
  ) {
    state.lastPushClock = {
      day: Math.max(1, Math.trunc(raw.lastPushClock.day)),
      slot: raw.lastPushClock.slot,
    };
  }
  if (typeof raw.pushesToday === 'number' && Number.isFinite(raw.pushesToday)) {
    state.pushesToday = Math.max(0, Math.trunc(raw.pushesToday));
  }
  if (typeof raw.lastSceneId === 'string' && raw.lastSceneId.trim()) {
    state.lastSceneId = raw.lastSceneId.trim();
  }
  if (typeof raw.lastSceneDay === 'number' && Number.isFinite(raw.lastSceneDay)) {
    state.lastSceneDay = Math.max(1, Math.trunc(raw.lastSceneDay));
  }
  if (Array.isArray(raw.lastSceneCastIds)) {
    state.lastSceneCastIds = raw.lastSceneCastIds.filter(
      (id): id is string => typeof id === 'string' && id.trim().length > 0,
    );
  }
  if (isRecord(raw.perContact)) {
    const perContact: Record<string, DirectorPerContactState> = {};
    for (const [id, entry] of Object.entries(raw.perContact)) {
      if (!isRecord(entry)) continue;
      const item: DirectorPerContactState = {};
      if (typeof entry.lastContactDay === 'number' && Number.isFinite(entry.lastContactDay)) {
        item.lastContactDay = Math.max(1, Math.trunc(entry.lastContactDay));
      }
      if (typeof entry.lastCheckInDay === 'number' && Number.isFinite(entry.lastCheckInDay)) {
        item.lastCheckInDay = Math.max(1, Math.trunc(entry.lastCheckInDay));
      }
      if (
        typeof entry.lastFriendlyChatDay === 'number' &&
        Number.isFinite(entry.lastFriendlyChatDay)
      ) {
        item.lastFriendlyChatDay = Math.max(1, Math.trunc(entry.lastFriendlyChatDay));
      }
      if (typeof entry.lastFollowUpSceneId === 'string' && entry.lastFollowUpSceneId.trim()) {
        item.lastFollowUpSceneId = entry.lastFollowUpSceneId.trim();
      }
      if (Object.keys(item).length > 0) perContact[id] = item;
    }
    if (Object.keys(perContact).length > 0) state.perContact = perContact;
  }
  if (isRecord(raw.pendingUnanswered)) {
    const pending: Record<string, DirectorPendingUnanswered> = {};
    for (const [id, entry] of Object.entries(raw.pendingUnanswered)) {
      if (!isRecord(entry)) continue;
      if (typeof entry.messageId !== 'string' || !entry.messageId.trim()) continue;
      if (!isIncomingMessageReason(entry.reason)) continue;
      if (typeof entry.day !== 'number' || !Number.isFinite(entry.day)) continue;
      if (!isTimeOfDayId(entry.slot)) continue;
      const invite = normalizeStoredInvite(entry.invite);
      pending[id] = {
        messageId: entry.messageId.trim(),
        reason: entry.reason,
        day: Math.max(1, Math.trunc(entry.day)),
        slot: entry.slot,
        ...(invite ? { invite } : null),
      };
    }
    if (Object.keys(pending).length > 0) state.pendingUnanswered = pending;
  }
  return Object.keys(state).length > 0 ? state : undefined;
}

function summarizeOccurrence(
  occ: ImportantDateOccurrence,
  daysAway: number,
  cityName: string,
): DirectorDateSummary {
  return {
    id: occ.entry.id,
    date: occ.date,
    title: resolveCityTag(occ.entry.title, cityName),
    detail: resolveCityTag(occ.entry.detail, cityName),
    scale: occ.entry.scale,
    kind: occ.entry.kind,
    ...(occ.entry.locationId ? { locationId: occ.entry.locationId } : null),
    daysAway,
  };
}

function hasPlannedEventAt(
  events: readonly OnceCalendarEvent[] | undefined,
  date: string,
  slot: TimeOfDayId,
): boolean {
  if (!events || events.length === 0) return false;
  return events.some(
    (entry) => entry.kind === 'once' && entry.date === date && entry.time === slot,
  );
}

function lastMessageDayForContact(save: GameSave, contactId: string): number | undefined {
  const messages = getThreadMessages(save, contactId);
  if (messages.length === 0) return undefined;
  let maxDay = 0;
  for (const msg of messages) {
    if (msg.day > maxDay) maxDay = msg.day;
  }
  return maxDay > 0 ? maxDay : undefined;
}

function isCloseRelationship(member: Pick<SnapshotCastMember, 'affinity' | 'protagonistRelationship'>): boolean {
  return (
    member.affinity >= FRIENDLY_CHAT_MIN_AFFINITY ||
    CLOSE_STATUSES.has(member.protagonistRelationship.status)
  );
}

function findInviteOpportunity(
  save: GameSave,
  contactId: string,
  member: SnapshotCastMember,
  today: string,
  currentSlot: TimeOfDayId,
  allDates: readonly ImportantDateOccurrence[],
  cityName: string,
): { rationale: string; suggestedInvite: IncomingMessageInvite } | null {
  if (member.protagonistRelationship.status === 'Enemy') return null;

  // Prefer upcoming major (0-3d) or medium (0-2d) events where the NPC has an override
  // or is close enough to invite the protagonist along.
  for (const occ of allDates) {
    const { entry, date } = occ;
    if (entry.scale === 'minor') continue;
    const override = resolveSpecialDayOverride(save, contactId, date, currentSlot);
    if (override?.mode === 'ignore') continue;
    const attending = override?.mode === 'override' || isCloseRelationship(member);
    if (!attending) continue;

    const targetSlot: TimeOfDayId = entry.scale === 'major' ? 'afternoon' : 'evening';
    if (
      hasPlannedEventAt(save.snapshot.protagonist.calendar, date, targetSlot) ||
      hasPlannedEventAt(member.calendar, date, targetSlot)
    ) {
      continue;
    }
    const locationId =
      override?.mode === 'override' && override.location !== 'floating'
        ? override.location
        : entry.locationId ?? null;
    const title = resolveCityTag(entry.title, cityName).slice(0, DIRECTOR_INVITE_TITLE_MAX);
    return {
      rationale:
        date === today
          ? `${entry.scale} event today: ${title}`
          : `upcoming ${entry.scale} event (${date}): ${title}`,
      suggestedInvite: {
        date,
        time: targetSlot,
        title,
        locationId,
        ...(locationId === null ? { newLocation: true } : null),
      },
    };
  }
  return null;
}

/** Format the compact `## Director Brief` Markdown section for `homeCheckIn`. */
export function formatDirectorBriefMarkup(brief: DirectorBrief, cityName: string): string {
  const lines: string[] = ['## Director Brief', ''];
  lines.push(`**Season:** ${brief.seasonLabel}`);
  if (brief.seasonNote) {
    lines.push(`**${brief.seasonLabel} in ${cityName}:** ${resolveCityTag(brief.seasonNote, cityName)}`);
  }
  if (brief.todayDates.length > 0) {
    lines.push('', '**Today on the calendar:**');
    for (const entry of brief.todayDates) {
      lines.push(`* [${entry.scale}] ${entry.title}${entry.detail ? ` — ${entry.detail}` : ''}`);
    }
  }
  if (brief.upcomingDates.length > 0) {
    lines.push('', '**Coming up:**');
    for (const entry of brief.upcomingDates) {
      const when = entry.daysAway === 1 ? 'tomorrow' : `in ${entry.daysAway} days`;
      lines.push(`* [${entry.scale}] ${entry.title} (${when}, ${entry.date})`);
    }
  }

  lines.push('');
  if (!brief.proactiveAllowed || brief.candidates.length === 0) {
    lines.push(
      '**Proactive texts:** Suppress proactive outreach this slot (return `incomingMessages: []`). Use the season/date context above to flavor the 4 home suggestions.',
    );
  } else {
    lines.push(
      '**Suggested proactive texts (write only from these contacts, matching each `reason` tag):**',
    );
    for (const candidate of brief.candidates) {
      const inviteHint = candidate.suggestedInvite
        ? ` — suggested invite: "${candidate.suggestedInvite.title}" on ${candidate.suggestedInvite.date} (${TIME_OF_DAY_LABELS[candidate.suggestedInvite.time]})`
        : '';
      lines.push(
        `* \`${candidate.contactId}\` (${candidate.contactName}) — reason: \`${candidate.reason}\` (${candidate.rationale})${inviteHint}`,
      );
    }
    lines.push(
      'You may include fewer than suggested (even `[]`) if it feels more natural in character.',
    );
  }

  return lines.join('\n').trim();
}

/**
 * Evaluate Director V1 for the current save state (pure, deterministic).
 * Returns both the prompt brief and a full `DirectorDebugTrace`.
 */
export function evaluateDirectorV1(save: GameSave): DirectorBrief {
  const snapshot = save.snapshot;
  const cityName = snapshot.city.cityName.trim() || 'the city';
  const day = Math.max(1, Math.trunc(save.clock.day));
  const slot = save.clock.slot;
  const date = dateForRunDay(snapshot.startDate, day);
  const season = seasonForDate(date);
  const seasonLabel = SEASON_LABELS[season];
  const seasonNote = activeSeasonNote(snapshot.city.seasonNotes, date);
  const tieBreakKey = `${day}|${slot}`;
  const director = save.director;

  // Gather today & lookahead important dates (0-3d major, 0-2d medium, today minor).
  const allDates = mergeImportantDates(
    snapshot.city.importantDates,
    snapshot.cast,
    cityName,
  );
  const todayDates = importantDatesOnDate(allDates, date).map((entry) =>
    summarizeOccurrence({ date, entry }, 0, cityName),
  );
  const lookaheadOccurrences: ImportantDateOccurrence[] = [];
  const upcomingDates: DirectorDateSummary[] = [];
  for (let offset = 1; offset <= MAJOR_LOOKAHEAD_DAYS; offset += 1) {
    const targetDate = shiftCalendarDate(date, offset);
    const hits = importantDatesInRange(allDates, targetDate, targetDate);
    for (const occ of hits) {
      if (occ.entry.scale === 'minor') continue;
      if (occ.entry.scale === 'medium' && offset > MEDIUM_LOOKAHEAD_DAYS) continue;
      lookaheadOccurrences.push(occ);
      upcomingDates.push(summarizeOccurrence(occ, offset, cityName));
    }
  }
  const inviteWindowOccurrences: ImportantDateOccurrence[] = [
    ...importantDatesOnDate(allDates, date).map((entry) => ({ date, entry })),
    ...lookaheadOccurrences,
  ];

  // Global guardrails.
  const plannedEventNow = hasPlannedEventAt(snapshot.protagonist.calendar, date, slot);
  const plannedGuardrail: DirectorGuardrailCheck = {
    passed: !plannedEventNow,
    detail: plannedEventNow
      ? `Player has a once-off event on ${date} (${slot}).`
      : 'No planned once-off event in this slot.',
  };

  const slotAlreadyRan =
    director?.lastPushClock?.day === day && director?.lastPushClock?.slot === slot;
  const slotCapGuardrail: DirectorGuardrailCheck = {
    passed: !slotAlreadyRan,
    detail: slotAlreadyRan
      ? `Proactive push already emitted on Day ${day} (${slot}).`
      : `Slot cap available (0/${DIRECTOR_SLOT_CAP}).`,
  };

  const contactTraces: DirectorContactTrace[] = [];
  const rawCandidates: DirectorCandidate[] = [];
  const pendingUnanswered = director?.pendingUnanswered ?? {};
  const perContact = director?.perContact ?? {};

  let eligibleCount = 0;
  for (const id of snapshot.castIds) {
    const member = snapshot.cast[id];
    if (!member) continue;
    const contactName = resolveCityTag(member.name.trim() || id, cityName);

    if (!member.metProtagonist) {
      contactTraces.push({
        contactId: id,
        contactName,
        passedGate: false,
        gateSkipReason: 'not_met',
        reasons: [],
      });
      continue;
    }
    if (!member.gaveContactInfo) {
      contactTraces.push({
        contactId: id,
        contactName,
        passedGate: false,
        gateSkipReason: 'no_contact_info',
        reasons: [],
      });
      continue;
    }
    if (pendingUnanswered[id]) {
      contactTraces.push({
        contactId: id,
        contactName,
        passedGate: false,
        gateSkipReason: 'pending_unanswered',
        reasons: [],
      });
      continue;
    }

    eligibleCount += 1;
    const cState = perContact[id] ?? {};
    const reasonTraces: DirectorReasonTrace[] = [];
    const contactCandidates: DirectorCandidate[] = [];

    // 1. follow_up
    const lastSceneId = director?.lastSceneId;
    const lastSceneDay = director?.lastSceneDay;
    const wasInLastScene = Boolean(lastSceneId && director?.lastSceneCastIds?.includes(id));
    const sceneDaysAgo = lastSceneDay !== undefined ? day - lastSceneDay : Infinity;
    const alreadyFollowedUp = Boolean(lastSceneId && cState.lastFollowUpSceneId === lastSceneId);
    if (wasInLastScene && sceneDaysAgo >= 0 && sceneDaysAgo <= FOLLOW_UP_MAX_DAYS && !alreadyFollowedUp) {
      const rationale =
        sceneDaysAgo === 0
          ? 'Follow up after today’s scene together.'
          : `Follow up after scene ${sceneDaysAgo}d ago.`;
      reasonTraces.push({
        reason: 'follow_up',
        qualified: true,
        priority: REASON_PRIORITY.follow_up,
        detail: rationale,
      });
      contactCandidates.push({
        contactId: id,
        contactName,
        reason: 'follow_up',
        priority: REASON_PRIORITY.follow_up,
        tieBreak: hashString(`${tieBreakKey}|${id}|follow_up`),
        rationale,
      });
    } else {
      const why = !wasInLastScene
        ? 'Not in last scene.'
        : alreadyFollowedUp
          ? 'Already followed up on last scene.'
          : `Last scene too old (${sceneDaysAgo}d ago).`;
      reasonTraces.push({
        reason: 'follow_up',
        qualified: false,
        priority: REASON_PRIORITY.follow_up,
        detail: why,
      });
    }

    // 2. invite
    const inviteOpp = findInviteOpportunity(
      save,
      id,
      member,
      date,
      slot,
      inviteWindowOccurrences,
      cityName,
    );
    if (inviteOpp) {
      reasonTraces.push({
        reason: 'invite',
        qualified: true,
        priority: REASON_PRIORITY.invite,
        detail: inviteOpp.rationale,
      });
      contactCandidates.push({
        contactId: id,
        contactName,
        reason: 'invite',
        priority: REASON_PRIORITY.invite,
        tieBreak: hashString(`${tieBreakKey}|${id}|invite`),
        rationale: inviteOpp.rationale,
        suggestedInvite: inviteOpp.suggestedInvite,
      });
    } else {
      reasonTraces.push({
        reason: 'invite',
        qualified: false,
        priority: REASON_PRIORITY.invite,
        detail:
          member.protagonistRelationship.status === 'Enemy'
            ? 'Relationship status is Enemy.'
            : 'No eligible upcoming major/medium event invite.',
      });
    }

    // 3. check_in
    const lastMsgDay = lastMessageDayForContact(save, id);
    const lastTouchDay = Math.max(
      cState.lastContactDay ?? 0,
      lastMsgDay ?? 0,
      wasInLastScene && lastSceneDay ? lastSceneDay : 0,
    );
    const daysSilent = lastTouchDay > 0 ? day - lastTouchDay : day;
    const isWarm =
      member.affinity >= CHECK_IN_MIN_AFFINITY ||
      CLOSE_STATUSES.has(member.protagonistRelationship.status);
    const silenceThreshold = isCloseRelationship(member)
      ? CHECK_IN_DAYS_CLOSE
      : CHECK_IN_DAYS_ACQUAINTANCE;
    const checkInCooldownOk =
      cState.lastCheckInDay === undefined || day - cState.lastCheckInDay >= CHECK_IN_COOLDOWN_DAYS;
    if (isWarm && daysSilent >= silenceThreshold && checkInCooldownOk) {
      const rationale = `Checking in after ${daysSilent} days without contact.`;
      reasonTraces.push({
        reason: 'check_in',
        qualified: true,
        priority: REASON_PRIORITY.check_in,
        detail: rationale,
      });
      contactCandidates.push({
        contactId: id,
        contactName,
        reason: 'check_in',
        priority: REASON_PRIORITY.check_in,
        tieBreak: hashString(`${tieBreakKey}|${id}|check_in`),
        rationale,
      });
    } else {
      const why = !isWarm
        ? `Affinity below ${CHECK_IN_MIN_AFFINITY} and not close.`
        : !checkInCooldownOk
          ? `Check-in cooldown active (${day - (cState.lastCheckInDay ?? 0)}/${CHECK_IN_COOLDOWN_DAYS}d).`
          : `Only ${daysSilent}/${silenceThreshold} days silent.`;
      reasonTraces.push({
        reason: 'check_in',
        qualified: false,
        priority: REASON_PRIORITY.check_in,
        detail: why,
      });
    }

    // 4. friendly_chat
    const closeEnough = isCloseRelationship(member);
    const chatCooldownOk =
      cState.lastFriendlyChatDay === undefined ||
      day - cState.lastFriendlyChatDay >= FRIENDLY_CHAT_COOLDOWN_DAYS;
    if (closeEnough && chatCooldownOk) {
      const resolved = resolveCharacterLocation(save, id, date, slot);
      const hook =
        todayDates.find((d) => d.scale === 'minor')?.title ??
        resolved.activity ??
        `${seasonLabel.toLowerCase()} vibes`;
      const rationale = `Casual friendly chat (${hook}).`;
      reasonTraces.push({
        reason: 'friendly_chat',
        qualified: true,
        priority: REASON_PRIORITY.friendly_chat + Math.min(9, Math.max(0, Math.floor(member.affinity / 12))),
        detail: rationale,
      });
      contactCandidates.push({
        contactId: id,
        contactName,
        reason: 'friendly_chat',
        priority: REASON_PRIORITY.friendly_chat + Math.min(9, Math.max(0, Math.floor(member.affinity / 12))),
        tieBreak: hashString(`${tieBreakKey}|${id}|friendly_chat`),
        rationale,
      });
    } else {
      const why = !closeEnough
        ? `Affinity below ${FRIENDLY_CHAT_MIN_AFFINITY} and not Friend/Lover/Family.`
        : `Friendly chat cooldown active (${day - (cState.lastFriendlyChatDay ?? 0)}/${FRIENDLY_CHAT_COOLDOWN_DAYS}d).`;
      reasonTraces.push({
        reason: 'friendly_chat',
        qualified: false,
        priority: REASON_PRIORITY.friendly_chat,
        detail: why,
      });
    }

    // Pick best reason per contact.
    contactCandidates.sort((a, b) => b.priority - a.priority || b.tieBreak - a.tieBreak);
    if (contactCandidates[0]) rawCandidates.push(contactCandidates[0]);

    contactTraces.push({
      contactId: id,
      contactName,
      passedGate: true,
      reasons: reasonTraces,
    });
  }

  const eligibleGuardrail: DirectorGuardrailCheck = {
    passed: eligibleCount > 0,
    detail:
      eligibleCount > 0
        ? `${eligibleCount} eligible contact(s).`
        : 'No contacts met with contact info and no pending unanswered text.',
  };

  const guardrailsPassed =
    plannedGuardrail.passed && slotCapGuardrail.passed && eligibleGuardrail.passed;

  let candidates: DirectorCandidate[] = [];
  let quietRollSkipped = false;
  if (guardrailsPassed && rawCandidates.length > 0) {
    rawCandidates.sort((a, b) => b.priority - a.priority || b.tieBreak - a.tieBreak);
    const hasHighUrgency = rawCandidates.some((c) => c.reason !== 'friendly_chat');
    // Low-urgency-only slots may stay quiet naturally (~1 in 3 slots).
    if (!hasHighUrgency && hashString(`${tieBreakKey}|quiet`) % 3 === 0) {
      quietRollSkipped = true;
    } else {
      candidates = rawCandidates.slice(0, DIRECTOR_SLOT_CAP);
    }
  }

  const selectedMap = new Map(candidates.map((c) => [c.contactId, c.reason]));
  for (const trace of contactTraces) {
    const picked = selectedMap.get(trace.contactId);
    if (picked) trace.selectedReason = picked;
  }

  const debug: DirectorDebugTrace = {
    world: {
      date,
      day,
      slot,
      season,
      seasonNoteInjected: Boolean(seasonNote),
      todayDates,
      upcomingDates,
    },
    guardrails: {
      planned_event: plannedGuardrail,
      slot_cap: slotCapGuardrail,
      no_eligible_contacts: eligibleGuardrail,
    },
    tieBreakKey,
    contacts: contactTraces,
    selected: candidates.map((c) => ({
      contactId: c.contactId,
      contactName: c.contactName,
      reason: c.reason,
      priority: c.priority,
      tieBreak: c.tieBreak,
    })),
    ...(quietRollSkipped ? { quietRollSkipped: true } : null),
  };

  const brief: DirectorBrief = {
    date,
    day,
    slot,
    season,
    seasonLabel,
    ...(seasonNote ? { seasonNote } : null),
    todayDates,
    upcomingDates,
    proactiveAllowed: guardrailsPassed && !quietRollSkipped && candidates.length > 0,
    candidates,
    promptNotes: '',
    debug,
  };
  brief.promptNotes = formatDirectorBriefMarkup(brief, cityName);
  return brief;
}

/** Return the structured `DirectorDebugTrace` for the current save state. */
export function explainDirectorV1(save: GameSave): DirectorDebugTrace {
  return evaluateDirectorV1(save).debug;
}

/** Record emitted proactive messages into `save.director` (immutable). */
export function recordDirectorPush(
  save: GameSave,
  emitted: readonly EmittedDirectorMessage[],
): GameSave {
  if (emitted.length === 0) return save;
  const day = Math.max(1, Math.trunc(save.clock.day));
  const slot = save.clock.slot;
  const prev = save.director ?? {};
  const sameDay = prev.lastPushClock?.day === day;
  const perContact: Record<string, DirectorPerContactState> = { ...(prev.perContact ?? {}) };
  const pendingUnanswered: Record<string, DirectorPendingUnanswered> = {
    ...(prev.pendingUnanswered ?? {}),
  };

  for (const item of emitted) {
    const cState: DirectorPerContactState = { ...(perContact[item.contactId] ?? {}) };
    cState.lastContactDay = day;
    if (item.reason === 'check_in') cState.lastCheckInDay = day;
    if (item.reason === 'friendly_chat') cState.lastFriendlyChatDay = day;
    if (item.reason === 'follow_up' && prev.lastSceneId) {
      cState.lastFollowUpSceneId = prev.lastSceneId;
    }
    perContact[item.contactId] = cState;
    pendingUnanswered[item.contactId] = {
      messageId: item.messageId,
      reason: item.reason,
      day,
      slot,
      ...(item.invite ? { invite: item.invite } : null),
    };
  }

  return {
    ...save,
    director: {
      ...prev,
      lastPushClock: { day, slot },
      pushesToday: (sameDay ? prev.pushesToday ?? 0 : 0) + emitted.length,
      perContact,
      pendingUnanswered,
    },
  };
}

/** Record a finished scene so `follow_up` and `check_in` have accurate recency. */
export function recordDirectorSceneEnd(
  save: GameSave,
  sceneId: string,
  presentCastIds: readonly string[],
  sceneDay: number = save.clock.day,
): GameSave {
  const prev = save.director ?? {};
  const day = Math.max(1, Math.trunc(sceneDay));
  const perContact: Record<string, DirectorPerContactState> = { ...(prev.perContact ?? {}) };
  const uniqueCast = [...new Set(presentCastIds.filter(Boolean))];
  for (const id of uniqueCast) {
    perContact[id] = {
      ...(perContact[id] ?? {}),
      lastContactDay: day,
    };
  }
  return {
    ...save,
    director: {
      ...prev,
      lastSceneId: sceneId,
      lastSceneDay: day,
      lastSceneCastIds: uniqueCast,
      perContact,
    },
  };
}

/** Clear a contact's pending unanswered text when the player replies. */
export function clearPendingUnanswered(save: GameSave, contactId: string): GameSave {
  const prev = save.director;
  if (!prev) return save;
  const day = Math.max(1, Math.trunc(save.clock.day));
  const pending = { ...(prev.pendingUnanswered ?? {}) };
  const hadPending = contactId in pending;
  delete pending[contactId];
  const perContact: Record<string, DirectorPerContactState> = {
    ...(prev.perContact ?? {}),
    [contactId]: {
      ...(prev.perContact?.[contactId] ?? {}),
      lastContactDay: day,
    },
  };
  const nextDirector: DirectorState = {
    ...prev,
    perContact,
  };
  if (Object.keys(pending).length > 0) nextDirector.pendingUnanswered = pending;
  else delete nextDirector.pendingUnanswered;
  if (!hadPending && prev.perContact?.[contactId]?.lastContactDay === day) return save;
  return {
    ...save,
    director: nextDirector,
  };
}

/**
 * Resolve any unanswered proactive texts when the player leaves the Home Hub:
 * clears `pendingUnanswered` and applies a small affinity dip (-2 for an
 * ignored invite, -1 for a casual text).
 */
export function resolveUnansweredOnLeaveHub(save: GameSave): GameSave {
  const pending = save.director?.pendingUnanswered;
  if (!pending || Object.keys(pending).length === 0) return save;

  const cast = { ...save.snapshot.cast };
  let changed = false;
  for (const [contactId, entry] of Object.entries(pending)) {
    const member = cast[contactId];
    if (!member) continue;
    const dip = entry.reason === 'invite' || entry.invite ? UNANSWERED_DIP_INVITE : UNANSWERED_DIP_CASUAL;
    cast[contactId] = {
      ...member,
      affinity: clampMeter(member.affinity + dip),
    };
    changed = true;
  }

  const nextDirector: DirectorState = { ...save.director };
  delete nextDirector.pendingUnanswered;

  return {
    ...save,
    ...(changed ? { snapshot: { ...save.snapshot, cast } } : null),
    director: nextDirector,
  };
}

/**
 * Commit a structured `IncomingMessageInvite` to both the protagonist's and
 * the inviting contact's `once`-off calendar cleanly with mirroring.
 */
export function acceptInviteToCalendar(
  save: GameSave,
  contactId: string,
  invite: IncomingMessageInvite,
): GameSave {
  const snapshot = save.snapshot;
  const owners = [
    PROTAGONIST_CALENDAR_OWNER,
    ...[...new Set([...snapshot.castIds, ...Object.keys(snapshot.cast)])].filter(
      (id) => id !== PROTAGONIST_CALENDAR_OWNER,
    ),
  ];
  const rawMap: CalendarOwnerMap = {
    [PROTAGONIST_CALENDAR_OWNER]: snapshot.protagonist.calendar ?? [],
  };
  for (const id of owners) {
    if (id === PROTAGONIST_CALENDAR_OWNER) continue;
    rawMap[id] = snapshot.cast[id]?.calendar ?? [];
  }
  const reconciled = reconcileCalendarMap(rawMap, owners, snapshot.startDate);
  const current = reconciled[PROTAGONIST_CALENDAR_OWNER] ?? [];

  // Skip if an identical event already exists on this date/slot.
  const duplicate = current.some(
    (entry) =>
      entry.kind === 'once' &&
      entry.date === invite.date &&
      entry.time === invite.time &&
      entry.title.trim().toLowerCase() === invite.title.trim().toLowerCase(),
  );
  if (duplicate) return clearPendingUnanswered(save, contactId);

  const taken = new Set(current.map((entry) => entry.id));
  const event: OnceCalendarEvent = {
    id: createCalendarEventId('once', { date: invite.date, time: invite.time }, taken),
    kind: 'once',
    date: invite.date,
    time: invite.time,
    title: invite.title,
    detail: `Invited by ${snapshot.cast[contactId]?.name ?? contactId}.`,
    summary: '',
    locationId: invite.locationId,
    newLocation: invite.newLocation ?? invite.locationId === null,
    attendees: [PROTAGONIST_CALENDAR_OWNER, contactId],
  };

  const synced = replaceCalendarForOwner(
    reconciled,
    PROTAGONIST_CALENDAR_OWNER,
    [...current, event],
    owners,
    snapshot.startDate,
  );
  const cast = { ...snapshot.cast };
  for (const id of owners) {
    if (id === PROTAGONIST_CALENDAR_OWNER) continue;
    const member = cast[id];
    if (member) cast[id] = { ...member, calendar: synced[id] ?? [] };
  }

  return clearPendingUnanswered(
    {
      ...save,
      snapshot: {
        ...snapshot,
        protagonist: {
          ...snapshot.protagonist,
          calendar: synced[PROTAGONIST_CALENDAR_OWNER] ?? [],
        },
        cast,
      },
    },
    contactId,
  );
}
