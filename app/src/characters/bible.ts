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
  bio: 1600,
  personality: 1200,
  voice: 1000,
  voiceRelationship: 240,
  romance: 800,
  sexuality: 800,
} as const;

export const AGE_RANGE = { min: 0, max: 999 } as const;
export const DEFAULT_ACCENT_COLOR = '#e0a066';

export const VOICE_RELATIONSHIP_KEYS = [
  'unknown',
  'acquaintance',
  'friend',
  'enemy',
  'rival',
  'crushing',
  'lover',
  'family',
] as const;
export type VoiceRelationshipKey = (typeof VOICE_RELATIONSHIP_KEYS)[number];

export type CharacterVoiceByRelationship = Record<VoiceRelationshipKey, string>;

/** A named bible field plus the reminder shown as its placeholder while blank. */
export interface CharacterFieldSpec<Key extends string = string> {
  key: Key;
  label: string;
  reminder?: string;
}

export const CORE_ROLEPLAY_FIELDS: readonly CharacterFieldSpec<
  'personality' | 'voice' | 'romance' | 'sexuality'
>[] = [
  {
    key: 'personality',
    label: 'Personality',
    reminder: 'Temperament, flaws, tastes/hobbies, secrets, and inner contradictions',
  },
  {
    key: 'voice',
    label: 'Voice & Mannerisms',
    reminder: 'Baseline speaking/texting style, humor, physical tells, and habits',
  },
  {
    key: 'romance',
    label: 'Romance',
    reminder:
      'Romantic orientation, dating type, attachment/relationship style, emotional boundaries',
  },
  {
    key: 'sexuality',
    label: 'Sexuality',
    reminder: 'Sexual orientation, intimate preferences, and physical/intimate boundaries',
  },
];

export const VOICE_RELATIONSHIP_FIELDS: readonly CharacterFieldSpec<VoiceRelationshipKey>[] = [
  {
    key: 'unknown',
    label: 'Unknown / Strangers',
    reminder: 'First impressions and how they talk to people they have not met',
  },
  {
    key: 'acquaintance',
    label: 'Acquaintances',
    reminder: 'Casual small talk and polite distance',
  },
  { key: 'friend', label: 'Friends', reminder: 'Relaxed banter, warmth, and loyalty' },
  { key: 'enemy', label: 'Enemies', reminder: 'Hostility, coldness, or sharp-tongued pushback' },
  { key: 'rival', label: 'Rivals', reminder: 'Competitive edge, teasing, or guarded respect' },
  {
    key: 'crushing',
    label: 'Crushing',
    reminder: 'Nerves, heightened awareness, subtle flirting, or trying to impress',
  },
  { key: 'lover', label: 'Lovers', reminder: 'Affection, flirtation, and intimate tone' },
  { key: 'family', label: 'Family', reminder: 'Domestic habits, deference, or unspoken friction' },
];

/** Map a save-level RelationshipStatus (e.g. "Friend") to its voiceByRelationship key. */
export function voiceKeyForRelationshipStatus(status: string): VoiceRelationshipKey {
  const key = status.trim().toLowerCase();
  if ((VOICE_RELATIONSHIP_KEYS as readonly string[]).includes(key)) {
    return key as VoiceRelationshipKey;
  }
  return 'unknown';
}

export interface CharacterBible {
  name: string;
  age: number | null;
  /** Optional freeform birthday, e.g. "14 March". */
  birthday: string;
  pronouns: string;
  accentColor: string;
  appearance: string;
  bio: string;
  personality: string;
  voice: string;
  voiceByRelationship: CharacterVoiceByRelationship;
  romance: string;
  sexuality: string;
  /**
   * Exactly one of Fitness, Appearance, Smarts or Charm (mandatory); null on a
   * fresh draft or data with no usable preference.
   */
  statPreference: StatId | null;
}

/** Validation errors keyed by field path (top-level name or `group.field`). */
export type CharacterErrors = Record<string, string>;

export const CHARACTER_SCHEMA_VERSION = 2;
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

/** Trim, clamp lengths and drop unknown data; never throws. */
export function normalizeBible(raw: unknown): CharacterBible {
  const src = isRecord(raw) ? raw : {};
  const vbr = isRecord(src.voiceByRelationship) ? src.voiceByRelationship : {};
  const voiceByRelationship = {} as CharacterVoiceByRelationship;
  for (const key of VOICE_RELATIONSHIP_KEYS) {
    voiceByRelationship[key] = text(vbr[key], BIBLE_LIMITS.voiceRelationship);
  }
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
    personality: text(src.personality, BIBLE_LIMITS.personality),
    voice: text(src.voice, BIBLE_LIMITS.voice),
    voiceByRelationship,
    romance: text(src.romance, BIBLE_LIMITS.romance),
    sexuality: text(src.sexuality, BIBLE_LIMITS.sexuality),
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
    personality: '',
    voice: '',
    voiceByRelationship: {
      unknown: '',
      acquaintance: '',
      friend: '',
      enemy: '',
      rival: '',
      crushing: '',
      lover: '',
      family: '',
    },
    romance: '',
    sexuality: '',
    statPreference: null,
  };
}

export function cloneBible(bible: CharacterBible): CharacterBible {
  return {
    ...bible,
    voiceByRelationship: { ...bible.voiceByRelationship },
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
    ['personality', bible.personality, BIBLE_LIMITS.personality],
    ['voice', bible.voice, BIBLE_LIMITS.voice],
    ['romance', bible.romance, BIBLE_LIMITS.romance],
    ['sexuality', bible.sexuality, BIBLE_LIMITS.sexuality],
    ...VOICE_RELATIONSHIP_KEYS.map((key): [string, string, number] => [
      `voiceByRelationship.${key}`,
      bible.voiceByRelationship[key],
      BIBLE_LIMITS.voiceRelationship,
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

/** `'mood'` = one sprite per mood, `'home'` = the background of the character's home, `'icon'` = square character avatar icon. */
export type CharacterImageKind = 'mood' | 'home' | 'icon';

/** One named outfit on a character. Each outfit has its own sprite for every mood. */
export interface CharacterOutfit {
  id: string;
  name: string;
  /** Player's outfit description/prompt used to guide LLM tag generation. */
  description?: string;
  /** Generated booru-style outfit tags used by the sprite workflow. */
  tags?: string;
}

export const DEFAULT_OUTFIT_ID = 'default';
export const DEFAULT_OUTFIT_NAME = 'Default';
export const OUTFIT_NAME_MAX = 60;
export const OUTFIT_DESCRIPTION_MAX = 600;
export const OUTFIT_TAGS_MAX = 1200;
export const APPEARANCE_TAGS_MAX = 2000;
export const MAX_OUTFITS = 24;
export const OUTFIT_ID_PATTERN = /^[a-z][a-z0-9_]{0,47}$/;

export function isOutfitId(value: unknown): value is string {
  return typeof value === 'string' && OUTFIT_ID_PATTERN.test(value);
}

export function createDefaultOutfit(): CharacterOutfit {
  return { id: DEFAULT_OUTFIT_ID, name: DEFAULT_OUTFIT_NAME };
}

function outfitNameFromId(id: string): string {
  const words = id
    .replace(/[_-]+/g, ' ')
    .trim()
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
  return (words || DEFAULT_OUTFIT_NAME).slice(0, OUTFIT_NAME_MAX);
}

/** Unique, safe outfit id derived from a display name (e.g. "Casual" -> "casual"). */
export function slugifyOutfitId(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  let base = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!base) base = 'outfit';
  if (!/^[a-z]/.test(base)) base = `outfit_${base}`;
  base = base.replace(/_+/g, '_').replace(/_+$/g, '').slice(0, 40);
  if (!base) base = 'outfit';
  let id = base;
  let counter = 2;
  while (used.has(id)) {
    const suffix = `_${counter++}`;
    id = `${base.slice(0, 48 - suffix.length)}${suffix}`;
  }
  return id;
}

function parseOutfitList(raw: unknown): CharacterOutfit[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const outfits: CharacterOutfit[] = [];
  for (const item of raw) {
    if (!isRecord(item) || !isOutfitId(item.id) || seen.has(item.id)) continue;
    seen.add(item.id);
    const name =
      typeof item.name === 'string' && item.name.trim()
        ? item.name.trim().slice(0, OUTFIT_NAME_MAX)
        : outfitNameFromId(item.id);
    const description =
      typeof item.description === 'string'
        ? item.description.trim().slice(0, OUTFIT_DESCRIPTION_MAX)
        : '';
    const tags = typeof item.tags === 'string' ? item.tags.trim().slice(0, OUTFIT_TAGS_MAX) : '';
    outfits.push({
      id: item.id,
      name,
      ...(description ? { description } : {}),
      ...(tags ? { tags } : {}),
    });
    if (outfits.length >= MAX_OUTFITS) break;
  }
  return outfits;
}

/**
 * Normalize an outfit list (always at least one outfit). Extra ids referenced by
 * images are kept as outfits when missing from the declared list.
 */
export function normalizeOutfits(
  raw: unknown,
  extraIds: Iterable<unknown> = [],
): CharacterOutfit[] {
  const declared = parseOutfitList(raw);
  if (declared.length > 0) return declared;
  const seen = new Set<string>([DEFAULT_OUTFIT_ID]);
  const outfits: CharacterOutfit[] = [createDefaultOutfit()];
  for (const id of extraIds) {
    if (!isOutfitId(id) || seen.has(id)) continue;
    if (outfits.length >= MAX_OUTFITS) break;
    seen.add(id);
    outfits.push({ id, name: outfitNameFromId(id) });
  }
  return outfits;
}

/** Outfits declared on a character record (legacy records fall back to Default). */
export function characterOutfits(
  source:
    Pick<CharacterRecord, 'outfits' | 'images'> | readonly CharacterOutfit[] | undefined | null,
): CharacterOutfit[] {
  if (!source) return normalizeOutfits(undefined);
  if (Array.isArray(source)) return normalizeOutfits(source);
  const record = source as Pick<CharacterRecord, 'outfits' | 'images'>;
  const imageOutfitIds = (record.images ?? [])
    .filter((image) => image.kind === 'mood')
    .map((image) => image.outfitId);
  return normalizeOutfits(record.outfits, imageOutfitIds);
}

export function defaultOutfitId(outfits: readonly CharacterOutfit[]): string {
  return (
    outfits.find((outfit) => outfit.id === DEFAULT_OUTFIT_ID)?.id ??
    outfits[0]?.id ??
    DEFAULT_OUTFIT_ID
  );
}

/** Resolve a saved/selected outfit id to one that exists on the character. */
export function resolveOutfitId(
  outfits: readonly CharacterOutfit[],
  wanted: string | null | undefined,
): string {
  if (typeof wanted === 'string' && outfits.some((outfit) => outfit.id === wanted)) return wanted;
  return defaultOutfitId(outfits);
}

/** Outfit owning a mood image; legacy images without outfitId belong to the default outfit. */
export function imageOutfitId(
  image: Pick<CharacterImage, 'kind' | 'outfitId'>,
  outfits: readonly CharacterOutfit[],
): string {
  if (image.kind !== 'mood') return '';
  if (
    typeof image.outfitId === 'string' &&
    outfits.some((outfit) => outfit.id === image.outfitId)
  ) {
    return image.outfitId;
  }
  return defaultOutfitId(outfits);
}

export interface CharacterImage {
  id: string;
  kind: CharacterImageKind;
  /** Which mood this sprite is for (mood images only). */
  mood?: MoodId;
  /** Which outfit this mood sprite belongs to (mood images only; omitted = default outfit). */
  outfitId?: string;
  /** File name inside the character's images/ folder. */
  file: string;
  /** Original display name. */
  name: string;
  mime: string;
  size: number;
  addedAt: number;
}

/**
 * Stable slot key: `mood:<mood>` (default outfit), `mood:<outfitId>:<mood>`
 * (additional outfits) or `home`. One image per slot.
 */
export function imageSlotKey(image: Pick<CharacterImage, 'kind' | 'mood' | 'outfitId'>): string {
  if (image.kind === 'icon') return 'icon';
  if (image.kind !== 'mood') return 'home';
  const mood = image.mood ?? 'neutral';
  const outfitPrefix =
    image.outfitId && image.outfitId !== DEFAULT_OUTFIT_ID ? `${image.outfitId}:` : '';
  return `mood:${outfitPrefix}${mood}`;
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

export function normalizeAppearanceTags(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().slice(0, APPEARANCE_TAGS_MAX) : '';
}

/** Largest supported sprite generation seed (kept within ComfyUI's INT range). */
export const SPRITE_SEED_MAX = 2147483647;

export function normalizeSpriteSeed(raw: unknown): number | undefined {
  if (typeof raw !== 'number' || !Number.isInteger(raw)) return undefined;
  if (raw < 0 || raw > SPRITE_SEED_MAX) return undefined;
  return raw;
}

export function normalizeSpritePoseId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return /^[a-z][a-z0-9_]{0,47}$/.test(trimmed) ? trimmed : undefined;
}

export interface CharacterRecord {
  id: string;
  bible: CharacterBible;
  /** Saved booru-style appearance tags used across all sprite generation. */
  appearanceTags?: string;
  /** Consistent sprite-generation seed reused across every outfit. */
  spriteSeed?: number;
  /** Pose preset id used for sprite generation (for reproducible regeneration). */
  spritePoseId?: string;
  /** Named outfits; omitted on legacy records (treated as a single Default outfit). */
  outfits?: CharacterOutfit[];
  images: CharacterImage[];
  /** Optional scene render-height adjustment; omitted when it equals the default. */
  renderHeight?: CharacterRenderHeight;
  updatedAt: number;
}

/** Keep only the first image per slot (one per mood per outfit, one home background). */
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

function normalizeImageList(raw: unknown, outfitIds?: ReadonlySet<string>): CharacterImage[] {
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
    } else if (item.kind === 'icon') {
      kind = 'icon';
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

    let outfitId: string | undefined;
    if (kind === 'mood') {
      const rawOutfitId = typeof item.outfitId === 'string' ? item.outfitId.trim() : '';
      if (isOutfitId(rawOutfitId) && (!outfitIds || outfitIds.has(rawOutfitId))) {
        outfitId = rawOutfitId;
      }
    }

    const slot = imageSlotKey({ kind, mood, outfitId });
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
      ...(outfitId ? { outfitId } : {}),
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
  const appearanceTags = normalizeAppearanceTags(record.appearanceTags);
  const spriteSeed = normalizeSpriteSeed(record.spriteSeed);
  const spritePoseId = normalizeSpritePoseId(record.spritePoseId);
  const outfits =
    record.outfits !== undefined
      ? normalizeOutfits(
          record.outfits,
          record.images.filter((image) => image.kind === 'mood').map((image) => image.outfitId),
        )
      : undefined;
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
    personality: bible.personality,
    voice: bible.voice,
    voiceByRelationship: bible.voiceByRelationship,
    romance: bible.romance,
    sexuality: bible.sexuality,
    statPreference: bible.statPreference,
    ...(appearanceTags ? { appearanceTags } : {}),
    ...(spriteSeed !== undefined ? { spriteSeed } : {}),
    ...(spritePoseId ? { spritePoseId } : {}),
    ...(outfits ? { outfits } : {}),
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

  // Legacy files have no `outfits` array: keep it omitted so old records
  // round-trip unchanged, while helper accessors treat them as Default.
  const rawImageItems = Array.isArray(raw.images) ? raw.images : [];
  const imageOutfitIds = rawImageItems
    .filter(isRecord)
    .map((item) => (typeof item.outfitId === 'string' ? item.outfitId.trim() : ''))
    .filter((outfitId) => isOutfitId(outfitId));
  const hasOutfits = Array.isArray(raw.outfits) || imageOutfitIds.length > 0;
  const outfits = hasOutfits ? normalizeOutfits(raw.outfits, imageOutfitIds) : undefined;
  const outfitIdSet = outfits ? new Set(outfits.map((outfit) => outfit.id)) : undefined;
  const appearanceTags = normalizeAppearanceTags(raw.appearanceTags);
  const spriteSeed = normalizeSpriteSeed(raw.spriteSeed);
  const spritePoseId = normalizeSpritePoseId(raw.spritePoseId);
  return {
    id,
    // Legacy schedule/calendar fields in library files are ignored by normalizeBible.
    bible,
    ...(appearanceTags ? { appearanceTags } : {}),
    ...(spriteSeed !== undefined ? { spriteSeed } : {}),
    ...(spritePoseId ? { spritePoseId } : {}),
    ...(outfits ? { outfits } : {}),
    images: normalizeImageList(raw.images, outfitIdSet),
    ...(renderHeightIsDefault(renderHeight) ? {} : { renderHeight }),
    updatedAt:
      typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : 0,
  };
}

/** Filesystem backend kind (exported for UI hints/tests). */
export type { CharacterFolderKind };
