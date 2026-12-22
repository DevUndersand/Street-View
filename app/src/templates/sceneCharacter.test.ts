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
    background: {
      rootsFamily: 'Grew up outside Lantern City.',
      lifeWork: 'Runs the counter in Lantern City.',
    },
    personality: {
      voiceHumor: 'Dry, low humor.',
      temperamentFlaws: 'Stubborn to a fault.',
      personalStyle: 'Dark apron and rolled sleeves.',
      mannerisms: 'Taps the counter twice.',
      secrets: 'Hides a second job.',
      likesDislikes: 'Likes tea; hates loud radios.',
      dreamsFears: 'Dreams of a quiet shop.',
    },
    demeanorByCompany: {
      strangers: 'Polite but brisk.',
      friends: 'Teasing and warm.',
      earlyDating: 'Shy but curious.',
      romanticPartner: 'Open and steady.',
      family: 'Guarded but loyal.',
      dislikedRivals: 'Cold and clipped.',
    },
    romance: {
      sexuality: 'Bisexual.',
      datingPreferences: 'Quiet people.',
      relationshipStyle: 'Slow to open up.',
      history: 'One long relationship.',
      sexualPreferences: '',
      boundaries: 'Slow to trust.',
    },
    statPreference: 'charm',
    summary: 'Keeps the café running in Lantern City.',
    metProtagonist: true,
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
        '### Appearance & Style',
        '* **Physical:** Ink on her hands and a dark apron.',
        '* **Style:** Dark apron and rolled sleeves.',
        '',
        '### Backstory',
        'New in Lantern City and keeps late hours.',
        '* **Family & Roots:** Grew up outside Lantern City.',
        '* **Life & Work:** Runs the counter in Lantern City.',
        '',
        '### Personality',
        '* **Voice & Humor:** Dry, low humor.',
        '* **Temperament & Flaws:** Stubborn to a fault.',
        '* **Mannerisms:** Taps the counter twice.',
        '* **Likes & Dislikes:** Likes tea; hates loud radios.',
        '* **Dreams & Fears:** Dreams of a quiet shop.',
        '* **Secrets:** Hides a second job.',
        '',
        '### Relationship with Player',
        '* **Status:** Friend — Trusts Wren in Lantern City.',
        '* **Met before:** Yes | **Exchanged contact info:** No',
        '* **Affinity:** 12 (-100 to 100) | **Attraction:** 5 (-100 to 100)',
        '* **Most attracted to:** Charm',
        '',
        '### Demeanor',
        '* **Toward Strangers & Acquaintances:** Polite but brisk.',
        '* **Toward Friends:** Teasing and warm.',
        '* **Toward Crushing & Early Dating:** Shy but curious.',
        '* **Toward Romantic Partner:** Open and steady.',
        '* **Toward Family:** Guarded but loyal.',
        '* **Toward Disliked / Rivals:** Cold and clipped.',
        '',
        '### Other Relationships',
        '* **Theo Park (Friend):** They trade shifts in Lantern City.',
        '* **Rin Sato (Rival):** They argue about the café playlist every week. It has become a running joke.',
        '',
        '### Romance & Boundaries',
        '* **Sexuality:** Bisexual.',
        '* **Dating Preferences:** Quiet people.',
        '* **Relationship Style:** Slow to open up.',
        '* **History:** One long relationship.',
        '* **Boundaries:** Slow to trust.',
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
    expect(output).not.toContain('Sexual Preferences');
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
    cast.personality.personalStyle = '';
    cast.background.lifeWork = '';
    cast.personality.temperamentFlaws = '';
    cast.personality.mannerisms = '';
    cast.personality.likesDislikes = '';
    cast.personality.dreamsFears = '';
    cast.personality.secrets = '';
    cast.demeanorByCompany = {
      strangers: '',
      friends: '',
      earlyDating: '',
      romanticPartner: '',
      family: '',
      dislikedRivals: '',
    };
    cast.romance = {
      sexuality: '',
      datingPreferences: '',
      relationshipStyle: '',
      history: '',
      sexualPreferences: '',
      boundaries: '',
    };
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
        '### Appearance & Style',
        '* **Physical:** Ink on her hands and a dark apron.',
        '',
        '### Backstory',
        'New in Lantern City and keeps late hours.',
        '* **Family & Roots:** Grew up outside Lantern City.',
        '',
        '### Personality',
        '* **Voice & Humor:** Dry, low humor.',
        '',
        '### Relationship with Player',
        '* **Status:** Friend — Trusts Wren in Lantern City.',
        '* **Met before:** Yes | **Exchanged contact info:** No',
        '* **Affinity:** 12 (-100 to 100) | **Attraction:** 5 (-100 to 100)',
      ].join('\n'),
    );
    expect(output).not.toContain('### Demeanor');
    expect(output).not.toContain('### Other Relationships');
    expect(output).not.toContain('### Romance & Boundaries');
    expect(output).not.toContain("### Home & Today's Schedule");
    expect(output).not.toContain('### Memories');
    expect(output).not.toContain('### Message History');
    expect(output).not.toContain('### Recent Messages');
    expect(output).not.toContain('Most attracted to');
  });
});
