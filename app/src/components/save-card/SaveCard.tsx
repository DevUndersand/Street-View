import type { SaveCardData } from '@/store/gameStore';
import { formatAffinity, formatMoney, timeAgo } from '@/lib/format';
import styles from './SaveCard.module.css';

interface SaveCardProps {
  save: SaveCardData;
  onContinue?: () => void;
  disabled?: boolean;
}

/** One recent-save card: title, badges, protagonist/place, cash, excerpt, cast chips, timestamp. */
export function SaveCard({ save, onContinue, disabled = false }: SaveCardProps) {
  const { title, protagonist, place, cash, excerpt, cast, latest, ended, midChoice } = save;

  return (
    <article
      className={`${styles.card} ${latest ? styles.latest : ''}`}
      aria-label={`Save: ${title}`}
    >
      <header className={styles.head}>
        <h3 className={styles.title}>{title}</h3>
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

      {cast.length > 0 && (
        <ul className={styles.cast} aria-label="Present cast">
          {cast.map((member) => {
            const tone =
              member.affinity > 0
                ? styles.affPos
                : member.affinity < 0
                  ? styles.affNeg
                  : styles.affZero;
            return (
              <li key={member.name} className={styles.chip}>
                <span className={styles.chipName}>{member.name}</span>
                {member.mood && <span className={styles.chipMood}>{member.mood}</span>}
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
        <span>
          <span className={styles.cash}>{formatMoney(cash)}</span>
        </span>
        <span>{timeAgo(save.updatedAt)}</span>
      </footer>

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
    </article>
  );
}
