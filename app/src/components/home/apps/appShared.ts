import type { GameSave } from '@/repositories/saveRepo';
import { statQuality, type Stats } from '@/wizard/setup';

export { avatarStyle } from '@/ui/avatarStyle';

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
