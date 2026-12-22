import { describe, expect, it } from 'vitest';
import {
  LANTERN_COLORS,
  applyThemeToDocument,
  contrastRatio,
  deriveThemeTokens,
  mix,
  normalizeHex,
  normalizeHex6,
  resolveUiColors,
  withAlpha,
} from './theme';

describe('theme helpers', () => {
  it('normalizes valid 3- and 6-digit hex input and rejects malformed values', () => {
    expect(normalizeHex('#ABC')).toBe('#aabbcc');
    expect(normalizeHex('e0a066')).toBe('#e0a066');
    expect(normalizeHex('  #E0A066 ')).toBe('#e0a066');
    expect(normalizeHex('#12')).toBeNull();
    expect(normalizeHex('#12345')).toBeNull();
    expect(normalizeHex('nope')).toBeNull();
    expect(normalizeHex('')).toBeNull();
  });

  it('accepts only complete 6-digit hex for live typing', () => {
    expect(normalizeHex6('#ABCDEF')).toBe('#abcdef');
    expect(normalizeHex6('123456')).toBe('#123456');
    expect(normalizeHex6('#abc')).toBeNull();
    expect(normalizeHex6('#abcde')).toBeNull();
  });

  it('mixes colors and produces alpha strings', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mix('#0b1014', '#f1e9dd', 0)).toBe('#0b1014');
    expect(mix('#0b1014', '#f1e9dd', 1)).toBe('#f1e9dd');
    expect(withAlpha('#e0a066', 0.32)).toBe('rgba(224, 160, 102, 0.32)');
  });

  it('resolves the location accent override without changing Primary or Text', () => {
    // Off: location accent is ignored.
    expect(resolveUiColors(LANTERN_COLORS, '#38bdf8', false)).toEqual(LANTERN_COLORS);
    // On: a valid location accent replaces only the Accent role.
    expect(resolveUiColors(LANTERN_COLORS, '#38bdf8', true)).toEqual({
      primary: LANTERN_COLORS.primary,
      accent: '#38bdf8',
      text: LANTERN_COLORS.text,
    });
    // On with no/invalid location accent: falls back to the profile's own Accent.
    expect(resolveUiColors(LANTERN_COLORS, null, true)).toEqual(LANTERN_COLORS);
    expect(resolveUiColors(LANTERN_COLORS, 'not-a-color', true)).toEqual(LANTERN_COLORS);
  });

  it('computes WCAG contrast ratios', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 1);
    expect(contrastRatio('#e0a066', '#e0a066')).toBeCloseTo(1, 5);
    expect(contrastRatio(LANTERN_COLORS.text, LANTERN_COLORS.primary)).toBeGreaterThan(7);
  });

  it('derives the Lantern defaults from the three color roles', () => {
    const tokens = deriveThemeTokens(LANTERN_COLORS);
    expect(tokens['--color-primary']).toBe('#0b1014');
    expect(tokens['--color-accent']).toBe('#e0a066');
    expect(tokens['--color-text']).toBe('#f1e9dd');
    expect(tokens['--bg']).toBe('#0b1014');
    expect(tokens['--panel']).toBe(mix('#0b1014', '#f1e9dd', 0.05));
    expect(tokens['--ink']).toBe('#f1e9dd');
    expect(tokens['--amber']).toBe('#e0a066');
    expect(tokens['--amber-soft']).toBe('rgba(224, 160, 102, 0.12)');
    expect(tokens['--line']).toBe('rgba(241, 233, 221, 0.14)');
    expect(tokens['--on-accent']).toBe('#140c05');
    expect(Object.keys(tokens).every((key) => key.startsWith('--'))).toBe(true);
  });

  it('applies the derived tokens onto an element', () => {
    const root = document.createElement('div');
    applyThemeToDocument({ primary: '#f4efe6', accent: '#b4531f', text: '#1c1712' }, root);
    expect(root.style.getPropertyValue('--bg')).toBe('#f4efe6');
    expect(root.style.getPropertyValue('--ink')).toBe('#1c1712');
    expect(root.style.getPropertyValue('--ink-rgb')).toBe('28, 23, 18');
    expect(root.style.getPropertyValue('--panel')).toBe(mix('#f4efe6', '#1c1712', 0.05));
    // The white paper theme picks readable button text for its dark accent.
    expect(['#140c05', '#ffffff']).toContain(root.style.getPropertyValue('--on-accent'));
  });
});
