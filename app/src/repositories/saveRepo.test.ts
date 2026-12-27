import { beforeEach, describe, expect, it } from 'vitest';
import { createDefaultCity } from '@/city/city';
import { platform } from '@/platform';
import { buildNewGameSnapshot, createSetupDraft } from '@/wizard/setup';
import {
  ACTIVE_SAVE_PREF_KEY,
  AUTO_SAVE_LIMIT,
  MANUAL_SAVE_LIMIT,
  SAVE_INDEX_KEY,
  SAVE_RECORD_PREFIX,
  SAVE_SLOTS_PREFIX,
  autosaveGameSave,
  createGameSave,
  deleteGameSave,
  deleteSaveSlot,
  listGameSaves,
  loadActiveGameSave,
  loadActiveSaveId,
  loadGameSave,
  loadGameSaveSlot,
  loadSaveSlots,
  manualSaveGameSave,
  nextSaveId,
  saveCardFromSave,
  saveGameSave,
  setActiveSaveId,
  type GameSave,
} from './saveRepo';

function makeSnapshot() {
  const city = createDefaultCity(1);
  const base = createSetupDraft(
    city,
    ['maya_chen'],
    1,
    {},
    {
      placeIds: city.places.map((place) => place.id),
      characterIds: ['maya_chen'],
    },
  );
  const draft = {
    ...base,
    stats: { fitness: 20, appearance: 15, smarts: 15, charm: 15 },
    startDate: '2026-12-17',
    openingNarration: '  You wake in {{city}} as trams ring below.  ',
    protagonist: { ...base.protagonist, name: 'Wren' },
    apartment: {
      ...base.apartment,
      name: 'The Blue Loft',
      rent: 950,
      summary: 'A loft above an old print shop.',
      description: 'Two rooms and a tall window onto {{city}}.',
    },
    characterSummaries: { maya_chen: 'Keeps the cafÃ© running in {{city}}.' },
    saveTitle: 'A Lamp in the Window',
    saveTitleEdited: true,
  };
  return buildNewGameSnapshot(draft, city, 1);
}

async function clearSaveDb(): Promise<void> {
  const ids = await platform.kv.get<unknown>(SAVE_INDEX_KEY);
  if (Array.isArray(ids)) {
    for (const id of ids) {
      if (typeof id === 'string') {
        await platform.kv.remove(SAVE_RECORD_PREFIX + id);
        await platform.kv.remove(SAVE_SLOTS_PREFIX + id);
      }
    }
  }
  await platform.kv.remove(SAVE_INDEX_KEY);
  platform.prefs.removeItem(ACTIVE_SAVE_PREF_KEY);
}

beforeEach(async () => {
  await clearSaveDb();
  window.localStorage.clear();
});

describe('save repository', () => {
  it('copies the setup snapshot into a save record with opening narration and starting status', async () => {
    const snapshot = makeSnapshot();
    const save = await createGameSave(snapshot, 5000);

    expect(save.id).toMatch(/^save_/);
    expect(save).toMatchObject({
      schemaVersion: 7,
      title: 'A Lamp in the Window',
      createdAt: 5000,
      updatedAt: 5000,
      clock: { day: 1, slot: 'morning' },
      cash: snapshot.startingBalance,
    });
    expect(save).not.toHaveProperty('turn');
    expect(save.storyFacts).toEqual([]);
    expect(save.snapshot.city.cityName).toBe('St. Clair Falls');
    expect(save.snapshot.city.places.map((place) => place.id)).toContain('granite_and_pour');
    expect(save.snapshot.openingMessages).toEqual(['You wake in {{city}} as trams ring below.']);
    expect(save.snapshot).not.toHaveProperty('openingNarration');
    expect(save.snapshot.apartment.rent).toBe(950);
    expect(save.snapshot.cast.maya_chen).toMatchObject({
      summary: 'Keeps the cafÃ© running in {{city}}.',
      metProtagonist: false,
      knowsName: false,
      gaveContactInfo: false,
    });
    expect(save.snapshot.protagonist.calendar).toEqual([]);
    expect(save.snapshot.protagonist).not.toHaveProperty('background');
    expect(save.snapshot.city.places.find((place) => place.home)?.discovered).toBe(true);
    expect(
      save.snapshot.city.places
        .filter((place) => !place.home)
        .every((place) => place.discovered === false),
    ).toBe(true);

    // The stored save is an isolated deep copy of the setup snapshot.
    snapshot.city.cityName = 'Mutated City';
    snapshot.protagonist.name = 'Mutated Name';
    snapshot.openingMessages = ['Mutated narration.'];
    const loaded = await loadGameSave(save.id);
    expect(loaded).toEqual(save);
    expect(loaded!.snapshot.city.cityName).toBe('St. Clair Falls');
    expect(loaded!.snapshot.protagonist.name).toBe('Wren');
    expect(loaded!.snapshot.openingMessages).toEqual(['You wake in {{city}} as trams ring below.']);

    const storedIndex = await platform.kv.get<string[]>(SAVE_INDEX_KEY);
    expect(storedIndex).toEqual([save.id]);
  });

  it('adds generated character homes as run locations when loading older saves', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    const stored = await platform.kv.get<GameSave>(SAVE_RECORD_PREFIX + save.id);
    expect(stored).not.toBeNull();
    const storedMember = stored!.snapshot.cast.maya_chen as unknown as Record<string, unknown>;
    delete storedMember.homeLocationId;
    storedMember.home = {
      name: "Maya's Loft in {{city}}",
      summary: 'A small flat over a print shop.',
      description: 'Warm lamps and shelves of mugs.',
    };
    const storedSnapshot = stored!.snapshot as unknown as Record<string, unknown>;
    storedSnapshot.openingNarration = 'Legacy blob.\n\nSecond beat.';
    delete storedSnapshot.openingMessages;
    stored!.snapshot.city.places = stored!.snapshot.city.places.filter(
      (place) => place.id !== 'home_maya_chen',
    );
    await platform.kv.set(SAVE_RECORD_PREFIX + save.id, stored);

    const loaded = await loadGameSave(save.id);
    expect(loaded?.snapshot.cast.maya_chen?.homeLocationId).toBe('home_maya_chen');
    expect(loaded?.snapshot.cast.maya_chen).not.toHaveProperty('home');
    expect(loaded?.snapshot.openingMessages).toEqual(['Legacy blob.', 'Second beat.']);
    expect(loaded?.snapshot).not.toHaveProperty('openingNarration');
    expect(
      loaded?.snapshot.city.places.find((place) => place.id === 'home_maya_chen'),
    ).toMatchObject({
      id: 'home_maya_chen',
      name: "Maya's Loft in {{city}}",
      summary: 'A small flat over a print shop.',
      description: 'Warm lamps and shelves of mugs.',
      icon: 'home',
      backdrop: 'apartment',
      discovered: false,
    });
  });

  it('creates unique ids even at the same timestamp and lists saves most-recently-updated first', async () => {
    const base = `save_${(5000).toString(36)}`;
    expect(nextSaveId([], 5000)).toBe(base);
    expect(nextSaveId([base], 5000)).toBe(`${base}_2`);

    const first = await createGameSave(makeSnapshot(), 5000);
    const second = await createGameSave(makeSnapshot(), 5000);
    expect(second.id).not.toBe(first.id);
    expect(second.id).toBe(`${first.id}_2`);

    const older = await createGameSave(makeSnapshot(), 1000);
    const updatedOlder: GameSave = { ...older, updatedAt: 9000, title: 'Updated Older' };
    await saveGameSave(updatedOlder);

    const saves = await listGameSaves();
    expect(saves.map((save) => save.id)).toEqual([older.id, first.id, second.id]);
    expect(saves[0]!.title).toBe('Updated Older');
  });

  it('tracks the active save and falls back to the latest save when none is active', async () => {
    const first = await createGameSave(makeSnapshot(), 1000);
    const second = await createGameSave(makeSnapshot(), 2000);

    expect(await loadActiveSaveId()).toBeNull();
    expect((await loadActiveGameSave())?.id).toBe(second.id);

    await setActiveSaveId(first.id);
    expect(await loadActiveSaveId()).toBe(first.id);
    expect((await loadActiveGameSave())?.id).toBe(first.id);

    // A stale active id resolves to null and falls back to the newest save.
    await setActiveSaveId('missing_save');
    expect(await loadActiveSaveId()).toBeNull();
    expect((await loadActiveGameSave())?.id).toBe(second.id);

    await setActiveSaveId(null);
    expect(platform.prefs.getItem(ACTIVE_SAVE_PREF_KEY)).toBeNull();
  });

  it('keeps the 10 most recent auto saves without changing the live save record', async () => {
    const save = await createGameSave(makeSnapshot(), 1000);
    expect(await loadSaveSlots(save.id)).toEqual({ auto: [], manual: [] });

    for (let i = 1; i <= 12; i += 1) {
      await autosaveGameSave(
        save,
        i === 1 ? 'Home hub' : i === 2 ? 'Scene start' : `Auto ${i}`,
        2000 + i,
      );
    }
    const slots = await loadSaveSlots(save.id);
    expect(slots.auto).toHaveLength(AUTO_SAVE_LIMIT);
    expect(slots.manual).toEqual([]);
    expect(slots.auto.map((slot) => slot.savedAt)).toEqual([
      2012, 2011, 2010, 2009, 2008, 2007, 2006, 2005, 2004, 2003,
    ]);
    expect(slots.auto[0]).toMatchObject({
      kind: 'auto',
      label: 'Auto 12',
      save: { id: save.id, updatedAt: 2012 },
    });
    // The first two autos were evicted by the rolling cap.
    expect(slots.auto.some((slot) => slot.savedAt === 2001 || slot.savedAt === 2002)).toBe(false);

    // The live save record (and its updatedAt) is untouched by auto saves.
    expect((await loadGameSave(save.id))!.updatedAt).toBe(1000);
  });

  it('creates manual saves only on manual save, keeps 10, and updates the live record', async () => {
    const save = await createGameSave(makeSnapshot(), 1000);
    for (let i = 1; i <= 12; i += 1) {
      await manualSaveGameSave(save, `Manual ${i}`, 3000 + i);
    }
    const slots = await loadSaveSlots(save.id);
    expect(slots.manual).toHaveLength(MANUAL_SAVE_LIMIT);
    expect(slots.auto).toEqual([]);
    expect(slots.manual.map((slot) => slot.savedAt)).toEqual([
      3012, 3011, 3010, 3009, 3008, 3007, 3006, 3005, 3004, 3003,
    ]);
    expect(slots.manual[0]).toMatchObject({
      kind: 'manual',
      label: 'Manual 12',
      save: { id: save.id, updatedAt: 3012 },
    });
    expect((await loadGameSave(save.id))!.updatedAt).toBe(3012);
  });

  it('loads a slot snapshot as the live save and removes slots with their save', async () => {
    const save = await createGameSave(makeSnapshot(), 1000);
    const changed: GameSave = {
      ...save,
      updatedAt: 4000,
      cash: 2500,
      clock: { day: 2, slot: 'evening' },
    };
    changed.snapshot.protagonist.name = 'Slot Wren';
    const manual = await manualSaveGameSave(changed, 'Before the trip', 4500);
    expect(manual.save.updatedAt).toBe(4500);
    expect((await loadSaveSlots(save.id)).manual).toHaveLength(1);

    // Change the live save further; loading the manual slot restores the snapshot.
    await saveGameSave({ ...changed, updatedAt: 4600, cash: 1 });
    expect((await loadGameSave(save.id))!.cash).toBe(1);
    const restored = await loadGameSaveSlot(save.id, manual.slot.id);
    expect(restored).toMatchObject({
      id: save.id,
      cash: 2500,
      clock: { day: 2, slot: 'evening' },
    });
    expect(restored!.snapshot.protagonist.name).toBe('Slot Wren');
    expect(await loadGameSave(save.id)).toMatchObject({ cash: 2500 });
    expect(await loadGameSaveSlot(save.id, 'missing_slot')).toBeNull();

    // Deleting one slot leaves the rest; deleting the save removes slot storage.
    const auto = await autosaveGameSave(changed, 'Home hub', 5000);
    await deleteSaveSlot(save.id, auto.id);
    expect((await loadSaveSlots(save.id)).auto).toEqual([]);
    expect((await loadSaveSlots(save.id)).manual).toHaveLength(1);

    await deleteGameSave(save.id);
    expect(await loadSaveSlots(save.id)).toEqual({ auto: [], manual: [] });
    expect(await platform.kv.get(SAVE_SLOTS_PREFIX + save.id)).toBeNull();
  });

  it('strips invalid activeScene data when normalizing saves on load', async () => {
    const save = await createGameSave(makeSnapshot(), 1000);
    await saveGameSave({
      ...save,
      activeScene: { messageIndex: 0, scene: { nope: true } },
    } as unknown as GameSave);
    const loaded = await loadGameSave(save.id);
    expect(loaded).not.toBeNull();
    expect(loaded).not.toHaveProperty('activeScene');
  });

  it('ignores corrupt slot storage records', async () => {
    const save = await createGameSave(makeSnapshot(), 1000);
    await platform.kv.set(SAVE_SLOTS_PREFIX + save.id, {
      schemaVersion: 1,
      auto: [{ id: 'bad', kind: 'auto', savedAt: 1, label: 'Bad', save: { schemaVersion: 99 } }],
      manual: 'nope',
    });
    expect(await loadSaveSlots(save.id)).toEqual({ auto: [], manual: [] });
  });

  it('deletes saves and their index/active references', async () => {
    const first = await createGameSave(makeSnapshot(), 1000);
    const second = await createGameSave(makeSnapshot(), 2000);
    await setActiveSaveId(first.id);

    await deleteGameSave(first.id);
    expect(await loadGameSave(first.id)).toBeNull();
    expect(await loadActiveSaveId()).toBeNull();
    expect(platform.prefs.getItem(ACTIVE_SAVE_PREF_KEY)).toBeNull();
    expect((await listGameSaves()).map((save) => save.id)).toEqual([second.id]);

    // Corrupt or wrong-version records are ignored and pruned from the index.
    await platform.kv.set(SAVE_RECORD_PREFIX + 'broken', { schemaVersion: 99 });
    const ids = (await platform.kv.get<string[]>(SAVE_INDEX_KEY)) ?? [];
    await platform.kv.set(SAVE_INDEX_KEY, [...ids, 'broken']);
    expect(await loadGameSave('broken')).toBeNull();
    expect((await listGameSaves()).map((save) => save.id)).toEqual([second.id]);
    expect(await platform.kv.get<string[]>(SAVE_INDEX_KEY)).toEqual([second.id]);
  });

  it('migrates v1 saves: bibles move into the cast, schedules become recurring calendars, protagonist gets an own calendar', async () => {
    const legacy = {
      schemaVersion: 1,
      id: 'save_legacy',
      title: 'Legacy Story',
      createdAt: 1000,
      updatedAt: 2000,
      clock: { day: 1, slot: 'morning' },
      turn: 0,
      cash: 5000,
      snapshot: {
        saveTitle: 'Legacy Story',
        startDate: '2026-12-17',
        tone: 'fresh_start',
        customTone: '',
        pace: 'steady',
        customPace: '',
        openingNarration: 'You wake in {{city}}.',
        city: {
          cityName: 'Lantern City',
          premise: '',
          styleGuide: '',
          openingInstructions: '',
          places: [
            { id: 'apartment', name: 'Apartment', home: true },
            { id: 'corner_cafe', name: 'The Corner CafÃ©' },
          ],
          startingHomePlaceId: 'apartment',
        },
        castIds: ['maya_chen'],
        cast: {
          maya_chen: {
            affinity: 5,
            attraction: 2,
            relationships: {},
            protagonistRelationship: { status: 'Unknown', summary: '' },
            homeLocationId: null,
          },
        },
        bibles: {
          maya_chen: {
            name: 'Maya Chen',
            age: 28,
            birthday: '14 March',
            pronouns: 'she/her',
            accentColor: '#e0a066',
            appearance: 'Tall.',
            bio: 'Works at the cafÃ©.',
            background: {},
            personality: {},
            demeanorByCompany: {},
            romance: {},
            statPreference: 'charm',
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
        },
        calendar: [
          {
            id: 'schedule_maya_chen_se_monday_morning_5',
            day: 5,
            slot: 'morning',
            characterId: 'maya_chen',
            characterName: 'Maya Chen',
            title: 'Morning shift',
            detail: 'Opens up.',
            source: 'schedule',
          },
        ],
        protagonist: {
          name: 'Wren',
          pronouns: 'she/her',
          bio: '',
          appearance: '',
          background: '',
          accentColor: '#e0a066',
          stats: { fitness: 10, appearance: 10, smarts: 10, charm: 10 },
          skills: [],
        },
        startingBalance: 5000,
        rent: 800,
        apartment: { name: 'Apartment', rent: 800, summary: 'A flat.', description: 'Boxes.' },
      },
    };
    await platform.kv.set(SAVE_RECORD_PREFIX + legacy.id, legacy);
    await platform.kv.set(SAVE_INDEX_KEY, [legacy.id]);

    const loaded = await loadGameSave(legacy.id);
    expect(loaded).not.toBeNull();
    expect(loaded).toMatchObject({
      schemaVersion: 7,
      id: 'save_legacy',
      title: 'Legacy Story',
      createdAt: 1000,
      updatedAt: 2000,
      clock: { day: 1, slot: 'morning' },
      cash: 5000,
    });
    expect(loaded).not.toHaveProperty('turn');
    expect(loaded!.snapshot).not.toHaveProperty('bibles');
    expect(loaded!.snapshot).not.toHaveProperty('calendar');
    expect(loaded!.snapshot.cast.maya_chen).toMatchObject({
      name: 'Maya Chen',
      age: 28,
      birthday: '14 March',
      statPreference: 'charm',
      affinity: 5,
      attraction: 2,
      homeLocationId: null,
      summary: '',
      metProtagonist: false,
      knowsName: false,
      gaveContactInfo: false,
      protagonistRelationship: {
        status: 'Unknown',
        summary: 'Maya Chen has not met Wren yet.',
        details: 'Maya Chen has not met Wren yet.',
      },
    });
    expect(loaded!.snapshot.cast.maya_chen!.calendar).toEqual([]);
    expect(loaded!.snapshot.cast.maya_chen!.schedule.monday.morning).toEqual({
      location: 'floating',
      activity: 'Morning shift',
    });
    expect(loaded!.snapshot.protagonist).toMatchObject({ name: 'Wren', calendar: [] });
    expect(loaded!.snapshot.protagonist).not.toHaveProperty('background');
    const legacyPlaces = loaded!.snapshot.city.places as unknown as {
      id: string;
      home?: boolean;
      discovered?: boolean;
    }[];
    expect(legacyPlaces.find((place) => place.home)?.discovered).toBe(true);
    expect(legacyPlaces.find((place) => place.id === 'corner_cafe')?.discovered).toBe(false);

    // Migration is written back to the save database so later loads read v6.
    const stored = await platform.kv.get<{ schemaVersion: number }>(
      SAVE_RECORD_PREFIX + 'save_legacy',
    );
    expect(stored?.schemaVersion).toBe(7);
    expect((await listGameSaves()).map((save) => save.id)).toContain(legacy.id);
  });

  it('migrates v2 saves: adds cast met/contact flags, location discovery and empty cast summaries', async () => {
    const original = await createGameSave(makeSnapshot(), 5000);
    interface DowngradedSave {
      schemaVersion: number;
      snapshot: {
        cast: Record<string, Record<string, unknown>>;
        city: { places: Record<string, unknown>[] };
      };
    }
    const raw = await platform.kv.get<DowngradedSave>(SAVE_RECORD_PREFIX + original.id);
    expect(raw).not.toBeNull();
    raw!.schemaVersion = 2;
    for (const member of Object.values(raw!.snapshot.cast)) {
      delete member.metProtagonist;
      delete member.knowsName;
      delete member.gaveContactInfo;
      delete member.summary;
      const relationships = member.relationships as
        Record<string, Record<string, unknown>> | undefined;
      for (const relationship of Object.values(relationships ?? {})) delete relationship.details;
      const protagonistRelationship = member.protagonistRelationship as
        Record<string, unknown> | undefined;
      if (protagonistRelationship) delete protagonistRelationship.details;
    }
    for (const place of raw!.snapshot.city.places) delete place.discovered;
    await platform.kv.set(SAVE_RECORD_PREFIX + original.id, raw);

    const loaded = await loadGameSave(original.id);
    expect(loaded?.schemaVersion).toBe(7);
    expect(loaded?.snapshot.cast.maya_chen).toMatchObject({
      summary: '',
      metProtagonist: false,
      knowsName: false,
      gaveContactInfo: false,
      protagonistRelationship: {
        status: 'Unknown',
        summary: 'maya_chen has not met Wren yet.',
        details: 'maya_chen has not met Wren yet.',
      },
    });
    expect(loaded?.snapshot.city.places.find((place) => place.home)?.discovered).toBe(true);
    expect(
      loaded?.snapshot.city.places
        .filter((place) => !place.home)
        .every((place) => place.discovered === false),
    ).toBe(true);
    const stored = await platform.kv.get<{ schemaVersion: number }>(
      SAVE_RECORD_PREFIX + original.id,
    );
    expect(stored?.schemaVersion).toBe(7);
  });

  it('migrates v3 saves: keeps flags/calendars and adds an empty cast summary', async () => {
    const original = await createGameSave(makeSnapshot(), 5000);
    interface DowngradedSave {
      schemaVersion: number;
      snapshot: { cast: Record<string, Record<string, unknown>> };
    }
    const raw = await platform.kv.get<DowngradedSave>(SAVE_RECORD_PREFIX + original.id);
    expect(raw).not.toBeNull();
    raw!.schemaVersion = 3;
    for (const member of Object.values(raw!.snapshot.cast)) {
      delete member.summary;
      const protagonistRelationship = member.protagonistRelationship as
        Record<string, unknown> | undefined;
      if (protagonistRelationship) delete protagonistRelationship.details;
    }
    await platform.kv.set(SAVE_RECORD_PREFIX + original.id, raw);

    const loaded = await loadGameSave(original.id);
    expect(loaded?.schemaVersion).toBe(7);
    expect(loaded?.snapshot.cast.maya_chen).toMatchObject({
      summary: '',
      metProtagonist: false,
      knowsName: false,
      gaveContactInfo: false,
      protagonistRelationship: {
        status: 'Unknown',
        summary: 'maya_chen has not met Wren yet.',
        details: 'maya_chen has not met Wren yet.',
      },
    });
    expect(loaded?.snapshot.cast.maya_chen!.calendar).toEqual([]);
    const stored = await platform.kv.get<{ schemaVersion: number }>(
      SAVE_RECORD_PREFIX + original.id,
    );
    expect(stored?.schemaVersion).toBe(7);
  });

  it('migrates v4 saves: adds relationship details and defaults Unknown summaries/details', async () => {
    const original = await createGameSave(makeSnapshot(), 5000);
    interface DowngradedSave {
      schemaVersion: number;
      snapshot: { cast: Record<string, Record<string, unknown>> };
    }
    const raw = await platform.kv.get<DowngradedSave>(SAVE_RECORD_PREFIX + original.id);
    expect(raw).not.toBeNull();
    raw!.schemaVersion = 4;
    const maya = raw!.snapshot.cast.maya_chen!;
    maya.relationships = {
      ghost: { status: 'Unknown', summary: '' },
      theo_park: { status: 'Friend', summary: 'Old friends.' },
    };
    maya.protagonistRelationship = { status: 'Friend', summary: 'Knows Wren from the tram.' };
    await platform.kv.set(SAVE_RECORD_PREFIX + original.id, raw);

    const loaded = await loadGameSave(original.id);
    expect(loaded?.schemaVersion).toBe(7);
    expect(loaded?.snapshot.cast.maya_chen!.relationships).toEqual({
      ghost: {
        status: 'Unknown',
        summary: 'maya_chen has not met ghost yet.',
        details: 'maya_chen has not met ghost yet.',
      },
      theo_park: { status: 'Friend', summary: 'Old friends.', details: '' },
    });
    expect(loaded?.snapshot.cast.maya_chen!.protagonistRelationship).toEqual({
      status: 'Friend',
      summary: 'Knows Wren from the tram.',
      details: '',
    });
    const stored = await platform.kv.get<{ schemaVersion: number }>(
      SAVE_RECORD_PREFIX + original.id,
    );
    expect(stored?.schemaVersion).toBe(7);
  });

  it('migrates v5 saves: removes the protagonist background field', async () => {
    const original = await createGameSave(makeSnapshot(), 5000);
    interface DowngradedSave {
      schemaVersion: number;
      snapshot: { protagonist: Record<string, unknown> };
    }
    const raw = await platform.kv.get<DowngradedSave>(SAVE_RECORD_PREFIX + original.id);
    expect(raw).not.toBeNull();
    raw!.schemaVersion = 5;
    raw!.snapshot.protagonist.background = 'Used to fix clocks.';
    await platform.kv.set(SAVE_RECORD_PREFIX + original.id, raw);

    const loaded = await loadGameSave(original.id);
    expect(loaded?.schemaVersion).toBe(7);
    expect(loaded?.snapshot.protagonist).toMatchObject({
      name: 'Wren',
      accentColor: '#e0a066',
    });
    expect(loaded?.snapshot.protagonist).not.toHaveProperty('background');
    const stored = await platform.kv.get<{
      schemaVersion: number;
      snapshot: { protagonist: Record<string, unknown> };
    }>(SAVE_RECORD_PREFIX + original.id);
    expect(stored?.schemaVersion).toBe(7);
    expect(stored?.snapshot.protagonist).not.toHaveProperty('background');
  });

  it('migrates v6 saves to v7: converts recurring calendar entries into schedule slots and keeps once-off events', async () => {
    const original = await createGameSave(makeSnapshot(), 5000);
    interface DowngradedSave {
      schemaVersion: number;
      snapshot: {
        cast: Record<string, Record<string, unknown>>;
        protagonist: Record<string, unknown>;
      };
    }
    const raw = await platform.kv.get<DowngradedSave>(SAVE_RECORD_PREFIX + original.id);
    expect(raw).not.toBeNull();
    raw!.schemaVersion = 6;
    delete raw!.snapshot.cast.maya_chen!.schedule;
    raw!.snapshot.cast.maya_chen!.calendar = [
      {
        id: 'legacy_rec',
        kind: 'recurring',
        weekday: 'tuesday',
        time: 'morning',
        title: 'Coffee shift',
        detail: '',
        attendees: [],
        locationId: 'granite_and_pour',
        newLocation: false,
      },
      {
        id: 'keep_once',
        kind: 'once',
        date: '2026-12-19',
        time: 'evening',
        title: 'Dinner',
        detail: 'Catch up',
        summary: '',
        attendees: [],
        locationId: 'granite_and_pour',
        newLocation: false,
      },
    ];
    await platform.kv.set(SAVE_RECORD_PREFIX + original.id, raw);

    const loaded = await loadGameSave(original.id);
    expect(loaded?.schemaVersion).toBe(7);
    expect(loaded?.snapshot.cast.maya_chen!.schedule.tuesday.morning).toEqual({
      location: 'granite_and_pour',
      activity: 'Coffee shift',
    });
    expect(loaded?.snapshot.cast.maya_chen!.schedule.monday.evening.location).toBe('floating');
    expect(loaded?.snapshot.cast.maya_chen!.calendar).toHaveLength(1);
    expect(loaded?.snapshot.cast.maya_chen!.calendar[0]).toMatchObject({
      id: 'keep_once',
      kind: 'once',
      date: '2026-12-19',
      title: 'Dinner',
    });
  });

  it('drops the obsolete turn counter from older v6 saves on load and resave', async () => {
    const original = await createGameSave(makeSnapshot(), 5000);
    const raw = await platform.kv.get<Record<string, unknown>>(SAVE_RECORD_PREFIX + original.id);
    expect(raw).not.toBeNull();
    raw!.turn = 7;
    await platform.kv.set(SAVE_RECORD_PREFIX + original.id, raw);

    const loaded = await loadGameSave(original.id);
    expect(loaded).not.toBeNull();
    expect(loaded).not.toHaveProperty('turn');
    await saveGameSave(loaded!);
    const stored = await platform.kv.get<Record<string, unknown>>(SAVE_RECORD_PREFIX + original.id);
    expect(stored).not.toHaveProperty('turn');
  });

  it('maps a save to a Main Menu card view-model with a resolved opening excerpt', async () => {
    const save = await createGameSave(makeSnapshot(), 5000);
    const card = saveCardFromSave(save);
    expect(card).toMatchObject({
      id: save.id,
      title: 'A Lamp in the Window',
      protagonist: 'Wren',
      place: 'The Blue Loft',
      cash: 5000,
      cast: [],
      updatedAt: 5000,
    });
    expect(card).not.toHaveProperty('turn');
    expect(card.excerpt).toBe('You wake in St. Clair Falls as trams ring below.');
    expect(card.excerpt).not.toContain('{{city}}');
    expect(card.excerpt.length).toBeLessThanOrEqual(200);
  });
});
