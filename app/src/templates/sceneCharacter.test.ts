import { describe, expect, it } from 'vitest';
import type { SceneStartCastContext } from '@/scene/startScene';
import { renderSceneCharacterMarkup } from './sceneCharacter';

function makeCast(): SceneStartCastContext {
  return {
    id: 'cast:maya_chen',
    name: 'Maya Chen',
    age: 27,
    birthday: '14 March',
    pronouns: 'she/her',
    accentColor: '#aabbcc',
    appearance: 'Ink on her hands and a dark apron.',
    bio: 'New in Lantern City and keeps late hours.',
    personality: 'Stubborn to a fault; likes tea and hides a second job.',
    voice: 'Dry, low humor. Taps the counter twice.',
    voiceByRelationship: {
      unknown: 'Polite but brisk.',
      acquaintance: 'Casual and brief.',
      friend: 'Teasing and warm.',
      enemy: 'Cold and silent.',
      rival: 'Sharp and competitive.',
      crushing: 'Flustered and over-precise.',
      lover: 'Open and steady.',
      family: 'Guarded but loyal.',
    },
    romance: 'Slow to open up; slow to trust.',
    sexuality: 'Bisexual.',
    statPreference: 'charm',
    summary: 'Keeps the café running in Lantern City.',
    metProtagonist: true,
    knowsName: true,
    gaveContactInfo: false,
    affinity: 12,
    attraction: 5,
    relationshipWithPlayer: {
      status: 'Friend',
      summary: 'Trusts Wren in Lantern City.',
      details: 'Trusts Wren in Lantern City. Keeps the back door unlocked for her.',
    },
    relationships: {
      'cast:theo_park': {
        id: 'cast:theo_park',
        name: 'Theo Park',
        status: 'Friend',
        summary: 'They trade shifts in Lantern City.',
        details: 'They trade shifts in Lantern City. He once covered a whole weekend for her.',
        isInScene: false,
      },
      'cast:rin_sato': {
        id: 'cast:rin_sato',
        name: 'Rin Sato',
        status: 'Rival',
        summary: 'They argue about the café playlist every week.',
        details: 'They argue about the café playlist every week. It has become a running joke.',
        isInScene: true,
      },
      'cast:ghost': {
        id: 'cast:ghost',
        name: 'Ghost',
        status: 'Unknown',
        summary: '',
        details: '',
        isInScene: false,
      },
    },
    home: {
      name: "Maya's Loft",
      summary: 'A small flat over a print shop.',
      description: 'Warm lamps and shelves of mugs.',
    },
    calendar: [
      {
        time: 'Morning',
        locationName: 'The Corner Café',
        title: 'Opening shift',
        detail: 'Unlocks the café.',
        attendees: [],
      },
      {
        time: 'Morning',
        locationName: '',
        title: 'Morning errand',
        detail: '',
        attendees: [],
      },
    ],
    memories: ['Wren stayed for a second cup in Lantern City.'],
    messageHistory: 'Maya and Wren have talked about her café shifts and late hours.',
    recentMessages: '**You:** See you at the café.\n\n**Maya Chen:** Bring the book.',
  };
}

describe('renderSceneCharacterMarkup', () => {
  it('renders the configured character template with full context and optionals omitted', () => {
    const output = renderSceneCharacterMarkup(makeCast(), { sceneLocationName: 'The Corner Café' });
    expect(output).toBe(
      [
        '## Character: Maya Chen (27, she/her, Birthday: 14 March)',
        '',
        '### Appearance',
        'Ink on her hands and a dark apron.',
        '',
        '### Bio',
        'New in Lantern City and keeps late hours.',
        '',
        '### Personality',
        'Stubborn to a fault; likes tea and hides a second job.',
        '',
        '### Voice & Mannerisms',
        'Dry, low humor. Taps the counter twice.',
        '* **Toward Friends:** Teasing and warm.',
        '* **Toward Rivals:** Sharp and competitive.',
        '',
        '### Relationship with Player',
        '* **Status:** Friend — Trusts Wren in Lantern City.',
        '* **Met before:** Yes | **Exchanged contact info:** No',
        '* **Affinity:** 12 (-100 to 100) | **Attraction:** 5 (-100 to 100)',
        '* **Most attracted to:** Charm',
        '',
        '### Other Relationships',
        '* **Theo Park (Friend):** They trade shifts in Lantern City.',
        '* **Rin Sato (Rival):** They argue about the café playlist every week. It has become a running joke.',
        '',
        '### Romance & Sexuality',
        '* **Romance:** Slow to open up; slow to trust.',
        '* **Sexuality:** Bisexual.',
        '',
        "### Home & Today's Schedule",
        "* **Home:** Maya's Loft — A small flat over a print shop.",
        "* **Today's Schedule:**",
        '  * **Morning — The Corner Café:** Opening shift — Unlocks the café.',
        '  * **Morning:** Morning errand',
        '',
        '### Memories',
        '- Wren stayed for a second cup in Lantern City.',
        '',
        '### Message History',
        'Maya and Wren have talked about her café shifts and late hours.',
        '',
        '### Recent Messages',
        '**You:** See you at the café.',
        '',
        '**Maya Chen:** Bring the book.',
      ].join('\n'),
    );
    expect(output).not.toContain('Ghost');
    // Unrelated relationship voices are omitted from scene context.
    expect(output).not.toContain('Polite but brisk.');
    expect(output).not.toContain('Open and steady.');
    expect(output).not.toContain('Guarded but loyal.');
    expect(output).not.toContain('add home.description');
    expect(output).not.toContain('omit if calendar');
    expect(output).not.toContain('{{');
    expect(output).not.toContain('[include');
    expect(output).not.toContain('\\u0000');
    // Absent relationship target uses its short summary; present target uses the full summary.
    expect(output).not.toContain('covered a whole weekend');
    expect(output).toContain('It has become a running joke.');
  });

  it("appends the home description only when the scene is at that character's home", () => {
    const output = renderSceneCharacterMarkup(makeCast(), { sceneLocationName: "Maya's Loft" });
    expect(output).toContain(
      "* **Home:** Maya's Loft — A small flat over a print shop. Warm lamps and shelves of mugs.",
    );
    expect(output).not.toContain('add home.description');
  });

  it('omits blank optional fields, empty list entries and empty sections', () => {
    const cast = makeCast();
    cast.age = null;
    cast.birthday = '';
    cast.personality = '';
    cast.voiceByRelationship = {
      unknown: '',
      acquaintance: '',
      friend: '',
      enemy: '',
      rival: '',
      crushing: '',
      lover: '',
      family: '',
    };
    cast.romance = '';
    cast.sexuality = '';
    cast.statPreference = null;
    cast.relationships = {};
    cast.home = null;
    cast.calendar = [];
    cast.memories = [];
    cast.messageHistory = '';
    cast.recentMessages = '';

    const output = renderSceneCharacterMarkup(cast);
    expect(output).toBe(
      [
        '## Character: Maya Chen (she/her)',
        '',
        '### Appearance',
        'Ink on her hands and a dark apron.',
        '',
        '### Bio',
        'New in Lantern City and keeps late hours.',
        '',
        '### Voice & Mannerisms',
        'Dry, low humor. Taps the counter twice.',
        '',
        '### Relationship with Player',
        '* **Status:** Friend — Trusts Wren in Lantern City.',
        '* **Met before:** Yes | **Exchanged contact info:** No',
        '* **Affinity:** 12 (-100 to 100) | **Attraction:** 5 (-100 to 100)',
      ].join('\n'),
    );
    expect(output).not.toContain('### Personality');
    expect(output).not.toContain('### Other Relationships');
    expect(output).not.toContain('### Romance & Sexuality');
    expect(output).not.toContain("### Home & Today's Schedule");
    expect(output).not.toContain('### Memories');
    expect(output).not.toContain('### Message History');
    expect(output).not.toContain('### Recent Messages');
    expect(output).not.toContain('Most attracted to');
  });
});
