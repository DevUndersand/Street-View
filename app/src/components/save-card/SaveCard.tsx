import type { SaveCardData } from '@/store/gameStore';
import { formatAffinity, formatMoney, timeAgo } from '@/lib/format';
import styles from './SaveCard.module.css';

interface SaveCardProps {
  save: SaveCardData;
  /** Optional 1-based slot index shown in the Main Menu tray. */
  slotIndex?: number;
  onContinue?: () => void;
  disabled?: boolean;
}

/** One save card: slot tag, badges, title, protagonist/place, excerpt, cast ledger, cash, timestamp. */
export function SaveCard({ save, slotIndex, onContinue, disabled = false }: SaveCardProps) {
  const { title, protagonist, place, cash, excerpt, cast, latest, ended, midChoice } = save;
  const slotLabel = slotIndex !== undefined ? `SLOT // 0${slotIndex}` : null;

  return (
    <article
      className={`${styles.card} ${latest ? styles.latest : ''}`}
      aria-label={`Save: ${title}`}
    >
      <div className={styles.topBlock}>
        <header className={styles.head}>
          <div className={styles.titleWrap}>
            {slotLabel && <span className={styles.slotTag}>{slotLabel}</span>}
            <h3 className={styles.title}>{title}</h3>
          </div>
          <div className={styles.badges}>
            {latest && <span className={`${styles.badge} ${styles.badgeLatest}`}>Latest save</span>}
            {ended && <span className={`${styles.badge} ${styles.badgeEnded}`}>Ended</span>}
            {midChoice && <span className={`${styles.badge} ${styles.badgeMid}`}>Mid-choice</span>}
          </div>
        </header>

        <p className={styles.meta}>
          <span>
            <strong>{protagonist}</strong>
          </span>
          <span className={styles.sep} aria-hidden="true">
            ·
          </span>
          <span>{place}</span>
        </p>

        {excerpt && <p className={styles.excerpt}>{excerpt}</p>}
      </div>

      <div className={styles.bottomBlock}>
        {cast.length > 0 && (
          <ul className={styles.cast} aria-label="Present cast">
            {cast.map((member, index) => {
              const tone =
                member.affinity > 0
                  ? styles.affPos
                  : member.affinity < 0
                    ? styles.affNeg
                    : styles.affZero;
              return (
                <li key={`${index}-${member.name}`} className={styles.chip}>
                  <span className={styles.chipLeft}>
                    <span className={styles.chipName}>{member.name}</span>
                    {member.mood && <span className={styles.chipMood}>/{member.mood}</span>}
                  </span>
                  <span
                    className={`${styles.aff} ${tone}`}
                    title={`Affinity ${formatAffinity(member.affinity)}`}
                  >
                    {formatAffinity(member.affinity)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}

        <footer className={styles.foot}>
          <span className={styles.footMeta}>
            <span className={styles.cash}>{formatMoney(cash)}</span>
            <span className={styles.sep} aria-hidden="true">
              ·
            </span>
            <span>{timeAgo(save.updatedAt)}</span>
          </span>
          {onContinue && (
            <button
              type="button"
              className={styles.continueBtn}
              disabled={disabled}
              onClick={onContinue}
            >
              Continue this save
            </button>
          )}
        </footer>
      </div>
    </article>
  );
}
