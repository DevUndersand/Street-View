/**
 * Character card import + prompt-based generation helpers.
 *
 * Character card import is model-driven: `readCharacterCardFile` pulls the raw
 * card (JSON, or a PNG with embedded `chara` / `ccv3` text chunks) and its
 * image; `flattenCharacterCard` turns the card's text fields into a clean
 * transcript for the model; `characterCardImportSystemPrompt` asks the model to
 * re-imagine the character for Street View — keeping who they are, dropping
 * the card's scenario/relationships (or folding relevant personal details into
 * the Background), and writing every Character Bible section.
 *
 * `generationSystemPrompt` / `parseGeneratedCharacter` do the same for
 * "Generate from prompt".
 */
import { containsJsonObject, stripToJsonObject } from '@/ai/modelJson';
import { PROMPTS, characterContentRule, renderPrompt } from '@/ai/prompts';
import { hasErrors, normalizeBible, validateBible, type CharacterBible } from './bible';

export class CharacterImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CharacterImportError';
  }
}

export interface ImportedPortrait {
  name: string;
  mime: string;
  bytes: ArrayBuffer;
}

export interface ImportedCardFile {
  /** Raw card object (V2/V3 `{ spec, data }` or legacy flat fields). */
  card: unknown;
  /** The card image itself (PNG cards) — used as the character's neutral sprite. */
  portrait: ImportedPortrait | null;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const USER_PLACEHOLDER = /\{\{\s*user\s*\}\}/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.filter((item) => typeof item === 'string').join('\n');
  return '';
}

function latin1(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) out += String.fromCharCode(byte);
  return out;
}

function utf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8').decode(bytes);
}

/* ------------------------------------------------------------- card files */

/** The card fields live under `data` in V2/V3 cards, or at the top level in legacy cards. */
export function cardFields(raw: unknown): Record<string, unknown> {
  if (!isRecord(raw)) return {};
  return isRecord(raw.data) ? raw.data : raw;
}

function decodeCardPayload(payload: string): string {
  const trimmed = payload.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) return trimmed;
  try {
    const binary = atob(trimmed);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return utf8(bytes);
  } catch {
    return trimmed;
  }
}

/** Read a character card embedded in a PNG (`tEXt` or uncompressed `iTXt` chunks chara / ccv3). */
export function extractCardFromPng(bytes: ArrayBuffer): unknown {
  const u8 = new Uint8Array(bytes);
  if (u8.length < 8 || !PNG_SIGNATURE.every((value, index) => u8[index] === value)) {
    throw new CharacterImportError('That file is not a PNG image.');
  }
  const view = new DataView(bytes);
  let offset = 8;
  let ccv3: string | null = null;
  let chara: string | null = null;

  while (offset + 12 <= u8.length) {
    const length = view.getUint32(offset);
    const type = latin1(u8.subarray(offset + 4, offset + 8));
    const start = offset + 8;
    const end = start + length;
    if (end + 4 > u8.length) break;
    const chunk = u8.subarray(start, end);

    if (type === 'tEXt') {
      const zero = chunk.indexOf(0);
      if (zero > 0) {
        const keyword = latin1(chunk.subarray(0, zero));
        const value = utf8(chunk.subarray(zero + 1));
        if (keyword === 'ccv3') {
          if (ccv3 === null) ccv3 = value;
        } else if (keyword === 'chara') {
          if (chara === null) chara = value;
        }
      }
    } else if (type === 'iTXt') {
      const zero = chunk.indexOf(0);
      if (zero > 0) {
        const keyword = latin1(chunk.subarray(0, zero));
        if ((keyword === 'ccv3' || keyword === 'chara') && zero + 2 < chunk.length) {
          const compressed = chunk[zero + 1] === 1;
          const languageEnd = chunk.indexOf(0, zero + 3);
          const translatedEnd = languageEnd >= 0 ? chunk.indexOf(0, languageEnd + 1) : -1;
          if (languageEnd >= 0 && translatedEnd >= 0 && !compressed) {
            const value = utf8(chunk.subarray(translatedEnd + 1));
            if (keyword === 'ccv3') {
              if (ccv3 === null) ccv3 = value;
            } else if (chara === null) {
              chara = value;
            }
          }
        }
      }
    }

    if (type === 'IEND') break;
    offset = end + 4;
  }

  const payload = ccv3 ?? chara;
  if (!payload) {
    throw new CharacterImportError('This PNG does not contain character card data (chara / ccv3).');
  }
  try {
    return JSON.parse(decodeCardPayload(payload)) as unknown;
  } catch {
    throw new CharacterImportError('The character data inside this PNG is not valid JSON.');
  }
}

/** The card's character name, or 'character card' when the card has none. */
export function characterCardName(raw: unknown): string {
  if (!isRecord(raw)) return 'character card';
  const data = cardFields(raw);
  const name = stringValue(data.name).trim() || stringValue(raw.name).trim();
  return name || 'character card';
}

/** Read a picked card file (PNG with embedded data, or a JSON card). */
export function readCharacterCardFile(file: {
  name: string;
  mime: string;
  bytes: ArrayBuffer;
}): ImportedCardFile {
  const u8 = new Uint8Array(file.bytes);
  const looksPng = u8.length >= 8 && PNG_SIGNATURE.every((value, index) => u8[index] === value);

  if (looksPng) {
    const card = extractCardFromPng(file.bytes);
    if (!isRecord(card)) throw new CharacterImportError('This character card is not valid.');
    return {
      card,
      portrait: { name: file.name || 'card.png', mime: 'image/png', bytes: file.bytes.slice(0) },
    };
  }

  let text: string;
  try {
    text = utf8(u8);
  } catch {
    throw new CharacterImportError('The file could not be read as text.');
  }
  let card: unknown;
  try {
    card = JSON.parse(text) as unknown;
  } catch {
    throw new CharacterImportError(
      'Unsupported file. Choose a character card PNG or a JSON card file.',
    );
  }
  if (!isRecord(card)) throw new CharacterImportError('This JSON file is not a character card.');
  if (
    !stringValue(cardFields(card).name).trim() &&
    !stringValue(isRecord(card) ? card.name : '').trim()
  ) {
    throw new CharacterImportError('This card has no character name.');
  }
  return { card, portrait: null };
}

/* ------------------------------------------------------- flatten card text */

function cleanCardText(text: string, name: string): string {
  return text
    .replace(/\{\{\s*char\s*\}\}/gi, name || 'they')
    .replace(/\{\{\s*user\s*\}\}/gi, 'the protagonist')
    .replace(/<\s*user\s*>/gi, 'the protagonist')
    .replace(/<\s*bot\s*>/gi, name || 'they');
}

function flattenCharacterBook(raw: unknown, clean: (value: unknown) => string): string {
  if (!isRecord(raw)) return '';
  const entries = Array.isArray(raw.entries) ? raw.entries : [];
  const parts: string[] = [];
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const title = clean(entry.name ?? entry.comment).slice(0, 120);
    const keys = Array.isArray(entry.keys)
      ? entry.keys.map((key) => clean(key)).filter(Boolean)
      : [];
    const content = clean(entry.content);
    if (!content) continue;
    parts.push(
      `- ${title || 'Entry'}${keys.length ? ` (keys: ${keys.join(', ')})` : ''}: ${content}`,
    );
  }
  return parts.join('\n');
}

const EXTENSION_SKIP_KEY =
  /asset|avatar|image|icon|portrait|background|sprite|sound|voice|audio|binary/i;

function flattenExtensions(raw: unknown): string {
  if (!isRecord(raw)) return '';
  const safeEntries: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (EXTENSION_SKIP_KEY.test(key)) continue;
    if (typeof value === 'string') {
      if (value.length > 600) continue;
      safeEntries[key] = value;
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      safeEntries[key] = value;
    } else if (value === null) {
      continue;
    } else {
      try {
        const json = JSON.stringify(value);
        if (json.length <= 600) safeEntries[key] = value;
      } catch {
        /* ignore unserialisable extension data */
      }
    }
  }
  return Object.keys(safeEntries).length > 0 ? JSON.stringify(safeEntries) : '';
}

/**
 * Flatten a card's text fields into a clean transcript for the model.
 * `{{user}}` / `{{char}}` / `<USER>` / `<BOT>` macros are resolved locally so
 * card-specific framing never reaches the model as a placeholder; binary and
 * asset fields are ignored.
 */
export function flattenCharacterCard(raw: unknown): string {
  if (!isRecord(raw)) throw new CharacterImportError('This card is not valid.');
  const data = cardFields(raw);
  const rootName = stringValue(raw.name).trim();
  const name = stringValue(data.name).trim() || rootName || 'Unnamed character';
  const clean = (value: unknown): string => cleanCardText(stringValue(value), name).trim();

  const sections: string[] = [`Character name: ${name}`];
  const add = (label: string, value: string): void => {
    if (value) sections.push(`${label}:\n${value}`);
  };

  add('Description', clean(data.description ?? data.char_persona ?? data.persona));
  add('Personality', clean(data.personality));
  add('Scenario from the card', clean(data.scenario ?? data.world_scenario));
  add('First message from the card', clean(data.first_mes ?? data.greeting ?? data.char_greeting));
  add('Example dialogue', clean(data.mes_example ?? data.example_dialogue));
  add('Creator notes', clean(data.creator_notes));
  add('Card system prompt', clean(data.system_prompt));
  add('Card post-history instructions', clean(data.post_history_instructions));

  const greetings = Array.isArray(data.alternate_greetings)
    ? data.alternate_greetings.map((greeting) => clean(greeting)).filter(Boolean)
    : [];
  if (greetings.length > 0) add('Alternate greetings', greetings.join('\n---\n'));

  const book = flattenCharacterBook(data.character_book, clean);
  if (book) add('Character book entries', book);

  const tags = Array.isArray(data.tags)
    ? data.tags.map((tag) => clean(tag)).filter(Boolean)
    : clean(data.tags)
      ? [clean(data.tags)]
      : [];
  if (tags.length > 0) sections.push(`Tags: ${tags.join(', ')}`);

  const extensions = flattenExtensions(data.extensions);
  if (extensions) add('Extensions', extensions);

  return sections.join('\n\n');
}

/* ------------------------------------------------------------ model prompts */

function characterPromptVars(nsfw: boolean): Record<string, string> {
  return {
    contentRule: characterContentRule(nsfw),
    cityTagRule: PROMPTS.shared.cityTagRule,
    appearanceRule: PROMPTS.character.appearanceRule,
    bioRule: PROMPTS.character.bioRule,
    fieldRule: PROMPTS.character.fieldRule,
    birthdayRule: PROMPTS.character.birthdayRule,
    statRule: PROMPTS.character.statRule,
    jsonSpec: PROMPTS.character.jsonSpec,
  };
}

export function generationSystemPrompt(nsfw: boolean): string {
  return renderPrompt(PROMPTS.character.generationSystemPrompt, characterPromptVars(nsfw));
}

/**
 * System prompt for importing a character card: reinterpret the card for a new
 * context. Keep the person; drop the card's scenario, plot and relationships
 * (or fold only personally-relevant details into Background); write all sections,
 * including full measurements in Appearance and a detailed Bio.
 */
export function characterCardImportSystemPrompt(nsfw: boolean): string {
  return renderPrompt(PROMPTS.character.cardImportSystemPrompt, characterPromptVars(nsfw));
}

/* ------------------------------------------------------------ model output */

function containsUserPlaceholder(value: unknown): boolean {
  if (typeof value === 'string') return USER_PLACEHOLDER.test(value);
  if (Array.isArray(value)) return value.some(containsUserPlaceholder);
  if (isRecord(value)) return Object.values(value).some(containsUserPlaceholder);
  return false;
}

function parseGeneratedCharacterInternal(reply: string): CharacterBible {
  if (!containsJsonObject(reply)) throw new CharacterImportError('The model did not return JSON.');
  let raw: unknown;
  try {
    raw = JSON.parse(stripToJsonObject(reply)) as unknown;
  } catch {
    throw new CharacterImportError('The model returned invalid JSON.');
  }
  if (!isRecord(raw))
    throw new CharacterImportError('The model did not return a character object.');
  const source = isRecord(raw.bible) ? raw.bible : raw;
  const bible = normalizeBible(source);
  if (containsUserPlaceholder(bible)) {
    throw new CharacterImportError(
      'The reply still contained a {{user}} placeholder — the character must not reference the card’s user or a pre-existing relationship with the protagonist.',
    );
  }
  // Stat preference is required from the model as a single stat; if it is absent or invalid, default to Charm.
  if (bible.statPreference === null) bible.statPreference = 'charm';
  const errors = validateBible(bible);
  if (hasErrors(errors)) {
    throw new CharacterImportError(
      `The character is missing required fields: ${Object.values(errors).slice(0, 3).join(' ')}`,
    );
  }
  return bible;
}

/** Parse a model's JSON reply ({ bible: {...} } or flat fields) into a valid Character Bible. */
export function parseGeneratedCharacter(reply: string): CharacterBible {
  return parseGeneratedCharacterInternal(reply);
}
