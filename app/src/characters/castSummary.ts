/**
 * Cast summary - a short, cast-only snapshot of one major character, generated
 * during the New Game Generate pass and updated during play after scenes the
 * character was in. It is not part of the shared CharacterBible/library files.
 */
import { tagCityName } from '@/city/cityTag';

/** Generous safety cap; the prompt asks for roughly three sentences, no strict count. */
export const CAST_SUMMARY_MAX = 1000;

/** Trim, collapse whitespace, tag literal city names and clamp a cast summary. */
export function normalizeCastSummary(value: unknown, cityName?: string): string {
  if (typeof value !== 'string') return '';
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const tagged = cityName ? tagCityName(text, cityName) : tagCityName(text);
  return tagged.slice(0, CAST_SUMMARY_MAX);
}
