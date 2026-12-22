import { describe, expect, it } from 'vitest';
import type { ScenePlayerContext } from '@/scene/contextSelection';
import { renderSceneProtagonistMarkup } from './sceneProtagonist';

function makePlayerContext(overrides: Partial<ScenePlayerContext> = {}): ScenePlayerContext {
  return {
    protagonist: {
      name: 'Wren',
      age: 27,
      pronouns: 'she/her',
      bio: 'New in town.',
      appearance: 'Tall, dark coat.',
      stats: { fitness: 10, appearance: 40, smarts: 60, charm: 95 },
      skills: [
        { name: 'Lockpicking', progress: 1 },
        { name: 'Cooking', progress: 4 },
        { name: 'Guitar', progress: 10 },
      ],
    },
    city: {
      premise: 'A city on the river.',
      styleGuide: 'Grounded.',
      tone: 'Fresh Start',
      pace: 'Steady',
    },
    currentHome: {
      id: 'apartment',
      name: 'The Blue Loft',
      summary: 'A loft above an old print shop.',
      description: 'Two rooms and a tall window.',
    },
    cash: 5000,
    rent: { amount: 950, dueDay: 8, dueDate: '24 Dec' },
    calendar: [
      {
        time: 'morning',
        title: 'Morning walk',
        detail: 'Down the block.',
        locationId: null,
        newLocation: true,
        locationName: 'New location',
        attendees: [],
      },
    ],
    ...overrides,
  };
}

describe('renderSceneProtagonistMarkup', () => {
  it('renders the configured protagonist template with stat tiers, skill levels, cash, home and schedule', () => {
    const output = renderSceneProtagonistMarkup(makePlayerContext());
    expect(output).toBe(
      [
        '## Protagonist',
        '',
        '### Wren (27, she/her)',
        '* **Appearance:** Tall, dark coat.',
        '* **Bio:** New in town.',
        '',
        '#### Stats (silent context only)',
        '* **Fitness:** Bad',
        '* **Appearance:** Decent',
        '* **Smarts:** Good',
        '* **Charm:** Best',
        '',
        '#### Skills',
        '* **Lockpicking:** Beginner',
        '* **Cooking:** Adept',
        '* **Guitar:** Professional',
        '',
        '#### Living & Finances',
        '* **Cash on hand:** $5000',
        '* **Home:** The Blue Loft — A loft above an old print shop.',
        "* **Today's Schedule:**",
        '  * **Morning – New location:** Morning walk — Down the block.',
      ].join('\n'),
    );
    expect(output).not.toContain('[Map 0');
    expect(output).not.toContain('[If empty');
    expect(output).not.toContain('*(silent context only)*');
    expect(output).not.toContain('omit if');
    expect(output).not.toContain('{{');
  });

  it('omits home at home, empty schedule and blank profile fields, and shows the no-skills fallback', () => {
    const base = makePlayerContext();
    const protagonist = { ...base.protagonist };
    delete protagonist.age;
    const output = renderSceneProtagonistMarkup(
      makePlayerContext({
        protagonist: {
          ...protagonist,
          appearance: '',
          bio: '',
          skills: [],
        },
        calendar: [],
      }),
      { homeIsCurrentLocation: true },
    );
    expect(output).toBe(
      [
        '## Protagonist',
        '',
        '### Wren (she/her)',
        '',
        '#### Stats (silent context only)',
        '* **Fitness:** Bad',
        '* **Appearance:** Decent',
        '* **Smarts:** Good',
        '* **Charm:** Best',
        '',
        '#### Skills',
        'No notable skills yet.',
        '',
        '#### Living & Finances',
        '* **Cash on hand:** $5000',
      ].join('\n'),
    );
    expect(output).not.toContain('**Home:**');
    expect(output).not.toContain("Today's Schedule");
    expect(output.split('\n').filter((line) => line.startsWith('* **Appearance:**'))).toEqual([
      '* **Appearance:** Decent',
    ]);
    expect(output).not.toContain('* **Bio:**');
  });
});
