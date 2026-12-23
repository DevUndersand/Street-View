import { useEffect, useState } from 'react';
import { IconPlus } from '@/components/icons';
import { formatClockShort, formatDayDate, rentDueDate } from '@/components/home/hubFormat';
import { resolveCityTag } from '@/city/cityTag';
import { formatAffinity, formatMoney, timeAgo } from '@/lib/format';
import {
  AUTO_SAVE_LIMIT,
  MANUAL_SAVE_LIMIT,
  deleteGameSave,
  listGameSaves,
  loadGameSave,
  loadGameSaveSlot,
  loadSaveSlots,
  saveCardFromSave,
  setActiveSaveId as persistActiveSaveId,
  type GameSave,
  type SaveSlot,
  type SaveSlots,
} from '@/repositories/saveRepo';
import { clearSetupSession } from '@/repositories/setupSessionRepo';
import { useGame } from '@/store/gameStore';
import { useUI } from '@/store/uiStore';
import styles from './LoadGame.module.css';

interface LoadCastChip {
  id: string;
  name: string;
  affinity: number;
  attraction: number;
}

interface LoadSaveView {
  save: GameSave;
  title: string;
  protagonist: string;
  place: string;
  excerpt: string;
  dateLabel: string;
  rentLabel: string;
  cast: LoadCastChip[];
}

const MAX_VISIBLE_CAST = 6;

/** Resolve one saved run into the fields shown on its Load Game card. */
export function loadSaveView(save: GameSave): LoadSaveView {
  const snapshot = save.snapshot;
  const cityName = snapshot.city.cityName;
  const fullExcerpt = resolveCityTag((snapshot.openingMessages ?? []).join('\n\n'), cityName)
    .replace(/\s+/g, ' ')
    .trim();
  const excerpt =
    fullExcerpt.length > 200 ? `${fullExcerpt.slice(0, 199).trimEnd()}…` : fullExcerpt;
  const cast: LoadCastChip[] = [];
  for (const id of snapshot.castIds) {
    const member = snapshot.cast[id];
    if (!member) continue;
    if (
      !member.metProtagonist &&
      !member.gaveContactInfo &&
      member.affinity === 0 &&
      member.attraction === 0
    ) {
      continue;
    }
    cast.push({
      id,
      name: resolveCityTag(member.name.trim() || id, cityName),
      affinity: member.affinity,
      attraction: member.attraction,
    });
  }
  return {
    save,
    title: resolveCityTag(save.title.trim() || 'Untitled save', cityName),
    protagonist: snapshot.protagonist.name.trim() || 'unnamed',
    place: resolveCityTag(snapshot.apartment.name.trim() || 'Apartment', cityName),
    excerpt,
    dateLabel: formatClockShort(snapshot.startDate, save.clock.day, save.clock.slot),
    rentLabel: `Rent ${formatMoney(snapshot.rent)} due ${formatDayDate(
      rentDueDate(snapshot.startDate, save.clock.day),
    )}`,
    cast,
  };
}

function syncMenuSaves(saves: GameSave[]): void {
  useGame.getState().setRecentSaves(saves.map(saveCardFromSave));
}

async function loadSlotsFor(saves: GameSave[]): Promise<Record<string, SaveSlots>> {
  const entries = await Promise.all(
    saves.map(async (save) => [save.id, await loadSaveSlots(save.id)] as const),
  );
  return Object.fromEntries(entries);
}

function SaveSlotRows({
  save,
  slots,
  busy,
  onLoad,
}: {
  save: GameSave;
  slots: SaveSlots;
  busy: boolean;
  onLoad: (saveId: string, slot: SaveSlot) => void;
}) {
  const title = resolveCityTag(save.title.trim() || 'Untitled save', save.snapshot.city.cityName);
  const groups: { kind: 'auto' | 'manual'; label: string; limit: number; list: SaveSlot[] }[] = [
    { kind: 'auto', label: 'Auto saves', limit: AUTO_SAVE_LIMIT, list: slots.auto },
    { kind: 'manual', label: 'Manual saves', limit: MANUAL_SAVE_LIMIT, list: slots.manual },
  ];
  return (
    <details className={styles.slots}>
      <summary className={styles.slotsSummary}>
        Save slots ({slots.auto.length} auto, {slots.manual.length} manual)
      </summary>
      <div className={styles.slotGroups}>
        {groups.map((group) => (
          <div key={group.kind} className={styles.slotGroup}>
            <h3 className={styles.slotTitle}>
              {group.label}{' '}
              <span>
                {group.list.length}/{group.limit}
              </span>
            </h3>
            {group.list.length === 0 ? (
              <p className={styles.slotEmpty}>
                {group.kind === 'auto' ? 'No auto saves yet.' : 'No manual saves yet.'}
              </p>
            ) : (
              <ul className={styles.slotList} aria-label={`${group.label} for ${title}`}>
                {group.list.map((slot) => (
                  <li key={slot.id}>
                    <button
                      type="button"
                      className={styles.slotBtn}
                      disabled={busy}
                      aria-label={`Load ${slot.kind} save: ${slot.label}`}
                      onClick={() => onLoad(save.id, slot)}
                    >
                      <span className={styles.slotMain}>
                        <span className={styles.slotName}>
                          {slot.label} ·{' '}
                          {formatClockShort(
                            slot.save.snapshot.startDate,
                            slot.save.clock.day,
                            slot.save.clock.slot,
                          )}
                        </span>
                        <span className={styles.slotSub}>
                          {formatMoney(slot.save.cash)} · {timeAgo(slot.savedAt)}
                        </span>
                      </span>
                      <span className={styles.slotLoad}>Load</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </details>
  );
}

/**
 * Full saved-games browser opened from the Main Menu's Load Game button.
 *
 * Lists every save most-recently-played first with its title, protagonist,
 * place, clock, cash, rent, excerpt, known-cast pills and timestamp.
 * Load resumes the selected save; Delete asks for confirmation before removing
 * it; the empty state offers a shortcut into a fresh New Game.
 */
export function LoadGame() {
  const setScreen = useUI((s) => s.setScreen);
  const [saves, setSaves] = useState<GameSave[] | null>(null);
  const [slotLists, setSlotLists] = useState<Record<string, SaveSlots>>({});
  const [busy, setBusy] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await listGameSaves();
        const slots = await loadSlotsFor(list);
        if (cancelled) return;
        setSaves(list);
        setSlotLists(slots);
        syncMenuSaves(list);
      } catch {
        if (cancelled) return;
        setSaves([]);
        setSlotLists({});
        setError('Could not load saves.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const startNewGame = (): void => {
    clearSetupSession();
    setScreen('setup');
  };

  const refreshSaves = async (): Promise<GameSave[]> => {
    const list = await listGameSaves();
    const slots = await loadSlotsFor(list);
    setSaves(list);
    setSlotLists(slots);
    syncMenuSaves(list);
    return list;
  };

  const loadSlot = async (saveId: string, slot: SaveSlot): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setConfirmDeleteId(null);
    setError(null);
    setNote(null);
    try {
      const restored = await loadGameSaveSlot(saveId, slot.id);
      if (!restored) {
        await refreshSaves();
        setError('That save slot could not be read.');
        setBusy(false);
        return;
      }
      await persistActiveSaveId(saveId);
      useGame.getState().setActiveSaveId(saveId);
      setBusy(false);
      setScreen('game');
    } catch {
      setError('Could not load that save slot.');
      setBusy(false);
    }
  };

  const loadSave = async (id: string): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setConfirmDeleteId(null);
    setError(null);
    setNote(null);
    try {
      const save = await loadGameSave(id);
      if (!save) {
        await refreshSaves();
        setError('That save could not be read.');
        setBusy(false);
        return;
      }
      await persistActiveSaveId(id);
      useGame.getState().setActiveSaveId(id);
      setBusy(false);
      setScreen('game');
    } catch {
      setError('Could not load that save.');
      setBusy(false);
    }
  };

  const confirmDelete = async (id: string): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await deleteGameSave(id);
      const list = await refreshSaves();
      if (useGame.getState().activeSaveId === id) {
        useGame.getState().setActiveSaveId(list[0]?.id ?? null);
      }
      setConfirmDeleteId(null);
      setNote('Save deleted.');
      setBusy(false);
    } catch {
      setError('Could not delete that save.');
      setBusy(false);
    }
  };

  const statusText = busy ? 'Working…' : (note ?? '');

  return (
    <main className={styles.screen} aria-label="Load game">
      <header className={styles.topBar}>
        <div className={styles.topLeft}>
          <button
            type="button"
            className={styles.backBtn}
            disabled={busy}
            onClick={() => setScreen('mainMenu')}
          >
            <span aria-hidden="true">←</span> Main Menu
          </button>
          <div className={styles.headings}>
            <h1 className={styles.pageTitle}>Load Game</h1>
            <span className={styles.pageSub}>
              {saves === null
                ? 'Reading local saves…'
                : `${saves.length} saved ${saves.length === 1 ? 'story' : 'stories'}`}
            </span>
          </div>
        </div>
        <div className={styles.topActions}>
          <button
            type="button"
            className={styles.btnPrimary}
            disabled={busy}
            onClick={startNewGame}
          >
            <IconPlus size={16} />
            New Game
          </button>
        </div>
      </header>

      <div className={styles.content}>
        <div className={styles.inner}>
          {error !== null && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
          {statusText && (
            <p className={styles.status} role="status">
              {statusText}
            </p>
          )}

          {saves === null ? (
            <div className={styles.loading} role="status">
              Loading saves…
            </div>
          ) : saves.length === 0 ? (
            <section className={styles.empty} aria-label="No saved games">
              <h2 className={styles.emptyTitle}>No saved stories yet</h2>
              <p className={styles.emptyText}>
                Start a new game and your saves will appear here — where you are, who is with you,
                and how much is left in your pocket.
              </p>
              <button type="button" className={styles.btnPrimary} onClick={startNewGame}>
                <IconPlus size={16} />
                Start a New Game
              </button>
            </section>
          ) : (
            <ul className={styles.list} aria-label="Saved games">
              {saves.map((save, index) => {
                const view = loadSaveView(save);
                const isLatest = index === 0;
                const confirming = confirmDeleteId === save.id;
                return (
                  <li key={save.id}>
                    <article className={styles.card} aria-label={`Save: ${view.title}`}>
                      <div className={styles.cardBody}>
                        <header className={styles.cardHead}>
                          <div className={styles.cardTitleGroup}>
                            <h2 className={styles.cardTitle}>{view.title}</h2>
                            <p className={styles.cardMeta}>
                              <strong>{view.protagonist}</strong>
                              <span aria-hidden="true"> · </span>
                              <span>{view.place}</span>
                            </p>
                          </div>
                          <div className={styles.badges}>
                            {isLatest && <span className={styles.badgeLatest}>Latest save</span>}
                          </div>
                        </header>

                        {view.excerpt && <p className={styles.excerpt}>{view.excerpt}</p>}

                        <div className={styles.details}>
                          <span>{view.dateLabel}</span>
                          <span>{formatMoney(save.cash)}</span>
                          <span>{view.rentLabel}</span>
                          <span>{timeAgo(save.updatedAt)}</span>
                        </div>

                        {view.cast.length > 0 && (
                          <ul className={styles.cast} aria-label="Known cast">
                            {view.cast.slice(0, MAX_VISIBLE_CAST).map((member) => {
                              const tone =
                                member.affinity > 0
                                  ? styles.affPos
                                  : member.affinity < 0
                                    ? styles.affNeg
                                    : styles.affZero;
                              return (
                                <li
                                  key={member.id}
                                  className={styles.castChip}
                                  title={`Affinity ${formatAffinity(member.affinity)} · Attraction ${formatAffinity(member.attraction)}`}
                                >
                                  <span className={styles.castName}>{member.name}</span>
                                  <span className={`${styles.castAff} ${tone}`}>
                                    {formatAffinity(member.affinity)}
                                  </span>
                                </li>
                              );
                            })}
                            {view.cast.length > MAX_VISIBLE_CAST && (
                              <li className={styles.castMore}>
                                +{view.cast.length - MAX_VISIBLE_CAST} more
                              </li>
                            )}
                          </ul>
                        )}

                        <SaveSlotRows
                          save={save}
                          slots={slotLists[save.id] ?? { auto: [], manual: [] }}
                          busy={busy}
                          onLoad={(saveId, slot) => void loadSlot(saveId, slot)}
                        />
                      </div>

                      <footer className={styles.cardActions}>
                        {confirming ? (
                          <div
                            className={styles.confirm}
                            role="group"
                            aria-label={`Confirm delete ${view.title}`}
                          >
                            <span className={styles.confirmText}>
                              Delete this save permanently?
                            </span>
                            <button
                              type="button"
                              className={styles.btnDanger}
                              aria-label={`Confirm delete ${view.title}`}
                              disabled={busy}
                              onClick={() => void confirmDelete(save.id)}
                            >
                              Confirm delete
                            </button>
                            <button
                              type="button"
                              className={styles.btnGhost}
                              disabled={busy}
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              className={styles.btnLoad}
                              aria-label={`Load ${view.title}`}
                              disabled={busy}
                              onClick={() => void loadSave(save.id)}
                            >
                              Load
                            </button>
                            <button
                              type="button"
                              className={styles.btnDelete}
                              aria-label={`Delete ${view.title}`}
                              disabled={busy}
                              onClick={() => {
                                setConfirmDeleteId(save.id);
                                setError(null);
                                setNote(null);
                              }}
                            >
                              Delete
                            </button>
                          </>
                        )}
                      </footer>
                    </article>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </main>
  );
}
