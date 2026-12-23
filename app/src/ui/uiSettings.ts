/**
 * Pure UI color-profile operations (TDD §13). Every operation takes the current
 * UiSettings and returns a new one (or throws UiProfileError with a player-facing
 * message). No React, no storage, no DOM — unit-tested directly.
 *
 * Built-in profiles (Kinetic, Lantern, Daylight, Ocean, Dusk) are always
 * present, in that order, with canonical colors, and are read-only: they cannot
 * be overwritten, renamed or deleted. Custom profiles live alongside them.
 */
import {
  BUILT_IN_PROFILE_IDS,
  BUILT_IN_PROFILES,
  KINETIC_PROFILE,
  defaultActionAccent,
  defaultSecondaryAccent,
  normalizeHex,
  type UiColors,
  type UiProfile,
  type UiSettings,
} from './theme';
import appSettings from '../../config/settings.json';

export const PROFILE_NAME_MAX = 24;

/** Player-facing validation / rule error for profile operations. */
export class UiProfileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UiProfileError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneProfile(profile: UiProfile): UiProfile {
  return { ...profile, colors: { ...profile.colors } };
}

function builtInProfiles(): UiProfile[] {
  return BUILT_IN_PROFILES.map(cloneProfile);
}

export function createDefaultUiSettings(): UiSettings {
  return {
    schemaVersion: 1,
    activeProfileId: KINETIC_PROFILE.id,
    profiles: builtInProfiles(),
    useLocationAccent: appSettings.ui.useLocationAccent,
    showSceneStageBorder: appSettings.ui.showSceneStageBorder,
  };
}

export function isBuiltInProfile(profile: Pick<UiProfile, 'id' | 'builtIn'>): boolean {
  return profile.builtIn === true || BUILT_IN_PROFILE_IDS.has(profile.id);
}

export function getActiveProfile(settings: UiSettings): UiProfile {
  return (
    settings.profiles.find((p) => p.id === settings.activeProfileId) ??
    settings.profiles.find((p) => p.id === KINETIC_PROFILE.id) ??
    cloneProfile(KINETIC_PROFILE)
  );
}

/**
 * Robust parse of stored `lantern.ui.v1` data: missing or invalid data falls
 * back to Kinetic; the built-in profiles are always present and canonical;
 * legacy 3-color custom profiles receive derived secondary/action accents;
 * malformed, duplicate, duplicate-named or built-in-id entries are dropped; an
 * unknown active id selects Kinetic.
 */
export function normalizeUiSettings(raw: unknown): UiSettings {
  const result = createDefaultUiSettings();
  if (!isRecord(raw)) return result;

  const seenIds = new Set<string>(BUILT_IN_PROFILE_IDS);
  const seenNames = new Set<string>(BUILT_IN_PROFILES.map((p) => p.name.toLowerCase()));
  const list = Array.isArray(raw.profiles) ? raw.profiles : [];

  for (const item of list) {
    if (!isRecord(item) || !isRecord(item.colors)) continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    const primary =
      typeof item.colors.primary === 'string' ? normalizeHex(item.colors.primary) : null;
    const accent = typeof item.colors.accent === 'string' ? normalizeHex(item.colors.accent) : null;
    const text = typeof item.colors.text === 'string' ? normalizeHex(item.colors.text) : null;
    if (!id || BUILT_IN_PROFILE_IDS.has(id) || !primary || !accent || !text) continue;
    if (name.length < 1 || name.length > PROFILE_NAME_MAX) continue;

    // Optional roles for legacy 3-color stored profiles; reject only if explicitly malformed.
    const rawSecondary = item.colors.secondaryAccent;
    const rawAction = item.colors.actionAccent;
    const secondaryAccent =
      rawSecondary === undefined
        ? defaultSecondaryAccent(primary)
        : typeof rawSecondary === 'string'
          ? normalizeHex(rawSecondary)
          : null;
    const actionAccent =
      rawAction === undefined
        ? defaultActionAccent(primary)
        : typeof rawAction === 'string'
          ? normalizeHex(rawAction)
          : null;
    if (!secondaryAccent || !actionAccent) continue;

    const nameKey = name.toLowerCase();
    if (seenIds.has(id) || seenNames.has(nameKey)) continue;
    seenIds.add(id);
    seenNames.add(nameKey);

    result.profiles.push({
      id,
      name,
      colors: { primary, accent, secondaryAccent, actionAccent, text },
      updatedAt:
        typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt) ? item.updatedAt : 0,
    });
  }

  const activeId = typeof raw.activeProfileId === 'string' ? raw.activeProfileId : '';
  if (result.profiles.some((p) => p.id === activeId)) result.activeProfileId = activeId;
  result.useLocationAccent =
    typeof raw.useLocationAccent === 'boolean'
      ? raw.useLocationAccent
      : appSettings.ui.useLocationAccent;
  result.showSceneStageBorder =
    typeof raw.showSceneStageBorder === 'boolean'
      ? raw.showSceneStageBorder
      : appSettings.ui.showSceneStageBorder;
  return result;
}

/** Validate and normalise a profile name (trimmed, 1–24 chars, case-insensitively unique). */
export function validateProfileName(
  settings: UiSettings,
  rawName: string,
  exceptId?: string,
): string {
  const name = rawName.trim();
  if (name.length < 1) throw new UiProfileError('Enter a profile name.');
  if (name.length > PROFILE_NAME_MAX) {
    throw new UiProfileError(`Profile names can be at most ${PROFILE_NAME_MAX} characters.`);
  }
  const key = name.toLowerCase();
  const taken = settings.profiles.some((p) => p.id !== exceptId && p.name.toLowerCase() === key);
  if (taken) throw new UiProfileError(`A profile named “${name}” already exists.`);
  return name;
}

export function normalizeColors(colors: UiColors): UiColors {
  const primary = normalizeHex(colors.primary);
  const accent = normalizeHex(colors.accent);
  const secondaryAccent = normalizeHex(colors.secondaryAccent);
  const actionAccent = normalizeHex(colors.actionAccent);
  const text = normalizeHex(colors.text);
  if (!primary || !accent || !secondaryAccent || !actionAccent || !text) {
    throw new UiProfileError('Colors must be valid hex values.');
  }
  return { primary, accent, secondaryAccent, actionAccent, text };
}

function generateProfileId(existing: UiProfile[]): string {
  const cryptoObj = globalThis.crypto as Crypto | undefined;
  const seed =
    cryptoObj && typeof cryptoObj.randomUUID === 'function'
      ? cryptoObj.randomUUID().replace(/-/g, '').slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  const base = `p_${seed}`;
  let id = base;
  let counter = 1;
  while (existing.some((p) => p.id === id)) id = `${base}_${counter++}`;
  return id;
}

/** Save the previewed colors as a new custom profile and make it active. */
export function createProfile(
  settings: UiSettings,
  rawName: string,
  colors: UiColors,
  now: number = Date.now(),
): UiSettings {
  const name = validateProfileName(settings, rawName);
  const profile: UiProfile = {
    id: generateProfileId(settings.profiles),
    name,
    colors: normalizeColors(colors),
    updatedAt: now,
  };
  return {
    schemaVersion: 1,
    activeProfileId: profile.id,
    profiles: [...settings.profiles.map(cloneProfile), profile],
    useLocationAccent: settings.useLocationAccent,
    showSceneStageBorder: settings.showSceneStageBorder,
  };
}

/** Save new colors onto a custom profile (built-in profiles are read-only). */
export function saveProfileColors(
  settings: UiSettings,
  profileId: string,
  colors: UiColors,
  now: number = Date.now(),
): UiSettings {
  const target = settings.profiles.find((p) => p.id === profileId);
  if (!target) throw new UiProfileError('That profile no longer exists.');
  if (isBuiltInProfile(target)) {
    throw new UiProfileError(
      `${target.name} is built-in and read-only. Use “Save as new profile…” instead.`,
    );
  }
  const next = normalizeColors(colors);
  return {
    schemaVersion: 1,
    activeProfileId: settings.activeProfileId,
    profiles: settings.profiles.map((p) =>
      p.id === profileId ? { ...p, colors: next, updatedAt: now } : cloneProfile(p),
    ),
    useLocationAccent: settings.useLocationAccent,
    showSceneStageBorder: settings.showSceneStageBorder,
  };
}

export function renameProfile(
  settings: UiSettings,
  profileId: string,
  rawName: string,
): UiSettings {
  const target = settings.profiles.find((p) => p.id === profileId);
  if (!target) throw new UiProfileError('That profile no longer exists.');
  if (isBuiltInProfile(target)) {
    throw new UiProfileError(`${target.name} is built-in and cannot be renamed.`);
  }
  const name = validateProfileName(settings, rawName, profileId);
  return {
    schemaVersion: 1,
    activeProfileId: settings.activeProfileId,
    profiles: settings.profiles.map((p) => (p.id === profileId ? { ...p, name } : cloneProfile(p))),
    useLocationAccent: settings.useLocationAccent,
    showSceneStageBorder: settings.showSceneStageBorder,
  };
}

/** Delete a custom profile; deleting the active one switches back to the default profile. */
export function deleteProfile(settings: UiSettings, profileId: string): UiSettings {
  const target = settings.profiles.find((p) => p.id === profileId);
  if (!target) throw new UiProfileError('That profile no longer exists.');
  if (isBuiltInProfile(target)) {
    throw new UiProfileError(`${target.name} is built-in and cannot be deleted.`);
  }
  const profiles = settings.profiles.filter((p) => p.id !== profileId).map(cloneProfile);
  const activeProfileId =
    settings.activeProfileId === profileId ? KINETIC_PROFILE.id : settings.activeProfileId;
  return {
    schemaVersion: 1,
    activeProfileId,
    profiles,
    useLocationAccent: settings.useLocationAccent,
    showSceneStageBorder: settings.showSceneStageBorder,
  };
}

export function setActiveProfile(settings: UiSettings, profileId: string): UiSettings {
  if (!settings.profiles.some((p) => p.id === profileId)) {
    throw new UiProfileError('That profile no longer exists.');
  }
  return {
    schemaVersion: 1,
    activeProfileId: profileId,
    profiles: settings.profiles.map(cloneProfile),
    useLocationAccent: settings.useLocationAccent,
    showSceneStageBorder: settings.showSceneStageBorder,
  };
}

/** Turn the "Use Location Accent for UI" override on or off. */
export function setUseLocationAccent(settings: UiSettings, enabled: boolean): UiSettings {
  return {
    schemaVersion: 1,
    activeProfileId: settings.activeProfileId,
    profiles: settings.profiles.map(cloneProfile),
    useLocationAccent: Boolean(enabled),
    showSceneStageBorder: settings.showSceneStageBorder,
  };
}

/** Turn the scene stage debug border on or off. */
export function setShowSceneStageBorder(settings: UiSettings, enabled: boolean): UiSettings {
  return {
    schemaVersion: 1,
    activeProfileId: settings.activeProfileId,
    profiles: settings.profiles.map(cloneProfile),
    useLocationAccent: settings.useLocationAccent,
    showSceneStageBorder: Boolean(enabled),
  };
}

/** Switch back to the default built-in profile (saved custom profiles are kept). */
export function resetToLantern(settings: UiSettings): UiSettings {
  return {
    schemaVersion: 1,
    activeProfileId: KINETIC_PROFILE.id,
    profiles: settings.profiles.map(cloneProfile),
    useLocationAccent: settings.useLocationAccent,
    showSceneStageBorder: settings.showSceneStageBorder,
  };
}

export function colorsEqual(a: UiColors, b: UiColors): boolean {
  return (
    a.primary === b.primary &&
    a.accent === b.accent &&
    a.secondaryAccent === b.secondaryAccent &&
    a.actionAccent === b.actionAccent &&
    a.text === b.text
  );
}
