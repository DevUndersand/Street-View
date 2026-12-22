import { APP_INFO } from '@/app-info';
import { CityBackdrop } from '@/components/backdrop/CityBackdrop';
import {
  IconBook,
  IconContinue,
  IconFolder,
  IconGear,
  IconPin,
  IconPlus,
  IconUsers,
} from '@/components/icons';
import { SaveCard } from '@/components/save-card/SaveCard';
import { clearSetupSession, loadSetupSession } from '@/repositories/setupSessionRepo';
import { useGame } from '@/store/gameStore';
import { useUI } from '@/store/uiStore';
import styles from './MainMenu.module.css';

/** The rail shows at most this many recent saves. */
const RECENT_SAVE_LIMIT = 3;

/**
 * Main Menu — entry point and library hub.
 * Layout follows GDD §04: primary actions (Continue, New Game), secondary menus
 * (Load Game with count, City, Characters, Codex, Settings with engine dot) and a
 * right rail with library stats + up to three recent-save cards (or an empty state).
 * Actions are wired to screens in a later step; for now they are presentational.
 */
export function MainMenu() {
  const library = useGame((s) => s.library);
  const saves = useGame((s) => s.recentSaves);
  const engineConnected = useUI((s) => s.engineConnected);
  const busy = useUI((s) => s.busy);
  const openSettings = useUI((s) => s.openSettings);
  const setScreen = useUI((s) => s.setScreen);

  const recent = saves.slice(0, RECENT_SAVE_LIMIT);
  const saveCount = saves.length;
  const hasSaves = saveCount > 0;
  const saveWord = saveCount === 1 ? 'save' : 'saves';
  const hasSavedSetup = loadSetupSession() !== null;
  const setActiveSaveId = useGame((s) => s.setActiveSaveId);
  // Continue always loads the most recently updated save, regardless of which
  // save was last marked active.
  const mostRecentSave =
    saves.length > 0 ? ([...saves].sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null) : null;
  const continueSaveId = mostRecentSave?.id ?? null;

  const continueGame = (): void => {
    if (!continueSaveId) return;
    setActiveSaveId(continueSaveId);
    setScreen('game');
  };

  const continueSave = (saveId: string): void => {
    if (busy) return;
    setActiveSaveId(saveId);
    setScreen('game');
  };

  const startNewGame = (): void => {
    // A fresh New Game discards any saved in-progress setup.
    clearSetupSession();
    setScreen('setup');
  };

  return (
    <main className={styles.screen} aria-label="Street View main menu">
      <div className={styles.backdropLayer}>
        <CityBackdrop />
      </div>
      <div className={styles.veil} aria-hidden="true" />

      <div className={styles.layout}>
        <section className={styles.left}>
          <div className={styles.hero}>
            <h1 className={styles.title}>
              Street <em>View</em>
            </h1>

            <div className={styles.heroActions}>
              <button
                type="button"
                className={styles.btnPrimary}
                disabled={!continueSaveId || busy}
                title={continueSaveId ? undefined : 'No saved games yet'}
                onClick={continueGame}
              >
                <IconContinue />
                Continue
              </button>
              <button
                type="button"
                className={styles.btnSecondary}
                disabled={busy}
                onClick={startNewGame}
              >
                <IconPlus />
                New Game
              </button>
              {hasSavedSetup && (
                <button
                  type="button"
                  className={styles.btnSecondary}
                  disabled={busy}
                  onClick={() => setScreen('setup')}
                >
                  <IconContinue />
                  Resume New Game
                </button>
              )}
            </div>

            <nav className={styles.menuPanel} aria-label="Game menus">
              <button
                type="button"
                className={styles.menuRow}
                disabled={busy}
                aria-label={`Load Game (${saveCount} ${saveWord})`}
                onClick={() => setScreen('load')}
              >
                <IconFolder />
                <span className={styles.menuLabel}>Load Game</span>
                <span className={styles.menuMeta}>
                  <span className={`${styles.countBadge} ${hasSaves ? styles.countBadgeOn : ''}`}>
                    {saveCount}
                  </span>
                </span>
              </button>

              <button
                type="button"
                className={styles.menuRow}
                disabled={busy}
                onClick={() => setScreen('authoringCity')}
              >
                <IconPin />
                <span className={styles.menuLabel}>City</span>
                <span className={styles.chev} aria-hidden="true">
                  ›
                </span>
              </button>

              <button
                type="button"
                className={styles.menuRow}
                disabled={busy}
                onClick={() => setScreen('authoringCharacters')}
              >
                <IconUsers />
                <span className={styles.menuLabel}>Characters</span>
                <span className={styles.chev} aria-hidden="true">
                  ›
                </span>
              </button>

              <button
                type="button"
                className={styles.menuRow}
                disabled={busy}
                aria-label="Codex (reserved)"
              >
                <IconBook />
                <span className={styles.menuLabel}>Codex</span>
                <span className={styles.soon}>Reserved</span>
                <span className={styles.chev} aria-hidden="true">
                  ›
                </span>
              </button>

              <button
                type="button"
                className={styles.menuRow}
                disabled={busy}
                aria-label={`Settings (${engineConnected ? 'engine connected' : 'engine not connected'})`}
                onClick={openSettings}
              >
                <IconGear />
                <span className={styles.menuLabel}>Settings</span>
                <span className={styles.menuMeta}>
                  <span
                    className={`${styles.dot} ${engineConnected ? styles.dotOn : ''}`}
                    aria-hidden="true"
                  />
                  <span>{engineConnected ? 'Connected' : 'Not connected'}</span>
                </span>
              </button>
            </nav>
          </div>

          <footer className={styles.foot}>
            <span className={styles.footBrand}>
              {APP_INFO.name} <span className={styles.footVer}>v{APP_INFO.version}</span>
            </span>
            {busy && (
              <span className={styles.busy} role="status">
                <span className={styles.spinner} aria-hidden="true" />
                Working…
              </span>
            )}
          </footer>
        </section>

        <aside className={styles.rail} aria-label="Recent saves and library">
          <div className={styles.railPanel}>
            <div className={styles.railHead}>
              <h2 className={styles.railTitle}>Recent saves</h2>
              <span className={styles.railSub}>
                {hasSaves ? `Latest ${recent.length} played` : 'Library'}
              </span>
            </div>

            <div className={styles.stats}>
              <div className={styles.stat}>
                <span className={styles.statNum}>{library.places}</span>
                <span className={styles.statLabel}>Places</span>
              </div>
              <div className={styles.stat}>
                <span className={styles.statNum}>{library.characters}</span>
                <span className={styles.statLabel}>Characters</span>
              </div>
            </div>

            {recent.length > 0 ? (
              <div className={styles.saves}>
                {recent.map((save) => (
                  <SaveCard
                    key={save.id}
                    save={save}
                    disabled={busy}
                    onContinue={() => continueSave(save.id)}
                  />
                ))}
              </div>
            ) : (
              <div className={styles.empty}>
                <p className={styles.emptyTitle}>No saved stories yet</p>
                <p className={styles.emptyText}>
                  Start a new game and your saves will appear here — where you are, who is with you,
                  and how much is left in your pocket.
                </p>
              </div>
            )}
          </div>
        </aside>
      </div>
    </main>
  );
}
