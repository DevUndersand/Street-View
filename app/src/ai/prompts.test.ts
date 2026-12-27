import { describe, expect, it } from 'vitest';
import {
  APP_SETTINGS,
  DEFAULT_PROMPTS,
  PROMPT_ENTRIES,
  PROMPTS,
  characterContentRule,
  extractPromptPlaceholders,
  loadPromptOverrides,
  parsePromptOverridesJson,
  renderPrompt,
  resetAllPromptOverrides,
  savePromptOverrides,
} from './prompts';
import {
  characterCardImportSystemPrompt,
  generationSystemPrompt,
} from '@/characters/characterImport';
import { minorCharactersSystemPrompt } from '@/characters/minorGeneration';
import { placeGenerationSystemPrompt, placeGenerationUserMessage } from '@/city/placeGeneration';
import {
  DEFAULT_SETTINGS,
  MAX_RETRY_ATTEMPTS_RANGE,
  MAX_TOKENS_RANGE,
  RETRY_DELAY_RANGE,
  TEMPERATURE_RANGE,
  TIMEOUT_RANGE,
} from '@/schemas';
import { createDefaultUiSettings } from '@/ui/uiSettings';
import {
  APARTMENT_DEFAULT_RENT,
  DEFAULT_APARTMENT,
  DEFAULT_PACE,
  DEFAULT_TONE,
  PACES,
  TONES,
} from '@/wizard/setup';
import apartmentConfig from '../../config/apartment.json';
import tonePaceConfig from '../../config/tonePace.json';
import {
  generationCalendarSystemPrompt,
  generationCastSummarySystemPrompt,
  generationHomeSystemPrompt,
  generationOpeningSystemPrompt,
  generationPlacesSystemPrompt,
} from '@/wizard/generationPass';
import {
  spriteAppearanceTagsSystemPrompt,
  spriteOutfitTagsSystemPrompt,
} from '@/characters/spriteTags';
import { sceneContextSystemPrompt } from '@/scene/contextSelection';
import { sceneEndSystemPrompt } from '@/scene/endScene';
import { sceneNewPlaceSystemPrompt } from '@/scene/newPlace';
import { sceneNextSystemPrompt } from '@/scene/nextBeat';
import { sceneStartSystemPrompt } from '@/scene/startScene';
import {
  relationshipDecideSystemPrompt,
  relationshipPairSystemPrompt,
} from '@/wizard/relationshipPrefill';
import { messageReplySystemPrompt } from '@/messaging/messageReply';
import { messageHistorySystemPrompt } from '@/messaging/messageHistory';
import { homeCheckInSystemPrompt } from '@/home/homeCheckIn';

describe('config folder: prompts and settings', () => {
  it('renders <<var>> placeholders while leaving the {{city}} tag untouched', () => {
    expect(renderPrompt('Hello <<name>>, <<missing>>.', { name: 'Mina' })).toBe(
      'Hello Mina, <<missing>>.',
    );
    expect(renderPrompt('In {{city}}, <<count>> things.', { count: 2 })).toBe(
      'In {{city}}, 2 things.',
    );
    expect(renderPrompt('No vars here: {{city}}')).toBe('No vars here: {{city}}');
  });

  it('builds every LLM prompt from the config templates without leftover placeholders', () => {
    const prompts = [
      generationSystemPrompt(false),
      generationSystemPrompt(true),
      characterCardImportSystemPrompt(false),
      characterCardImportSystemPrompt(true),
      placeGenerationSystemPrompt(),
      minorCharactersSystemPrompt(),
      relationshipDecideSystemPrompt(),
      relationshipPairSystemPrompt(),
      generationPlacesSystemPrompt(),
      generationHomeSystemPrompt(),
      generationCalendarSystemPrompt(),
      generationCastSummarySystemPrompt(),
      generationOpeningSystemPrompt(),
      messageReplySystemPrompt(),
      messageHistorySystemPrompt(),
      homeCheckInSystemPrompt(),
      sceneContextSystemPrompt(),
      sceneNewPlaceSystemPrompt(),
      sceneStartSystemPrompt(),
      sceneNextSystemPrompt(),
      sceneEndSystemPrompt(),
      spriteAppearanceTagsSystemPrompt(),
      spriteOutfitTagsSystemPrompt(),
    ];
    for (const prompt of prompts) {
      expect(prompt.length).toBeGreaterThan(40);
      expect(prompt).not.toMatch(/<<[a-zA-Z0-9_]+>>/);
    }
    // Variables really come from config.
    expect(generationSystemPrompt(false)).toContain('set in {{city}}');
    expect(generationSystemPrompt(false)).toContain('Describe physical appearance');
    expect(generationSystemPrompt(false)).toContain(PROMPTS.shared.contentRules.pg13);
    expect(generationSystemPrompt(false)).not.toContain(PROMPTS.shared.contentRules.mature);
    expect(generationSystemPrompt(true)).toContain(PROMPTS.shared.contentRules.mature);
    expect(generationSystemPrompt(false)).toContain('"statPreference"');
    expect(characterContentRule(false)).toBe(PROMPTS.shared.contentRules.pg13);
    expect(characterContentRule(true)).toBe(PROMPTS.shared.contentRules.mature);
    expect(relationshipDecideSystemPrompt()).toContain('Unknown, Acquaintance');
    expect(placeGenerationSystemPrompt()).toContain('apartment, cafe, diner');
    expect(placeGenerationUserMessage('a rooftop bar', ['The Corner Café'])).toContain(
      'The Corner Café',
    );
    expect(generationHomeSystemPrompt()).toContain('private residence');
    expect(generationCalendarSystemPrompt()).toContain('weekly schedule');
    expect(generationCalendarSystemPrompt()).toContain('schedule');
    expect(generationCalendarSystemPrompt()).toContain('floating');
    expect(generationCalendarSystemPrompt()).toContain('Do not create once-off calendar events');
    expect(generationCastSummarySystemPrompt()).toContain('short cast summary');
    expect(generationCastSummarySystemPrompt()).toContain('three sentences');
    expect(generationCastSummarySystemPrompt()).toContain('{{city}}');
    expect(generationOpeningSystemPrompt()).toContain('first morning');
    expect(sceneContextSystemPrompt()).toContain('roleplayPrompt');
    expect(sceneContextSystemPrompt()).toContain('requestNewLocation');
    expect(sceneContextSystemPrompt()).toContain('"characterIds"');
    expect(sceneContextSystemPrompt()).toContain('0 to 3');
    expect(sceneNewPlaceSystemPrompt()).toContain('## Existing Locations');
    expect(sceneNewPlaceSystemPrompt()).toContain('## Selected Cast');
    expect(sceneNewPlaceSystemPrompt()).toContain('"place"');
    expect(sceneNewPlaceSystemPrompt()).toContain('up to 1200 characters');
    expect(sceneNewPlaceSystemPrompt()).toContain('{{city}}');
    expect(sceneStartSystemPrompt()).toContain('"messages"');
    expect(sceneStartSystemPrompt()).toContain('City & Style');
    expect(sceneStartSystemPrompt()).toContain('Current Location');
    expect(sceneStartSystemPrompt()).toContain('Present Cast');
    expect(sceneStartSystemPrompt()).toContain('Scene Time');
    expect(sceneStartSystemPrompt()).toContain('Player Action');
    expect(sceneStartSystemPrompt()).toContain('<!-- id: cast:hana_uzaki -->');
    expect(sceneStartSystemPrompt()).toContain('Suggested replies are enabled');
    expect(sceneStartSystemPrompt()).toContain(PROMPTS.shared.contentRules.pg13);
    expect(sceneStartSystemPrompt()).not.toContain(PROMPTS.shared.contentRules.mature);
    expect(sceneStartSystemPrompt({ nsfw: true })).toContain(
      PROMPTS.shared.contentRules.mature,
    );
    expect(sceneStartSystemPrompt({ nsfw: true })).not.toContain(
      PROMPTS.shared.contentRules.pg13,
    );
    expect(sceneStartSystemPrompt({ suggestedReplies: false })).toContain(
      'Suggested replies are disabled',
    );
    expect(sceneStartSystemPrompt()).not.toContain('Suggested replies are disabled');
    expect(sceneNextSystemPrompt()).toContain('next beat');
    expect(sceneNextSystemPrompt()).toContain('"messages"');
    expect(sceneNextSystemPrompt()).toContain('Scene So Far');
    expect(sceneNextSystemPrompt()).toContain('Player Action');
    expect(sceneNextSystemPrompt()).toContain('Suggested replies are enabled');
    expect(sceneNextSystemPrompt()).toContain(PROMPTS.shared.contentRules.pg13);
    expect(sceneNextSystemPrompt()).not.toContain(PROMPTS.shared.contentRules.mature);
    expect(sceneNextSystemPrompt({ nsfw: true })).toContain(PROMPTS.shared.contentRules.mature);
    expect(sceneNextSystemPrompt({ suggestedReplies: false })).toContain(
      'Suggested replies are disabled',
    );
    expect(sceneEndSystemPrompt()).toContain('closing summary');
    expect(sceneEndSystemPrompt()).toContain('"timeAdvance"');
    expect(sceneEndSystemPrompt()).toContain('Scene So Far');
    expect(sceneEndSystemPrompt()).toContain('castChanges');
    expect(sceneEndSystemPrompt()).toContain('calendarChanges');
    expect(sceneEndSystemPrompt()).toContain('"attendees"');
    expect(sceneEndSystemPrompt()).not.toContain('castIds');
    expect(sceneEndSystemPrompt()).toContain('"storyFact": string (up to 1000 characters) or null');
    expect(sceneEndSystemPrompt()).toContain('"summary": string (up to 500 characters) or null');
    expect(sceneEndSystemPrompt()).toContain('### Memories');
    expect(sceneEndSystemPrompt()).toContain('use homeUpdate for changes to the home description');
    expect(sceneEndSystemPrompt()).toContain(
      'directional relationship changes strictly between present major characters',
    );
    expect(sceneEndSystemPrompt()).toContain('{{city}}');
    expect(spriteAppearanceTagsSystemPrompt()).toContain('"appearance"');
    expect(spriteOutfitTagsSystemPrompt()).toContain('"outfit"');
    expect(spriteOutfitTagsSystemPrompt()).toContain('outfit description');
    expect(sceneEndSystemPrompt()).toContain(PROMPTS.shared.contentRules.pg13);
    expect(sceneEndSystemPrompt()).not.toContain(PROMPTS.shared.contentRules.mature);
    expect(sceneEndSystemPrompt({ nsfw: true })).toContain(PROMPTS.shared.contentRules.mature);
    expect(sceneEndSystemPrompt({ nsfw: true })).not.toContain(
      PROMPTS.shared.contentRules.pg13,
    );
    expect(generationOpeningSystemPrompt()).toContain('narrator messages');
    expect(generationOpeningSystemPrompt()).toContain('"speaker": "narrator"');
    expect(generationOpeningSystemPrompt()).toContain('"mood": null');
    expect(messageReplySystemPrompt()).toContain('text-message reply');
    expect(messageReplySystemPrompt()).toContain('"messages"');
    expect(messageReplySystemPrompt()).toContain('1 to 3');
    expect(messageReplySystemPrompt()).toContain('220 characters');
    expect(messageReplySystemPrompt()).toContain('## Message History');
    expect(messageReplySystemPrompt()).toContain('## Recent Messages');
    expect(messageReplySystemPrompt()).toContain('{{city}}');
    expect(messageReplySystemPrompt()).toContain(PROMPTS.shared.contentRules.pg13);
    expect(messageReplySystemPrompt({ nsfw: true })).toContain(
      PROMPTS.shared.contentRules.mature,
    );
    expect(messageHistorySystemPrompt()).toContain('message-history summary');
    expect(messageHistorySystemPrompt()).toContain('"messageHistory"');
    expect(messageHistorySystemPrompt()).toContain('1200 characters');
    expect(messageHistorySystemPrompt()).toContain('All messages'.toLowerCase());
    expect(messageHistorySystemPrompt()).toContain('{{city}}');
    expect(homeCheckInSystemPrompt()).toContain('home-hub check-in');
    expect(homeCheckInSystemPrompt()).toContain('## Contacts');
    expect(homeCheckInSystemPrompt()).toContain('incomingMessages');
    expect(homeCheckInSystemPrompt()).toContain('{{city}}');
    expect(homeCheckInSystemPrompt()).toContain(PROMPTS.shared.contentRules.pg13);
    expect(homeCheckInSystemPrompt({ nsfw: true })).toContain(
      PROMPTS.shared.contentRules.mature,
    );
    // Literal {{city}} stays for runtime tag replacement.
    expect(placeGenerationSystemPrompt()).toContain('{{city}}');
    expect(minorCharactersSystemPrompt()).toContain('{{city}}');
    expect(generationPlacesSystemPrompt()).toContain('{{city}}');
  });

  it('drives the default starting apartment from config/apartment.json', () => {
    expect(DEFAULT_APARTMENT).toEqual(apartmentConfig);
    expect(APARTMENT_DEFAULT_RENT).toBe(apartmentConfig.rent);
    expect(DEFAULT_APARTMENT.name).toBe('Flat 3B, Mercer Court');
  });

  it('drives tone and pace choices from config/tonePace.json', () => {
    expect(TONES).toEqual(tonePaceConfig.tones);
    expect(PACES).toEqual(tonePaceConfig.paces);
    expect(DEFAULT_TONE).toBe(tonePaceConfig.defaultTone);
    expect(DEFAULT_PACE).toBe(tonePaceConfig.defaultPace);
  });

  it('drives default engine, role-play and UI settings from config/settings.json', () => {
    expect(TEMPERATURE_RANGE.fallback).toBe(APP_SETTINGS.engine.temperature);
    expect(MAX_TOKENS_RANGE.fallback).toBe(APP_SETTINGS.engine.maxTokens);
    expect(TIMEOUT_RANGE.fallback).toBe(APP_SETTINGS.engine.timeoutSeconds);
    expect(RETRY_DELAY_RANGE.fallback).toBe(APP_SETTINGS.engine.retryDelayMs);
    expect(MAX_RETRY_ATTEMPTS_RANGE.fallback).toBe(APP_SETTINGS.engine.maxRetryAttempts);
    expect(DEFAULT_SETTINGS.temperature).toBe(APP_SETTINGS.engine.temperature);
    expect(DEFAULT_SETTINGS.maxTokens).toBe(APP_SETTINGS.engine.maxTokens);
    expect(DEFAULT_SETTINGS.timeoutSeconds).toBe(APP_SETTINGS.engine.timeoutSeconds);
    expect(DEFAULT_SETTINGS.retryDelayMs).toBe(APP_SETTINGS.engine.retryDelayMs);
    expect(DEFAULT_SETTINGS.maxRetryAttempts).toBe(APP_SETTINGS.engine.maxRetryAttempts);
    expect(DEFAULT_SETTINGS.nsfw).toBe(APP_SETTINGS.rolePlay.nsfw);
    expect(DEFAULT_SETTINGS.suggestedReplies).toBe(APP_SETTINGS.rolePlay.suggestedReplies);
    expect(DEFAULT_SETTINGS.previewSummaries).toBe(APP_SETTINGS.rolePlay.previewSummaries);
    expect(createDefaultUiSettings().useLocationAccent).toBe(APP_SETTINGS.ui.useLocationAccent);
  });

  it('supports saving, importing, loading, and restoring JSON prompt overrides', () => {
    resetAllPromptOverrides();
    expect(PROMPT_ENTRIES.length).toBeGreaterThan(30);
    expect(PROMPTS.shared.noMetaRule).toBe(DEFAULT_PROMPTS.shared.noMetaRule);

    try {
      const saved = savePromptOverrides({
        'shared.noMetaRule': 'Custom no-meta rule.',
        'unknown.key': 'Ignored.',
        'shared.proseRule': DEFAULT_PROMPTS.shared.proseRule,
      });
      expect(saved).toEqual({ 'shared.noMetaRule': 'Custom no-meta rule.' });
      expect(loadPromptOverrides()).toEqual({ 'shared.noMetaRule': 'Custom no-meta rule.' });
      expect(PROMPTS.shared.noMetaRule).toBe('Custom no-meta rule.');
      expect(renderPrompt('<<noMetaRule>>')).toBe('Custom no-meta rule.');

      // Nested JSON import works too.
      const nested = parsePromptOverridesJson(
        JSON.stringify({ shared: { noMetaRule: 'Imported rule.' } }),
      );
      expect(nested).toEqual({ 'shared.noMetaRule': 'Imported rule.' });

      expect(extractPromptPlaceholders('Hello <<name>> and <<name>> in <<city>>.')).toEqual([
        'name',
        'city',
      ]);
    } finally {
      resetAllPromptOverrides();
    }
    expect(PROMPTS.shared.noMetaRule).toBe(DEFAULT_PROMPTS.shared.noMetaRule);
    expect(loadPromptOverrides()).toEqual({});
  });
});
