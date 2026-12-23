import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useModalFocusTrap } from '@/components/ui/useModalFocusTrap';
import styles from './SceneLoadingScreen.module.css';

const EXIT_MS = 320;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export interface SceneLoadingError {
  message: string;
  onRetry: () => void;
  onBack: () => void;
  onOpenSettings: () => void;
}

interface SceneLoadingScreenProps {
  /** Current loading step text, or null when loading has finished. */
  label: string | null;
  /** End-scene summary failure shown with Retry / Settings / Back to scene. */
  error?: SceneLoadingError | null;
}

/**
 * Full-screen loading screen shown while the scene-request pipeline runs.
 * Rendered through a portal over the whole viewport, fades/scales in when a
 * step starts, animates between steps, and plays an exit fade/slide over the
 * incoming scene page before unmounting. Also hosts the end-scene error state.
 */
export function SceneLoadingScreen({ label, error = null }: SceneLoadingScreenProps) {
  const [lastShownLabel, setLastShownLabel] = useState<string | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  useModalFocusTrap(errorRef, Boolean(error), error?.onBack);

  useEffect(() => {
    if (error) {
      setLastShownLabel(null);
      return;
    }
    if (label !== null) {
      setLastShownLabel(label);
      return;
    }
    if (lastShownLabel === null) return;
    if (prefersReducedMotion()) {
      setLastShownLabel(null);
      return;
    }
    const timer = window.setTimeout(() => setLastShownLabel(null), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [label, error, lastShownLabel]);

  const displayLabel = label ?? lastShownLabel;
  if (!error && displayLabel === null) return null;
  const closing = !error && label === null;

  if (error) {
    return createPortal(
      <div
        ref={errorRef}
        data-modal-dialog="true"
        tabIndex={-1}
        className={`${styles.overlay} ${styles.errorOverlay} ${styles.opening}`}
        role="alertdialog"
        aria-modal="true"
        aria-label="Scene summary error"
      >
        <div className={styles.errorCard}>
          <span className={styles.errorKicker}>End scene</span>
          <h2 className={styles.errorTitle}>The scene summary could not be written.</h2>
          <p className={styles.errorText}>{error.message}</p>
          <div className={styles.errorActions}>
            <button type="button" className={styles.errorGhost} onClick={error.onBack}>
              Back to scene
            </button>
            <button type="button" className={styles.errorGhost} onClick={error.onOpenSettings}>
              Settings
            </button>
            <button type="button" className={styles.errorPrimary} onClick={error.onRetry}>
              Retry
            </button>
          </div>
        </div>
      </div>,
      document.body,
    );
  }

  return createPortal(
    <div
      className={`${styles.overlay} ${closing ? styles.closing : styles.opening}`}
      role="status"
      aria-live="polite"
      aria-label="Loading scene"
    >
      <div key={displayLabel} className={styles.card}>
        <span className={styles.spinner} aria-hidden="true" />
        <span className={styles.label}>{displayLabel}</span>
      </div>
    </div>,
    document.body,
  );
}
