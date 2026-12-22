/**
 * Render the protagonist's basic profile as Markdown from config/templates.json.
 *
 * Used by the opening-narration prompt, which needs the profile only (no stats,
 * skills, cash, home or schedule like the scene protagonist block).
 */
import { MARKUP_TEMPLATES, renderMarkupTemplate } from './markupTemplates';

export interface ProtagonistProfileSource {
  name: string;
  age: number | null;
  pronouns: string;
  appearance: string;
  bio: string;
}

export function renderProtagonistProfileMarkup(protagonist: ProtagonistProfileSource): string {
  return renderMarkupTemplate(MARKUP_TEMPLATES.protagonistProfile, {
    name: protagonist.name,
    age: protagonist.age ?? '',
    pronouns: protagonist.pronouns,
    appearance: protagonist.appearance,
    bio: protagonist.bio,
  });
}
