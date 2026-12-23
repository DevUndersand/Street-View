import type { CSSProperties } from 'react';
import { mix, normalizeHex, relativeLuminance } from '@/ui/theme';

/**
 * Derive a gradient background and readable foreground ink for a character
 * avatar or portrait fallback tile from an accent color.
 */
export function avatarStyle(accentColor: string, fallbackHex = '#e0a066'): CSSProperties {
  const base = normalizeHex(accentColor) ?? fallbackHex;
  return {
    background: `linear-gradient(155deg, ${mix(base, '#ffffff', 0.18)}, ${mix(base, '#000000', 0.3)})`,
    color: relativeLuminance(base) > 0.46 ? '#0d1217' : '#f7efe4',
  };
}
