/**
 * Render one present character in a scene from config/templates.json.
 *
 * The template stays human-editable in the config file; this adapter supplies
 * loop entries (demeanor tiers, other relationships, today's schedule), shows
 * stat preference labels, and appends a character's home description only when
 * the scene takes place at that character's home.
 */
import { DEMEANOR_FIELDS, STAT_LABELS } from '@/characters/bible';
import type { SceneStartCastContext } from '@/scene/startScene';
import { MARKUP_TEMPLATES, renderMarkupTemplate, type MarkupContext } from './markupTemplates';

function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export interface SceneCharacterMarkupOptions {
  /** Resolved name of the scene's selected location. */
  sceneLocationName?: string;
}

export function renderSceneCharacterMarkup(
  cast: SceneStartCastContext,
  options: SceneCharacterMarkupOptions = {},
): string {
  const locationName = options.sceneLocationName?.trim() ?? '';
  const atCharacterHome =
    cast.home !== null && locationName !== '' && sameName(cast.home.name, locationName);
  const homeContext = cast.home
    ? {
        name: cast.home.name,
        summary: [cast.home.summary, atCharacterHome ? cast.home.description : '']
          .map((part) => part.trim())
          .filter(Boolean)
          .join(' '),
        description: atCharacterHome ? cast.home.description : '',
      }
    : null;

  const context: MarkupContext = {
    ...cast,
    age: cast.age ?? '',
    statPreference: cast.statPreference ? STAT_LABELS[cast.statPreference] : '',
    home: homeContext,
    memories: cast.memories
      .map((memory) => memory.trim())
      .filter(Boolean)
      .map((memory) => `- ${memory}`)
      .join('\n'),
  };

  const demeanorTypes: MarkupContext[] = DEMEANOR_FIELDS.map((field) => ({
    tier: field.key,
    tierLabel: field.label,
  }));
  const relationships: MarkupContext[] = Object.values(cast.relationships).map((relationship) => ({
    resolvedName: relationship.name,
    status: relationship.status,
    isInScene: relationship.isInScene,
    fullSummary: relationship.details || relationship.summary,
    shortSummary: relationship.summary || relationship.details,
  }));
  const calendar: MarkupContext[] = cast.calendar.map((entry) => ({
    time: entry.time,
    locationName: entry.locationName,
    title: entry.title,
    detail: entry.detail,
    with: entry.attendees.length > 0 ? `(with ${entry.attendees.join(', ')})` : '',
  }));

  return renderMarkupTemplate(MARKUP_TEMPLATES.sceneCharacter, context, {
    directiveLoops: [
      { directiveIncludes: 'for each demeanor type', items: demeanorTypes },
      { directiveIncludes: 'resolve ids', items: relationships },
    ],
    lineLoops: [{ placeholders: ['time', 'locationName', 'title', 'detail'], items: calendar }],
    omitLines: [(line) => line.includes("**Today's Schedule:**") && calendar.length === 0],
  });
}
