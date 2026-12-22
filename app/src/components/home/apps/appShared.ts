import type { CSSProperties } from 'react';
import type { GameSave } from '@/repositories/saveRepo';
import { mix, normalizeHex, relativeLuminance } from '@/ui/theme';
import { statQuality, type Stats } from '@/wizard/setup';

export interface AppProps {
  save: GameSave;
  cityName: string;
  onSave?: (next: GameSave) => Promise<void>;
}

export const STAT_ROWS = [
  ['fitness', 'Fitness'],
  ['appearance', 'Appearance'],
  ['smarts', 'Smarts'],
  ['charm', 'Charm'],
] as const satisfies readonly (readonly [keyof Stats, string])[];

const QUALITY_LABELS: Record<string, string> = {
  bad: 'Bad',
  average: 'Average',
  decent: 'Decent',
  good: 'Good',
  excellent: 'Excellent',
  best: 'Best',
};

export function qualityLabel(value: number): string {
  const quality = statQuality(value);
  return QUALITY_LABELS[quality] ?? quality;
}

export function avatarStyle(accentColor: string): CSSProperties {
  const base = normalizeHex(accentColor) ?? '#e0a066';
  return {
    background: `linear-gradient(155deg, ${mix(base, '#ffffff', 0.18)}, ${mix(base, '#000000', 0.3)})`,
    color: relativeLuminance(base) > 0.46 ? '#0d1217' : '#f7efe4',
  };
}
