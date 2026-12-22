import { useEffect, useState } from 'react';
import { formatMoney, timeAgo } from '@/lib/format';
import {
  AUTO_SAVE_LIMIT,
  MANUAL_SAVE_LIMIT,
  listGameSaves,
  loadGameSaveSlot,
  loadSaveSlots,
  manualSaveGameSave,
  saveCardFromSave,
  setActiveSaveId as persistActiveSaveId,
  type GameSave,
  type SaveSlot,
  type SaveSlots,
} from '@/repositories/saveRepo';
import type { ActiveScene } from '@/scene/activeScene';
import { createPersistedActiveSceneState } from '@/scene/persistedScene';
import { useGame } from '@/store/gameStore';
import { HubIcon } from '../HubIcon';
import { formatClockShort } from '../hubFormat';
import styles from '../HomeScreen.module.css';

function syncMenuSaves(saves: GameSave[]): void {
  useGame.getState().setRecentSaves(saves.map(saveCardFromSave));
}

type SaveSlotTab = 'auto' | 'manual';

function SlotList({
  kind,
  slots,
  busy,
  onLoad,
}: {
  kind: SaveSlotTab;
  slots: SaveSlot[] | null;
  busy: boolean;
  onLoad: (slot: SaveSlot) => void;
}) {
  const title = kind === 'auto' ? 'Auto saves' : 'Manual saves';
  const list = slots ?? [];
  if (slots === null) return <div className={styles.savesEmpty}>Loading save slots...</div>;
  if (list.length === 0) {
    return (
      <div className={styles.savesEmpty}>
        {kind === 'auto' ? 'No auto saves yet.' : 'No manual saves yet. Use Save to make one.'}
      </div>
    );
  }
  return (
    <ul className={`${styles.contactList} ${styles.savesList}`} aria-label={title}>
      {list.map((slot) => (
        <li key={slot.id} className={styles.contactListItem}>
          <button
            type="button"
            className={styles.contactListRow}
            disabled={busy}
            aria-label={`Load ${kind} save: ${slot.label}`}
            onClick={() => onLoad(slot)}
          >
            <span className={styles.rMain}>
              <span className={styles.rTitle}>
                {slot.label} ·{' '}
                {formatClockShort(
                  slot.save.snapshot.startDate,
                  slot.save.clock.day,
                  slot.save.clock.slot,
                )}
              </span>
              <span className={styles.rSub}>
                {formatMoney(slot.save.cash)} · {timeAgo(slot.savedAt)}
              </span>
            </span>
            <span className={styles.rSide}>Load</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Saved-games manager for the current run (auto and manual slots). */
export function SavesApp({
  save,
  activeScene,
  sceneMessageIndex,
  onSaveWritten,
  onSaveRestored,
}: {
  save: GameSave;
  activeScene?: ActiveScene | null;
  sceneMessageIndex?: number;
  onSaveWritten?: (saved: GameSave) => void;
  onSaveRestored?: (restored: GameSave) => void;
}) {
  const currentSaveId = save.id;
  const [slots, setSlots] = useState<SaveSlots | null>(null);
  const [tab, setTab] = useState<SaveSlotTab>('auto');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [list, slotLists] = await Promise.all([
          listGameSaves(),
          loadSaveSlots(currentSaveId),
        ]);
        if (!cancelled) {
          setSlots(slotLists);
          syncMenuSaves(list);
        }
      } catch {
        if (!cancelled) {
          setSlots({ auto: [], manual: [] });
          setNote('Could not load saves.');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentSaveId]);

  const refresh = async (): Promise<void> => {
    const [list, slotLists] = await Promise.all([listGameSaves(), loadSaveSlots(currentSaveId)]);
    setSlots(slotLists);
    syncMenuSaves(list);
  };

  const saveNow = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const snapshot: GameSave = { ...save };
      if (activeScene) {
        snapshot.activeScene = createPersistedActiveSceneState(activeScene, sceneMessageIndex ?? 0);
      } else {
        delete snapshot.activeScene;
      }
      const result = await manualSaveGameSave(snapshot, 'Manual save');
      if (onSaveWritten) onSaveWritten(result.save);
      else onSaveRestored?.(result.save);
      await refresh();
      setTab('manual');
      setNote('Checkpoint saved.');
    } catch {
      setNote('Could not save right now.');
    } finally {
      setBusy(false);
    }
  };

  const loadSlot = async (slot: SaveSlot): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const restored = await loadGameSaveSlot(currentSaveId, slot.id);
      if (!restored) throw new Error('Save slot not found.');
      await persistActiveSaveId(currentSaveId);
      useGame.getState().setActiveSaveId(currentSaveId);
      onSaveRestored?.(restored);
      await refresh();
      setNote('Save slot loaded.');
    } catch {
      setNote('Could not load that save slot.');
    } finally {
      setBusy(false);
    }
  };

  const autoCount = slots?.auto.length ?? 0;
  const manualCount = slots?.manual.length ?? 0;

  return (
    <div className={`${styles.appScreen} ${styles.savesScreen}`}>
      <div className={styles.savesTabs} role="tablist" aria-label="Save slots">
        {(
          [
            ['auto', 'Auto saves', autoCount, AUTO_SAVE_LIMIT],
            ['manual', 'Manual saves', manualCount, MANUAL_SAVE_LIMIT],
          ] as const
        ).map(([id, label, count, limit]) => (
          <button
            key={id}
            id={`saves-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={tab === id}
            aria-controls="saves-panel"
            className={`${styles.savesTab} ${tab === id ? styles.savesTabActive : ''}`}
            onClick={() => setTab(id)}
          >
            {label}
            <span className={styles.savesTabCount}>
              {count}/{limit}
            </span>
          </button>
        ))}
      </div>

      <div
        id="saves-panel"
        className={styles.savesBody}
        role="tabpanel"
        aria-labelledby={tab === 'auto' ? 'saves-tab-auto' : 'saves-tab-manual'}
      >
        <SlotList
          kind={tab}
          slots={tab === 'auto' ? (slots?.auto ?? null) : (slots?.manual ?? null)}
          busy={busy}
          onLoad={(slot) => void loadSlot(slot)}
        />
      </div>

      <div className={styles.savesAction}>
        <button
          type="button"
          className={`${styles.appRow} ${styles.appRowButton}`}
          disabled={busy}
          onClick={() => void saveNow()}
        >
          <span className={`${styles.ico} ${styles.icoTeal}`}>
            <HubIcon name="plus" />
          </span>
          <span className={styles.rMain}>
            <span className={styles.rTitle}>Save</span>
          </span>
        </button>
      </div>

      {note && (
        <div className={styles.pendingNote} role="status">
          {note}
        </div>
      )}
    </div>
  );
}
