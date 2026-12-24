import { describe, expect, it } from 'vitest';
import {
  buildPlaceBackgroundTagsMessages,
  buildPlaceProfileMarkup,
  parsePlaceBackgroundTagsResponse,
  placeBackgroundTagsSystemPrompt,
} from './placeTags';

describe('placeBackgroundTags', () => {
  it('builds Markdown place context replacing {{city}} tokens', () => {
    const markup = buildPlaceProfileMarkup({
      name: 'The Corner Café',
      backdrop: 'cafe',
      summary: 'A quiet café in {{city}}.',
      description: 'Wooden tables by a wide street window and an espresso machine.',
    });
    expect(markup).toContain('## Place: The Corner Café (Café)');
    expect(markup).toContain('### Summary\nA quiet café in the city.');
    expect(markup).toContain('Wooden tables by a wide street window');
    expect(markup).not.toContain('{{city}}');

    const messages = buildPlaceBackgroundTagsMessages({
      name: 'Park',
      backdrop: 'park',
      summary: '',
      description: 'Stone path and trees.',
    });
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.content).toBe(placeBackgroundTagsSystemPrompt());
    expect(messages[1]?.content).toContain('## Place: Park (Park)');
  });

  it('parses valid JSON tag replies and strips accidental prefixes', () => {
    expect(
      parsePlaceBackgroundTagsResponse(
        '{"environment":"indoors, cafe, wooden_tables, espresso_machine"}',
      ),
    ).toBe('indoors, cafe, wooden_tables, espresso_machine');
    expect(
      parsePlaceBackgroundTagsResponse(
        '```json\n{"environment":"Environment: outdoors, park, stone_path"}\n```',
      ),
    ).toBe('outdoors, park, stone_path');
  });

  it('rejects missing, invalid, or empty environment replies', () => {
    expect(() => parsePlaceBackgroundTagsResponse('no json here')).toThrow();
    expect(() => parsePlaceBackgroundTagsResponse('{"environment":""}')).toThrow();
    expect(() => parsePlaceBackgroundTagsResponse('{"environment":"Environment:   "}')).toThrow();
  });
});
