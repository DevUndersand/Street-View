import { describe, expect, it } from 'vitest';
import {
  KINETIC_COLORS,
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

  it('resolves the location accent override without changing Primary, Secondary, Action, or Text', () => {
    // Off: location accent is ignored.
    expect(resolveUiColors(KINETIC_COLORS, '#e0a066', false)).toEqual(KINETIC_COLORS);
    // On: a valid location accent replaces only the Accent role.
    expect(resolveUiColors(KINETIC_COLORS, '#e0a066', true)).toEqual({
      ...KINETIC_COLORS,
      accent: '#e0a066',
    });
    // On with no/invalid location accent: falls back to the profile's own Accent.
    expect(resolveUiColors(KINETIC_COLORS, null, true)).toEqual(KINETIC_COLORS);
    expect(resolveUiColors(KINETIC_COLORS, 'not-a-color', true)).toEqual(KINETIC_COLORS);
  });

  it('computes WCAG contrast ratios', () => {
    expect(contrastRatio('#ffffff', '#000000')).toBeCloseTo(21, 1);
    expect(contrastRatio('#e0a066', '#e0a066')).toBeCloseTo(1, 5);
    expect(contrastRatio(KINETIC_COLORS.text, KINETIC_COLORS.primary)).toBeGreaterThan(7);
    expect(contrastRatio(LANTERN_COLORS.text, LANTERN_COLORS.primary)).toBeGreaterThan(7);
  });

  it('derives the Kinetic and Lantern tokens from all five color roles', () => {
    const kinetic = deriveThemeTokens(KINETIC_COLORS);
    expect(kinetic['--color-primary']).toBe('#081024');
    expect(kinetic['--color-accent']).toBe('#38bdf8');
    expect(kinetic['--color-secondary']).toBe('#f43f5e');
    expect(kinetic['--color-action']).toBe('#a3e635');
    expect(kinetic['--color-text']).toBe('#f3f7ff');
    expect(kinetic['--bg']).toBe('#081024');
    expect(kinetic['--panel']).toBe(mix('#081024', '#f3f7ff', 0.05));
    expect(kinetic['--ink']).toBe('#f3f7ff');
    expect(kinetic['--amber']).toBe('#38bdf8');
    expect(kinetic['--secondary']).toBe('#f43f5e');
    expect(kinetic['--action']).toBe('#a3e635');
    expect(kinetic['--on-accent']).toBe('#07111e');
    expect(kinetic['--on-action']).toBe('#07111e');
    expect(Object.keys(kinetic).every((key) => key.startsWith('--'))).toBe(true);

    const lantern = deriveThemeTokens(LANTERN_COLORS);
    expect(lantern['--amber-soft']).toBe('rgba(224, 160, 102, 0.15)');
    expect(lantern['--line']).toBe('rgba(241, 233, 221, 0.18)');
  });

  it('applies the derived tokens onto an element', () => {
    const root = document.createElement('div');
    applyThemeToDocument(
      {
        primary: '#f4efe6',
        accent: '#b4531f',
        secondaryAccent: '#be185d',
        actionAccent: '#15803d',
        text: '#1c1712',
      },
      root,
    );
    expect(root.style.colorScheme).toBe('light');
    expect(root.style.getPropertyValue('--bg')).toBe('#f4efe6');
    expect(root.style.getPropertyValue('--ink')).toBe('#1c1712');
    expect(root.style.getPropertyValue('--ink-rgb')).toBe('28, 23, 18');
    expect(root.style.getPropertyValue('--secondary')).toBe('#be185d');
    expect(root.style.getPropertyValue('--action')).toBe('#15803d');
    expect(root.style.getPropertyValue('--panel')).toBe(mix('#f4efe6', '#1c1712', 0.05));
    // Daylight adapts semantic colors and faint text for readable contrast on light backgrounds.
    expect(contrastRatio(root.style.getPropertyValue('--red'), '#f4efe6')).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrastRatio(root.style.getPropertyValue('--green'), '#f4efe6')).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(
      contrastRatio(root.style.getPropertyValue('--ink-faint'), '#f4efe6'),
    ).toBeGreaterThanOrEqual(4.5);
    // The white paper theme picks readable button text for its dark accent.
    expect(['#07111e', '#ffffff']).toContain(root.style.getPropertyValue('--on-accent'));
  });
});
