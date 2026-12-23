import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  KINETIC_COLORS,
  LANTERN_COLORS,
  defaultActionAccent,
  defaultSecondaryAccent,
  deriveThemeTokens,
  type UiColors,
  type UiSettings,
} from './theme';

/**
 * Keeps the inline theme bootstrap in index.html in sync with src/ui/theme.ts:
 * the script is executed against a stub document/localStorage and its token
 * writes must match deriveThemeTokens() exactly.
 */
function runBootstrap(stored: string | null): Record<string, string> {
  const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
  const match = /<script>([\s\S]*?)<\/script>/.exec(html);
  if (!match || !match[1]) throw new Error('inline bootstrap script not found in index.html');
  const writes: Record<string, string> = {};
  const localStorageStub = { getItem: (key: string) => (key === 'lantern.ui.v1' ? stored : null) };
  const documentStub = {
    documentElement: {
      style: {
        setProperty: (name: string, value: string) => {
          writes[name] = value;
        },
      },
    },
  };
  new Function('localStorage', 'document', match[1])(localStorageStub, documentStub);
  return writes;
}

function storedSettings(
  activeId: string,
  colors: Partial<UiColors>,
  extra: Partial<UiSettings> = {},
): string {
  return JSON.stringify({
    schemaVersion: 1,
    activeProfileId: activeId,
    profiles: [{ id: activeId, name: 'Test', colors, updatedAt: 1 }],
    ...extra,
  });
}

describe('index.html theme bootstrap', () => {
  it('derives exactly the same tokens as theme.ts for Kinetic and Lantern', () => {
    expect(runBootstrap(storedSettings('kinetic', KINETIC_COLORS))).toEqual(
      deriveThemeTokens(KINETIC_COLORS),
    );
    expect(runBootstrap(storedSettings('lantern', LANTERN_COLORS))).toEqual(
      deriveThemeTokens(LANTERN_COLORS),
    );
  });

  it('matches theme.ts for a dark custom profile, a light profile, and legacy 3-color profiles', () => {
    const ocean: UiColors = {
      primary: '#06202b',
      accent: '#38bdf8',
      secondaryAccent: '#f472b6',
      actionAccent: '#34d399',
      text: '#e6f4fb',
    };
    expect(runBootstrap(storedSettings('p1', ocean))).toEqual(deriveThemeTokens(ocean));

    const paper: UiColors = {
      primary: '#f4efe6',
      accent: '#b4531f',
      secondaryAccent: '#be185d',
      actionAccent: '#15803d',
      text: '#1c1712',
    };
    expect(runBootstrap(storedSettings('p2', paper))).toEqual(deriveThemeTokens(paper));

    // Legacy 3-color profile without secondaryAccent / actionAccent.
    expect(
      runBootstrap(
        storedSettings('p3', { primary: '#0b1014', accent: '#e0a066', text: '#f1e9dd' }),
      ),
    ).toEqual(
      deriveThemeTokens({
        primary: '#0b1014',
        accent: '#e0a066',
        secondaryAccent: defaultSecondaryAccent('#0b1014'),
        actionAccent: defaultActionAccent('#0b1014'),
        text: '#f1e9dd',
      }),
    );
  });

  it('writes nothing when storage is missing, malformed or points at a missing profile', () => {
    expect(runBootstrap(null)).toEqual({});
    expect(runBootstrap('{not json')).toEqual({});
    expect(runBootstrap(JSON.stringify({ activeProfileId: 'nope', profiles: [] }))).toEqual({});
    expect(
      runBootstrap(
        JSON.stringify({
          activeProfileId: 'p1',
          profiles: [{ id: 'p1', colors: { primary: 'bad' } }],
        }),
      ),
    ).toEqual({});
  });
});
