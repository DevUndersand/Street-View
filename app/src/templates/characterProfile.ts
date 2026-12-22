/**
 * Render a character's bible as a Markdown profile from config/templates.json.
 *
 * Used by wizard prompts that describe a character (relationship prefill,
 * generated homes, calendars and cast summaries) so they share the same
 * Markdown style as scene context blocks instead of JSON-serializing the bible.
 */
import { STAT_LABELS, VOICE_RELATIONSHIP_FIELDS, type CharacterBible } from '@/characters/bible';
import { MARKUP_TEMPLATES, renderMarkupTemplate, type MarkupContext } from './markupTemplates';

export interface CharacterProfileMarkupOptions {
  /** Display name fallback when the bible's own name is blank. */
  name?: string;
}

export function renderCharacterProfileMarkup(
  bible: CharacterBible,
  options: CharacterProfileMarkupOptions = {},
): string {
  const fallbackName = options.name?.trim() ?? '';
  const context: MarkupContext = {
    ...bible,
    name: bible.name.trim() || fallbackName,
    age: bible.age ?? '',
    statPreference: bible.statPreference ? STAT_LABELS[bible.statPreference] : '',
  };
  const voiceRelationships: MarkupContext[] = VOICE_RELATIONSHIP_FIELDS.map((field) => ({
    tier: field.key,
    tierLabel: field.label,
  }));
  return renderMarkupTemplate(MARKUP_TEMPLATES.characterProfile, context, {
    directiveLoops: [{ directiveIncludes: 'for each voice relationship', items: voiceRelationships }],
  });
}
