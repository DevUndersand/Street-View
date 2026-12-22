import { describe, expect, it } from 'vitest';
import type { SceneStartLocationContext } from '@/scene/startScene';
import { renderSceneLocationMarkup } from './sceneLocation';

function makeLocation(
  overrides: Partial<SceneStartLocationContext> = {},
): SceneStartLocationContext {
  return {
    id: 'place:corner_cafe',
    name: 'The Corner Café',
    backdrop: 'cafe',
    icon: 'coffee',
    color: '#e0a066',
    summary: 'A corner café with a window seat.',
    description:
      'A corner café with a window seat and an espresso machine that hisses over the radio.',
    minorCharacters: [
      { id: 'mc_toni', name: 'Old Toni', summary: 'Runs the counter in Lantern City.' },
      { id: 'mc_mina', name: 'Mina', summary: 'Keeps the corner table by the window.' },
    ],
    home: false,
    minor: false,
    ...overrides,
  };
}

describe('renderSceneLocationMarkup', () => {
  it('renders the configured location template with id, name, description and background regulars', () => {
    const output = renderSceneLocationMarkup(makeLocation());
    expect(output).toBe(
      [
        '## Current Location',
        '',
        '<!-- id: place:corner_cafe -->',
        '### The Corner Café',
        'A corner café with a window seat and an espresso machine that hisses over the radio.',
        '',
        '#### Recurring Background Regulars',
        '* **Old Toni:** Runs the counter in Lantern City.',
        '* **Mina:** Keeps the corner table by the window.',
      ].join('\n'),
    );
    expect(output).not.toContain('[Omit');
    expect(output).not.toContain('Ambient scenery');
    expect(output).not.toContain('A corner café with a window seat.');
  });

  it('omits the background-regulars subsection when the location has no minor characters', () => {
    const output = renderSceneLocationMarkup(makeLocation({ minorCharacters: [] }));
    expect(output).toBe(
      [
        '## Current Location',
        '',
        '<!-- id: place:corner_cafe -->',
        '### The Corner Café',
        'A corner café with a window seat and an espresso machine that hisses over the radio.',
      ].join('\n'),
    );
    expect(output).not.toContain('Recurring Background Regulars');
    expect(output).not.toContain('[Omit');
  });

  it('marks a newly invented place with id new and keeps its text resolved', () => {
    const output = renderSceneLocationMarkup(
      makeLocation({
        id: null,
        name: 'The Ember Room',
        description: 'Warm lamps and velvet booths above Lantern City.',
        minorCharacters: [],
        home: false,
        minor: true,
      }),
    );
    expect(output).toBe(
      [
        '## Current Location',
        '',
        '<!-- id: new -->',
        '### The Ember Room',
        'Warm lamps and velvet booths above Lantern City.',
      ].join('\n'),
    );
  });
});
