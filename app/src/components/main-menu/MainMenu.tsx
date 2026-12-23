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
import { formatMoney, timeAgo } from '@/lib/format';
import { clearSetupSession, loadSetupSession } from '@/repositories/setupSessionRepo';
import { useGame } from '@/store/gameStore';
import { useUI } from '@/store/uiStore';
import styles from './MainMenu.module.css';

/** The recent-saves tray shows at most this many recent saves. */
const RECENT_SAVE_LIMIT = 3;

/**
 * Main Menu — Kinetic JRPG HUD × Modular Bento layout.
 * Top telemetry ticker, bento brand cell + oversized Continue hero block,
 * 5-module horizontal navigation dock, and a 3-column recent-saves tray.
 * Every surface and accent derives from the active UI color profile tokens.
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
      <div className={styles.speedlines} aria-hidden="true" />

      <div className={styles.wrap}>
        {/* 1. Telemetry ticker header */}
        <header className={styles.ticker}>
          <div className={styles.tickerLeft}>
            <span className={styles.brandTag}>
              <span>
                {APP_INFO.name} // v{APP_INFO.version}
              </span>
            </span>
            <span className={styles.cityLabel}>{APP_INFO.cityName}</span>
            <span className={styles.liveBadge}>
              <span
                className={`${styles.led} ${engineConnected ? styles.ledOn : ''}`}
                aria-hidden="true"
              />
              <span>{engineConnected ? 'Engine Ready' : 'Engine Offline'}</span>
            </span>
          </div>
          <div className={styles.tickerRight}>
            {busy ? (
              <span className={styles.busy} role="status">
                <span className={styles.spinner} aria-hidden="true" />
                Working…
              </span>
            ) : (
              <span className={styles.archiveTag}>Local archive</span>
            )}
          </div>
        </header>

        {/* 2. Top bento row: Brand cell + Oversized Continue hero */}
        <section className={styles.bentoTop}>
          <div className={styles.brandCell}>
            <div className={styles.brandSlash} aria-hidden="true" />
            <div className={styles.brandContent}>
              <div className={styles.brandEyebrow}>
                <span>Character-driven city RPG</span>
                <span className={styles.wardPill}>
                  <span>{APP_INFO.cityName}</span>
                </span>
              </div>

              <h1 className={styles.title}>
                Street <em>View</em>
              </h1>

              <div className={styles.brandFoot}>
                <p className={styles.tagline}>
                  Move in, build a life one scene at a time, and keep up with the city from your
                  apartment hub.
                </p>
                <div className={styles.statPair} aria-label="Library stats">
                  <div className={styles.statBox}>
                    <span className={styles.statNum}>{library.places}</span>
                    <span className={styles.statLabel}>Places</span>
                  </div>
                  <div className={styles.statBox}>
                    <span className={styles.statNum}>{library.characters}</span>
                    <span className={styles.statLabel}>Characters</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className={styles.actionCell}>
            <button
              type="button"
              className={styles.continueBlock}
              disabled={!continueSaveId || busy}
              aria-label="Continue"
              title={continueSaveId ? undefined : 'No saved games yet'}
              onClick={continueGame}
            >
              <div className={styles.cbTop}>
                <span>Primary action // Latest save</span>
                <span>{mostRecentSave ? timeAgo(mostRecentSave.updatedAt) : 'No saves'}</span>
              </div>
              <div className={styles.cbMain}>
                <span className={styles.cbTitle}>
                  <IconContinue />
                  Continue
                </span>
                <span className={styles.cbArrow} aria-hidden="true">
                  →
                </span>
              </div>
              <div className={styles.cbPreview}>
                {mostRecentSave
                  ? `${mostRecentSave.title} — ${mostRecentSave.protagonist} at ${mostRecentSave.place} · ${formatMoney(mostRecentSave.cash)}`
                  : 'No saved games yet — start a new game to move into the city.'}
              </div>
            </button>

            <div className={`${styles.secondaryActions} ${hasSavedSetup ? styles.two : ''}`}>
              <button
                type="button"
                className={styles.btnBlock}
                disabled={busy}
                aria-label="New Game"
                onClick={startNewGame}
              >
                <span className={styles.btnBlockInner}>
                  <IconPlus />
                  <span>New Game</span>
                </span>
                <span aria-hidden="true">↗</span>
              </button>
              {hasSavedSetup && (
                <button
                  type="button"
                  className={`${styles.btnBlock} ${styles.btnBlockDraft}`}
                  disabled={busy}
                  aria-label="Resume New Game"
                  onClick={() => setScreen('setup')}
                >
                  <span className={styles.btnBlockInner}>
                    <IconContinue />
                    <span>Resume New Game</span>
                  </span>
                  <span aria-hidden="true">↺</span>
                </button>
              )}
            </div>
          </div>
        </section>

        {/* 3. Horizontal 5-module navigation dock */}
        <nav className={styles.navDock} aria-label="Game menus">
          <button
            type="button"
            className={styles.dockItem}
            disabled={busy}
            aria-label={`Load Game (${saveCount} ${saveWord})`}
            onClick={() => setScreen('load')}
          >
            <div className={styles.dockTop}>
              <span className={styles.dockCode}>
                <IconFolder />
                01 / Slots
              </span>
              <span className={`${styles.dockTag} ${hasSaves ? styles.dockTagHot : ''}`}>
                {saveCount}
              </span>
            </div>
            <span className={styles.dockLabel}>Load Game</span>
          </button>

          <button
            type="button"
            className={styles.dockItem}
            disabled={busy}
            aria-label="City"
            onClick={() => setScreen('authoringCity')}
          >
            <div className={styles.dockTop}>
              <span className={styles.dockCode}>
                <IconPin />
                02 / Atlas
              </span>
              <span className={styles.dockTag}>{library.places} loc</span>
            </div>
            <span className={styles.dockLabel}>City</span>
          </button>

          <button
            type="button"
            className={styles.dockItem}
            disabled={busy}
            aria-label="Characters"
            onClick={() => setScreen('authoringCharacters')}
          >
            <div className={styles.dockTop}>
              <span className={styles.dockCode}>
                <IconUsers />
                03 / Roster
              </span>
              <span className={styles.dockTag}>{library.characters} cast</span>
            </div>
            <span className={styles.dockLabel}>Characters</span>
          </button>

          <button type="button" className={styles.dockItem} disabled aria-label="Codex (reserved)">
            <div className={styles.dockTop}>
              <span className={styles.dockCode}>
                <IconBook />
                04 / Archive
              </span>
              <span className={styles.dockTagMuted}>Reserved</span>
            </div>
            <span className={styles.dockLabel}>Codex</span>
          </button>

          <button
            type="button"
            className={styles.dockItem}
            disabled={busy}
            aria-label={`Settings (${engineConnected ? 'engine connected' : 'engine not connected'})`}
            onClick={openSettings}
          >
            <div className={styles.dockTop}>
              <span className={styles.dockCode}>
                <IconGear />
                05 / Config
              </span>
              <span className={`${styles.dockTag} ${engineConnected ? styles.dockTagAction : ''}`}>
                <span
                  className={`${styles.dot} ${engineConnected ? styles.dotOn : ''}`}
                  aria-hidden="true"
                />
                <span>{engineConnected ? 'Connected' : 'Not connected'}</span>
              </span>
            </div>
            <span className={styles.dockLabel}>Settings</span>
          </button>
        </nav>

        {/* 4. Bottom 3-column recent saves tray */}
        <aside className={styles.tray} aria-label="Recent saves and library">
          <div className={styles.trayHead}>
            <h2 className={styles.trayTitle}>Recent saves</h2>
            <span className={styles.traySub}>
              {hasSaves ? `Latest ${recent.length} played` : 'Library'}
            </span>
          </div>

          {recent.length > 0 ? (
            <div className={styles.savesGrid}>
              {recent.map((save, index) => (
                <SaveCard
                  key={save.id}
                  save={save}
                  slotIndex={index + 1}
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
        </aside>
      </div>
    </main>
  );
}
