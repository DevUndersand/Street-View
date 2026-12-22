import { describe, expect, it } from 'vitest';
import { BUILT_IN_PROFILES, LANTERN_COLORS, type UiColors } from './theme';
import {
  UiProfileError,
  colorsEqual,
  createDefaultUiSettings,
  createProfile,
  deleteProfile,
  getActiveProfile,
  isBuiltInProfile,
  normalizeUiSettings,
  renameProfile,
  resetToLantern,
  saveProfileColors,
  setActiveProfile,
  setShowSceneStageBorder,
  setUseLocationAccent,
  validateProfileName,
} from './uiSettings';

const HARBOR: UiColors = { primary: '#06202b', accent: '#38bdf8', text: '#e6f4fb' };
const BUILT_IN_NAMES = ['Lantern', 'Daylight', 'Ocean', 'Dusk'];

function withHarbor() {
  const base = createDefaultUiSettings();
  const next = createProfile(base, 'Harbor', HARBOR, 100);
  const harbor = next.profiles[4]!;
  return { settings: next, harborId: harbor.id };
}

describe('uiSettings profile operations', () => {
  it('ships four built-in profiles and defaults to Lantern', () => {
    const settings = createDefaultUiSettings();
    expect(settings.schemaVersion).toBe(1);
    expect(settings.activeProfileId).toBe('lantern');
    expect(settings.useLocationAccent).toBe(false);
    expect(settings.showSceneStageBorder).toBe(false);
    expect(settings.profiles.map((p) => p.name)).toEqual(BUILT_IN_NAMES);
    expect(settings.profiles.map((p) => p.id)).toEqual(['lantern', 'daylight', 'ocean', 'dusk']);
    expect(settings.profiles.every((p) => p.builtIn === true && isBuiltInProfile(p))).toBe(true);
    expect(BUILT_IN_PROFILES).toHaveLength(4);
    expect(settings.profiles[0]!.colors).toEqual(LANTERN_COLORS);
    expect(settings.profiles[1]!.colors).toEqual({
      primary: '#f4efe6',
      accent: '#b4531f',
      text: '#1c1712',
    });
    expect(settings.profiles[2]!.colors).toEqual(HARBOR);
    expect(settings.profiles[3]!.colors).toEqual({
      primary: '#130f1f',
      accent: '#c4a1ff',
      text: '#efe9fb',
    });
    expect(getActiveProfile(settings).id).toBe('lantern');
  });

  it('normalizes stored data: bad shapes fall back to Lantern, built-ins stay canonical, bad customs are dropped', () => {
    expect(normalizeUiSettings(null).profiles).toHaveLength(4);
    expect(normalizeUiSettings('garbage').activeProfileId).toBe('lantern');
    expect(normalizeUiSettings({ profiles: 'nope' }).profiles).toHaveLength(4);

    const normalized = normalizeUiSettings({
      schemaVersion: 1,
      activeProfileId: 'missing',
      profiles: [
        // Forged built-in entries are ignored in favour of the canonical built-ins.
        {
          id: 'lantern',
          name: 'Hacked',
          colors: { primary: '#ffffff', accent: '#000000', text: '#000000' },
        },
        {
          id: 'daylight',
          name: 'My Daylight',
          colors: { primary: '#000000', accent: '#000000', text: '#000000' },
        },
        {
          id: 'p1',
          name: 'Harbor',
          colors: { primary: '#06202B', accent: '#38BDF8', text: '#E6F4FB' },
          updatedAt: 5,
        },
        { id: 'p1', name: 'Duplicate id', colors: HARBOR },
        { id: 'p2', name: 'harbor', colors: HARBOR },
        { id: 'p3', name: 'Ocean', colors: HARBOR },
        { id: 'p4', name: 'Bad colors', colors: { primary: 'nope', accent: '#fff', text: '#000' } },
        { id: 'p5', name: '', colors: HARBOR },
        { id: 'p6', name: 'x'.repeat(25), colors: HARBOR },
        null,
      ],
    });
    expect(normalized.profiles.map((p) => p.name)).toEqual([...BUILT_IN_NAMES, 'Harbor']);
    expect(normalized.profiles.slice(0, 4).map((p) => p.colors)).toEqual(
      BUILT_IN_PROFILES.map((p) => p.colors),
    );
    expect(normalized.profiles[4]!.colors).toEqual({
      primary: '#06202b',
      accent: '#38bdf8',
      text: '#e6f4fb',
    });
    expect(normalized.profiles[4]!.updatedAt).toBe(5);
    expect(normalized.activeProfileId).toBe('lantern');
  });

  it('keeps valid active built-in and custom profiles when normalizing', () => {
    const builtIn = normalizeUiSettings({
      schemaVersion: 1,
      activeProfileId: 'dusk',
      profiles: [],
    });
    expect(builtIn.activeProfileId).toBe('dusk');
    expect(getActiveProfile(builtIn).name).toBe('Dusk');

    const custom = normalizeUiSettings({
      schemaVersion: 1,
      activeProfileId: 'p1',
      profiles: [{ id: 'p1', name: 'Harbor', colors: HARBOR, updatedAt: 42 }],
    });
    expect(custom.activeProfileId).toBe('p1');
    expect(getActiveProfile(custom).name).toBe('Harbor');
    expect(custom.profiles).toHaveLength(5);
  });

  it('creates a custom profile from previewed colors and activates it', () => {
    const next = createProfile(createDefaultUiSettings(), '  Harbor  ', HARBOR, 123);
    expect(next.profiles).toHaveLength(5);
    const created = next.profiles[4]!;
    expect(created.id).not.toBe('lantern');
    expect(created.name).toBe('Harbor');
    expect(created.updatedAt).toBe(123);
    expect(created.builtIn).toBeUndefined();
    expect(next.activeProfileId).toBe(created.id);
    expect(getActiveProfile(next).colors).toEqual(HARBOR);
    // Original settings are not mutated.
    expect(createDefaultUiSettings().profiles).toHaveLength(4);
  });

  it('validates names: trimmed, 1–24 chars, case-insensitively unique (built-ins included)', () => {
    const base = createDefaultUiSettings();
    expect(validateProfileName(base, '  Harbor  ')).toBe('Harbor');
    expect(validateProfileName(base, 'a'.repeat(24))).toBe('a'.repeat(24));
    expect(() => validateProfileName(base, '   ')).toThrow(UiProfileError);
    expect(() => validateProfileName(base, 'a'.repeat(25))).toThrow(/at most 24 characters/);
    for (const name of ['lantern', 'Daylight', 'OCEAN', 'dusk']) {
      expect(() => validateProfileName(base, name)).toThrow(/already exists/);
    }

    const { settings, harborId } = withHarbor();
    expect(() => validateProfileName(settings, 'HARBOR')).toThrow(/already exists/);
    // Renaming a profile to its own name is allowed.
    expect(validateProfileName(settings, 'harbor', harborId)).toBe('harbor');
    expect(() => createProfile(settings, 'Ocean', HARBOR)).toThrow(UiProfileError);
  });

  it('keeps every built-in profile read-only', () => {
    const base = createDefaultUiSettings();
    for (const profile of base.profiles) {
      expect(() => saveProfileColors(base, profile.id, HARBOR)).toThrow(
        new RegExp(`${profile.name} is built-in and read-only`),
      );
      expect(() => renameProfile(base, profile.id, 'Renamed')).toThrow(
        new RegExp(`${profile.name} is built-in and cannot be renamed`),
      );
      expect(() => deleteProfile(base, profile.id)).toThrow(
        new RegExp(`${profile.name} is built-in and cannot be deleted`),
      );
    }
  });

  it('saves colors only onto a custom profile', () => {
    const { settings, harborId } = withHarbor();
    const updated: UiColors = { primary: '#000000', accent: '#ff00aa', text: '#ffffff' };
    const next = saveProfileColors(settings, harborId, updated, 200);
    expect(next.profiles.find((p) => p.id === harborId)).toMatchObject({
      colors: updated,
      updatedAt: 200,
    });
    expect(next.profiles.slice(0, 4).map((p) => p.colors)).toEqual(
      BUILT_IN_PROFILES.map((p) => p.colors),
    );
    expect(next.activeProfileId).toBe(harborId);
    expect(() =>
      saveProfileColors(settings, harborId, { primary: 'nope', accent: '#fff', text: '#000' }),
    ).toThrow(UiProfileError);
    expect(() => saveProfileColors(settings, 'missing', HARBOR)).toThrow(/no longer exists/);
  });

  it('renames a custom profile', () => {
    const { settings, harborId } = withHarbor();
    const next = renameProfile(settings, harborId, '  Lagoon  ');
    expect(next.profiles.find((p) => p.id === harborId)!.name).toBe('Lagoon');
    expect(() => renameProfile(settings, harborId, 'Lantern')).toThrow(/already exists/);
    expect(() => renameProfile(settings, harborId, 'Dusk')).toThrow(/already exists/);
    expect(() => renameProfile(settings, harborId, '')).toThrow(UiProfileError);
  });

  it('deletes a custom profile and falls back to Lantern when the active one is deleted', () => {
    const { settings, harborId } = withHarbor();
    const afterActive = deleteProfile(settings, harborId);
    expect(afterActive.profiles.map((p) => p.id)).toEqual(['lantern', 'daylight', 'ocean', 'dusk']);
    expect(afterActive.activeProfileId).toBe('lantern');

    const second = createProfile(settings, 'Lagoon', {
      primary: '#1a1a1a',
      accent: '#f0a',
      text: '#fff',
    });
    expect(second.profiles).toHaveLength(6);
    // Deleting an inactive custom profile keeps the active profile.
    const afterInactive = deleteProfile(second, harborId);
    expect(afterInactive.activeProfileId).toBe(second.activeProfileId);
    expect(afterInactive.profiles).toHaveLength(5);
  });

  it('switches between built-in and custom profiles and resets to Lantern while keeping customs', () => {
    const { settings, harborId } = withHarbor();
    const toDaylight = setActiveProfile(settings, 'daylight');
    expect(toDaylight.activeProfileId).toBe('daylight');
    expect(getActiveProfile(toDaylight).colors).toEqual(BUILT_IN_PROFILES[1]!.colors);
    expect(toDaylight.profiles).toHaveLength(5);

    const toHarbor = setActiveProfile(toDaylight, harborId);
    expect(toHarbor.activeProfileId).toBe(harborId);
    expect(() => setActiveProfile(settings, 'nope')).toThrow(/no longer exists/);

    const reset = resetToLantern(settings);
    expect(reset.activeProfileId).toBe('lantern');
    expect(reset.profiles).toHaveLength(5);
  });

  it('carries the Use Location Accent toggle through normalization and every profile operation', () => {
    const base = createDefaultUiSettings();
    expect(normalizeUiSettings({ useLocationAccent: true }).useLocationAccent).toBe(true);
    expect(normalizeUiSettings({ useLocationAccent: 'yes' }).useLocationAccent).toBe(false);
    expect(normalizeUiSettings(null).useLocationAccent).toBe(false);

    const on = setUseLocationAccent(base, true);
    expect(on.useLocationAccent).toBe(true);
    expect(on.profiles).toEqual(base.profiles);
    expect(on.profiles).not.toBe(base.profiles);
    expect(base.useLocationAccent).toBe(false);
    expect(setUseLocationAccent(on, false).useLocationAccent).toBe(false);

    const { settings, harborId } = withHarbor();
    const onSettings = setUseLocationAccent(settings, true);
    expect(setActiveProfile(onSettings, 'daylight').useLocationAccent).toBe(true);
    expect(saveProfileColors(onSettings, harborId, HARBOR).useLocationAccent).toBe(true);
    expect(renameProfile(onSettings, harborId, 'Lagoon').useLocationAccent).toBe(true);
    expect(createProfile(onSettings, 'Sea', HARBOR).useLocationAccent).toBe(true);
    expect(deleteProfile(onSettings, harborId).useLocationAccent).toBe(true);
    expect(resetToLantern(onSettings).useLocationAccent).toBe(true);
  });

  it('carries the scene stage border toggle through normalization and every profile operation', () => {
    const base = createDefaultUiSettings();
    expect(normalizeUiSettings({ showSceneStageBorder: true }).showSceneStageBorder).toBe(true);
    expect(normalizeUiSettings({ showSceneStageBorder: 'yes' }).showSceneStageBorder).toBe(false);
    expect(normalizeUiSettings(null).showSceneStageBorder).toBe(false);

    const on = setShowSceneStageBorder(base, true);
    expect(on.showSceneStageBorder).toBe(true);
    expect(on.useLocationAccent).toBe(false);
    expect(on.profiles).toEqual(base.profiles);
    expect(base.showSceneStageBorder).toBe(false);
    expect(setShowSceneStageBorder(on, false).showSceneStageBorder).toBe(false);
    expect(setUseLocationAccent(on, true).showSceneStageBorder).toBe(true);

    const { settings, harborId } = withHarbor();
    const onSettings = setShowSceneStageBorder(settings, true);
    expect(setActiveProfile(onSettings, 'daylight').showSceneStageBorder).toBe(true);
    expect(saveProfileColors(onSettings, harborId, HARBOR).showSceneStageBorder).toBe(true);
    expect(renameProfile(onSettings, harborId, 'Lagoon').showSceneStageBorder).toBe(true);
    expect(createProfile(onSettings, 'Sea', HARBOR).showSceneStageBorder).toBe(true);
    expect(deleteProfile(onSettings, harborId).showSceneStageBorder).toBe(true);
    expect(resetToLantern(onSettings).showSceneStageBorder).toBe(true);
  });

  it('compares color sets', () => {
    expect(colorsEqual(HARBOR, { ...HARBOR })).toBe(true);
    expect(colorsEqual(HARBOR, { ...HARBOR, accent: '#ffffff' })).toBe(false);
  });
});
