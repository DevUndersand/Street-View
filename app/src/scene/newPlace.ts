/**
 * Scene generation step 2: invent a new place when the context-selection
 * request answered with `requestNewLocation: true`.
 *
 * The new place request reuses the place shape and parser from the City
 * library, but is grounded in the run's current scene via Markdown sections
 * (City & Style, Protagonist, Scene Time, Player Action, Selected Cast,
 * Existing Locations). Nothing is committed to the save yet; the parsed place
 * and raw reply are returned for inspection.
 */
import { requestStructured } from '@/ai/modelRequest';
import { PROMPTS, renderPrompt } from '@/ai/prompts';
import type { ChatMessage } from '@/ai/provider';
import { resolveCityTag } from '@/city/cityTag';
import { serializePlaceFile } from '@/city/cityRepo';
import { parseGeneratedPlace, type GeneratedPlaceFields } from '@/city/placeGeneration';
import { slugifyPlaceId } from '@/city/city';
import type { TimeOfDayId } from '@/city/timeOfDay';
import type { EngineConnection } from '@/engine/connections';
import type { GameSave } from '@/repositories/saveRepo';
import type { Settings } from '@/schemas';
import { renderSceneProtagonistMarkup } from '@/templates/sceneProtagonist';
import { pacePrompt, tonePrompt, type SnapshotPlace } from '@/wizard/setup';
import {
  buildSceneContextCatalogue,
  buildScenePlayerContext,
  type SceneCatalogueLocationEntry,
  type SceneContextSelection,
  type ScenePlayerContext,
} from './contextSelection';
import { buildSceneTimeMarkup } from './startScene';

export interface SceneNewPlaceCastEntry {
  /** Prefixed catalogue id, e.g. `cast:maya_chen`. */
  id: string;
  name: string;
  summary: string;
}

export interface SceneNewPlacePayload {
  playerContext: ScenePlayerContext;
  style: {
    tone: string;
    pace: string;
  };
  timeOfDay: TimeOfDayId;
  roleplayPrompt: string;
  /** Only the cast members selected for this scene. */
  selectedCast: SceneNewPlaceCastEntry[];
  /** Every location already in the run, so the new place stays distinct. */
  existingLocations: SceneCatalogueLocationEntry[];
  /** Mid-scene hint for the new place the scene just moved into, or null. */
  newLocationCue: string | null;
  /** Recent narration/dialogue leading into a mid-scene new place, or null. */
  sceneExcerpt: string | null;
}

export interface SceneNewPlaceOptions {
  newLocationCue?: string | null;
  sceneExcerpt?: string | null;
}

export interface SceneNewPlaceRequestResult {
  place: GeneratedPlaceFields;
  /** Last raw assistant reply received (the accepted reply after any repair retry). */
  rawReply: string;
}

export interface AddedGeneratedPlace {
  place: SnapshotPlace;
  save: GameSave;
}

/**
 * Add a generated new location to the run's places list as a discovered
 * destination with a unique slug id. The original save object is not mutated.
 */
export function addGeneratedPlaceToSave(
  save: GameSave,
  generated: GeneratedPlaceFields,
): AddedGeneratedPlace {
  const cityName = save.snapshot.city.cityName;
  const existing = save.snapshot.city.places;
  const takenIds = existing.map((place) => place.id);
  const id = slugifyPlaceId(resolveCityTag(generated.name, cityName) || 'place', takenIds);
  const place: SnapshotPlace = {
    id,
    name: generated.name,
    icon: generated.icon,
    color: generated.color,
    summary: generated.summary,
    description: generated.description,
    images: [],
    minorCharacters: [],
    backdrop: generated.backdrop,
    discovered: true,
  };
  return {
    place,
    save: {
      ...save,
      snapshot: {
        ...save.snapshot,
        city: {
          ...save.snapshot.city,
          places: [...existing, place],
        },
      },
    },
  };
}

/** System prompt for inventing one new place for the current scene. */
export function sceneNewPlaceSystemPrompt(): string {
  return renderPrompt(PROMPTS.sceneNewPlace.systemPrompt);
}

export function buildSceneNewPlacePayload(
  save: GameSave,
  roleplayPrompt: string,
  selection: Pick<SceneContextSelection, 'characterIds'>,
  options: SceneNewPlaceOptions = {},
): SceneNewPlacePayload {
  const catalogue = buildSceneContextCatalogue(save);
  const selectedIds = new Set(selection.characterIds);
  const snapshot = save.snapshot;
  const cityName = snapshot.city.cityName;
  return {
    playerContext: buildScenePlayerContext(save),
    style: {
      tone: resolveCityTag(tonePrompt(snapshot.tone, snapshot.customTone), cityName),
      pace: resolveCityTag(pacePrompt(snapshot.pace, snapshot.customPace), cityName),
    },
    timeOfDay: save.clock.slot,
    roleplayPrompt: roleplayPrompt.trim(),
    selectedCast: catalogue.cast
      .filter((entry) => selectedIds.has(entry.id))
      .map(({ id, name, summary }) => ({ id, name, summary })),
    existingLocations: catalogue.locations,
    newLocationCue: options.newLocationCue?.trim() || null,
    sceneExcerpt: options.sceneExcerpt?.trim() || null,
  };
}

function buildCityStyleSection(payload: SceneNewPlacePayload): string {
  const { city } = payload.playerContext;
  const lines = ['## City & Style', ''];
  const add = (label: string, value: string): void => {
    const trimmed = value.trim();
    if (trimmed) lines.push(`**${label}:** ${trimmed}`, '');
  };
  add('Premise', city.premise);
  add('Style guide', city.styleGuide);
  add('Tone', payload.style.tone);
  add('Pace', payload.style.pace);
  return lines.join('\n').trim();
}

function buildCastList(selectedCast: readonly SceneNewPlaceCastEntry[]): string {
  if (selectedCast.length === 0) return 'None';
  return selectedCast
    .map((cast) => {
      const summary = cast.summary.trim();
      return summary ? `- **${cast.name}:** ${summary}` : `- **${cast.name}**`;
    })
    .join('\n');
}

function buildExistingLocationList(locations: readonly SceneCatalogueLocationEntry[]): string {
  if (locations.length === 0) return 'None';
  return locations
    .map((location) => {
      const summary = location.summary.trim();
      return summary ? `- **${location.name}:** ${summary}` : `- **${location.name}**`;
    })
    .join('\n');
}

/**
 * Serialize a generated place in the same place.json schema used by the
 * library, ready to be stored under Data/Places/Temporary locations/ and added
 * to a future new game.
 */
export function serializeTemporaryLocation(place: SnapshotPlace): string {
  return serializePlaceFile({
    id: place.id,
    name: place.name,
    backdrop: place.backdrop,
    icon: place.icon,
    color: place.color,
    summary: place.summary,
    description: place.description,
    images: [],
    minorCharacters: place.minorCharacters ?? [],
  });
}

/** Build the Markdown user prompt expected by the sceneNewPlace system prompt. */
export function buildSceneNewPlaceUserPrompt(
  save: GameSave,
  roleplayPrompt: string,
  selection: Pick<SceneContextSelection, 'characterIds'>,
  options: SceneNewPlaceOptions = {},
): string {
  const payload = buildSceneNewPlacePayload(save, roleplayPrompt, selection, options);
  const cityName = save.snapshot.city.cityName;
  const sections = [
    buildCityStyleSection(payload),
    renderSceneProtagonistMarkup(payload.playerContext, { homeIsCurrentLocation: false }),
    buildSceneTimeMarkup(save, payload.timeOfDay),
    `## Player Action\n\n${resolveCityTag(payload.roleplayPrompt, cityName)}`,
    `## Selected Cast\n\n${buildCastList(payload.selectedCast)}`,
    `## Existing Locations\n\n${buildExistingLocationList(payload.existingLocations)}`,
    payload.newLocationCue
      ? `## New Location Cue\n\n${resolveCityTag(payload.newLocationCue, cityName)}`
      : '',
    payload.sceneExcerpt
      ? `## Scene Excerpt\n\n${resolveCityTag(payload.sceneExcerpt, cityName)}`
      : '',
  ];
  return sections.filter(Boolean).join('\n\n');
}

export function buildSceneNewPlaceMessages(
  save: GameSave,
  roleplayPrompt: string,
  selection: Pick<SceneContextSelection, 'characterIds'>,
  options: SceneNewPlaceOptions = {},
): ChatMessage[] {
  return [
    { role: 'system', content: sceneNewPlaceSystemPrompt() },
    {
      role: 'user',
      content: buildSceneNewPlaceUserPrompt(save, roleplayPrompt, selection, options),
    },
  ];
}

export interface RequestSceneNewPlaceParams {
  connection: EngineConnection;
  settings: Settings;
  signal: AbortSignal;
  save: GameSave;
  roleplayPrompt: string;
  /** The accepted context selection whose `requestNewLocation` flag was true. */
  selection: Pick<SceneContextSelection, 'characterIds'>;
  /** Optional mid-scene new-place cue and recent excerpt. */
  newLocationCue?: string | null;
  sceneExcerpt?: string | null;
}

/**
 * Ask the model for one new place when context selection requested it or a
 * beat moved to "new", with the usual one repair retry. The place is
 * parsed/tagged but not saved yet.
 */
export async function requestSceneNewPlace({
  connection,
  settings,
  signal,
  save,
  roleplayPrompt,
  selection,
  newLocationCue = null,
  sceneExcerpt = null,
}: RequestSceneNewPlaceParams): Promise<SceneNewPlaceRequestResult> {
  const messages = buildSceneNewPlaceMessages(save, roleplayPrompt, selection, {
    newLocationCue,
    sceneExcerpt,
  });
  const cityName = save.snapshot.city.cityName;
  let rawReply = '';
  const place = await requestStructured<GeneratedPlaceFields>({
    connection,
    settings,
    signal,
    messages,
    repairNote: PROMPTS.sceneNewPlace.repairNote,
    parse: (reply) => parseGeneratedPlace(reply, cityName),
    onRawReply: (reply) => {
      rawReply = reply;
    },
  });
  return { place, rawReply };
}
