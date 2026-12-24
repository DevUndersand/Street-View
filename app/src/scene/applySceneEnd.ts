/**
 * Apply an end-of-scene summary to a save (pure, immutable).
 *
 * Handles time progression, money, stat growth, new/improved skills, present
 * cast meters/contact/memories/relationships/cast summaries, story facts,
 * protagonist calendar changes, place/home description updates, and stores the
 * recap as `lastSceneRecap`. Absent cast members are never modified.
 */
import { STAT_IDS } from '@/characters/bible';
import {
  PROTAGONIST_CALENDAR_OWNER,
  createCalendarEventId,
  normalizeCalendar,
  reconcileCalendarMap,
  replaceCalendarForOwner,
  type CalendarOwnerMap,
  type CharacterCalendarEvent,
} from '@/characters/calendar';
import { normalizeCastSummary } from '@/characters/castSummary';
import { normalizeMinorCharacters } from '@/characters/minor';
import { tagCityName } from '@/city/cityTag';
import { TIME_OF_DAY_IDS } from '@/city/timeOfDay';
import type { GameSave, GameSaveClock } from '@/repositories/saveRepo';
import { clampMeter, normalizeRelationshipSetting } from '@/wizard/setup';
import type { ActiveScene } from './activeScene';
import type { SceneEndCalendarChange, SceneEndResponse } from './endScene';

const MAX_SKILL_PROGRESS = 10;
const MAX_MEMORIES_PER_CHARACTER = 50;
const MAX_STORY_FACTS = 50;

function cloneSave(save: GameSave): GameSave {
  return JSON.parse(JSON.stringify(save)) as GameSave;
}

function rawCastId(id: string): string {
  return id.startsWith('cast:') ? id.slice('cast:'.length) : id;
}

function cityText(value: string, cityName: string): string {
  return tagCityName(value.trim(), cityName);
}

/** Advance the run clock by whole time-of-day slots, at least 1, wrapping days. */
export function advanceSaveClock(clock: GameSaveClock, timeAdvance: number): GameSaveClock {
  const slots = Math.max(1, Math.min(21, Math.trunc(timeAdvance)));
  const slotIndex = Math.max(0, TIME_OF_DAY_IDS.indexOf(clock.slot));
  const day = Math.max(1, Math.trunc(clock.day));
  const total = (day - 1) * TIME_OF_DAY_IDS.length + slotIndex + slots;
  return {
    day: Math.floor(total / TIME_OF_DAY_IDS.length) + 1,
    slot: TIME_OF_DAY_IDS[total % TIME_OF_DAY_IDS.length]!,
  };
}

function applyCalendarChanges(
  current: CharacterCalendarEvent[],
  changes: readonly SceneEndCalendarChange[],
): CharacterCalendarEvent[] {
  let entries: CharacterCalendarEvent[] = current.map((entry) => ({
    ...entry,
    attendees: [...entry.attendees],
  }));
  for (const change of changes) {
    if (change.op === 'cancel') {
      if (change.id) entries = entries.filter((entry) => entry.id !== change.id);
      continue;
    }
    if (!change.kind || !change.time) continue;
    const summary = change.summary ?? '';
    if (change.op === 'update') {
      if (!change.id) continue;
      const index = entries.findIndex((entry) => entry.id === change.id);
      if (index < 0) continue;
      const existing = entries[index]!;
      if (change.kind === 'once') {
        if (change.date === null) continue;
        entries[index] = {
          id: existing.id,
          kind: 'once',
          date: change.date,
          time: change.time,
          title: change.title,
          detail: change.detail,
          summary: summary || (existing.kind === 'once' ? existing.summary : ''),
          attendees: change.attendees,
          locationId: change.locationId,
          newLocation: change.newLocation,
        };
      } else {
        if (!change.weekday) continue;
        entries[index] = {
          id: existing.id,
          kind: 'recurring',
          weekday: change.weekday,
          time: change.time,
          title: change.title,
          detail: change.detail,
          attendees: change.attendees,
          locationId: change.locationId,
          newLocation: change.newLocation,
        };
      }
      continue;
    }
    const taken = new Set(entries.map((entry) => entry.id));
    if (change.kind === 'once') {
      if (change.date === null) continue;
      entries.push({
        id: createCalendarEventId('once', { date: change.date, time: change.time }, taken),
        kind: 'once',
        date: change.date,
        time: change.time,
        title: change.title,
        detail: change.detail,
        summary,
        attendees: change.attendees,
        locationId: change.locationId,
        newLocation: change.newLocation,
      });
    } else {
      if (!change.weekday) continue;
      entries.push({
        id: createCalendarEventId(
          'recurring',
          { weekday: change.weekday, time: change.time },
          taken,
        ),
        kind: 'recurring',
        weekday: change.weekday,
        time: change.time,
        title: change.title,
        detail: change.detail,
        attendees: change.attendees,
        locationId: change.locationId,
        newLocation: change.newLocation,
      });
    }
  }
  return normalizeCalendar(entries, { ownerId: PROTAGONIST_CALENDAR_OWNER });
}

/**
 * Apply one validated end-of-scene summary to a save and return the updated
 * save without mutating the input.
 */
export function applySceneEnd(
  save: GameSave,
  scene: ActiveScene,
  summary: SceneEndResponse,
): GameSave {
  const next = cloneSave(save);
  const snapshot = next.snapshot;
  const cityName = snapshot.city.cityName;
  const presentRawIds = new Set(scene.presentCast.map((cast) => rawCastId(cast.id)));
  const protagonistName = cityText(snapshot.protagonist.name.trim() || 'Protagonist', cityName);

  // Time, money, stats and the last-scene recap.
  next.clock = advanceSaveClock(next.clock, summary.timeAdvance);
  next.cash += summary.moneyChange;
  for (const stat of STAT_IDS) {
    const delta = summary.statGrowth[stat] ?? 0;
    snapshot.protagonist.stats[stat] = Math.max(
      0,
      Math.min(100, snapshot.protagonist.stats[stat] + delta),
    );
  }
  next.lastSceneRecap = summary.recap;

  // New and improved skills.
  const skills = snapshot.protagonist.skills;
  const takenSkillIds = new Set(skills.map((skill) => skill.id));
  const skillByName = (name: string) =>
    skills.find((skill) => skill.name.trim().toLowerCase() === name.trim().toLowerCase());
  for (const name of summary.newSkills) {
    if (skillByName(name)) continue;
    let counter = skills.length + 1;
    let id = `skill_${counter}`;
    while (takenSkillIds.has(id)) id = `skill_${++counter}`;
    takenSkillIds.add(id);
    skills.push({ id, name, progress: 1 });
  }
  for (const name of summary.skillImprovements) {
    const skill = skillByName(name);
    if (!skill) continue;
    skill.progress = Math.min(MAX_SKILL_PROGRESS, skill.progress + 1);
  }

  // Every present major character has now met the protagonist.
  for (const rawId of presentRawIds) {
    const member = snapshot.cast[rawId];
    if (member) member.metProtagonist = true;
  }

  for (const change of summary.castChanges) {
    const castId = rawCastId(change.id);
    if (!presentRawIds.has(castId)) continue;
    const member = snapshot.cast[castId];
    if (!member) continue;
    member.affinity = clampMeter(member.affinity + change.affinity);
    member.attraction = clampMeter(member.attraction + change.attraction);
    if (change.contactExchange) member.gaveContactInfo = true;
    if (change.memory) {
      const memories = [...(member.memories ?? []), change.memory];
      member.memories = memories.slice(-MAX_MEMORIES_PER_CHARACTER);
    }
    if (change.protagonistRelationship) {
      member.protagonistRelationship = normalizeRelationshipSetting(
        change.protagonistRelationship,
        {
          fromName: cityText(member.name.trim() || castId, cityName),
          toName: protagonistName,
        },
      );
    }
    if (change.summary) {
      member.summary = normalizeCastSummary(change.summary, cityName);
    }
  }

  for (const change of summary.relationshipChanges) {
    const fromId = rawCastId(change.from);
    if (!presentRawIds.has(fromId)) continue;
    const fromMember = snapshot.cast[fromId];
    if (!fromMember) continue;
    const fromName = cityText(fromMember.name.trim() || fromId, cityName);
    if (change.to === 'protagonist') {
      fromMember.protagonistRelationship = normalizeRelationshipSetting(
        {
          status: change.status,
          summary: change.summary,
          details: change.details,
        },
        { fromName, toName: protagonistName },
      );
      continue;
    }
    const toId = rawCastId(change.to);
    if (toId === fromId || !presentRawIds.has(toId)) continue;
    const toMember = snapshot.cast[toId];
    if (!toMember) continue;
    const toName = cityText(toMember.name.trim() || toId, cityName);
    fromMember.relationships[toId] = normalizeRelationshipSetting(
      {
        status: change.status,
        summary: change.summary,
        details: change.details,
      },
      { fromName, toName },
    );
  }

  if (summary.storyFact) {
    const facts = [...(next.storyFacts ?? [])];
    if (!facts.some((fact) => fact.trim().toLowerCase() === summary.storyFact!.toLowerCase())) {
      facts.push(summary.storyFact);
    }
    next.storyFacts = facts.slice(-MAX_STORY_FACTS);
  }

  applyPlaceUpdates(next, scene, summary);
  // A finished scene is no longer in progress: hub saves must not reopen it.
  delete next.activeScene;

  if (summary.calendarChanges.length > 0) {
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
    const nextProtagonist = applyCalendarChanges(
      reconciled[PROTAGONIST_CALENDAR_OWNER] ?? [],
      summary.calendarChanges,
    );
    const synced = replaceCalendarForOwner(
      reconciled,
      PROTAGONIST_CALENDAR_OWNER,
      nextProtagonist,
      owners,
      snapshot.startDate,
    );
    snapshot.protagonist.calendar = synced[PROTAGONIST_CALENDAR_OWNER] ?? [];
    for (const id of owners) {
      if (id === PROTAGONIST_CALENDAR_OWNER) continue;
      const member = snapshot.cast[id];
      if (member) member.calendar = synced[id] ?? [];
    }
  }

  return next;
}

function applyPlaceUpdates(save: GameSave, scene: ActiveScene, summary: SceneEndResponse): void {
  const snapshot = save.snapshot;
  const homePlace = snapshot.city.places.find((candidate) => candidate.home === true);
  const homeId = homePlace?.id ?? null;
  // Visiting a location marks it discovered.
  for (const visitedId of scene.visitedLocations) {
    const rawVisitedId = visitedId.startsWith('place:')
      ? visitedId.slice('place:'.length)
      : visitedId;
    const visitedPlace = snapshot.city.places.find((candidate) => candidate.id === rawVisitedId);
    if (visitedPlace) visitedPlace.discovered = true;
  }
  for (const update of summary.placeUpdates) {
    const rawPlaceId = update.locationId.startsWith('place:')
      ? update.locationId.slice('place:'.length)
      : update.locationId;
    // When homeUpdate is present, the home's placeUpdate is ignored entirely.
    if (summary.homeUpdate && rawPlaceId === homeId) continue;
    const place = snapshot.city.places.find((candidate) => candidate.id === rawPlaceId);
    if (!place) continue;
    place.discovered = true;
    if (update.description) {
      place.description = update.description;
      if (place.home) {
        snapshot.apartment = { ...snapshot.apartment, description: update.description };
      }
    }
    if (update.minorCharacters.length > 0) {
      place.minorCharacters = normalizeMinorCharacters([
        ...(place.minorCharacters ?? []),
        ...update.minorCharacters,
      ]);
    }
  }

  if (summary.homeUpdate) {
    snapshot.apartment = { ...snapshot.apartment, description: summary.homeUpdate };
    if (homePlace) homePlace.description = summary.homeUpdate;
  }
}
