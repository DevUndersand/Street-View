/**
 * Serialization and validation for an in-progress scene stored inside a save
 * record / save slot, so loading a mid-scene save returns to the same beat and
 * message instead of the home hub.
 */
import { TIME_OF_DAY_IDS, type TimeOfDayId } from '@/city/timeOfDay';
import { isMoodId } from '@/characters/bible';
import type { ActiveScene, SceneContextSections, SceneTurn } from './activeScene';
import type { SceneStartCastContext, SceneStartLocationContext } from './startScene';
import type {
  SceneStartMessage,
  SceneStartResponse,
  SceneStartSpeaker,
} from './startSceneResponse';

export interface PersistedActiveSceneState {
  scene: ActiveScene;
  /** Zero-based index of the message the player was viewing. */
  messageIndex: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Snapshot the live scene + current message index for a save slot / record. */
export function createPersistedActiveSceneState(
  scene: ActiveScene,
  messageIndex: number,
): PersistedActiveSceneState {
  const maxIndex = Math.max(0, scene.messages.length - 1);
  const safeIndex = Math.min(Math.max(0, Math.trunc(messageIndex)), maxIndex);
  return { scene: cloneJson(scene), messageIndex: safeIndex };
}

function normalizeMessage(raw: unknown): SceneStartMessage | null {
  if (!isRecord(raw)) return null;
  const speaker = raw.speaker;
  if (
    speaker !== 'narrator' &&
    speaker !== 'protagonist' &&
    !(typeof speaker === 'string' && speaker.startsWith('cast:'))
  ) {
    return null;
  }
  const message = typeof raw.message === 'string' ? raw.message : '';
  if (!message.trim()) return null;
  const location = typeof raw.location === 'string' ? raw.location : '';
  if (!location) return null;
  const mood = raw.mood === null ? null : isMoodId(raw.mood) ? raw.mood : null;
  const visible = Array.isArray(raw.visible)
    ? raw.visible.filter((id): id is string => typeof id === 'string')
    : [];
  return {
    speaker: speaker as SceneStartSpeaker,
    mood,
    visible: visible as SceneStartMessage['visible'],
    location,
    newLocation: typeof raw.newLocation === 'string' ? raw.newLocation : null,
    message,
  };
}

function normalizeMessageList(raw: unknown): SceneStartResponse['messages'] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const messages: SceneStartMessage[] = [];
  for (const item of raw) {
    const message = normalizeMessage(item);
    if (!message) return null;
    messages.push(message);
  }
  return messages;
}

function normalizeLocation(raw: unknown): SceneStartLocationContext | null {
  if (!isRecord(raw)) return null;
  if (raw.id !== null && typeof raw.id !== 'string') return null;
  if (typeof raw.name !== 'string') return null;
  const minorCharacters = Array.isArray(raw.minorCharacters)
    ? raw.minorCharacters.filter(isRecord).map((minor) => ({
        id: typeof minor.id === 'string' ? minor.id : '',
        name: typeof minor.name === 'string' ? minor.name : '',
        summary: typeof minor.summary === 'string' ? minor.summary : '',
      }))
    : [];
  return {
    id: raw.id,
    name: raw.name,
    backdrop: (typeof raw.backdrop === 'string'
      ? raw.backdrop
      : 'apartment') as SceneStartLocationContext['backdrop'],
    icon: (typeof raw.icon === 'string' ? raw.icon : 'pin') as SceneStartLocationContext['icon'],
    color: typeof raw.color === 'string' ? raw.color : '#e0a066',
    summary: typeof raw.summary === 'string' ? raw.summary : '',
    description: typeof raw.description === 'string' ? raw.description : '',
    minorCharacters,
    home: raw.home === true,
    minor: raw.minor === true,
  };
}

function normalizeCast(raw: unknown): SceneStartCastContext | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || !raw.id.startsWith('cast:')) return null;
  if (typeof raw.name !== 'string' || typeof raw.accentColor !== 'string') return null;
  return cloneJson(raw) as unknown as SceneStartCastContext;
}

function normalizeContext(raw: unknown): SceneContextSections | null {
  if (!isRecord(raw)) return null;
  const keys = [
    'cityStyleMarkup',
    'protagonistMarkup',
    'locationMarkup',
    'presentCastMarkup',
    'sceneTimeMarkup',
  ] as const;
  for (const key of keys) {
    if (typeof raw[key] !== 'string') return null;
  }
  return {
    cityStyleMarkup: raw.cityStyleMarkup as string,
    protagonistMarkup: raw.protagonistMarkup as string,
    locationMarkup: raw.locationMarkup as string,
    presentCastMarkup: raw.presentCastMarkup as string,
    sceneTimeMarkup: raw.sceneTimeMarkup as string,
  };
}

function normalizeTurns(raw: unknown): SceneTurn[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const turns: SceneTurn[] = [];
  for (const item of raw) {
    if (!isRecord(item) || typeof item.action !== 'string') return null;
    const messages = normalizeMessageList(item.messages);
    if (!messages) return null;
    turns.push({ action: item.action, messages });
  }
  return turns;
}

/**
 * Validate/clone persisted active-scene state read from a save or slot. Returns
 * null for missing, corrupted or unsupported shapes so the caller can remove it
 * and fall back to the home hub.
 */
export function normalizePersistedActiveSceneState(raw: unknown): PersistedActiveSceneState | null {
  if (!isRecord(raw) || !isRecord(raw.scene)) return null;
  const source = raw.scene;
  const location = normalizeLocation(source.location);
  if (!location) return null;
  if (!Array.isArray(source.knownLocations) || source.knownLocations.length === 0) return null;
  const knownLocations: SceneStartLocationContext[] = [];
  for (const item of source.knownLocations) {
    const normalized = normalizeLocation(item);
    if (!normalized) return null;
    knownLocations.push(normalized);
  }
  if (typeof source.startingLocationId !== 'string') return null;
  if (typeof source.currentLocationId !== 'string') return null;
  if (
    !Array.isArray(source.visitedLocations) ||
    !source.visitedLocations.every((id): id is string => typeof id === 'string')
  ) {
    return null;
  }
  if (!Array.isArray(source.presentCast)) return null;
  const presentCast: SceneStartCastContext[] = [];
  for (const item of source.presentCast) {
    const cast = normalizeCast(item);
    if (!cast) return null;
    presentCast.push(cast);
  }
  if (!isRecord(source.protagonist)) return null;
  const protagonist = source.protagonist;
  if (
    typeof protagonist.name !== 'string' ||
    typeof protagonist.pronouns !== 'string' ||
    typeof protagonist.accentColor !== 'string'
  ) {
    return null;
  }
  if (
    typeof source.timeOfDay !== 'string' ||
    !(TIME_OF_DAY_IDS as readonly string[]).includes(source.timeOfDay)
  ) {
    return null;
  }
  if (typeof source.playerAction !== 'string') return null;
  const messages = normalizeMessageList(source.messages);
  if (!messages) return null;
  if (
    !Array.isArray(source.choices) ||
    !source.choices.every((choice): choice is string => typeof choice === 'string')
  ) {
    return null;
  }
  const context = normalizeContext(source.context);
  if (!context) return null;
  const turns = normalizeTurns(source.turns);
  if (!turns) return null;
  if (typeof raw.messageIndex !== 'number' || !Number.isFinite(raw.messageIndex)) return null;
  const messageIndex = Math.min(
    Math.max(0, Math.trunc(raw.messageIndex)),
    Math.max(0, messages.length - 1),
  );
  return {
    scene: {
      location,
      knownLocations,
      startingLocationId: source.startingLocationId,
      currentLocationId: source.currentLocationId,
      visitedLocations: [...source.visitedLocations],
      presentCast,
      protagonist: {
        name: protagonist.name,
        pronouns: protagonist.pronouns,
        accentColor: protagonist.accentColor,
      },
      timeOfDay: source.timeOfDay as TimeOfDayId,
      playerAction: source.playerAction,
      messages,
      choices: [...source.choices],
      context,
      turns,
    },
    messageIndex,
  };
}
