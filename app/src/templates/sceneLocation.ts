/**
 * Render the scene's current location from config/templates.json.
 *
 * Existing catalogue places carry their `place:<id>`; a newly invented,
 * not-yet-saved place is shown with id `new`. Minor characters (staff and
 * regulars) repeat as ambient background regulars and the whole subsection is
 * omitted when there are none.
 */
import type { SceneStartLocationContext } from '@/scene/startScene';
import { MARKUP_TEMPLATES, renderMarkupTemplate, type MarkupContext } from './markupTemplates';

export function renderSceneLocationMarkup(location: SceneStartLocationContext): string {
  const minorCharacters: MarkupContext[] = (location.minorCharacters ?? []).map((minor) => ({
    id: minor.id,
    name: minor.name,
    summary: minor.summary,
  }));
  const context: MarkupContext = {
    id: location.id ?? 'new',
    name: location.name,
    description: location.description,
    minorCharacters,
  };
  return renderMarkupTemplate(MARKUP_TEMPLATES.sceneLocation, context, {
    lineLoops: [{ placeholders: ['name', 'summary'], items: minorCharacters }],
    omitLines: [
      (line) => line.includes('#### Recurring Background Regulars') && minorCharacters.length === 0,
    ],
  });
}
