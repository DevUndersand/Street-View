/**
 * Character bible — the authored profile of one character (GDD §06, TDD §12).
 * Pure data helpers: normalisation, validation, ids, and the on-disk JSON
 * shape of a character's folder:
 *
 *   characters/<id>/character.json     this bible + the image list
 *   characters/<id>/images/<file>      portraits & gallery images
 */
import { isSafeImageFileName, type CharacterFolderKind } from '@/platform';
import { tagCityName } from '@/city/cityTag';
import { normalizeHex } from '@/ui/theme';

export const STAT_IDS = ['fitness', 'appearance', 'smarts', 'charm'] as const;
export type StatId = (typeof STAT_IDS)[number];
export const STAT_LABELS: Record<StatId, string> = {
  fitness: 'Fitness',
  appearance: 'Appearance',
  smarts: 'Smarts',
  charm: 'Charm',
};

/** Field length limits (characters after trimming). */
export const BIBLE_LIMITS = {
  name: 80,
  pronouns: 40,
  birthday: 40,
  appearance: 800,
  bio: 2400,
  long: 800,
  demeanor: 240,
} as const;

export const AGE_RANGE = { min: 0, max: 999 } as const;
export const DEFAULT_ACCENT_COLOR = '#e0a066';

export interface CharacterBackground {
  rootsFamily: string;
  lifeWork: string;
}

export interface CharacterPersonality {
  voiceHumor: string;
  temperamentFlaws: string;
  personalStyle: string;
  mannerisms: string;
  secrets: string;
  likesDislikes: string;
  dreamsFears: string;
}

export interface CharacterDemeanor {
  strangers: string;
  friends: string;
  earlyDating: string;
  romanticPartner: string;
  family: string;
  dislikedRivals: string;
}

export interface CharacterRomance {
  sexuality: string;
  datingPreferences: string;
  relationshipStyle: string;
  history: string;
  sexualPreferences: string;
  boundaries: string;
}

/** A named bible field plus the reminder shown as its placeholder while blank. */
export interface CharacterFieldSpec<Key extends string = string> {
  key: Key;
  label: string;
  reminder?: string;
}

export const BACKGROUND_FIELDS: readonly CharacterFieldSpec<keyof CharacterBackground>[] = [
  {
    key: 'rootsFamily',
    label: 'Roots & Family',
    reminder: 'Upbringing, hometown/socioeconomic vibe, family dynamics',
  },
  {
    key: 'lifeWork',
    label: 'Life & Work',
    reminder: 'Typical vocation, practical skills, education if relevant, major turning points',
  },
];

export const PERSONALITY_FIELDS: readonly CharacterFieldSpec<keyof CharacterPersonality>[] = [
  { key: 'voiceHumor', label: 'Voice & Humor', reminder: 'Speech/texting style, humor' },
  {
    key: 'temperamentFlaws',
    label: 'Temperament & Flaws',
    reminder: 'Emotional baseline, values, blind spots, conflict style',
  },
  {
    key: 'personalStyle',
    label: 'Personal style',
    reminder: 'Wardrobe, aesthetic, grooming vibe',
  },
  { key: 'mannerisms', label: 'Mannerisms', reminder: 'Physical tells, gestures, habits' },
  { key: 'secrets', label: 'Secrets', reminder: 'Things actively hidden from others' },
  {
    key: 'likesDislikes',
    label: 'Likes & Dislikes',
    reminder: 'Hobbies, tastes, social pet peeves',
  },
  { key: 'dreamsFears', label: 'Dreams & Fears', reminder: 'Deep aspirations and anxieties' },
];

export const DEMEANOR_FIELDS: readonly CharacterFieldSpec<keyof CharacterDemeanor>[] = [
  { key: 'strangers', label: 'Strangers & Acquaintances' },
  { key: 'friends', label: 'Friends' },
  { key: 'earlyDating', label: 'Crushing & Early Dating' },
  { key: 'romanticPartner', label: 'Romantic Partner' },
  { key: 'family', label: 'Family' },
  { key: 'dislikedRivals', label: 'Disliked / Rivals' },
];

export const ROMANCE_FIELDS: readonly CharacterFieldSpec<keyof CharacterRomance>[] = [
  {
    key: 'sexuality',
    label: 'Sexuality',
    reminder: 'Detailed orientation, attraction spectrum',
  },
  {
    key: 'datingPreferences',
    label: 'Dating preferences',
    reminder: 'Who/what they look for romantically, their "type"',
  },
  {
    key: 'relationshipStyle',
    label: 'Relationship style',
    reminder: 'The core: attachment style, emotional pacing, how they show love, structure',
  },
  {
    key: 'history',
    label: 'Romantic & Sexual History',
    reminder: 'Past patterns, heartbreaks, experience level',
  },
  {
    key: 'sexualPreferences',
    label: 'Sexual preferences',
    reminder: 'Only injected when scenes turn intimate',
  },
  {
    key: 'boundaries',
    label: 'Boundaries',
    reminder: 'In-universe dealbreakers, romantic/intimate limits',
  },
];

export interface CharacterBible {
  name: string;
  age: number | null;
  /** Optional freeform birthday, e.g. "14 March". */
  birthday: string;
  pronouns: string;
  accentColor: string;
  appearance: string;
  bio: string;
  background: CharacterBackground;
  personality: CharacterPersonality;
  demeanorByCompany: CharacterDemeanor;
  romance: CharacterRomance;
  /**
   * Exactly one of Fitness, Appearance, Smarts or Charm (mandatory); null on a
   * fresh draft or legacy data with no usable preference.
   */
  statPreference: StatId | null;
}

export const BACKGROUND_KEYS: readonly (keyof CharacterBackground)[] = BACKGROUND_FIELDS.map(
  (field) => field.key,
);
export const PERSONALITY_KEYS: readonly (keyof CharacterPersonality)[] = PERSONALITY_FIELDS.map(
  (field) => field.key,
);
export const DEMEANOR_KEYS: readonly (keyof CharacterDemeanor)[] = DEMEANOR_FIELDS.map(
  (field) => field.key,
);
export const ROMANCE_KEYS: readonly (keyof CharacterRomance)[] = ROMANCE_FIELDS.map(
  (field) => field.key,
);

/** Validation errors keyed by field path (top-level name or `group.field`). */
export type CharacterErrors = Record<string, string>;

export const CHARACTER_SCHEMA_VERSION = 1;
export const CHARACTER_ID_MAX = 48;
export const CHARACTER_ID_PATTERN = /^[a-z][a-z0-9_]{0,47}$/;

export function isValidCharacterId(id: string): boolean {
  return CHARACTER_ID_PATTERN.test(id);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown, max: number): string {
  // Authored character fields keep the city name as the {{city}} tag.
  return typeof value === 'string' ? tagCityName(value.trim()).slice(0, max) : '';
}

/** Join legacy labeled fields into one prose value (used only when migrating old data). */
function labeledParts(parts: Array<[string, unknown]>): string {
  return parts
    .map(([label, value]) => {
      const content = typeof value === 'string' ? value.trim() : '';
      return content ? `${label}: ${content}` : '';
    })
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Normalise the preferred stat to a single canonical stat id. Accepts one
 * string (case-insensitive) or a legacy array, keeping the first valid entry;
 * returns null when nothing usable is present.
 */
export function normalizeStatPreference(raw: unknown): StatId | null {
  const candidates = Array.isArray(raw) ? raw : [raw];
  for (const item of candidates) {
    if (typeof item !== 'string') continue;
    const key = item.trim().toLowerCase();
    if ((STAT_IDS as readonly string[]).includes(key)) return key as StatId;
  }
  return null;
}

function normalizeAge(raw: unknown): number | null {
  const n =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim() !== ''
        ? Number(raw)
        : Number.NaN;
  if (!Number.isInteger(n) || n < AGE_RANGE.min || n > AGE_RANGE.max) return null;
  return n;
}

/**
 * Trim, clamp lengths and drop unknown data; never throws.
 *
 * Older character files used six Background fields, a different Personality
 * set, a `crush` demeanor and `sexualHistory`; when a new field is blank those
 * legacy fields are folded into the matching new fields so existing characters
 * keep their content on load.
 */
export function normalizeBible(raw: unknown): CharacterBible {
  const src = isRecord(raw) ? raw : {};
  const bg = isRecord(src.background) ? src.background : {};
  const pers = isRecord(src.personality) ? src.personality : {};
  const dem = isRecord(src.demeanorByCompany) ? src.demeanorByCompany : {};
  const rom = isRecord(src.romance) ? src.romance : {};
  const legacyRoots = labeledParts([
    ['Hometown', bg.hometown],
    ['Family', bg.family],
  ]);
  const legacyLife = labeledParts([
    ['Work', bg.work],
    ['Education', bg.education],
    ['History', bg.history],
  ]);
  const legacyLikes = labeledParts([
    ['Likes', pers.likes],
    ['Dislikes', pers.dislikes],
  ]);
  const legacyDreams = labeledParts([
    ['Goals', pers.goals],
    ['Fears', pers.fears],
  ]);
  const long = BIBLE_LIMITS.long;
  const demeanor = BIBLE_LIMITS.demeanor;
  return {
    name: text(src.name, BIBLE_LIMITS.name),
    age: normalizeAge(src.age),
    birthday: text(src.birthday, BIBLE_LIMITS.birthday),
    pronouns: text(src.pronouns, BIBLE_LIMITS.pronouns),
    accentColor:
      (typeof src.accentColor === 'string' ? normalizeHex(src.accentColor) : null) ??
      DEFAULT_ACCENT_COLOR,
    appearance: text(src.appearance, BIBLE_LIMITS.appearance),
    bio: text(src.bio, BIBLE_LIMITS.bio),
    background: {
      rootsFamily: text(bg.rootsFamily, long) || text(legacyRoots, long),
      lifeWork: text(bg.lifeWork, long) || text(legacyLife, long),
    },
    personality: {
      voiceHumor: text(pers.voiceHumor, long) || text(pers.voice, long),
      temperamentFlaws: text(pers.temperamentFlaws, long),
      personalStyle: text(pers.personalStyle, long) || text(bg.style, long),
      mannerisms: text(pers.mannerisms, long),
      secrets: text(pers.secrets, long),
      likesDislikes: text(pers.likesDislikes, long) || text(legacyLikes, long),
      dreamsFears: text(pers.dreamsFears, long) || text(legacyDreams, long),
    },
    demeanorByCompany: {
      strangers: text(dem.strangers, demeanor),
      friends: text(dem.friends, demeanor),
      earlyDating: text(dem.earlyDating, demeanor) || text(dem.crush, demeanor),
      romanticPartner: text(dem.romanticPartner, demeanor),
      family: text(dem.family, demeanor),
      dislikedRivals: text(dem.dislikedRivals, demeanor),
    },
    romance: {
      sexuality: text(rom.sexuality, long),
      datingPreferences: text(rom.datingPreferences, long),
      relationshipStyle: text(rom.relationshipStyle, long),
      history: text(rom.history, long) || text(rom.sexualHistory, long),
      sexualPreferences: text(rom.sexualPreferences, long),
      boundaries: text(rom.boundaries, long),
    },
    statPreference: normalizeStatPreference(src.statPreference),
  };
}

export function createEmptyBible(): CharacterBible {
  return {
    name: '',
    age: null,
    birthday: '',
    pronouns: '',
    accentColor: DEFAULT_ACCENT_COLOR,
    appearance: '',
    bio: '',
    background: { rootsFamily: '', lifeWork: '' },
    personality: {
      voiceHumor: '',
      temperamentFlaws: '',
      personalStyle: '',
      mannerisms: '',
      secrets: '',
      likesDislikes: '',
      dreamsFears: '',
    },
    demeanorByCompany: {
      strangers: '',
      friends: '',
      earlyDating: '',
      romanticPartner: '',
      family: '',
      dislikedRivals: '',
    },
    romance: {
      sexuality: '',
      datingPreferences: '',
      relationshipStyle: '',
      history: '',
      sexualPreferences: '',
      boundaries: '',
    },
    statPreference: null,
  };
}

export function cloneBible(bible: CharacterBible): CharacterBible {
  return {
    ...bible,
    background: { ...bible.background },
    personality: { ...bible.personality },
    demeanorByCompany: { ...bible.demeanorByCompany },
    romance: { ...bible.romance },
    statPreference: bible.statPreference,
  };
}

function tooLong(value: string, max: number, label: string): string | undefined {
  const length = value.trim().length;
  return length > max ? `${label} can be at most ${max} characters.` : undefined;
}

/**
 * Pure validation of the character bible. Mandatory: name, appearance, bio,
 * valid accent color, and at least one stat preference. Optional fields may be
 * blank. Length overflows are reported even though the editor caps input.
 */
export function validateBible(bible: CharacterBible): CharacterErrors {
  const errors: CharacterErrors = {};

  if (!bible.name.trim()) errors.name = 'Name is required.';
  else {
    const issue = tooLong(bible.name, BIBLE_LIMITS.name, 'Name');
    if (issue) errors.name = issue;
  }

  if (
    bible.age !== null &&
    (!Number.isInteger(bible.age) || bible.age < AGE_RANGE.min || bible.age > AGE_RANGE.max)
  ) {
    errors.age = `Age must be a whole number from ${AGE_RANGE.min} to ${AGE_RANGE.max}.`;
  }

  const pronounsIssue = tooLong(bible.pronouns, BIBLE_LIMITS.pronouns, 'Pronouns');
  if (pronounsIssue) errors.pronouns = pronounsIssue;

  const birthdayIssue = tooLong(bible.birthday ?? '', BIBLE_LIMITS.birthday, 'Birthday');
  if (birthdayIssue) errors.birthday = birthdayIssue;

  if (!normalizeHex(bible.accentColor)) {
    errors.accentColor = 'Choose a valid accent color (like #e0a066).';
  }

  if (!bible.appearance.trim()) errors.appearance = 'Appearance is required.';
  else {
    const issue = tooLong(bible.appearance, BIBLE_LIMITS.appearance, 'Appearance');
    if (issue) errors.appearance = issue;
  }

  if (!bible.bio.trim()) errors.bio = 'Bio is required.';
  else {
    const issue = tooLong(bible.bio, BIBLE_LIMITS.bio, 'Bio');
    if (issue) errors.bio = issue;
  }

  const fields: [string, string, number][] = [
    ...BACKGROUND_KEYS.map((key): [string, string, number] => [
      `background.${key}`,
      bible.background[key],
      BIBLE_LIMITS.long,
    ]),
    ...PERSONALITY_KEYS.map((key): [string, string, number] => [
      `personality.${key}`,
      bible.personality[key],
      BIBLE_LIMITS.long,
    ]),
    ...DEMEANOR_KEYS.map((key): [string, string, number] => [
      `demeanorByCompany.${key}`,
      bible.demeanorByCompany[key],
      BIBLE_LIMITS.demeanor,
    ]),
    ...ROMANCE_KEYS.map((key): [string, string, number] => [
      `romance.${key}`,
      bible.romance[key],
      BIBLE_LIMITS.long,
    ]),
  ];
  for (const [path, value, max] of fields) {
    const issue = tooLong(value, max, 'This field');
    if (issue) errors[path] = issue;
  }

  if (normalizeStatPreference(bible.statPreference) === null) {
    errors.statPreference = 'Choose one preferred stat.';
  }
  return errors;
}

export function hasErrors(errors: CharacterErrors): boolean {
  return Object.keys(errors).length > 0;
}

/**
 * Turn arbitrary text into a valid, unique character id (folder name):
 * lowercase letters, digits and underscores, starting with a letter, max 48.
 */
export function slugifyCharacterId(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  let base = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!base) base = 'character';
  if (!/^[a-z]/.test(base)) base = `c_${base}`;
  base = base.replace(/_+/g, '_').replace(/_+$/g, '').slice(0, 40);
  if (!base || base === 'c' || base === 'c_') base = 'character';

  let id = base;
  let counter = 2;
  while (used.has(id)) {
    const suffix = `_${counter++}`;
    id = `${base.slice(0, CHARACTER_ID_MAX - suffix.length)}${suffix}`;
  }
  return id;
}

/* -------------------------------------------------------------- JSON shape */

/** Moods a character's sprite can take on stage (one image per mood). */
export const MOOD_IDS = [
  'neutral',
  'warm',
  'guarded',
  'sad',
  'angry',
  'surprised',
  'aroused',
] as const;
export type MoodId = (typeof MOOD_IDS)[number];
export const MOOD_LABELS: Record<MoodId, string> = {
  neutral: 'Neutral',
  warm: 'Happy',
  guarded: 'Embarrassed',
  sad: 'Sad',
  angry: 'Angry',
  surprised: 'Surprised',
  aroused: 'Aroused',
};

export function isMoodId(value: unknown): value is MoodId {
  return typeof value === 'string' && (MOOD_IDS as readonly string[]).includes(value);
}

/** `'mood'` = one sprite per mood, `'home'` = the background of the character's home. */
export type CharacterImageKind = 'mood' | 'home';

export interface CharacterImage {
  id: string;
  kind: CharacterImageKind;
  /** Which mood this sprite is for (mood images only). */
  mood?: MoodId;
  /** File name inside the character's images/ folder. */
  file: string;
  /** Original display name. */
  name: string;
  mime: string;
  size: number;
  addedAt: number;
}

/** Stable slot key: `mood:<mood>` or `home`. One image per slot. */
export function imageSlotKey(image: Pick<CharacterImage, 'kind' | 'mood'>): string {
  return image.kind === 'mood' ? `mood:${image.mood ?? 'neutral'}` : 'home';
}

/** Allowed percentage range (±20%) for the scene render-height sliders. */
export const RENDER_HEIGHT_LIMIT = 20;

/**
 * Scene sprite render-height adjustment, stored as percentages relative to
 * the default: `scale` scales the sprite (0 = normal, ±20 = ±20%) and
 * `offset` shifts it vertically from its bottom anchor (positive raises it,
 * ±20 = ±20% of the sprite height).
 */
export interface CharacterRenderHeight {
  scale: number;
  offset: number;
}

export const DEFAULT_RENDER_HEIGHT: CharacterRenderHeight = { scale: 0, offset: 0 };

function clampRenderHeightValue(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(-RENDER_HEIGHT_LIMIT, Math.min(RENDER_HEIGHT_LIMIT, Math.round(value)));
}

/** Clamp/round a render-height adjustment into the ±20% range. */
export function normalizeRenderHeight(raw: unknown): CharacterRenderHeight {
  if (!isRecord(raw)) return { ...DEFAULT_RENDER_HEIGHT };
  return {
    scale: clampRenderHeightValue(raw.scale),
    offset: clampRenderHeightValue(raw.offset),
  };
}

export function renderHeightIsDefault(value: CharacterRenderHeight | null | undefined): boolean {
  const normalized = normalizeRenderHeight(value);
  return normalized.scale === 0 && normalized.offset === 0;
}

/** CSS transform applied to scene sprites for a saved render-height adjustment. */
export function renderHeightTransform(value: CharacterRenderHeight | null | undefined): string {
  const { scale, offset } = normalizeRenderHeight(value);
  return `translateY(${-offset}%) scale(${1 + scale / 100})`;
}

export interface CharacterRecord {
  id: string;
  bible: CharacterBible;
  images: CharacterImage[];
  /** Optional scene render-height adjustment; omitted when it equals the default. */
  renderHeight?: CharacterRenderHeight;
  updatedAt: number;
}

/** Keep only the first image per slot (one per mood, one home background). */
export function enforceImageSlots(images: CharacterImage[]): CharacterImage[] {
  const slots = new Set<string>();
  const kept: CharacterImage[] = [];
  for (const image of images) {
    const key = imageSlotKey(image);
    if (slots.has(key)) continue;
    slots.add(key);
    kept.push(image);
  }
  return kept;
}

function normalizeImageList(raw: unknown): CharacterImage[] {
  if (!Array.isArray(raw)) return [];
  const images: CharacterImage[] = [];
  const ids = new Set<string>();
  const files = new Set<string>();
  const slots = new Set<string>();

  for (const item of raw) {
    if (!isRecord(item)) continue;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const file = typeof item.file === 'string' ? item.file.trim() : '';
    if (!id || ids.has(id)) continue;
    if (!isSafeImageFileName(file) || files.has(file)) continue;

    let kind: CharacterImageKind;
    let mood: MoodId | undefined;
    if (item.kind === 'home') {
      kind = 'home';
    } else if (item.kind === 'mood' && isMoodId(item.mood)) {
      kind = 'mood';
      mood = item.mood;
    } else if (item.kind === 'portrait') {
      // Legacy card-style portrait becomes the neutral mood sprite.
      kind = 'mood';
      mood = 'neutral';
    } else {
      // Legacy gallery images (or unknown kinds) are dropped; their files are
      // pruned from images/ on the next save.
      continue;
    }

    const slot = kind === 'mood' ? `mood:${mood}` : 'home';
    if (slots.has(slot)) continue;
    slots.add(slot);
    ids.add(id);
    files.add(file);

    const name =
      typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 120) : file;
    const mime =
      typeof item.mime === 'string' && item.mime.startsWith('image/') ? item.mime : 'image/png';
    images.push({
      id,
      kind,
      ...(mood ? { mood } : {}),
      file,
      name,
      mime,
      size:
        typeof item.size === 'number' && Number.isFinite(item.size) && item.size >= 0
          ? item.size
          : 0,
      addedAt: typeof item.addedAt === 'number' && Number.isFinite(item.addedAt) ? item.addedAt : 0,
    });
  }
  return images;
}

/**
 * Text written to characters/<id>/character.json (pretty-printed, human-readable).
 * Library character files never store calendars - calendars live per character
 * on the save cast once a run begins, never pre-defined on a library character.
 */
export function serializeCharacter(record: CharacterRecord): string {
  const bible = record.bible;
  const renderHeight = normalizeRenderHeight(record.renderHeight);
  const payload = {
    schemaVersion: CHARACTER_SCHEMA_VERSION,
    id: record.id,
    updatedAt: record.updatedAt,
    name: bible.name,
    age: bible.age,
    birthday: bible.birthday,
    pronouns: bible.pronouns,
    accentColor: bible.accentColor,
    appearance: bible.appearance,
    bio: bible.bio,
    background: bible.background,
    personality: bible.personality,
    demeanorByCompany: bible.demeanorByCompany,
    romance: bible.romance,
    statPreference: bible.statPreference,
    images: record.images,
    ...(renderHeightIsDefault(renderHeight) ? {} : { renderHeight }),
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

/** Parse a character.json file from folder `id`; returns null when unusable. */
export function parseCharacterJson(id: string, rawText: string): CharacterRecord | null {
  let raw: unknown;
  try {
    raw = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (!isRecord(raw)) return null;
  const bibleSource = isRecord(raw.bible) ? raw.bible : raw;
  const bible = normalizeBible(bibleSource);
  const renderHeight = normalizeRenderHeight(raw.renderHeight);
  return {
    id,
    // Legacy schedule/calendar fields in library files are ignored by normalizeBible.
    bible,
    images: normalizeImageList(raw.images),
    ...(renderHeightIsDefault(renderHeight) ? {} : { renderHeight }),
    updatedAt:
      typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
  };
}

/** Filesystem backend kind (exported for UI hints/tests). */
export type { CharacterFolderKind };
