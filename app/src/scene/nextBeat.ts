/**
 * In-scene next-beat request.
 *
 * Reuses the scene's base context, rebuilds Current Location and Known
 * Locations from scene state, adds ordered scene history with location and
 * visibility transition notes plus the new player action, asks the model for
 * the next opening-shaped beat and parses it with the shared validation /
 * repair rules. Nothing is persisted until scene end.
 */
import { PROMPTS, renderPrompt } from '@/ai/prompts';
import { requestStructured } from '@/ai/modelRequest';
import type { ChatMessage } from '@/ai/provider';
import { DEFAULT_CITY_NAME, resolveCityTag } from '@/city/cityTag';
import type { EngineConnection } from '@/engine/connections';
import type { Settings } from '@/schemas';
import { renderSceneLocationMarkup } from '@/templates/sceneLocation';
import type { ActiveScene } from './activeScene';
import { buildKnownLocationsMarkup, sceneLocationContextById } from './sceneLocations';
import { parseSceneStartResponse, type SceneStartResponse } from './startSceneResponse';

export interface SceneNextSystemPromptOptions {
  suggestedReplies?: boolean;
  nsfw?: boolean;
}

export interface NextBeatPromptOptions extends SceneNextSystemPromptOptions {
  cityName?: string;
}

export interface SceneNextPrompt {
  systemPrompt: string;
  userPrompt: string;
  messages: ChatMessage[];
}

function speakerLabel(scene: ActiveScene, speaker: string, cityName: string): string {
  if (speaker === 'narrator') return 'Narrator';
  if (speaker === 'protagonist') return 'You';
  const cast = scene.presentCast.find((member) => member.id === speaker);
  return cast ? resolveCityTag(cast.name, cityName) : speaker.replace(/^cast:/, '');
}

function locationName(scene: ActiveScene, locationId: string, cityName: string): string {
  if (!locationId || locationId === 'new') return 'New location';
  const found = sceneLocationContextById(scene.knownLocations, locationId);
  if (found) return resolveCityTag(found.name, cityName);
  if (scene.location.id === locationId) return resolveCityTag(scene.location.name, cityName);
  return locationId.replace(/^place:/, '');
}

function visibleNames(scene: ActiveScene, visible: readonly string[], cityName: string): string[] {
  return visible.map((id) => speakerLabel(scene, id, cityName));
}

/** Render the ordered scene so far with lightweight location/visibility transitions. */
export function buildSceneHistoryMarkup(scene: ActiveScene, cityName: string): string {
  let previousLocation = scene.startingLocationId;
  let previousVisible: readonly string[] = [];
  let seenMessage = false;

  return scene.turns
    .map((turn, index) => {
      const lines = [
        `#### Turn ${index + 1}`,
        '',
        `**Player action:** ${resolveCityTag(turn.action, cityName)}`,
      ];
      for (const message of turn.messages) {
        if (message.location !== 'new' && message.location !== previousLocation) {
          lines.push(`[Location: ${locationName(scene, message.location, cityName)}]`);
          previousLocation = message.location;
        }
        if (seenMessage) {
          const visibleSet = new Set<string>(message.visible);
          const entered = message.visible.filter((id) => !previousVisible.includes(id));
          const left = previousVisible.filter((id) => !visibleSet.has(id));
          if (entered.length > 0) {
            lines.push(`[Entered: ${visibleNames(scene, entered, cityName).join(', ')}]`);
          }
          if (left.length > 0) {
            lines.push(`[Left view: ${visibleNames(scene, left, cityName).join(', ')}]`);
          }
        }
        previousVisible = [...message.visible];
        seenMessage = true;
        lines.push(
          `**${speakerLabel(scene, message.speaker, cityName)}:** ${resolveCityTag(
            message.message,
            cityName,
          )}`,
        );
      }
      const stageLocation = locationName(scene, previousLocation, cityName);
      const visible = visibleNames(scene, previousVisible, cityName);
      lines.push(
        '',
        `[Stage: ${stageLocation} | visible: ${visible.length > 0 ? visible.join(', ') : 'nobody'}]`,
      );
      return lines.join('\n');
    })
    .join('\n\n');
}

/** System prompt for writing the scene's next beat. */
export function sceneNextSystemPrompt(options: SceneNextSystemPromptOptions = {}): string {
  const suggestedReplies = options.suggestedReplies ?? true;
  const nsfw = options.nsfw ?? false;
  return renderPrompt(PROMPTS.sceneNext.systemPrompt, {
    contentRule: nsfw
      ? PROMPTS.sceneStart.contentRules.mature
      : PROMPTS.sceneStart.contentRules.pg13,
    choicesRule: suggestedReplies ? PROMPTS.sceneNext.choicesOn : PROMPTS.sceneNext.choicesOff,
  });
}

/** Assemble the system + user messages for a next-beat request. */
export function buildNextBeatPrompt(
  scene: ActiveScene,
  action: string,
  options: NextBeatPromptOptions = {},
): SceneNextPrompt {
  const cityName = options.cityName ?? DEFAULT_CITY_NAME;
  const systemPrompt = sceneNextSystemPrompt(options);
  const historyMarkup = buildSceneHistoryMarkup(scene, cityName);
  const currentLocation =
    sceneLocationContextById(scene.knownLocations, scene.currentLocationId) ?? scene.location;
  const currentLocationMarkup = renderSceneLocationMarkup(currentLocation);
  const knownLocationsMarkup = buildKnownLocationsMarkup(scene.knownLocations, cityName);
  const sections = [
    scene.context.cityStyleMarkup,
    scene.context.protagonistMarkup,
    currentLocationMarkup,
    knownLocationsMarkup,
    scene.context.presentCastMarkup ? `## Present Cast\n\n${scene.context.presentCastMarkup}` : '',
    `## Scene So Far\n\n${historyMarkup}`,
    scene.context.sceneTimeMarkup,
    `## Player Action\n\n${resolveCityTag(action.trim(), cityName)}`,
  ].filter(Boolean);
  const userPrompt = sections.join('\n\n');
  return {
    systemPrompt,
    userPrompt,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
  };
}

export interface RequestNextBeatParams {
  connection: EngineConnection;
  settings: Settings;
  signal: AbortSignal;
  scene: ActiveScene;
  action: string;
  cityName?: string;
  suggestedReplies?: boolean;
  nsfw?: boolean;
}

export interface NextBeatRequestResult {
  response: SceneStartResponse;
  /** Last raw assistant reply received (the accepted reply after any repair retry). */
  rawReply: string;
}

/** Send the next-beat prompt and validate its message/choice response. */
export async function requestNextBeat({
  connection,
  settings,
  signal,
  scene,
  action,
  cityName = DEFAULT_CITY_NAME,
  suggestedReplies = true,
  nsfw = false,
}: RequestNextBeatParams): Promise<NextBeatRequestResult> {
  const prompt = buildNextBeatPrompt(scene, action, { suggestedReplies, nsfw, cityName });
  const presentCastIds = scene.presentCast.map((cast) => cast.id);
  const knownLocationIds = [
    ...scene.knownLocations
      .map((location) => location.id)
      .filter((id): id is string => Boolean(id)),
  ];
  let rawReply = '';
  const response = await requestStructured<SceneStartResponse>({
    connection,
    settings,
    signal,
    messages: prompt.messages,
    repairNote: PROMPTS.sceneNext.repairNote,
    parse: (reply) =>
      parseSceneStartResponse(reply, {
        presentCastIds,
        knownLocationIds,
        suggestedReplies,
        cityName,
      }),
    onRawReply: (reply) => {
      rawReply = reply;
    },
  });
  return { response, rawReply };
}
