/**
 * Pre-display beat resolution shared by sceneStart and sceneNext.
 *
 * If a beat introduced `location: "new"`, ask sceneNewPlace once with the
 * first newLocation cue and the beat's messages as ## Scene Excerpt, commit the
 * generated place into the save, then replace every `"new"` location in the
 * beat with the new `place:<id>` and clear newLocation.
 */
import { resolveCityTag } from '@/city/cityTag';
import type { EngineConnection } from '@/engine/connections';
import { platform } from '@/platform';
import type { GameSave } from '@/repositories/saveRepo';
import type { Settings } from '@/schemas';
import type { SnapshotPlace } from '@/wizard/setup';
import {
  addGeneratedPlaceToSave,
  requestSceneNewPlace,
  serializeTemporaryLocation,
} from './newPlace';
import type { SceneStartResponse } from './startSceneResponse';

export function beatHasNewLocation(beat: SceneStartResponse): boolean {
  return beat.messages.some((message) => message.location === 'new');
}

export function beatNewLocationCue(beat: SceneStartResponse): string | null {
  for (const message of beat.messages) {
    if (message.location !== 'new') continue;
    const cue = message.newLocation?.trim();
    if (cue) return cue;
  }
  return null;
}

export function formatBeatExcerpt(
  beat: SceneStartResponse,
  presentCast: readonly { id: string; name: string }[],
  cityName: string,
): string {
  const nameFor = (id: string): string => {
    if (id === 'narrator') return 'Narrator';
    if (id === 'protagonist') return 'Protagonist';
    const cast = presentCast.find((member) => member.id === id);
    return cast ? resolveCityTag(cast.name, cityName) : id.replace(/^cast:/, '');
  };
  return beat.messages
    .map(
      (message) => `**${nameFor(message.speaker)}:** ${resolveCityTag(message.message, cityName)}`,
    )
    .join('\n');
}

export interface ResolveBeatNewLocationParams {
  beat: SceneStartResponse;
  save: GameSave;
  connection: EngineConnection;
  settings: Settings;
  signal: AbortSignal;
  roleplayPrompt: string;
  characterIds: string[];
  presentCast?: readonly { id: string; name: string }[];
  cityName?: string;
}

export interface ResolvedBeatResult {
  response: SceneStartResponse;
  save: GameSave;
  addedPlace: SnapshotPlace | null;
}

export async function resolveBeatNewLocation({
  beat,
  save,
  connection,
  settings,
  signal,
  roleplayPrompt,
  characterIds,
  presentCast = [],
  cityName = save.snapshot.city.cityName,
}: ResolveBeatNewLocationParams): Promise<ResolvedBeatResult> {
  if (!beatHasNewLocation(beat)) {
    return { response: beat, save, addedPlace: null };
  }
  const cue = beatNewLocationCue(beat);
  if (!cue) {
    throw new Error('The first "new" location message needs a non-empty newLocation cue.');
  }
  const sceneExcerpt = formatBeatExcerpt(beat, presentCast, cityName);
  const generated = await requestSceneNewPlace({
    connection,
    settings,
    signal,
    save,
    roleplayPrompt,
    selection: { characterIds },
    newLocationCue: cue,
    sceneExcerpt,
  });
  const added = addGeneratedPlaceToSave(save, generated.place);
  try {
    await platform.places.writeTemporaryLocation(
      added.place.id,
      serializeTemporaryLocation(added.place),
    );
  } catch {
    throw new Error('Could not save the new place to the city.');
  }
  const newLocationId = `place:${added.place.id}`;
  return {
    response: {
      ...beat,
      messages: beat.messages.map((message) =>
        message.location === 'new'
          ? { ...message, location: newLocationId, newLocation: null }
          : message,
      ),
    },
    save: added.save,
    addedPlace: added.place,
  };
}
