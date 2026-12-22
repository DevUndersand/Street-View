/**
 * In-memory active scene view-model created from a successful start-scene
 * request. It holds the current beat, location/visibility tracking, cast
 * context and choices used by the scene page. Nothing here is persisted to the
 * save until scene end.
 */
import type { TimeOfDayId } from '@/city/timeOfDay';
import type { GameSave } from '@/repositories/saveRepo';
import type { SnapshotPlace } from '@/wizard/setup';
import type { SceneStartLocationContext, SceneStartPrompt } from './startScene';
import type { SceneStartResponse } from './startSceneResponse';
import { buildLocationContextFromPlace, sceneLocationContextById } from './sceneLocations';

export interface ActiveSceneProtagonist {
  name: string;
  pronouns: string;
  accentColor: string;
}

export interface SceneContextSections {
  cityStyleMarkup: string;
  protagonistMarkup: string;
  locationMarkup: string;
  presentCastMarkup: string;
  sceneTimeMarkup: string;
}

export interface SceneTurn {
  /** The player action that led to this turn's messages. */
  action: string;
  messages: SceneStartResponse['messages'];
}

export interface ActiveScene {
  /** Starting location context (kept for fallback/back-compat). */
  location: SceneStartLocationContext;
  /** Every location known to this scene (starting + known + mid-scene new). */
  knownLocations: SceneStartLocationContext[];
  /** Prefixed `place:<id>` of the location the scene started at. */
  startingLocationId: string;
  /** Prefixed `place:<id>` where the latest beat ended. */
  currentLocationId: string;
  /** Ordered unique prefixed `place:<id>` visited during this scene. */
  visitedLocations: string[];
  presentCast: SceneStartPrompt['payload']['presentCast'];
  protagonist: ActiveSceneProtagonist;
  timeOfDay: TimeOfDayId;
  playerAction: string;
  messages: SceneStartResponse['messages'];
  choices: string[];
  /** Base context sections reused by every next-beat request. */
  context: SceneContextSections;
  /** Ordered action -> messages turns (opening first, then each next beat). */
  turns: SceneTurn[];
}

export interface ActiveSceneOptions {
  /** A mid-scene generated place to add to the scene's known locations. */
  addedPlace?: SnapshotPlace | null;
  cityName?: string;
}

function uniqueIds(ids: readonly string[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    if (!id || out.includes(id)) continue;
    out.push(id);
  }
  return out;
}

function withAddedLocation(
  knownLocations: readonly SceneStartLocationContext[],
  addedPlace: SnapshotPlace | null | undefined,
  cityName: string | undefined,
): SceneStartLocationContext[] {
  const list = [...knownLocations];
  if (addedPlace && cityName) {
    const context = buildLocationContextFromPlace(addedPlace, cityName);
    if (context.id && !list.some((location) => location.id === context.id)) {
      list.push(context);
    }
  }
  return list;
}

export function createActiveScene(
  prompt: SceneStartPrompt,
  response: SceneStartResponse,
  protagonistAccentColor: string,
  options: ActiveSceneOptions = {},
): ActiveScene {
  const payload = prompt.payload;
  const startingLocationId = payload.location.id ?? 'new';
  const knownLocations = withAddedLocation(
    payload.knownLocations,
    options.addedPlace,
    options.cityName,
  );
  if (
    startingLocationId !== 'new' &&
    !knownLocations.some((location) => location.id === startingLocationId)
  ) {
    knownLocations.unshift(payload.location);
  }
  const messageLocations = response.messages
    .map((message) => message.location)
    .filter((location) => location && location !== 'new');
  const visitedLocations = uniqueIds([startingLocationId, ...messageLocations]);
  const currentLocationId =
    [...response.messages].reverse().find((message) => message.location !== 'new')?.location ??
    startingLocationId;
  return {
    location: payload.location,
    knownLocations,
    startingLocationId,
    currentLocationId,
    visitedLocations,
    presentCast: payload.presentCast,
    protagonist: {
      name: payload.playerContext.protagonist.name,
      pronouns: payload.playerContext.protagonist.pronouns,
      accentColor: protagonistAccentColor,
    },
    timeOfDay: payload.timeOfDay,
    playerAction: payload.roleplayPrompt,
    messages: response.messages,
    choices: response.choices,
    context: {
      cityStyleMarkup: prompt.cityStyleMarkup,
      protagonistMarkup: prompt.protagonistMarkup,
      locationMarkup: prompt.locationMarkup,
      presentCastMarkup: prompt.presentCastMarkup,
      sceneTimeMarkup: prompt.sceneTimeMarkup,
    },
    turns: [{ action: payload.roleplayPrompt, messages: response.messages }],
  };
}

/** Append a finished next beat (and its player action) to the scene. */
export function applyNextBeat(
  scene: ActiveScene,
  action: string,
  response: SceneStartResponse,
  options: ActiveSceneOptions = {},
): ActiveScene {
  const knownLocations = withAddedLocation(
    scene.knownLocations,
    options.addedPlace,
    options.cityName,
  );
  const messageLocations = response.messages
    .map((message) => message.location)
    .filter((location) => location && location !== 'new');
  const visitedLocations = uniqueIds([...scene.visitedLocations, ...messageLocations]);
  const lastLocation = [...response.messages]
    .reverse()
    .find((message) => message.location !== 'new')?.location;
  return {
    ...scene,
    knownLocations,
    currentLocationId: lastLocation ?? scene.currentLocationId,
    visitedLocations,
    playerAction: action,
    messages: [...scene.messages, ...response.messages],
    choices: response.choices,
    turns: [...scene.turns, { action, messages: response.messages }],
  };
}

/** Resolve the location context for the message at `messageIndex`. */
export function sceneLocationAt(
  scene: ActiveScene,
  messageIndex: number,
): SceneStartLocationContext {
  const index = Math.min(Math.max(0, messageIndex), Math.max(0, scene.messages.length - 1));
  const message = scene.messages[index];
  const found = sceneLocationContextById(scene.knownLocations, message?.location);
  if (found) return found;
  if (scene.location.id === message?.location) return scene.location;
  return scene.location;
}

function placeFromLocation(location: SceneStartLocationContext): SnapshotPlace {
  const rawId = location.id?.startsWith('place:')
    ? location.id.slice('place:'.length)
    : (location.id ?? 'new_scene_place');
  return {
    id: rawId,
    name: location.name,
    icon: location.icon,
    color: location.color,
    summary: location.summary,
    description: location.description,
    images: [],
    minorCharacters: location.minorCharacters,
    backdrop: location.backdrop,
    discovered: true,
    ...(location.home ? { home: true } : {}),
  };
}

/** Resolve the scene location to a place snapshot for the backdrop, including new places. */
export function sceneBackdropPlace(
  save: GameSave,
  location: SceneStartLocationContext,
): SnapshotPlace {
  if (location.id) {
    const rawId = location.id.startsWith('place:')
      ? location.id.slice('place:'.length)
      : location.id;
    const found = save.snapshot.city.places.find((place) => place.id === rawId);
    if (found) return found;
  }
  return placeFromLocation(location);
}
