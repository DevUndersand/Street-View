import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  PROTAGONIST_CALENDAR_OWNER,
  WEEKDAY_IDS,
  WEEKDAY_LABELS,
  normalizeCalendarDate,
  type CalendarEventKind,
  type WeekdayId,
} from '@/characters/calendar';
import { CAST_SUMMARY_MAX } from '@/characters/castSummary';
import { MINOR_CHARACTER_NAME_MAX, MINOR_CHARACTER_SUMMARY_MAX } from '@/characters/minor';
import { resolveCityTag, tagCityName } from '@/city/cityTag';
import {
  TIME_OF_DAY_IDS,
  TIME_OF_DAY_LABELS,
  isTimeOfDayId,
  type TimeOfDayId,
} from '@/city/timeOfDay';
import type { GameSave } from '@/repositories/saveRepo';
import type { ActiveScene } from '@/scene/activeScene';
import type {
  SceneEndCalendarChange,
  SceneEndCastChange,
  SceneEndPlaceUpdate,
  SceneEndRelationshipChange,
  SceneEndResponse,
} from '@/scene/endScene';
import {
  RELATIONSHIP_STATUSES,
  isRelationshipStatus,
  type RelationshipStatus,
  type Stats,
} from '@/wizard/setup';
import styles from './SceneEndReview.module.css';

const RECAP_MAX = 600;
const STORY_FACT_MAX = 1000;
const PLACE_DESCRIPTION_MAX = 1200;
const HOME_DESCRIPTION_MAX = 1200;
const MEMORY_MAX = 300;
const SKILL_MAX = 80;
const SKILL_COUNT_MAX = 3;
const STAT_IDS: (keyof Stats)[] = ['fitness', 'appearance', 'smarts', 'charm'];
const STAT_LABELS: Record<keyof Stats, string> = {
  fitness: 'Fitness',
  appearance: 'Appearance',
  smarts: 'Smarts',
  charm: 'Charm',
};

export interface SceneEndReviewContext {
  scene: ActiveScene;
  save: GameSave;
}

function displaySummary(summary: SceneEndResponse, cityName: string): SceneEndResponse {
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

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function parseNumberInput(value: string): number {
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
  }
  return out.slice(0, SKILL_COUNT_MAX);
}

/**
 * Validate and normalize the editable scene-end report into the same contract
 * the model parser produces, so applying it uses the exact same rules.
 */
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
        id: change.op === 'update' ? id : id,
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
      timeAdvance: clampInt(draft.timeAdvance, 1, 35),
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

function castName(scene: ActiveScene, save: GameSave, prefixed: string): string {
  const cityName = save.snapshot.city.cityName;
  const raw = prefixed.startsWith('cast:') ? prefixed.slice(5) : prefixed;
  const fromScene = scene.presentCast.find((cast) => cast.id === `cast:${raw}`);
  if (fromScene) return tagCityName(fromScene.name, cityName);
  const member = save.snapshot.cast[raw];
  return tagCityName(member?.name || raw, cityName);
}

function newCalendarChange(): SceneEndCalendarChange {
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

interface SceneEndReviewProps extends SceneEndReviewContext {
  summary: SceneEndResponse;
  onApply: (summary: SceneEndResponse) => void;
  onBack: () => void;
}

/**
 * Full-screen editable report of the end-of-scene summary. Nothing is applied
 * to the save until the player confirms; every value can be edited/removed.
 */
export function SceneEndReview({ summary, scene, save, onApply, onBack }: SceneEndReviewProps) {
  const cityName = save.snapshot.city.cityName;
  const [draft, setDraft] = useState<SceneEndResponse>(() => displaySummary(summary, cityName));
  const [error, setError] = useState<string | null>(null);
  const idPrefix = useId();
  const protagonistName = tagCityName(
    save.snapshot.protagonist.name.trim() || 'Protagonist',
    cityName,
  );
  const presentCast = scene.presentCast.map((cast) => {
    const raw = cast.id.startsWith('cast:') ? cast.id.slice(5) : cast.id;
    return { raw, prefixed: `cast:${raw}` as const, name: tagCityName(cast.name, cityName) };
  });

  const fieldId = (name: string): string => `${idPrefix}-${name}`;

  const update = (patch: Partial<SceneEndResponse>): void => {
    setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  };

  const patchStat = (stat: keyof Stats, value: number): void => {
    setDraft((current) => ({
      ...current,
      statGrowth: { ...current.statGrowth, [stat]: value },
    }));
  };

  const patchSkillList = (
    key: 'newSkills' | 'skillImprovements',
    index: number,
    value: string,
  ): void => {
    setDraft((current) => ({
      ...current,
      [key]: current[key].map((skill, i) => (i === index ? value : skill)),
    }));
  };

  const removeSkill = (key: 'newSkills' | 'skillImprovements', index: number): void => {
    setDraft((current) => ({
      ...current,
      [key]: current[key].filter((_, i) => i !== index),
    }));
  };

  const addSkill = (key: 'newSkills' | 'skillImprovements'): void => {
    setDraft((current) =>
      current[key].length >= SKILL_COUNT_MAX
        ? current
        : { ...current, [key]: [...current[key], ''] },
    );
  };

  const patchCastChange = (index: number, patch: Partial<SceneEndCastChange>): void => {
    setDraft((current) => ({
      ...current,
      castChanges: current.castChanges.map((change, i) =>
        i === index ? { ...change, ...patch } : change,
      ),
    }));
  };

  const removeCastChange = (index: number): void => {
    setDraft((current) => ({
      ...current,
      castChanges: current.castChanges.filter((_, i) => i !== index),
    }));
  };

  const addCastChange = (): void => {
    setDraft((current) => {
      const used = new Set(current.castChanges.map((change) => change.id));
      const next = presentCast.find((cast) => !used.has(cast.prefixed));
      if (!next) return current;
      return {
        ...current,
        castChanges: [
          ...current.castChanges,
          {
            id: next.prefixed,
            affinity: 0,
            attraction: 0,
            memory: null,
            contactExchange: false,
            protagonistRelationship: null,
            summary: null,
          },
        ],
      };
    });
  };

  const setCastRelationship = (index: number, enabled: boolean): void => {
    patchCastChange(index, {
      protagonistRelationship: enabled
        ? { status: 'Acquaintance', summary: '', details: '' }
        : null,
    });
  };

  const patchCastRelationship = (
    index: number,
    patch: Partial<NonNullable<SceneEndCastChange['protagonistRelationship']>>,
  ): void => {
    setDraft((current) => ({
      ...current,
      castChanges: current.castChanges.map((change, i) =>
        i === index && change.protagonistRelationship
          ? {
              ...change,
              protagonistRelationship: { ...change.protagonistRelationship, ...patch },
            }
          : change,
      ),
    }));
  };

  const patchRelationshipChange = (
    index: number,
    patch: Partial<SceneEndRelationshipChange>,
  ): void => {
    setDraft((current) => ({
      ...current,
      relationshipChanges: current.relationshipChanges.map((change, i) =>
        i === index ? { ...change, ...patch } : change,
      ),
    }));
  };

  const removeRelationshipChange = (index: number): void => {
    setDraft((current) => ({
      ...current,
      relationshipChanges: current.relationshipChanges.filter((_, i) => i !== index),
    }));
  };

  const addRelationshipChange = (): void => {
    setDraft((current) => {
      if (presentCast.length === 0) return current;
      const from = presentCast[0]!;
      const target = presentCast[1] ?? null;
      const existing = new Set(current.relationshipChanges.map((c) => `${c.from}->${c.to}`));
      const candidates: `cast:${string}`[] = target ? [target.prefixed] : [];
      const to = candidates.find((candidate) => !existing.has(`${from.prefixed}->${candidate}`));
      if (!to) return current;
      return {
        ...current,
        relationshipChanges: [
          ...current.relationshipChanges,
          { from: from.prefixed, to, status: 'Acquaintance', summary: '', details: '' },
        ],
      };
    });
  };

  const patchCalendarChange = (index: number, patch: Partial<SceneEndCalendarChange>): void => {
    setDraft((current) => ({
      ...current,
      calendarChanges: current.calendarChanges.map((change, i) =>
        i === index ? { ...change, ...patch } : change,
      ),
    }));
  };

  const removeCalendarChange = (index: number): void => {
    setDraft((current) => ({
      ...current,
      calendarChanges: current.calendarChanges.filter((_, i) => i !== index),
    }));
  };

  const addCalendarChange = (): void => {
    setDraft((current) => ({
      ...current,
      calendarChanges: [...current.calendarChanges, newCalendarChange()],
    }));
  };

  const setCalendarOp = (
    index: number,
    change: SceneEndCalendarChange,
    op: SceneEndCalendarChange['op'],
  ): void => {
    if (op === 'cancel') {
      patchCalendarChange(index, {
        op,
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
      return;
    }
    if (change.op === 'cancel') {
      patchCalendarChange(index, {
        op,
        kind: 'once',
        date: save.snapshot.startDate,
        weekday: null,
        time: 'afternoon',
        title: '',
        detail: '',
        summary: null,
        attendees: [],
        locationId: null,
        newLocation: true,
      });
      return;
    }
    patchCalendarChange(index, { op });
  };

  const setCalendarKind = (
    index: number,
    change: SceneEndCalendarChange,
    kind: CalendarEventKind,
  ): void => {
    if (kind === 'once') {
      patchCalendarChange(index, {
        kind,
        date: change.date ?? save.snapshot.startDate,
        weekday: null,
        summary: change.summary ?? null,
      });
    } else {
      patchCalendarChange(index, {
        kind,
        weekday: change.weekday ?? 'monday',
        date: null,
        summary: null,
      });
    }
  };

  const toggleAttendee = (
    index: number,
    change: SceneEndCalendarChange,
    attendee: string,
  ): void => {
    const next = change.attendees.includes(attendee)
      ? change.attendees.filter((id) => id !== attendee)
      : [...change.attendees, attendee];
    patchCalendarChange(index, { attendees: next });
  };

  const visitedLocations = scene.visitedLocations.map((id) => {
    const normalized = id.startsWith('place:') ? id : `place:${id}`;
    const location = scene.knownLocations.find((entry) => entry.id === normalized);
    return { id: normalized, name: location?.name ?? normalized.replace(/^place:/, '') };
  });

  const patchPlaceUpdate = (index: number, patch: Partial<SceneEndPlaceUpdate>): void => {
    setDraft((current) => ({
      ...current,
      placeUpdates: current.placeUpdates.map((entry, i) =>
        i === index ? { ...entry, ...patch } : entry,
      ),
    }));
  };

  const removePlaceUpdate = (index: number): void => {
    setDraft((current) => ({
      ...current,
      placeUpdates: current.placeUpdates.filter((_, i) => i !== index),
    }));
  };

  const addPlaceUpdate = (): void => {
    setDraft((current) => {
      const used = new Set(current.placeUpdates.map((entry) => entry.locationId));
      const next = visitedLocations.find((entry) => !used.has(entry.id));
      if (!next) return current;
      return {
        ...current,
        placeUpdates: [
          ...current.placeUpdates,
          { locationId: next.id, description: null, minorCharacters: [] },
        ],
      };
    });
  };

  const patchPlaceMinor = (
    updateIndex: number,
    minorIndex: number,
    patch: Partial<{ name: string; summary: string }>,
  ): void => {
    setDraft((current) => ({
      ...current,
      placeUpdates: current.placeUpdates.map((entry, i) =>
        i === updateIndex
          ? {
              ...entry,
              minorCharacters: entry.minorCharacters.map((minor, m) =>
                m === minorIndex ? { ...minor, ...patch } : minor,
              ),
            }
          : entry,
      ),
    }));
  };

  const handleApply = (): void => {
    const normalized = normalizeSceneEndReview(draft, { scene, save });
    if ('error' in normalized) {
      setError(normalized.error);
      return;
    }
    setError(null);
    onApply(normalized.summary);
  };

  const castRelationshipId = (index: number, label: string): string =>
    fieldId(`cast-${index}-relationship-${label}`);

  return createPortal(
    <div
      className={styles.overlay}
      role="dialog"
      aria-modal="true"
      aria-label="Scene summary review"
    >
      <div className={styles.panel}>
        <header className={styles.header}>
          <span className={styles.kicker}>End scene</span>
          <h2 className={styles.title}>Review the summary &amp; changes</h2>
          <p className={styles.subtitle}>
            Everything below is editable. Nothing is saved until you apply the changes.
          </p>
        </header>

        <div className={styles.body}>
          <section className={styles.section}>
            <h3 className={styles.sectionTitle}>Summary</h3>
            <label className={styles.field}>
              <span>Recap</span>
              <textarea
                className={styles.textarea}
                rows={3}
                maxLength={RECAP_MAX}
                value={draft.recap}
                onChange={(event) => update({ recap: event.target.value })}
              />
            </label>
            <div className={styles.row}>
              <label className={styles.field}>
                <span>Time advance (slots, 1-35)</span>
                <input
                  className={styles.input}
                  type="number"
                  min={1}
                  max={35}
                  value={draft.timeAdvance}
                  onChange={(event) =>
                    update({ timeAdvance: parseNumberInput(event.target.value) })
                  }
                />
              </label>
              <label className={styles.field}>
                <span>Money change</span>
                <input
                  className={styles.input}
                  type="number"
                  min={-10000}
                  max={10000}
                  value={draft.moneyChange}
                  onChange={(event) =>
                    update({ moneyChange: parseNumberInput(event.target.value) })
                  }
                />
              </label>
            </div>
          </section>

          <section className={styles.section}>
            <h3 className={styles.sectionTitle}>Stat growth</h3>
            <div className={styles.statGrid}>
              {STAT_IDS.map((stat) => (
                <label key={stat} className={styles.field}>
                  <span>{STAT_LABELS[stat]} (0-3)</span>
                  <input
                    className={styles.input}
                    type="number"
                    min={0}
                    max={3}
                    value={draft.statGrowth[stat]}
                    onChange={(event) => patchStat(stat, parseNumberInput(event.target.value))}
                  />
                </label>
              ))}
            </div>
          </section>

          <section className={styles.section}>
            <h3 className={styles.sectionTitle}>Skills</h3>
            {(['newSkills', 'skillImprovements'] as const).map((key) => (
              <div key={key} className={styles.subsection}>
                <div className={styles.subsectionHead}>
                  <span>{key === 'newSkills' ? 'New skills' : 'Skill improvements'}</span>
                  <button
                    type="button"
                    className={styles.smallButton}
                    disabled={draft[key].length >= SKILL_COUNT_MAX}
                    onClick={() => addSkill(key)}
                  >
                    Add {key === 'newSkills' ? 'new skill' : 'improvement'}
                  </button>
                </div>
                {draft[key].length === 0 && <p className={styles.empty}>None.</p>}
                {draft[key].map((skill, index) => (
                  <div key={`${key}-${index}`} className={styles.inlineRow}>
                    <input
                      className={styles.input}
                      aria-label={`${key === 'newSkills' ? 'New skill' : 'Skill improvement'} ${index + 1}`}
                      maxLength={SKILL_MAX}
                      value={skill}
                      onChange={(event) => patchSkillList(key, index, event.target.value)}
                    />
                    <button
                      type="button"
                      className={styles.removeButton}
                      onClick={() => removeSkill(key, index)}
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            ))}
          </section>

          <section className={styles.section}>
            <div className={styles.subsectionHead}>
              <h3 className={styles.sectionTitle}>Cast changes</h3>
              <button
                type="button"
                className={styles.smallButton}
                disabled={draft.castChanges.length >= presentCast.length}
                onClick={addCastChange}
              >
                Add cast change
              </button>
            </div>
            {draft.castChanges.length === 0 && <p className={styles.empty}>None.</p>}
            {draft.castChanges.map((change, index) => {
              const relationship = change.protagonistRelationship;
              return (
                <div key={`${change.id}-${index}`} className={styles.card}>
                  <div className={styles.cardHead}>
                    <strong>{castName(scene, save, change.id)}</strong>
                    <button
                      type="button"
                      className={styles.removeButton}
                      onClick={() => removeCastChange(index)}
                    >
                      Remove
                    </button>
                  </div>
                  <div className={styles.row}>
                    <label className={styles.field}>
                      <span>Affinity shift</span>
                      <input
                        className={styles.input}
                        type="number"
                        value={change.affinity}
                        onChange={(event) =>
                          patchCastChange(index, {
                            affinity: parseNumberInput(event.target.value),
                          })
                        }
                      />
                    </label>
                    <label className={styles.field}>
                      <span>Attraction shift</span>
                      <input
                        className={styles.input}
                        type="number"
                        value={change.attraction}
                        onChange={(event) =>
                          patchCastChange(index, {
                            attraction: parseNumberInput(event.target.value),
                          })
                        }
                      />
                    </label>
                  </div>
                  <label className={styles.checkbox}>
                    <input
                      type="checkbox"
                      checked={change.contactExchange}
                      onChange={(event) =>
                        patchCastChange(index, { contactExchange: event.target.checked })
                      }
                    />
                    <span>Exchanged contact info</span>
                  </label>
                  <label className={styles.field}>
                    <span>Memory</span>
                    <textarea
                      className={styles.textarea}
                      rows={2}
                      maxLength={MEMORY_MAX}
                      value={change.memory ?? ''}
                      onChange={(event) =>
                        patchCastChange(index, { memory: event.target.value || null })
                      }
                    />
                  </label>
                  <label className={styles.field}>
                    <span>Cast summary</span>
                    <textarea
                      className={styles.textarea}
                      rows={2}
                      maxLength={CAST_SUMMARY_MAX}
                      value={change.summary ?? ''}
                      onChange={(event) =>
                        patchCastChange(index, { summary: event.target.value || null })
                      }
                    />
                  </label>
                  <label className={styles.checkbox}>
                    <input
                      type="checkbox"
                      checked={relationship !== null}
                      onChange={(event) => setCastRelationship(index, event.target.checked)}
                    />
                    <span>Protagonist relationship change</span>
                  </label>
                  {relationship && (
                    <div className={styles.nestedCard}>
                      <div className={styles.row}>
                        <label className={styles.field}>
                          <span>Status</span>
                          <select
                            className={styles.select}
                            value={relationship.status}
                            onChange={(event) =>
                              patchCastRelationship(index, {
                                status: event.target.value as RelationshipStatus,
                              })
                            }
                          >
                            {RELATIONSHIP_STATUSES.map((status) => (
                              <option key={status} value={status}>
                                {status}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <label
                        className={styles.field}
                        htmlFor={castRelationshipId(index, 'summary')}
                      >
                        <span>Relationship summary</span>
                        <textarea
                          id={castRelationshipId(index, 'summary')}
                          className={styles.textarea}
                          rows={2}
                          value={relationship.summary}
                          onChange={(event) =>
                            patchCastRelationship(index, { summary: event.target.value })
                          }
                        />
                      </label>
                      <label
                        className={styles.field}
                        htmlFor={castRelationshipId(index, 'details')}
                      >
                        <span>Relationship details</span>
                        <textarea
                          id={castRelationshipId(index, 'details')}
                          className={styles.textarea}
                          rows={3}
                          value={relationship.details}
                          onChange={(event) =>
                            patchCastRelationship(index, { details: event.target.value })
                          }
                        />
                      </label>
                    </div>
                  )}
                </div>
              );
            })}
          </section>

          <section className={styles.section}>
            <div className={styles.subsectionHead}>
              <h3 className={styles.sectionTitle}>Relationship changes</h3>
              <button
                type="button"
                className={styles.smallButton}
                disabled={presentCast.length === 0}
                onClick={addRelationshipChange}
              >
                Add relationship change
              </button>
            </div>
            {draft.relationshipChanges.length === 0 && <p className={styles.empty}>None.</p>}
            {draft.relationshipChanges.map((change, index) => (
              <div key={`${change.from}-${change.to}-${index}`} className={styles.card}>
                <div className={styles.cardHead}>
                  <strong>
                    {castName(scene, save, change.from)} &rarr; {castName(scene, save, change.to)}
                  </strong>
                  <button
                    type="button"
                    className={styles.removeButton}
                    onClick={() => removeRelationshipChange(index)}
                  >
                    Remove
                  </button>
                </div>
                <div className={styles.row}>
                  <label className={styles.field}>
                    <span>From</span>
                    <select
                      className={styles.select}
                      value={change.from}
                      onChange={(event) =>
                        patchRelationshipChange(index, {
                          from: event.target.value as `cast:${string}`,
                        })
                      }
                    >
                      {presentCast.map((cast) => (
                        <option key={cast.prefixed} value={cast.prefixed}>
                          {cast.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={styles.field}>
                    <span>To</span>
                    <select
                      className={styles.select}
                      value={change.to}
                      onChange={(event) =>
                        patchRelationshipChange(index, {
                          to: event.target.value as `cast:${string}`,
                        })
                      }
                    >
                      {presentCast
                        .filter((cast) => cast.prefixed !== change.from)
                        .map((cast) => (
                          <option key={cast.prefixed} value={cast.prefixed}>
                            {cast.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className={styles.field}>
                    <span>Status</span>
                    <select
                      className={styles.select}
                      value={change.status}
                      onChange={(event) =>
                        patchRelationshipChange(index, {
                          status: event.target.value as RelationshipStatus,
                        })
                      }
                    >
                      {RELATIONSHIP_STATUSES.map((status) => (
                        <option key={status} value={status}>
                          {status}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <label className={styles.field}>
                  <span>Summary</span>
                  <textarea
                    className={styles.textarea}
                    rows={2}
                    value={change.summary}
                    onChange={(event) =>
                      patchRelationshipChange(index, { summary: event.target.value })
                    }
                  />
                </label>
                <label className={styles.field}>
                  <span>Details</span>
                  <textarea
                    className={styles.textarea}
                    rows={3}
                    value={change.details}
                    onChange={(event) =>
                      patchRelationshipChange(index, { details: event.target.value })
                    }
                  />
                </label>
              </div>
            ))}
          </section>

          <section className={styles.section}>
            <h3 className={styles.sectionTitle}>Story fact</h3>
            <textarea
              className={styles.textarea}
              aria-label="Story fact"
              rows={2}
              maxLength={STORY_FACT_MAX}
              value={draft.storyFact ?? ''}
              onChange={(event) => update({ storyFact: event.target.value || null })}
            />
          </section>

          <section className={styles.section}>
            <div className={styles.subsectionHead}>
              <h3 className={styles.sectionTitle}>Calendar changes</h3>
              <button type="button" className={styles.smallButton} onClick={addCalendarChange}>
                Add calendar change
              </button>
            </div>
            {draft.calendarChanges.length === 0 && <p className={styles.empty}>None.</p>}
            {draft.calendarChanges.map((change, index) => (
              <div key={`calendar-${index}`} className={styles.card}>
                <div className={styles.row}>
                  <label className={styles.field}>
                    <span>Operation</span>
                    <select
                      className={styles.select}
                      value={change.op}
                      onChange={(event) =>
                        setCalendarOp(
                          index,
                          change,
                          event.target.value as SceneEndCalendarChange['op'],
                        )
                      }
                    >
                      <option value="add">Add</option>
                      <option value="update">Update</option>
                      <option value="cancel">Cancel</option>
                    </select>
                  </label>
                  {change.op !== 'add' && (
                    <label className={styles.field}>
                      <span>Event id</span>
                      <input
                        className={styles.input}
                        value={change.id ?? ''}
                        onChange={(event) =>
                          patchCalendarChange(index, { id: event.target.value || null })
                        }
                      />
                    </label>
                  )}
                  <div className={styles.cardHeadSpacer}>
                    <button
                      type="button"
                      className={styles.removeButton}
                      aria-label={`Remove calendar change ${index + 1}`}
                      onClick={() => removeCalendarChange(index)}
                    >
                      Remove
                    </button>
                  </div>
                </div>
                {change.op !== 'cancel' && (
                  <>
                    <div className={styles.row}>
                      <label className={styles.field}>
                        <span>Kind</span>
                        <select
                          className={styles.select}
                          value={change.kind ?? 'once'}
                          onChange={(event) =>
                            setCalendarKind(index, change, event.target.value as CalendarEventKind)
                          }
                        >
                          <option value="once">Once-off</option>
                          <option value="recurring">Recurring</option>
                        </select>
                      </label>
                      {change.kind === 'recurring' ? (
                        <label className={styles.field}>
                          <span>Weekday</span>
                          <select
                            className={styles.select}
                            value={change.weekday ?? 'monday'}
                            onChange={(event) =>
                              patchCalendarChange(index, {
                                weekday: event.target.value as WeekdayId,
                              })
                            }
                          >
                            {WEEKDAY_IDS.map((weekday) => (
                              <option key={weekday} value={weekday}>
                                {WEEKDAY_LABELS[weekday]}
                              </option>
                            ))}
                          </select>
                        </label>
                      ) : (
                        <label className={styles.field}>
                          <span>Date</span>
                          <input
                            className={styles.input}
                            type="date"
                            value={change.date ?? ''}
                            onChange={(event) =>
                              patchCalendarChange(index, {
                                date: event.target.value || null,
                              })
                            }
                          />
                        </label>
                      )}
                      <label className={styles.field}>
                        <span>Time of day</span>
                        <select
                          className={styles.select}
                          value={change.time ?? 'morning'}
                          onChange={(event) =>
                            patchCalendarChange(index, {
                              time: event.target.value as TimeOfDayId,
                            })
                          }
                        >
                          {TIME_OF_DAY_IDS.map((time) => (
                            <option key={time} value={time}>
                              {TIME_OF_DAY_LABELS[time]}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <label className={styles.field}>
                      <span>Title</span>
                      <input
                        className={styles.input}
                        maxLength={80}
                        value={change.title}
                        onChange={(event) =>
                          patchCalendarChange(index, { title: event.target.value })
                        }
                      />
                    </label>
                    <label className={styles.field}>
                      <span>Detail</span>
                      <textarea
                        className={styles.textarea}
                        rows={2}
                        maxLength={160}
                        value={change.detail}
                        onChange={(event) =>
                          patchCalendarChange(index, { detail: event.target.value })
                        }
                      />
                    </label>
                    {change.kind === 'once' && (
                      <label className={styles.field}>
                        <span>Summary (after the event)</span>
                        <textarea
                          className={styles.textarea}
                          rows={2}
                          maxLength={500}
                          value={change.summary ?? ''}
                          onChange={(event) =>
                            patchCalendarChange(index, {
                              summary: event.target.value || null,
                            })
                          }
                        />
                      </label>
                    )}
                    <label className={styles.field}>
                      <span>Location</span>
                      <select
                        className={styles.select}
                        value={
                          change.newLocation || !change.locationId ? '__new__' : change.locationId
                        }
                        onChange={(event) => {
                          const value = event.target.value;
                          if (value === '__new__') {
                            patchCalendarChange(index, {
                              locationId: null,
                              newLocation: true,
                            });
                          } else {
                            patchCalendarChange(index, {
                              locationId: value,
                              newLocation: false,
                            });
                          }
                        }}
                      >
                        <option value="__new__">New location</option>
                        {save.snapshot.city.places.map((place) => (
                          <option key={place.id} value={place.id}>
                            {tagCityName(place.name.trim() || place.id, cityName)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <fieldset className={styles.fieldset}>
                      <legend>With</legend>
                      <label className={styles.checkbox}>
                        <input
                          type="checkbox"
                          checked={change.attendees.includes(PROTAGONIST_CALENDAR_OWNER)}
                          onChange={() => toggleAttendee(index, change, PROTAGONIST_CALENDAR_OWNER)}
                        />
                        <span>{protagonistName}</span>
                      </label>
                      {presentCast.map((cast) => (
                        <label key={cast.raw} className={styles.checkbox}>
                          <input
                            type="checkbox"
                            checked={change.attendees.includes(cast.raw)}
                            onChange={() => toggleAttendee(index, change, cast.raw)}
                          />
                          <span>{cast.name}</span>
                        </label>
                      ))}
                    </fieldset>
                  </>
                )}
              </div>
            ))}
          </section>

          <section className={styles.section}>
            <div className={styles.subsectionHead}>
              <h3 className={styles.sectionTitle}>Place updates</h3>
              <button
                type="button"
                className={styles.smallButton}
                disabled={draft.placeUpdates.length >= visitedLocations.length}
                onClick={addPlaceUpdate}
              >
                Add place update
              </button>
            </div>
            {draft.placeUpdates.length === 0 && <p className={styles.empty}>No place updates.</p>}
            {draft.placeUpdates.map((entry, updateIndex) => (
              <div key={`place-${updateIndex}`} className={styles.card}>
                <div className={styles.row}>
                  <label className={styles.field}>
                    <span>Location</span>
                    <select
                      className={styles.select}
                      value={entry.locationId}
                      onChange={(event) =>
                        patchPlaceUpdate(updateIndex, { locationId: event.target.value })
                      }
                    >
                      {visitedLocations.map((location) => (
                        <option key={location.id} value={location.id}>
                          {tagCityName(location.name, cityName)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className={styles.cardHeadSpacer}>
                    <button
                      type="button"
                      className={styles.removeButton}
                      aria-label={`Remove place update ${updateIndex + 1}`}
                      onClick={() => removePlaceUpdate(updateIndex)}
                    >
                      Remove
                    </button>
                  </div>
                </div>
                <label className={styles.field}>
                  <span>Description</span>
                  <textarea
                    className={styles.textarea}
                    aria-label={`Place update ${updateIndex + 1} description`}
                    rows={3}
                    maxLength={PLACE_DESCRIPTION_MAX}
                    value={entry.description ?? ''}
                    onChange={(event) =>
                      patchPlaceUpdate(updateIndex, {
                        description: event.target.value || null,
                      })
                    }
                  />
                </label>
                <div className={styles.subsectionHead}>
                  <span>Background regulars</span>
                  <button
                    type="button"
                    className={styles.smallButton}
                    onClick={() =>
                      patchPlaceUpdate(updateIndex, {
                        minorCharacters: [...entry.minorCharacters, { name: '', summary: '' }],
                      })
                    }
                  >
                    Add regular
                  </button>
                </div>
                {entry.minorCharacters.map((minor, minorIndex) => (
                  <div key={`minor-${updateIndex}-${minorIndex}`} className={styles.card}>
                    <div className={styles.inlineRow}>
                      <input
                        className={styles.input}
                        aria-label={`Place update ${updateIndex + 1} background regular ${minorIndex + 1} name`}
                        placeholder="Name"
                        maxLength={MINOR_CHARACTER_NAME_MAX}
                        value={minor.name}
                        onChange={(event) =>
                          patchPlaceMinor(updateIndex, minorIndex, { name: event.target.value })
                        }
                      />
                      <button
                        type="button"
                        className={styles.removeButton}
                        onClick={() =>
                          patchPlaceUpdate(updateIndex, {
                            minorCharacters: entry.minorCharacters.filter(
                              (_, i) => i !== minorIndex,
                            ),
                          })
                        }
                      >
                        Remove
                      </button>
                    </div>
                    <textarea
                      className={styles.textarea}
                      aria-label={`Place update ${updateIndex + 1} background regular ${minorIndex + 1} summary`}
                      placeholder="Short summary"
                      rows={2}
                      maxLength={MINOR_CHARACTER_SUMMARY_MAX}
                      value={minor.summary}
                      onChange={(event) =>
                        patchPlaceMinor(updateIndex, minorIndex, { summary: event.target.value })
                      }
                    />
                  </div>
                ))}
              </div>
            ))}
          </section>

          <section className={styles.section}>
            <h3 className={styles.sectionTitle}>Home update</h3>
            <textarea
              className={styles.textarea}
              aria-label="Home update"
              rows={3}
              maxLength={HOME_DESCRIPTION_MAX}
              value={draft.homeUpdate ?? ''}
              onChange={(event) => update({ homeUpdate: event.target.value || null })}
            />
          </section>
        </div>

        <footer className={styles.footer}>
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
          <div className={styles.actions}>
            <button type="button" className={styles.ghostButton} onClick={onBack}>
              Back to scene
            </button>
            <button type="button" className={styles.primaryButton} onClick={handleApply}>
              Apply changes
            </button>
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
