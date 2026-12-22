import type { Settings } from '@/schemas';
import { Toggle } from '@/components/ui/Toggle';
import styles from './RolePlaySection.module.css';

interface RolePlaySectionProps {
  settings: Pick<Settings, 'nsfw' | 'suggestedReplies' | 'previewSummaries'>;
  onChange: (patch: Partial<Settings>) => void;
}

interface FlagRow {
  key: 'nsfw' | 'suggestedReplies' | 'previewSummaries';
  title: string;
  description: string;
}

const ROWS: readonly FlagRow[] = [
  {
    key: 'nsfw',
    title: 'NSFW content',
    description:
      'Off keeps the story PG-13: romantic tension, kissing and fade-to-black, never explicit. On allows mature, explicit content when it fits the characters, consent and tone.',
  },
  {
    key: 'suggestedReplies',
    title: 'Suggested replies',
    description:
      'Show three suggested actions on scene openers and after every beat (number keys 1–3). Off leaves free text as the way to act in a scene; home suggestions are unaffected.',
  },
  {
    key: 'previewSummaries',
    title: 'Preview & edit scene summaries',
    description:
      'Pause before a scene or message summary applies so you can review and edit the recap, time, money, skills and relationship changes — or discard them. Off applies summaries automatically.',
  },
];

/** Role-play tab: NSFW, suggested replies, preview & edit summaries. */
export function RolePlaySection({ settings, onChange }: RolePlaySectionProps) {
  return (
    <div className={styles.card}>
      {ROWS.map((row) => {
        const titleId = `flag-${row.key}-title`;
        const descId = `flag-${row.key}-desc`;
        return (
          <div key={row.key} className={styles.row}>
            <div className={styles.copy}>
              <span id={titleId} className={styles.rowTitle}>
                {row.title}
              </span>
              <span id={descId} className={styles.rowDesc}>
                {row.description}
              </span>
            </div>
            <Toggle
              checked={settings[row.key]}
              onChange={(next) => onChange({ [row.key]: next })}
              labelledBy={titleId}
              describedBy={descId}
            />
          </div>
        );
      })}
    </div>
  );
}
