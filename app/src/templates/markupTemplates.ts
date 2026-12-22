/**
 * Markup templates for scene context blocks (config/templates.json).
 *
 * Templates are plain Markdown with `{{placeholder}}` expressions. Lines that
 * are only `[bracketed notes]` are implementation comments and are not emitted.
 * Supported expressions:
 *   {{path.to.value}}
 *   {{map[key]}}               (key may be a loop variable or quoted literal)
 *   {{condition ? "a" : "b"}}  (condition/branches are paths or quoted strings)
 *
 * Blank optional values are rendered as invisible markers, then omitted along
 * with their adjacent separators, empty list fields and empty sections.
 */
import templatesConfig from '../../config/templates.json';

export const MARKUP_TEMPLATES = templatesConfig;

export type MarkupContext = Record<string, unknown>;

export interface MarkupDirectiveLoop {
  /** Case-insensitive substring identifying the bracket comment that starts this loop. */
  directiveIncludes: string;
  items: readonly MarkupContext[];
}

export interface MarkupLineLoop {
  /** Every placeholder name here must appear on a line for it to repeat. */
  placeholders: readonly string[];
  items: readonly MarkupContext[];
  /** Optional line emitted in place of the repeating line when `items` is empty. */
  emptyOutput?: string;
}

export interface MarkupRenderOptions {
  directiveLoops?: readonly MarkupDirectiveLoop[];
  lineLoops?: readonly MarkupLineLoop[];
  /** Return true to drop a line after author notes are stripped. */
  omitLines?: readonly ((line: string, context: MarkupContext) => boolean)[];
}

const MISSING = '\uE000';
const PLACEHOLDER_RE = /\{\{\s*([^{}]+?)\s*\}\}/g;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function lookup(key: string, context: MarkupContext, scope?: MarkupContext): unknown {
  if (scope && Object.prototype.hasOwnProperty.call(scope, key)) return scope[key];
  return Object.prototype.hasOwnProperty.call(context, key) ? context[key] : undefined;
}

function resolveBracketKey(rawKey: string, context: MarkupContext, scope?: MarkupContext): string {
  const trimmed = rawKey.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  if (scope && Object.prototype.hasOwnProperty.call(scope, trimmed)) {
    return String(scope[trimmed]);
  }
  if (Object.prototype.hasOwnProperty.call(context, trimmed)) {
    return String(context[trimmed]);
  }
  return trimmed;
}

function resolvePath(path: string, context: MarkupContext, scope?: MarkupContext): unknown {
  const source = path.trim();
  let index = 0;
  let current: unknown;
  let first = true;
  while (index < source.length) {
    const char = source[index];
    if (char === '.') {
      index += 1;
      continue;
    }
    if (char === '[') {
      const close = source.indexOf(']', index + 1);
      if (close < 0) return undefined;
      const key = resolveBracketKey(source.slice(index + 1, close), context, scope);
      current = isRecord(current) ? current[key] : undefined;
      index = close + 1;
      continue;
    }
    let end = index;
    while (end < source.length && /[A-Za-z0-9_$]/.test(source[end] ?? '')) end += 1;
    if (end === index) break;
    const key = source.slice(index, end);
    if (first) {
      current = lookup(key, context, scope);
      first = false;
    } else {
      current = isRecord(current) ? current[key] : undefined;
    }
    index = end;
  }
  return current;
}

function valueToText(value: unknown): string {
  if (value === null || value === undefined) return MISSING;
  if (typeof value === 'string') return value.trim() === '' ? MISSING : value;
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : MISSING;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return MISSING;
}

function literalOrPath(branch: string, context: MarkupContext, scope?: MarkupContext): string {
  const trimmed = branch.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1);
  }
  return valueToText(resolvePath(trimmed, context, scope));
}

function evaluateExpression(
  expression: string,
  context: MarkupContext,
  scope?: MarkupContext,
): string {
  const trimmed = expression.trim();
  const question = trimmed.indexOf('?');
  if (question >= 0) {
    const condition = trimmed.slice(0, question).trim();
    const rest = trimmed.slice(question + 1);
    let quote: string | null = null;
    let colon = -1;
    for (let i = 0; i < rest.length; i += 1) {
      const char = rest[i];
      if (quote) {
        if (char === quote) quote = null;
      } else if (char === '"' || char === "'") {
        quote = char;
      } else if (char === ':') {
        colon = i;
        break;
      }
    }
    if (colon >= 0) {
      const truthy = Boolean(resolvePath(condition, context, scope));
      const branch = truthy ? rest.slice(0, colon) : rest.slice(colon + 1);
      return literalOrPath(branch, context, scope);
    }
  }
  return valueToText(resolvePath(trimmed, context, scope));
}

/**
 * Omit blank optional values along with their adjacent punctuation, and drop
 * parenthesized optional segments such as `(27, she/her, Birthday: ...)`.
 */
function cleanOptionalMarkers(body: string): string {
  let cleaned = body.replace(/\(([^()]*)\)/g, (whole, inner: string) => {
    if (!inner.includes(MISSING)) return whole;
    const kept = inner
      .split(/,\s*/)
      .map((part) => part.trim())
      .filter((part) => {
        if (!part.includes(MISSING)) return part.length > 0;
        const remaining = part
          .replaceAll(MISSING, '')
          .replace(/^[A-Za-z][A-Za-z &/]*:\s*/, '')
          .trim();
        return remaining.length > 0;
      });
    return kept.length > 0 ? `(${kept.join(', ')})` : '';
  });

  const separatorCleanups: [RegExp, string][] = [
    [/[ \t]*—[ \t]*\uE000/g, ''],
    [/\uE000[ \t]*—[ \t]*/g, ''],
    [/[ \t]*\|[ \t]*\uE000/g, ''],
    [/\uE000[ \t]*\|[ \t]*/g, ''],
    [/,[ \t]*\uE000/g, ''],
    [/\uE000[ \t]*,[ \t]*/g, ''],
    [/[ \t]*:[ \t]*\uE000/g, ':'],
    [/[ \t]*\uE000[ \t]*/g, ''],
  ];
  for (const [pattern, replacement] of separatorCleanups) {
    cleaned = cleaned.replace(pattern, replacement);
  }
  cleaned = cleaned.replace(/[ \t]+:/g, ':');
  cleaned = cleaned.replace(/\(\s*\)/g, '');
  cleaned = cleaned.replace(/[ \t]{2,}/g, ' ');
  return cleaned.trimEnd();
}

function isEmptyFieldBody(body: string): boolean {
  const trimmed = body.trim();
  if (/^[*-]\s*$/.test(trimmed)) return true;
  if (/^[*-]\s+\*\*[^*]+\*\*$/.test(trimmed)) return true;
  if (/^[*-]\s+[^:*][^:]*:\s*$/.test(trimmed)) return true;
  return false;
}

const AUTHOR_NOTE_RE = /[ \t]*\*\([^)]*\)\*/g;

function renderTemplateLine(
  line: string,
  context: MarkupContext,
  scope: MarkupContext | undefined,
  options: MarkupRenderOptions,
): string | null {
  const cleanedNotes = line.replace(AUTHOR_NOTE_RE, '');
  if (options.omitLines?.some((predicate) => predicate(cleanedNotes, context))) return null;

  const indentMatch = cleanedNotes.match(/^[ \t]*/);
  const indent = indentMatch ? indentMatch[0] : '';
  const body = cleanedNotes.slice(indent.length);
  let sawPlaceholder = false;
  let rendered = body.replace(PLACEHOLDER_RE, (_match, expression: string) => {
    sawPlaceholder = true;
    return evaluateExpression(expression, context, scope);
  });
  if (!sawPlaceholder) return `${indent}${body.trimEnd()}`;
  rendered = cleanOptionalMarkers(rendered);
  if (!rendered.trim()) return null;
  if (isEmptyFieldBody(rendered)) return null;
  return `${indent}${rendered}`;
}

function removeEmptySections(lines: string[]): string[] {
  const output = [...lines];
  let index = 0;
  while (index < output.length) {
    const trimmed = (output[index] ?? '').trim();
    const heading = trimmed.match(/^(#{1,6})\s/);
    if (heading) {
      const level = heading[1]!.length;
      let hasContent = false;
      for (let scan = index + 1; scan < output.length; scan += 1) {
        const next = (output[scan] ?? '').trim();
        const nextHeading = next.match(/^(#{1,6})\s/);
        if (nextHeading && nextHeading[1]!.length <= level) break;
        if (next !== '') {
          hasContent = true;
          break;
        }
      }
      if (!hasContent) {
        output.splice(index, 1);
        continue;
      }
    }
    index += 1;
  }
  return output;
}

/** Render one configured markup template with optional directive/line repeats. */
export function renderMarkupTemplate(
  template: string,
  context: MarkupContext,
  options: MarkupRenderOptions = {},
): string {
  const lines = template.replace(/\r\n?/g, '\n').split('\n');
  const output: string[] = [];
  const directiveLoops = options.directiveLoops ?? [];
  const lineLoops = options.lineLoops ?? [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const trimmed = line.trim();

    if (/^\[.*\]$/.test(trimmed)) {
      const directive = trimmed.toLowerCase();
      const loop = directiveLoops.find((candidate) =>
        directive.includes(candidate.directiveIncludes.toLowerCase()),
      );
      if (loop) {
        let end = index + 1;
        while (end < lines.length) {
          const next = lines[end] ?? '';
          const nextTrimmed = next.trim();
          if (nextTrimmed === '' || /^\[.*\]$/.test(nextTrimmed) || /^#{1,6}\s/.test(nextTrimmed)) {
            break;
          }
          end += 1;
        }
        for (const item of loop.items) {
          for (let inner = index + 1; inner < end; inner += 1) {
            const rendered = renderTemplateLine(lines[inner] ?? '', context, item, options);
            if (rendered !== null) output.push(rendered);
          }
        }
        index = end - 1;
        continue;
      }
      // Other bracket lines are implementation comments only.
      continue;
    }

    const lineLoop = lineLoops.find((candidate) =>
      candidate.placeholders.every((placeholder) =>
        new RegExp(`\\{\\{\\s*${placeholder}\\s*\\}\\}`).test(line),
      ),
    );
    if (lineLoop) {
      if (lineLoop.items.length === 0) {
        if (lineLoop.emptyOutput !== undefined) output.push(lineLoop.emptyOutput);
        continue;
      }
      for (const item of lineLoop.items) {
        const rendered = renderTemplateLine(line, context, item, options);
        if (rendered !== null) output.push(rendered);
      }
      continue;
    }

    const rendered = renderTemplateLine(line, context, undefined, options);
    if (rendered !== null) output.push(rendered);
  }

  return removeEmptySections(output)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
