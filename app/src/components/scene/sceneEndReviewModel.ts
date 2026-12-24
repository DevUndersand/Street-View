import {
  PROTAGONIST_CALENDAR_OWNER,
  WEEKDAY_IDS,
  normalizeCalendarDate,
  type CalendarEventKind,
  type WeekdayId,
} from '@/characters/calendar';
import { CAST_SUMMARY_MAX } from '@/characters/castSummary';
import { MINOR_CHARACTER_NAME_MAX, MINOR_CHARACTER_SUMMARY_MAX } from '@/characters/minor';
import { resolveCityTag, tagCityName } from '@/city/cityTag';
import { isTimeOfDayId, type TimeOfDayId } from '@/city/timeOfDay';
import type { GameSave } from '@/repositories/saveRepo';
import type { ActiveScene } from '@/scene/activeScene';
import type {
  SceneEndCalendarChange,
  SceneEndCastChange,
  SceneEndPlaceUpdate,
  SceneEndRelationshipChange,
  SceneEndResponse,
} from '@/scene/endScene';
import { isRelationshipStatus, type RelationshipStatus, type Stats } from '@/wizard/setup';

export const RECAP_MAX = 600;
export const STORY_FACT_MAX = 1000;
export const PLACE_DESCRIPTION_MAX = 1200;
export const HOME_DESCRIPTION_MAX = 1200;
export const MEMORY_MAX = 300;
export const SKILL_MAX = 80;
export const SKILL_COUNT_MAX = 3;
export const STAT_IDS: (keyof Stats)[] = ['fitness', 'appearance', 'smarts', 'charm'];
export const STAT_LABELS: Record<keyof Stats, string> = {
  fitness: 'Fitness',
  appearance: 'Appearance',
  smarts: 'Smarts',
  charm: 'Charm',
};

export interface SceneEndReviewContext {
  scene: ActiveScene;
  save: GameSave;
}

export function displaySummary(summary: SceneEndResponse, cityName: string): SceneEndResponse {
  const text = (value: string): string => resolveCityTag(value, cityName);
  const optional = (value: string | null): string | null => (value === null ? null : text(value));
  return {
    recap: text(summary.recap),
    timeAdvance: summary.timeAdvance,
    statGrowth: { ...summary.statGrowth },
    moneyChange: summary.moneyChange,
    newSkills: summary.newSkills.map(text),
    skillImprovements: summary.skillImprovements.map(text),
    castChanges: summary.castChanges.map((change) => ({
      ...change,
      memory: optional(change.memory),
      summary: optional(change.summary),
      protagonistRelationship: change.protagonistRelationship
        ? {
            status: change.protagonistRelationship.status,
            summary: text(change.protagonistRelationship.summary),
            details: text(change.protagonistRelationship.details),
          }
        : null,
    })),
    relationshipChanges: summary.relationshipChanges.map((change) => ({
      ...change,
      summary: text(change.summary),
      details: text(change.details),
    })),
    storyFact: optional(summary.storyFact),
    calendarChanges: summary.calendarChanges.map((change) => ({
      ...change,
      title: text(change.title),
      detail: text(change.detail),
      summary: optional(change.summary),
    })),
    placeUpdates: summary.placeUpdates.map((update) => ({
      locationId: update.locationId,
      description: optional(update.description),
      minorCharacters: update.minorCharacters.map((minor) => ({
        name: text(minor.name),
        summary: text(minor.summary),
      })),
    })),
    homeUpdate: optional(summary.homeUpdate),
  };
}

export function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

export function parseNumberInput(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : 0;
}

function dedupeSkillNames(names: string[], cityName: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const name = tagCityName(raw.trim(), cityName).slice(0, SKILL_MAX);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= SKILL_COUNT_MAX) break;
  }
  return out;
}

/** Validate and normalize an edited SceneEndReview draft before applying it. */
export function normalizeSceneEndReview(
  draft: SceneEndResponse,
  { scene, save }: SceneEndReviewContext,
): { summary: SceneEndResponse } | { error: string } {
  const cityName = save.snapshot.city.cityName;
  const cityText = (value: string): string => tagCityName(value.trim(), cityName);
  const optionalText = (value: string | null, max: number): string | null => {
    const text = cityText(value ?? '');
    return text ? text.slice(0, max) : null;
  };

  const recap = cityText(draft.recap).replace(/\s+/g, ' ').slice(0, RECAP_MAX);
  if (!recap) return { error: 'Recap is required.' };

  const present = scene.presentCast.map((cast) =>
    cast.id.startsWith('cast:') ? cast.id.slice('cast:'.length) : cast.id,
  );
  const presentSet = new Set(present);
  const presentPrefixed = new Set(present.map((id) => `cast:${id}` as const));

  const statGrowth: Stats = {
    fitness: clampInt(draft.statGrowth.fitness, 0, 3),
    appearance: clampInt(draft.statGrowth.appearance, 0, 3),
    smarts: clampInt(draft.statGrowth.smarts, 0, 3),
    charm: clampInt(draft.statGrowth.charm, 0, 3),
  };

  const castChanges: SceneEndCastChange[] = [];
  const seenCast = new Set<string>();
  for (const change of draft.castChanges) {
    if (!presentPrefixed.has(change.id) || seenCast.has(change.id)) continue;
    seenCast.add(change.id);
    const relationship = change.protagonistRelationship;
    castChanges.push({
      id: change.id,
      affinity: Number.isFinite(change.affinity) ? Math.trunc(change.affinity) : 0,
      attraction: Number.isFinite(change.attraction) ? Math.trunc(change.attraction) : 0,
      memory: optionalText(change.memory, MEMORY_MAX),
      contactExchange: change.contactExchange === true,
      protagonistRelationship: relationship
        ? {
            status: isRelationshipStatus(relationship.status)
              ? (relationship.status as RelationshipStatus)
              : 'Unknown',
            summary: cityText(relationship.summary),
            details: cityText(relationship.details),
          }
        : null,
      summary: optionalText(change.summary, CAST_SUMMARY_MAX),
    });
  }

  const relationshipChanges: SceneEndRelationshipChange[] = [];
  const seenPairs = new Set<string>();
  for (const change of draft.relationshipChanges) {
    if (change.to === 'protagonist') continue;
    const fromRaw = change.from.startsWith('cast:') ? change.from.slice(5) : change.from;
    if (!presentSet.has(fromRaw)) continue;
    const from = `cast:${fromRaw}` as const;
    const toRaw = change.to.startsWith('cast:') ? change.to.slice(5) : change.to;
    if (!presentSet.has(toRaw) || toRaw === fromRaw) continue;
    const to = `cast:${toRaw}` as const;
    const key = `${from}->${to}`;
    if (seenPairs.has(key)) continue;
    seenPairs.add(key);
    relationshipChanges.push({
      from,
      to,
      status: isRelationshipStatus(change.status) ? change.status : 'Unknown',
      summary: cityText(change.summary),
      details: cityText(change.details),
    });
  }

  const knownPlaceIds = new Set(save.snapshot.city.places.map((place) => place.id));
  const calendarChanges: SceneEndCalendarChange[] = [];
  for (const change of draft.calendarChanges) {
    const id = change.id?.trim() ? change.id.trim().slice(0, 64) : null;
    if (change.op === 'cancel') {
      if (!id) return { error: 'Every cancelled calendar entry needs an event id.' };
      calendarChanges.push({
        op: 'cancel',
        id,
        kind: null,
        date: null,
        weekday: null,
        time: null,
        title: '',
        detail: '',
        summary: null,
        attendees: [],
        locationId: null,
        newLocation: false,
      });
      continue;
    }
    if (change.op === 'update' && !id) {
      return { error: 'Every updated calendar entry needs an event id.' };
    }
    const kind: CalendarEventKind = change.kind === 'recurring' ? 'recurring' : 'once';
    const time: TimeOfDayId = isTimeOfDayId(change.time) ? change.time : 'morning';
    const title = cityText(change.title).slice(0, 80);
    if (!title) return { error: 'Every calendar entry needs a title.' };
    const detail = cityText(change.detail).slice(0, 160);
    let locationId: string | null = null;
    let newLocation = false;
    if (!change.newLocation && change.locationId && knownPlaceIds.has(change.locationId)) {
      locationId = change.locationId;
    } else {
      newLocation = true;
    }
    const seenAttendees = new Set<string>();
    const attendees: string[] = [];
    for (const raw of change.attendees) {
      let attendee: string | null = null;
      if (raw === PROTAGONIST_CALENDAR_OWNER) attendee = PROTAGONIST_CALENDAR_OWNER;
      else {
        const rawId = raw.startsWith('cast:') ? raw.slice(5) : raw;
        if (presentSet.has(rawId)) attendee = rawId;
      }
      if (!attendee || seenAttendees.has(attendee)) continue;
      seenAttendees.add(attendee);
      attendees.push(attendee);
    }
    if (kind === 'once') {
      const date = normalizeCalendarDate(change.date);
      if (!date) return { error: 'Once-off calendar entries need a valid date (YYYY-MM-DD).' };
      calendarChanges.push({
        op: change.op,
        id,
        kind: 'once',
        date,
        weekday: null,
        time,
        title,
        detail,
        summary: optionalText(change.summary, 500),
        attendees,
        locationId,
        newLocation,
      });
    } else {
      if (!WEEKDAY_IDS.includes(change.weekday as WeekdayId)) {
        return { error: 'Recurring calendar entries need a weekday.' };
      }
      calendarChanges.push({
        op: change.op,
        id,
        kind: 'recurring',
        date: null,
        weekday: change.weekday as WeekdayId,
        time,
        title,
        detail,
        summary: null,
        attendees,
        locationId,
        newLocation,
      });
    }
  }

  const visitedPlaceIds = new Set(
    scene.visitedLocations.map((id) => (id.startsWith('place:') ? id : `place:${id}`)),
  );
  const placeUpdates: SceneEndPlaceUpdate[] = [];
  const seenPlaceUpdates = new Set<string>();
  for (const entry of draft.placeUpdates) {
    const rawLocationId = entry.locationId?.trim() ?? '';
    const locationId = rawLocationId.startsWith('place:')
      ? rawLocationId
      : `place:${rawLocationId}`;
    if (!visitedPlaceIds.has(locationId)) {
      return { error: 'Every place update needs a visited location.' };
    }
    if (seenPlaceUpdates.has(locationId)) {
      return { error: 'Each visited location can only have one place update.' };
    }
    seenPlaceUpdates.add(locationId);
    const description = optionalText(entry.description, PLACE_DESCRIPTION_MAX);
    const minorCharacters: { name: string; summary: string }[] = [];
    for (const minor of entry.minorCharacters) {
      const name = cityText(minor.name).slice(0, MINOR_CHARACTER_NAME_MAX);
      const summary = cityText(minor.summary).slice(0, MINOR_CHARACTER_SUMMARY_MAX);
      if (!name || !summary) continue;
      minorCharacters.push({ name, summary });
    }
    if (description || minorCharacters.length > 0) {
      placeUpdates.push({ locationId, description, minorCharacters });
    }
  }

  return {
    summary: {
      recap,
      timeAdvance: clampInt(draft.timeAdvance, 1, 21),
      statGrowth,
      moneyChange: clampInt(draft.moneyChange, -10000, 10000),
      newSkills: dedupeSkillNames(draft.newSkills, cityName),
      skillImprovements: dedupeSkillNames(draft.skillImprovements, cityName),
      castChanges,
      relationshipChanges,
      storyFact: optionalText(draft.storyFact, STORY_FACT_MAX),
      calendarChanges,
      placeUpdates,
      homeUpdate: optionalText(draft.homeUpdate, HOME_DESCRIPTION_MAX),
    },
  };
}

export function castName(scene: ActiveScene, save: GameSave, prefixed: string): string {
  const cityName = save.snapshot.city.cityName;
  const raw = prefixed.startsWith('cast:') ? prefixed.slice(5) : prefixed;
  const fromScene = scene.presentCast.find((cast) => cast.id === `cast:${raw}`);
  if (fromScene) return tagCityName(fromScene.name, cityName);
  const member = save.snapshot.cast[raw];
  return tagCityName(member?.name || raw, cityName);
}

export function newCalendarChange(): SceneEndCalendarChange {
  return {
    op: 'add',
    id: null,
    kind: 'once',
    date: null,
    weekday: null,
    time: 'afternoon',
    title: '',
    detail: '',
    summary: null,
    attendees: [],
    locationId: null,
    newLocation: true,
  };
}
