import { beforeEach, describe, expect, it } from 'vitest';
import { createDefaultCity } from '@/city/city';
import { platform } from '@/platform';
import { createSetupDraft } from '@/wizard/setup';
import {
  SETUP_SESSION_KEY,
  clearSetupSession,
  loadSetupSession,
  saveSetupSession,
  type SetupSessionInput,
} from './setupSessionRepo';

function makeSession(): SetupSessionInput {
  const city = createDefaultCity(1);
  const draft = createSetupDraft(
    city,
    ['maya_chen'],
    1,
    {},
    {
      placeIds: [city.places[0]!.id],
      characterIds: ['maya_chen'],
    },
  );
  return {
    draft: {
      ...draft,
      city: { ...draft.city, cityName: 'Harbor City' },
      protagonist: { ...draft.protagonist, name: 'Wren' },
      openingMessages: ['You wake as {{city}} stirs outside.'],
    },
    stepIndex: 2,
    focusedPlaceId: 'granite_and_pour',
    selectedCastId: 'maya_chen',
    generateDone: false,
    completedTaskIds: ['place-granite_and_pour'],
  };
}

beforeEach(() => {
  window.localStorage.clear();
});

describe('setup session persistence', () => {
  it('saves and loads the wizard draft, step and focus/generate flags', () => {
    expect(loadSetupSession()).toBeNull();
    const session = makeSession();
    saveSetupSession(session);
    const loaded = loadSetupSession();
    expect(loaded).toMatchObject({
      schemaVersion: 1,
      ...session,
    });
    expect(loaded?.draft.characterSchedules?.maya_chen?.monday.morning.location).toBe('floating');
    expect(loaded?.draft.city.cityName).toBe('Harbor City');
    expect(loaded?.draft.protagonist.name).toBe('Wren');
    expect(loaded?.draft.placeIds).toEqual(['granite_and_pour']);
    expect(loaded?.draft.openingMessages).toEqual(['You wake as {{city}} stirs outside.']);
    expect(loaded?.draft).not.toHaveProperty('openingNarration');
    expect(loaded?.stepIndex).toBe(2);
    expect(loaded?.generateDone).toBe(false);
  });

  it('clamps saved step indices to the known wizard steps', () => {
    saveSetupSession({ ...makeSession(), stepIndex: 999, generateDone: true });
    const loaded = loadSetupSession();
    expect(loaded?.stepIndex).toBe(7);
    expect(loaded?.generateDone).toBe(true);
    saveSetupSession({ ...makeSession(), stepIndex: -5 });
    expect(loadSetupSession()?.stepIndex).toBe(0);
  });

  it('migrates older sessions: legacy schedules become per-character calendars and missing calendar fields default empty', () => {
    const session = makeSession();
    const legacyDraft = { ...session.draft } as Record<string, unknown>;
    delete legacyDraft.characterCalendars;
    delete legacyDraft.protagonistCalendar;
    delete legacyDraft.openingMessages;
    legacyDraft.openingNarration = 'You wake as {{city}} stirs outside.';
    legacyDraft.protagonist = { ...session.draft.protagonist, name: 'Wren', background: 'Legacy.' };
    legacyDraft.characters = {
      maya_chen: {
        ...session.draft.characters.maya_chen,
        schedule: [
          {
            id: 'se_monday_morning',
            day: 'monday',
            time: 'morning',
            title: 'Morning shift',
            detail: 'Opens up.',
          },
        ],
      },
    };
    legacyDraft.relationships = {
      maya_chen: { theo_park: { status: 'Friend', summary: 'Old friends.' } },
    };
    platform.prefs.setItem(
      SETUP_SESSION_KEY,
      JSON.stringify({ schemaVersion: 1, ...session, draft: legacyDraft }),
    );
    const loaded = loadSetupSession();
    expect(loaded?.draft.characterCalendars.maya_chen).toEqual([]);
    expect(loaded?.draft.characterSchedules?.maya_chen?.monday.morning).toEqual({
      location: 'floating',
      activity: 'Morning shift',
    });
    expect(loaded?.draft.characterSummaries.maya_chen).toBe('');
    expect(loaded?.draft.openingMessages).toEqual(['You wake as {{city}} stirs outside.']);
    expect(loaded?.draft).not.toHaveProperty('openingNarration');
    expect(loaded?.draft.allowOverStatMax).toBe(false);
    expect(loaded?.draft.protagonistCalendar).toEqual([]);
    expect(loaded?.draft.protagonist).toMatchObject({ name: 'Wren' });
    expect(loaded?.draft.protagonist).not.toHaveProperty('background');
    expect(loaded?.draft.relationships.maya_chen?.theo_park).toEqual({
      status: 'Friend',
      summary: 'Old friends.',
      details: '',
    });
    expect(loaded?.draft.characters.maya_chen).not.toHaveProperty('schedule');
  });

  it('clears the saved session', () => {
    saveSetupSession(makeSession());
    expect(loadSetupSession()).not.toBeNull();
    clearSetupSession();
    expect(loadSetupSession()).toBeNull();
    expect(platform.prefs.getItem(SETUP_SESSION_KEY)).toBeNull();
  });

  it('returns null for corrupt, wrong-version or incomplete saved data', () => {
    platform.prefs.setItem(SETUP_SESSION_KEY, 'not json');
    expect(loadSetupSession()).toBeNull();

    platform.prefs.setItem(SETUP_SESSION_KEY, JSON.stringify({ schemaVersion: 1 }));
    expect(loadSetupSession()).toBeNull();

    platform.prefs.setItem(
      SETUP_SESSION_KEY,
      JSON.stringify({ schemaVersion: 2, ...makeSession() }),
    );
    expect(loadSetupSession()).toBeNull();

    const session = makeSession();
    platform.prefs.setItem(
      SETUP_SESSION_KEY,
      JSON.stringify({
        schemaVersion: 1,
        ...session,
        stepIndex: 99,
      }),
    );
    expect(loadSetupSession()).toBeNull();

    platform.prefs.setItem(
      SETUP_SESSION_KEY,
      JSON.stringify({
        schemaVersion: 1,
        ...session,
        draft: { ...session.draft, placeIds: 'nope' },
      }),
    );
    expect(loadSetupSession()).toBeNull();

    // Optional focus/cast flags that aren't strings fall back to null.
    platform.prefs.setItem(
      SETUP_SESSION_KEY,
      JSON.stringify({
        ...session,
        schemaVersion: 1,
        focusedPlaceId: 42,
        selectedCastId: { nope: true },
        generateDone: 'yes',
      }),
    );
    expect(loadSetupSession()).toMatchObject({
      focusedPlaceId: null,
      selectedCastId: null,
      generateDone: false,
    });
  });
});
