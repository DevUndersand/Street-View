/**
 * Model JSON extraction + conservative repair helper.
 *
 * LLMs often wrap a JSON object in prose or markdown, and occasionally drop a
 * trailing closing brace/bracket. Before evaluating a response, isolate the
 * first complete braced object (ignoring braces inside JSON strings), or append
 * any missing closing delimiters when the reply ends before closing them.
 */
const JSON_OBJECT_PATTERN = /\{[\s\S]*\}/;

/** Whether the response contains a braced object body. */
export function containsJsonObject(text: string): boolean {
  return JSON_OBJECT_PATTERN.test(text);
}

/**
 * Slice from the first `{` to its matching closing `}`. When no braced object
 * is present the trimmed text is returned unchanged so callers can report
 * their usual invalid/object-shape errors.
 *
 * If the object runs to the end of the reply with unclosed `{`/`[` delimiters
 * (a common truncated-reply shape, e.g. a missing final `}`), the missing
 * closers are appended in reverse order before returning so JSON.parse can
 * recover the reply. Braces inside strings (such as `{{city}}`) and escaped
 * quotes are ignored while scanning. Responses truncated inside a string or
 * with unescaped quotes remain untouched for the normal repair-retry flow.
 */
export function stripToJsonObject(text: string): string {
  const trimmed = text.trim();
  const start = text.indexOf('{');
  if (start < 0) return trimmed;

  const closers: string[] = [];
  let inString = false;
  let escaped = false;

  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === '{') {
      closers.push('}');
      continue;
    }
    if (char === '[') {
      closers.push(']');
      continue;
    }
    if (char === '}' || char === ']') {
      if (closers.length === 0 || closers[closers.length - 1] !== char) {
        return text.slice(start);
      }
      closers.pop();
      if (closers.length === 0) return text.slice(start, index + 1);
    }
  }

  const body = text.slice(start);
  if (inString) return body;
  return body + closers.reverse().join('');
}
