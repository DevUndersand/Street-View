import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { requestErrorMessage } from '@/ai/modelRequest';
import { DEFAULT_ACCENT_COLOR } from '@/characters/bible';
import { activeConnection, isConnectionConfigured } from '@/engine/connections';
import {
  appendPhoneMessage,
  createPhoneMessageId,
  getThreadMessages,
  markThreadRead,
  MESSAGE_TEXT_MAX,
  updatePhoneMessage,
  type PhoneMessage,
} from '@/messaging/messages';
import { requestMessageReply } from '@/messaging/messageReply';
import { useSettings } from '@/store/settingsStore';
import type { ActiveScene } from '@/scene/activeScene';
import { createPersistedActiveSceneState } from '@/scene/persistedScene';
import { resolveCityTag, tagCityName } from '@/city/cityTag';
import { TIME_OF_DAY_IDS, type TimeOfDayId } from '@/city/timeOfDay';
import { ColorField } from '@/components/settings/ColorField';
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
import { useGame } from '@/store/gameStore';
import { useUI } from '@/store/uiStore';
import { mix, normalizeHex, relativeLuminance } from '@/ui/theme';
import {
  PROTAGONIST_LIMITS,
  skillLevelLabel,
  statQuality,
  type SnapshotCastMember,
  type SnapshotProtagonist,
  type Stats,
} from '@/wizard/setup';
import { HubIcon } from './HubIcon';
import {
  dateKey,
  dayNumberForDate,
  formatClockShort,
  formatDayDate,
  formatLongDateNoYear,
  formatMonthName,
  formatMonthYear,
  formatSlot,
  initialsOf,
  rentDueDate,
  rentDueDay,
  runDate,
  weekdayForDate,
} from './hubFormat';
import styles from './HomeScreen.module.css';

interface AppProps {
  save: GameSave;
  cityName: string;
  onSave?: (next: GameSave) => Promise<void>;
}

/* ------------------------------------------------------------------ shared */

const STAT_ROWS = [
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

function qualityLabel(value: number): string {
  const quality = statQuality(value);
  return QUALITY_LABELS[quality] ?? quality;
}

function avatarStyle(accentColor: string): CSSProperties {
  const base = normalizeHex(accentColor) ?? '#e0a066';
  return {
    background: `linear-gradient(155deg, ${mix(base, '#ffffff', 0.18)}, ${mix(base, '#000000', 0.3)})`,
    color: relativeLuminance(base) > 0.46 ? '#0d1217' : '#f7efe4',
  };
}

/* ---------------------------------------------------------------- calendar */

type BadgeVariant = 'neutral' | 'meeting' | 'work' | 'rent' | 'outing';

interface AgendaEvent {
  id: string;
  slot: TimeOfDayId;
  title: string;
  detail: string;
  location: string;
  badge: string;
  variant: BadgeVariant;
  /** Resolved names of other attendees (if any). */
  attendees?: string;
  /** "What happened" summary on a completed once-off event. */
  summary?: string;
}

function calendarLocationLabel(
  save: GameSave,
  entry: { locationId?: string | null; newLocation?: boolean },
  cityName: string,
): string {
  if (!entry.locationId || entry.newLocation) return 'New location';
  const place = save.snapshot.city.places.find((candidate) => candidate.id === entry.locationId);
  return place ? resolveCityTag(place.name.trim() || place.id, cityName) : entry.locationId;
}

/**
 * Agenda items for one calendar day from the PLAYER'S OWN calendar only:
 * - once-off events on their run day (with their "what happened" summary once done);
 * - recurring events on their weekday;
 * plus rent mornings. Other characters' calendars are never shown here.
 */
function eventsForDate(save: GameSave, date: Date): AgendaEvent[] {
  const snapshot = save.snapshot;
  const cityName = snapshot.city.cityName;
  const day = dayNumberForDate(snapshot.startDate, date);
  const weekday = weekdayForDate(date);
  const key = dateKey(date);
  const homeName = resolveCityTag(snapshot.apartment.name.trim() || 'Apartment', cityName);
  const events: AgendaEvent[] = [];
  const attendeeLabel = (entry: { attendees: string[] }): string | undefined => {
    if (entry.attendees.length === 0) return undefined;
    return entry.attendees
      .map((id) => {
        if (id === 'protagonist') {
          return resolveCityTag(snapshot.protagonist.name.trim() || 'You', cityName);
        }
        const member = snapshot.cast[id];
        return resolveCityTag(member?.name.trim() || id, cityName);
      })
      .join(', ');
  };

  if (day >= 1) {
    for (const entry of snapshot.protagonist.calendar ?? []) {
      const attendees = attendeeLabel(entry);
      if (entry.kind === 'once') {
        if (entry.date !== key) continue;
        const summary = resolveCityTag(entry.summary, cityName).trim();
        events.push({
          id: entry.id,
          slot: entry.time,
          title: resolveCityTag(entry.title, cityName) || 'Scheduled',
          detail: resolveCityTag(entry.detail, cityName).trim(),
          location: calendarLocationLabel(save, entry, cityName),
          badge: 'Once-off',
          variant: 'meeting',
          ...(attendees ? { attendees } : null),
          ...(summary ? { summary } : null),
        });
      } else if (entry.weekday === weekday) {
        events.push({
          id: `${entry.id}_${key}`,
          slot: entry.time,
          title: resolveCityTag(entry.title, cityName) || 'Scheduled',
          detail: resolveCityTag(entry.detail, cityName).trim(),
          location: calendarLocationLabel(save, entry, cityName),
          badge: 'Recurring',
          variant: 'work',
          ...(attendees ? { attendees } : null),
        });
      }
    }
  }

  // Rent is charged on the morning of every seventh run day (Day 8, 15, 22...).
  if (day >= 8 && (day - 8) % 7 === 0) {
    events.push({
      id: `rent_${day}`,
      slot: 'morning',
      title: `Rent due · ${formatMoney(snapshot.rent)}`,
      detail: 'Rent · fixed game rule',
      location: homeName,
      badge: 'Rent',
      variant: 'rent',
    });
  }
  events.sort((a, b) => TIME_OF_DAY_IDS.indexOf(a.slot) - TIME_OF_DAY_IDS.indexOf(b.slot));
  return events;
}

/**
 * Player-only calendar: month grid with selectable days and a day agenda
 * (the protagonist's own once-off/recurring events plus rent due). Opens on
 * the current in-game month and day. Other characters' calendars are private
 * and are not shown here.
 */
export function CalendarApp({ save }: AppProps) {
  const snapshot = save.snapshot;
  const nowDate = runDate(snapshot.startDate, save.clock.day);
  const [viewMonth, setViewMonth] = useState<Date>(
    () => new Date(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), 1)),
  );
  const [selectedDate, setSelectedDate] = useState<Date>(() => new Date(nowDate.getTime()));

  const year = viewMonth.getUTCFullYear();
  const month = viewMonth.getUTCMonth();
  const monthName = formatMonthName(viewMonth);
  const firstOfMonth = new Date(Date.UTC(year, month, 1));
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const firstWeekday = firstOfMonth.getUTCDay();
  const cellCount = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;
  const cells = Array.from(
    { length: cellCount },
    (_, index) => new Date(Date.UTC(year, month, index - firstWeekday + 1)),
  );
  const todayKey = dateKey(nowDate);
  const selectedKey = dateKey(selectedDate);
  const agendaEvents = eventsForDate(save, selectedDate);

  const goToToday = (): void => {
    setViewMonth(new Date(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), 1)));
    setSelectedDate(new Date(nowDate.getTime()));
  };
  const shiftMonth = (delta: number): void => {
    setViewMonth(new Date(Date.UTC(year, month + delta, 1)));
  };

  return (
    <div className={styles.appScreen}>
      <div className={styles.calHead}>
        <div className={styles.calMonth}>{formatMonthYear(viewMonth)}</div>
        <div className={styles.calNav}>
          <button type="button" aria-label="Previous month" onClick={() => shiftMonth(-1)}>
            ‹
          </button>
          <button type="button" onClick={goToToday}>
            Today
          </button>
          <button type="button" aria-label="Next month" onClick={() => shiftMonth(1)}>
            ›
          </button>
        </div>
      </div>

      <div className={styles.calWeek} aria-hidden="true">
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((label, index) => (
          <span key={index}>{label}</span>
        ))}
      </div>
      <div className={styles.calGrid} role="grid" aria-label={formatMonthYear(viewMonth)}>
        {cells.map((date) => {
          const outside = date.getUTCMonth() !== month;
          const key = dateKey(date);
          const cellMonthName = outside ? formatMonthName(date) : monthName;
          const dayEvents = outside ? [] : eventsForDate(save, date);
          const hasEvents = dayEvents.length > 0;
          const hasRent = dayEvents.some((event) => event.variant === 'rent');
          const selected = !outside && key === selectedKey;
          const today = !outside && key === todayKey;
          const className = [
            styles.calCell,
            outside ? styles.dim : '',
            hasEvents ? styles.hasEv : '',
            hasRent ? styles.rent : '',
            selected ? styles.sel : '',
            today ? styles.today : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <button
              key={key}
              type="button"
              className={className}
              disabled={outside}
              aria-pressed={selected}
              aria-label={`${date.getUTCDate()} ${cellMonthName}${hasEvents ? ', has events' : ', free'}`}
              onClick={() => setSelectedDate(new Date(date.getTime()))}
            >
              {date.getUTCDate()}
            </button>
          );
        })}
      </div>

      <div className={styles.calAgenda}>
        <div className={styles.calAgendaLbl}>
          <strong>{formatLongDateNoYear(selectedDate)}</strong>
        </div>
        {agendaEvents.length === 0 ? (
          <div className={styles.calEmpty}>Nothing scheduled — free time.</div>
        ) : (
          agendaEvents.map((event) => (
            <div key={event.id} className={styles.calItem}>
              <span className={styles.calItemTime}>{formatSlot(event.slot)}</span>
              <span className={styles.calItemBody}>
                <strong>{event.title}</strong>
                {event.location && (
                  <small className={styles.calItemLocation}>Location: {event.location}</small>
                )}
                {event.attendees && <small>With: {event.attendees}</small>}
                {event.detail && <small>{event.detail}</small>}
                {event.summary && (
                  <span className={styles.calItemSummary}>
                    <span className={styles.calSummaryLabel}>What happened</span>
                    {event.summary}
                  </span>
                )}
              </span>
              <span className={styles.calBadge} data-variant={event.variant}>
                {event.badge}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- inspector */

type TreeLeaf = string | number | boolean | null;
type TreeValue = TreeLeaf | TreeValue[] | { [key: string]: TreeValue };
type TreeBranchValue = TreeValue[] | { [key: string]: TreeValue };

/** Branches open on first view: derived live values plus the protagonist sheet. */
const INSPECTOR_DEFAULT_EXPANDED = [
  '',
  'live',
  'save',
  'save.clock',
  'save.snapshot',
  'save.snapshot.protagonist',
  'save.snapshot.protagonist.stats',
  'save.snapshot.apartment',
  'save.storyFacts',
];

function isTreeBranch(value: TreeValue): value is TreeBranchValue {
  return typeof value === 'object' && value !== null;
}

function treeEntries(value: TreeBranchValue): [string, TreeValue][] {
  if (Array.isArray(value)) return value.map((item, index) => [`[${index}]`, item]);
  return Object.entries(value).filter(([, item]) => item !== undefined);
}

function treeSummary(value: TreeBranchValue): string {
  const count = Array.isArray(value) ? value.length : Object.keys(value).length;
  return Array.isArray(value) ? `[${count}]` : `{${count}}`;
}

function leafKind(value: TreeLeaf): 'string' | 'number' | 'boolean' | 'null' {
  if (typeof value === 'string') return 'string';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  return 'null';
}

function leafText(value: TreeLeaf): string {
  if (typeof value === 'string') return `"${value}"`;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return 'null';
}

const TREE_LEAF_CLASS: Record<ReturnType<typeof leafKind>, string | undefined> = {
  string: styles.treeString,
  number: styles.treeNumber,
  boolean: styles.treeBoolean,
  null: styles.treeNull,
};

interface TreeNodeProps {
  label: string;
  value: TreeValue;
  path: string;
  depth: number;
  expanded: Set<string>;
  onToggle: (path: string) => void;
}

function TreeNode({ label, value, path, depth, expanded, onToggle }: TreeNodeProps) {
  if (!isTreeBranch(value)) {
    const kind = leafKind(value);
    if (typeof value === 'string' && value.length > 90) {
      const open = expanded.has(path);
      const preview = `"${value.slice(0, 80)}…"`;
      return (
        <li role="treeitem" aria-expanded={open} className={styles.treeLongLeaf}>
          <button
            type="button"
            className={styles.treeToggle}
            aria-expanded={open}
            onClick={() => onToggle(path)}
          >
            <svg
              className={`${styles.treeChevron} ${open ? styles.treeChevronOpen : ''}`}
              viewBox="0 0 16 16"
              aria-hidden="true"
            >
              <path d="M6 4l4 4-4 4" />
            </svg>
            <span className={styles.treeKey}>{label}</span>
            <span className={styles.treeColon}>:</span>
            <span className={`${styles.treeValuePreview} ${styles.treeString}`}>{preview}</span>
            <span className={styles.treeSummary}>{value.length} chars</span>
          </button>
          {open && <div className={`${styles.treeLongValue} ${styles.treeString}`}>{value}</div>}
        </li>
      );
    }
    return (
      <li role="treeitem" className={styles.treeLeaf}>
        <span className={styles.treeKey}>{label}</span>
        <span className={styles.treeColon}>:</span>
        <span className={`${styles.treeValue} ${TREE_LEAF_CLASS[kind] ?? ''}`}>
          {leafText(value)}
        </span>
      </li>
    );
  }
  const entries = treeEntries(value);
  const open = expanded.has(path);
  return (
    <li role="treeitem" aria-expanded={open} className={styles.treeBranch}>
      <button
        type="button"
        className={`${styles.treeToggle} ${depth === 0 ? styles.treeRootRow : ''}`}
        aria-expanded={open}
        onClick={() => onToggle(path)}
      >
        <svg
          className={`${styles.treeChevron} ${open ? styles.treeChevronOpen : ''}`}
          viewBox="0 0 16 16"
          aria-hidden="true"
        >
          <path d="M6 4l4 4-4 4" />
        </svg>
        <span className={styles.treeKey}>{label}</span>
        <span className={styles.treeSummary}>{treeSummary(value)}</span>
      </button>
      {open && entries.length > 0 && (
        <ul role="group" className={styles.treeGroup}>
          {entries.map(([key, child]) => (
            <TreeNode
              key={key}
              label={key}
              value={child}
              path={path ? `${path}.${key}` : key}
              depth={depth + 1}
              expanded={expanded}
              onToggle={onToggle}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

function InspectorTree({ data }: { data: TreeValue }) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(INSPECTOR_DEFAULT_EXPANDED));
  const toggle = (path: string): void => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };
  return (
    <ul role="tree" aria-label="Save state" className={styles.tree}>
      <TreeNode
        label="state"
        value={data}
        path=""
        depth={0}
        expanded={expanded}
        onToggle={toggle}
      />
    </ul>
  );
}

/**
 * Live state explorer: an expandable tree of the full current save - derived
 * live values (date, slot, home, rent due, connection) plus every field of the
 * GameSave object, including the complete snapshot (city, places, cast,
 * calendar, protagonist, apartment and opening message beats).
 */
export function InspectorApp({ save, cityName }: AppProps) {
  const engineConnected = useUI((s) => s.engineConnected);
  const snapshot = save.snapshot;
  const nowDate = runDate(snapshot.startDate, save.clock.day);
  const homeName = resolveCityTag(snapshot.apartment.name.trim() || 'Apartment', cityName);
  const liveState: TreeValue = {
    date: formatLongDateNoYear(nowDate),
    slot: formatSlot(save.clock.slot),
    home: homeName,
    rentDueDay: rentDueDay(save.clock.day),
    rentDueDate: formatDayDate(rentDueDate(snapshot.startDate, save.clock.day)),
    engineConnected,
  };
  const data = { live: liveState, save } as unknown as TreeValue;

  return (
    <div className={`${styles.appScreen} ${styles.inspectorScreen}`}>
      <div className={styles.appHead}>
        <span className={styles.appSub}>live state</span>
      </div>
      <div className={`${styles.appCard} ${styles.treeCard}`}>
        <InspectorTree data={data} />
      </div>
    </div>
  );
}

/* --------------------------------------------------------------- save/load */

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
  if (slots === null) {
    return <div className={styles.savesEmpty}>Loading save slots...</div>;
  }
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

/**
 * Saved-games manager for the current run: a fixed-height window with two tabs
 * (auto saves / manual saves) over a single scrolling slot list. Save
 * writes a manual slot; clicking a slot restores it as the live save.
 */
export function SavesApp({
  save,
  activeScene,
  sceneMessageIndex,
  onSaveWritten,
  onSaveRestored,
}: {
  save: GameSave;
  /** In-progress scene (when saving mid-scene) and the viewed message index. */
  activeScene?: ActiveScene | null;
  sceneMessageIndex?: number;
  /** Called after a manual save is written (keeps the current scene/UI as-is). */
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
        <button
          id="saves-tab-auto"
          type="button"
          role="tab"
          aria-selected={tab === 'auto'}
          aria-controls="saves-panel"
          className={`${styles.savesTab} ${tab === 'auto' ? styles.savesTabActive : ''}`}
          onClick={() => setTab('auto')}
        >
          Auto saves
          <span className={styles.savesTabCount}>
            {autoCount}/{AUTO_SAVE_LIMIT}
          </span>
        </button>
        <button
          id="saves-tab-manual"
          type="button"
          role="tab"
          aria-selected={tab === 'manual'}
          aria-controls="saves-panel"
          className={`${styles.savesTab} ${tab === 'manual' ? styles.savesTabActive : ''}`}
          onClick={() => setTab('manual')}
        >
          Manual saves
          <span className={styles.savesTabCount}>
            {manualCount}/{MANUAL_SAVE_LIMIT}
          </span>
        </button>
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

/* ----------------------------------------------------------------- profile */

type ProfileFieldKey = 'name' | 'age' | 'pronouns' | 'color' | 'appearance' | 'bio';
type ProfileErrors = Partial<Record<ProfileFieldKey, string>>;

interface ProfileFormState {
  name: string;
  age: string;
  pronouns: string;
  accentColor: string;
  appearance: string;
  bio: string;
}

function profileFormFromProtagonist(
  protagonist: SnapshotProtagonist,
  cityName: string,
): ProfileFormState {
  return {
    name: resolveCityTag(protagonist.name, cityName),
    age: protagonist.age !== undefined ? String(protagonist.age) : '',
    pronouns: resolveCityTag(protagonist.pronouns, cityName),
    accentColor: normalizeHex(protagonist.accentColor) ?? DEFAULT_ACCENT_COLOR,
    appearance: resolveCityTag(protagonist.appearance, cityName),
    bio: resolveCityTag(protagonist.bio, cityName),
  };
}

/**
 * Protagonist sheet: clickable profile card that opens an inline editor for
 * name, age, pronouns, color, appearance and bio (persisted to the save), plus
 * stats, discovered skills and money.
 */
export function ProfileApp({ save, cityName, onSave }: AppProps) {
  const snapshot = save.snapshot;
  const protagonist = snapshot.protagonist;
  const name = resolveCityTag(protagonist.name.trim() || 'unnamed', cityName);
  const pronouns = resolveCityTag(protagonist.pronouns.trim() || 'you', cityName);
  const rentDueShort = formatDayDate(rentDueDate(snapshot.startDate, save.clock.day));
  const metaLine = [protagonist.age !== undefined ? String(protagonist.age) : null, pronouns]
    .filter(Boolean)
    .join(' · ');
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<ProfileFormState>(() =>
    profileFormFromProtagonist(protagonist, cityName),
  );
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);

  const startEditing = (): void => {
    setForm(profileFormFromProtagonist(protagonist, cityName));
    setErrors({});
    setSaveError(null);
    setSavedNote(null);
    setEditing(true);
  };

  const cancelEditing = (): void => {
    if (saving) return;
    setEditing(false);
    setErrors({});
    setSaveError(null);
  };

  const patchForm = (patch: Partial<ProfileFormState>): void => {
    setForm((previous) => ({ ...previous, ...patch }));
    setSavedNote(null);
  };

  const saveProfile = async (): Promise<void> => {
    if (saving || !onSave) return;
    const nextErrors: ProfileErrors = {};
    const trimmedName = form.name.trim();
    if (trimmedName.length > PROTAGONIST_LIMITS.name) {
      nextErrors.name = `Name can be at most ${PROTAGONIST_LIMITS.name} characters.`;
    }
    let age: number | null = null;
    const rawAge = form.age.trim();
    if (rawAge !== '') {
      const parsedAge = Number(rawAge);
      if (
        !Number.isInteger(parsedAge) ||
        parsedAge < PROTAGONIST_LIMITS.ageMin ||
        parsedAge > PROTAGONIST_LIMITS.ageMax
      ) {
        nextErrors.age = `Age must be a whole number from ${PROTAGONIST_LIMITS.ageMin} to ${PROTAGONIST_LIMITS.ageMax}.`;
      } else {
        age = parsedAge;
      }
    }
    const trimmedPronouns = form.pronouns.trim();
    if (trimmedPronouns.length > PROTAGONIST_LIMITS.pronouns) {
      nextErrors.pronouns = `Pronouns can be at most ${PROTAGONIST_LIMITS.pronouns} characters.`;
    }
    const trimmedAppearance = form.appearance.trim();
    if (trimmedAppearance.length > PROTAGONIST_LIMITS.appearance) {
      nextErrors.appearance = `Appearance can be at most ${PROTAGONIST_LIMITS.appearance} characters.`;
    }
    const trimmedBio = form.bio.trim();
    if (trimmedBio.length > PROTAGONIST_LIMITS.bio) {
      nextErrors.bio = `Bio can be at most ${PROTAGONIST_LIMITS.bio} characters.`;
    }
    const accentColor = normalizeHex(form.accentColor);
    if (!accentColor) {
      nextErrors.color = 'Choose a valid accent color (like #e0a066).';
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      setSaveError(null);
      return;
    }
    const updatedProtagonist: SnapshotProtagonist = {
      ...protagonist,
      name: trimmedName || 'unnamed',
      pronouns: trimmedPronouns || 'you',
      bio: tagCityName(trimmedBio, cityName).slice(0, PROTAGONIST_LIMITS.bio),
      appearance: tagCityName(trimmedAppearance, cityName).slice(0, PROTAGONIST_LIMITS.appearance),
      accentColor: accentColor!,
    };
    delete updatedProtagonist.age;
    if (age !== null) updatedProtagonist.age = age;
    setSaving(true);
    setSaveError(null);
    try {
      await onSave({
        ...save,
        snapshot: { ...snapshot, protagonist: updatedProtagonist },
      });
      setEditing(false);
      setErrors({});
      setSavedNote('Profile saved.');
    } catch {
      setSaveError('Could not save profile. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const safeColor = normalizeHex(form.accentColor) ?? DEFAULT_ACCENT_COLOR;

  if (editing) {
    return (
      <div className={styles.appScreen}>
        <div className={styles.profileEditHead}>
          <button type="button" className={styles.ghost} disabled={saving} onClick={cancelEditing}>
            <span aria-hidden="true">←</span> Back
          </button>
          <h4>Edit Profile</h4>
        </div>
        <form
          className={`${styles.appCard} ${styles.appCardPad} ${styles.profileForm}`}
          aria-label="Edit profile"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void saveProfile();
          }}
        >
          <div className={styles.profileField}>
            <label htmlFor="profile-name">Name</label>
            <input
              id="profile-name"
              className={styles.profileInput}
              type="text"
              value={form.name}
              maxLength={PROTAGONIST_LIMITS.name}
              placeholder="unnamed"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={errors.name ? true : undefined}
              onChange={(event) => patchForm({ name: event.target.value })}
            />
            {errors.name && (
              <p className={styles.profileFieldError} role="alert">
                {errors.name}
              </p>
            )}
          </div>
          <div className={styles.profileRow}>
            <div className={styles.profileField}>
              <label htmlFor="profile-age">Age</label>
              <input
                id="profile-age"
                className={styles.profileInput}
                type="number"
                min={PROTAGONIST_LIMITS.ageMin}
                max={PROTAGONIST_LIMITS.ageMax}
                step={1}
                value={form.age}
                placeholder="optional"
                aria-invalid={errors.age ? true : undefined}
                onChange={(event) => patchForm({ age: event.target.value })}
              />
              {errors.age && (
                <p className={styles.profileFieldError} role="alert">
                  {errors.age}
                </p>
              )}
            </div>
            <div className={styles.profileField}>
              <label htmlFor="profile-pronouns">Pronouns</label>
              <input
                id="profile-pronouns"
                className={styles.profileInput}
                type="text"
                value={form.pronouns}
                maxLength={PROTAGONIST_LIMITS.pronouns}
                placeholder="you"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={errors.pronouns ? true : undefined}
                onChange={(event) => patchForm({ pronouns: event.target.value })}
              />
              {errors.pronouns && (
                <p className={styles.profileFieldError} role="alert">
                  {errors.pronouns}
                </p>
              )}
            </div>
          </div>
          <div className={styles.profileField}>
            <ColorField
              id="profile-color"
              label="Color"
              hint="Used for the protagonist’s “You” speaker label."
              value={safeColor}
              onPreview={(hex) => patchForm({ accentColor: hex })}
            />
            {errors.color && (
              <p className={styles.profileFieldError} role="alert">
                {errors.color}
              </p>
            )}
          </div>
          <div className={styles.profileField}>
            <label htmlFor="profile-appearance">Appearance</label>
            <textarea
              id="profile-appearance"
              className={styles.profileTextarea}
              rows={3}
              value={form.appearance}
              maxLength={PROTAGONIST_LIMITS.appearance}
              placeholder="What people see at a glance — build, hair, clothes, the way they carry themselves…"
              spellCheck={false}
              aria-invalid={errors.appearance ? true : undefined}
              onChange={(event) => patchForm({ appearance: event.target.value })}
            />
            {errors.appearance && (
              <p className={styles.profileFieldError} role="alert">
                {errors.appearance}
              </p>
            )}
          </div>
          <div className={styles.profileField}>
            <label htmlFor="profile-bio">Bio</label>
            <textarea
              id="profile-bio"
              className={styles.profileTextarea}
              rows={3}
              value={form.bio}
              maxLength={PROTAGONIST_LIMITS.bio}
              placeholder="A few lines about who they are and what brought them here…"
              spellCheck={false}
              aria-invalid={errors.bio ? true : undefined}
              onChange={(event) => patchForm({ bio: event.target.value })}
            />
            {errors.bio && (
              <p className={styles.profileFieldError} role="alert">
                {errors.bio}
              </p>
            )}
          </div>
          {saveError && (
            <p className={styles.profileFieldError} role="alert">
              {saveError}
            </p>
          )}
          <div className={styles.profileActions}>
            <button type="submit" className={styles.profileSave} disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className={styles.appScreen}>
      <button
        type="button"
        className={`${styles.appCard} ${styles.appCardPad} ${styles.profileCard} ${styles.profileCardButton}`}
        aria-label="Edit profile"
        onClick={startEditing}
      >
        <span
          className={`${styles.avatar} ${styles.avatarLg}`}
          style={avatarStyle(protagonist.accentColor)}
          aria-hidden="true"
        >
          {initialsOf(name)}
        </span>
        <span className={styles.profileWho}>
          <span className={styles.profileName}>{name}</span>
          <span className={styles.rSub}>{metaLine}</span>
        </span>
      </button>
      {savedNote && (
        <div className={styles.pendingNote} role="status">
          {savedNote}
        </div>
      )}

      <div className={styles.appSectionTitle}>Stats</div>
      <div className={styles.statGrid}>
        {STAT_ROWS.map(([id, label]) => {
          const value = protagonist.stats[id];
          return (
            <div key={id} className={styles.statCard}>
              <div className={styles.statK}>{label}</div>
              <div className={styles.statV}>
                {qualityLabel(value)} · {value}
              </div>
              <div className={styles.bar}>
                <span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
              </div>
            </div>
          );
        })}
      </div>

      <div className={styles.appSectionTitle}>Discovered skills</div>
      {protagonist.skills.length > 0 ? (
        <div className={styles.chipsRow}>
          {protagonist.skills.map((skill) => (
            <span key={skill.id} className={styles.skillChip}>
              <strong>{resolveCityTag(skill.name, cityName)}</strong>
              <em>
                {skillLevelLabel(skill.progress)} · {skill.progress}
              </em>
            </span>
          ))}
        </div>
      ) : (
        <div className={styles.emptyNote}>No skills discovered yet.</div>
      )}

      <div className={styles.appSectionTitle}>Money</div>
      <div className={styles.appCard}>
        <div className={styles.appRow}>
          <span className={`${styles.ico} ${styles.icoGreen}`}>
            <HubIcon name="wallet" />
          </span>
          <div className={styles.rMain}>
            <div className={styles.rTitle}>{formatMoney(save.cash)}</div>
            <div className={styles.rSub}>cash on hand</div>
          </div>
          <span className={styles.rSide}>
            <span className={styles.calBadge} data-variant="rent">
              Rent {rentDueShort}
            </span>
          </span>
        </div>
        <div className={styles.appRow}>
          <span className={styles.ico}>
            <HubIcon name="bookmark" />
          </span>
          <div className={styles.rMain}>
            <div className={styles.rTitle}>{formatMoney(snapshot.rent)} rent</div>
            <div className={styles.rSub}>due {rentDueShort} · no missed rents</div>
          </div>
        </div>
        <div className={styles.appRow}>
          <span className={styles.ico}>
            <HubIcon name="star" />
          </span>
          <div className={styles.rMain}>
            <div className={styles.rTitle}>No job yet</div>
            <div className={styles.rSub}>Ask around town to find work</div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- contacts */

function ContactProfilePage({
  id,
  member,
  cityName,
  onBack,
  onMessage,
}: {
  id: string;
  member: SnapshotCastMember;
  cityName: string;
  onBack: () => void;
  onMessage?: () => void;
}) {
  const name = resolveCityTag(member.name.trim() || id, cityName);
  const pronouns = resolveCityTag(member.pronouns.trim(), cityName);
  const birthday = resolveCityTag(member.birthday.trim(), cityName);
  const metaLine = [
    member.age !== null ? String(member.age) : null,
    pronouns,
    birthday ? `Birthday ${birthday}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const summary = resolveCityTag(member.summary.trim(), cityName);
  return (
    <div className={styles.appScreen}>
      <div className={styles.profileEditHead}>
        <button type="button" className={styles.ghost} onClick={onBack}>
          <span aria-hidden="true">←</span> Back
        </button>
        <h4>{name}</h4>
      </div>
      <div className={`${styles.appCard} ${styles.appCardPad} ${styles.profileCard}`}>
        <span
          className={`${styles.avatar} ${styles.avatarLg}`}
          style={avatarStyle(member.accentColor)}
          aria-hidden="true"
        >
          {initialsOf(name)}
        </span>
        <span className={styles.profileWho}>
          <span className={styles.profileName}>{name}</span>
          {metaLine && <span className={styles.rSub}>{metaLine}</span>}
          <span className={styles.rSub}>
            {member.gaveContactInfo ? 'Contact info shared' : 'No contact info yet'}
          </span>
          {member.gaveContactInfo && onMessage && (
            <button type="button" className={styles.contactMessageLink} onClick={onMessage}>
              Send message
            </button>
          )}
        </span>
        {member.gaveContactInfo && (
          <span className={styles.rSide}>
            <span className={styles.calBadge} data-variant="meeting">
              Contact info
            </span>
          </span>
        )}
      </div>
      <div className={styles.appSectionTitle}>Summary</div>
      <div className={`${styles.appCard} ${styles.appCardPad} ${styles.contactCard}`}>
        <p className={styles.contactValue}>{summary || 'No summary yet.'}</p>
      </div>
    </div>
  );
}

/**
 * Contacts lists only major characters whose cast flag says the protagonist
 * has met them. Each met row shows whether they have given the protagonist
 * their contact info yet; clicking a contact opens their profile page inside
 * the same app, with a Back button returning to the list. Contacts with
 * contact info also get a Send message link that opens their Messaging thread.
 * Unmet cast members are never listed.
 */
export function ContactsApp({
  save,
  cityName,
  onMessageContact,
}: AppProps & { onMessageContact?: (contactId: string) => void }) {
  const snapshot = save.snapshot;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const metMembers: { id: string; member: SnapshotCastMember }[] = [];
  for (const id of snapshot.castIds) {
    const member = snapshot.cast[id];
    if (member?.metProtagonist) metMembers.push({ id, member });
  }
  const selected = selectedId ? metMembers.find((entry) => entry.id === selectedId) : undefined;
  if (selected) {
    return (
      <ContactProfilePage
        id={selected.id}
        member={selected.member}
        cityName={cityName}
        onBack={() => setSelectedId(null)}
        onMessage={onMessageContact ? () => onMessageContact(selected.id) : undefined}
      />
    );
  }
  return (
    <div className={styles.appScreen}>
      <ul className={styles.contactList} aria-label="Contacts">
        {metMembers.length === 0 ? (
          <li className={styles.contactListEmpty}>
            <div className={styles.rTitle}>No contacts yet</div>
            <div className={styles.rSub}>People you meet out in the city will appear here.</div>
          </li>
        ) : (
          metMembers.map(({ id, member }) => {
            const name = resolveCityTag(member.name.trim() || id, cityName);
            const bio = resolveCityTag(member.bio.trim(), cityName);
            const sub = [
              member.gaveContactInfo ? 'Contact info shared' : 'No contact info yet',
              bio,
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <li key={id} className={styles.contactListItem}>
                <button
                  type="button"
                  className={styles.contactListRow}
                  aria-label={`Open ${name}'s profile`}
                  onClick={() => setSelectedId(id)}
                >
                  <span
                    className={styles.avatar}
                    style={avatarStyle(member.accentColor)}
                    aria-hidden="true"
                  >
                    {initialsOf(name)}
                  </span>
                  <span className={styles.rMain}>
                    <span className={styles.rTitle}>{name}</span>
                    <span className={styles.rSub}>{sub}</span>
                  </span>
                  {member.gaveContactInfo && (
                    <span className={styles.rSide}>
                      <span className={styles.calBadge} data-variant="meeting">
                        Contact info
                      </span>
                    </span>
                  )}
                </button>
              </li>
            );
          })
        )}
      </ul>
    </div>
  );
}

/* --------------------------------------------------------------- locations */

/**
 * Locations list: only places the protagonist has discovered appear. Clicking a
 * location opens its details page inside the same window (it does not travel).
 */
export function LocationsApp({ save, cityName }: AppProps) {
  const snapshot = save.snapshot;
  const places = snapshot.city.places.filter((place) => place.discovered);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = selectedId ? (places.find((place) => place.id === selectedId) ?? null) : null;
  const rentDueShort = formatDayDate(rentDueDate(snapshot.startDate, save.clock.day));

  if (selected) {
    const selectedName = resolveCityTag(
      selected.name.trim() || (selected.home ? 'Apartment' : 'Place'),
      cityName,
    );
    const selectedDescription = resolveCityTag(selected.description.trim(), cityName);
    const rentLine = selected.home ? `Rent ${formatMoney(snapshot.rent)} due ${rentDueShort}.` : '';
    return (
      <div className={`${styles.appScreen} ${styles.locationsScreen}`}>
        <div className={styles.profileEditHead}>
          <button type="button" className={styles.ghost} onClick={() => setSelectedId(null)}>
            <span aria-hidden="true">←</span> Back
          </button>
          <h4>{selectedName}</h4>
        </div>
        <div className={styles.locationsDetail}>
          {rentLine && <p>{rentLine}</p>}
          {selectedDescription && <p>{selectedDescription}</p>}
        </div>
      </div>
    );
  }

  return (
    <div className={`${styles.appScreen} ${styles.locationsScreen}`}>
      <ul
        className={`${styles.contactList} ${styles.locationsList}`}
        aria-label="Discovered locations"
      >
        {places.length === 0 ? (
          <li className={styles.contactListEmpty}>
            <div className={styles.rTitle}>No locations yet</div>
            <div className={styles.rSub}>Places you discover will appear here.</div>
          </li>
        ) : (
          places.map((place) => {
            const name = resolveCityTag(
              place.name.trim() || (place.home ? 'Apartment' : 'Place'),
              cityName,
            );
            const summary = resolveCityTag(place.summary.trim(), cityName);
            return (
              <li key={place.id} className={styles.contactListItem}>
                <button
                  type="button"
                  className={styles.contactListRow}
                  aria-label={`Open location details for ${name}`}
                  onClick={() => setSelectedId(place.id)}
                >
                  <span className={styles.rMain}>
                    <span className={styles.rTitle}>{name}</span>
                    {summary && <span className={styles.rSub}>{summary}</span>}
                  </span>
                  <span
                    className={`${styles.rSide} ${styles.placeKind}`}
                    role="img"
                    aria-label={place.home ? 'Home' : 'Destination'}
                    title={place.home ? 'Home' : 'Destination'}
                  >
                    <HubIcon name={place.home ? 'home' : 'locations'} size={15} />
                  </span>
                </button>
              </li>
            );
          })
        )}
      </ul>
    </div>
  );
}

/* ---------------------------------------------------------------- messaging */

/**
 * Messaging shows threads for met contacts whose contact info has been shared.
 * Opening a contact from their profile jumps straight to that thread. In a
 * thread the player can send a message; the message is saved immediately and
 * the contact's reply is requested from the connected model (with a Retry
 * prompt if the request or saving fails).
 */
export function MessagingApp({
  save,
  cityName,
  onSave,
  targetContactId,
  onClearTarget,
}: AppProps & {
  targetContactId?: string | null;
  onClearTarget?: () => void;
}) {
  const snapshot = save.snapshot;
  const knownContacts: { id: string; member: SnapshotCastMember }[] = [];
  for (const id of snapshot.castIds) {
    const member = snapshot.cast[id];
    if (member?.metProtagonist && member.gaveContactInfo) knownContacts.push({ id, member });
  }
  const [selectedId, setSelectedId] = useState<string | null>(targetContactId ?? null);
  const saveRef = useRef(save);
  const onSaveRef = useRef(onSave);
  const mountedRef = useRef(true);
  const chatLogRef = useRef<HTMLDivElement | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    setSelectedId(targetContactId ?? null);
  }, [targetContactId]);
  useEffect(() => {
    saveRef.current = save;
  }, [save]);
  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    setDraft('');
    setFormError(null);
  }, [selectedId]);

  // Opening a thread marks its incoming messages as read (clearing the
  // Messaging app notification dot once no unread messages remain).
  useEffect(() => {
    if (!selectedId) return;
    const current = saveRef.current;
    const next = markThreadRead(current, selectedId);
    if (next === current) return;
    const handler = onSaveRef.current;
    if (!handler) return;
    saveRef.current = next;
    void handler(next).catch(() => undefined);
  }, [selectedId, save]);

  const selected = selectedId ? knownContacts.find((entry) => entry.id === selectedId) : undefined;
  const selectedMessageCount = selected ? getThreadMessages(save, selected.id).length : 0;

  useEffect(() => {
    const node = chatLogRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [selectedId, selectedMessageCount]);

  const persist = async (next: GameSave): Promise<boolean> => {
    const handler = onSaveRef.current;
    if (!handler) return false;
    try {
      await handler(next);
      saveRef.current = next;
      return true;
    } catch {
      return false;
    }
  };

  const runReply = async (
    contactId: string,
    baseSave: GameSave,
    messageId: string,
  ): Promise<void> => {
    if (mountedRef.current) {
      setSending(true);
      setFormError(null);
    }
    try {
      const settings = useSettings.getState().settings;
      const connection = activeConnection(settings);
      if (!connection || !isConnectionConfigured(connection)) {
        throw new Error(
          'No story engine is connected. Connect a provider in Settings, then try again.',
        );
      }
      const result = await requestMessageReply({
        connection,
        settings,
        signal: new AbortController().signal,
        save: baseSave,
        contactId,
        upToMessageId: messageId,
        cityName,
        nsfw: settings.nsfw,
      });
      const latest = saveRef.current;
      const stillPending = getThreadMessages(latest, contactId).some(
        (message) => message.id === messageId && message.replyState === 'pending',
      );
      if (!stillPending) return;
      let next = updatePhoneMessage(latest, contactId, messageId, {
        replyState: 'replied',
        replyError: undefined,
      });
      const replyDay = latest.clock.day;
      const replySlot = latest.clock.slot;
      const takenIds = new Set(getThreadMessages(next, contactId).map((message) => message.id));
      for (const replyText of result.response.messages) {
        const replyId = createPhoneMessageId(takenIds, replyDay, replySlot);
        takenIds.add(replyId);
        next = appendPhoneMessage(next, contactId, {
          id: replyId,
          from: 'contact',
          text: replyText,
          day: replyDay,
          slot: replySlot,
        });
      }
      await persist(next);
    } catch (caught) {
      const message = requestErrorMessage(caught, 'Could not get a reply.');
      const latest = saveRef.current;
      const stillPending = getThreadMessages(latest, contactId).some(
        (entry) => entry.id === messageId && entry.replyState === 'pending',
      );
      if (stillPending) {
        const failed = updatePhoneMessage(latest, contactId, messageId, {
          replyState: 'failed',
          replyError: message,
        });
        await persist(failed);
      }
    } finally {
      if (mountedRef.current) setSending(false);
    }
  };

  const handleSend = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!selected || sending) return;
    const text = draft.trim();
    if (!text) {
      setFormError('Type a message first.');
      return;
    }
    if (text.length > MESSAGE_TEXT_MAX) {
      setFormError(`Messages can be at most ${MESSAGE_TEXT_MAX} characters.`);
      return;
    }
    const contactId = selected.id;
    const base = saveRef.current;
    const day = base.clock.day;
    const slot = base.clock.slot;
    const id = createPhoneMessageId(
      getThreadMessages(base, contactId).map((message) => message.id),
      day,
      slot,
    );
    const withPlayer = appendPhoneMessage(base, contactId, {
      id,
      from: 'player',
      text,
      day,
      slot,
      replyState: 'pending',
    });
    setDraft('');
    setFormError(null);
    setSending(true);
    const saved = await persist(withPlayer);
    if (!saved) {
      if (mountedRef.current) {
        setSending(false);
        setDraft(text);
        setFormError('Could not save that message. Try again.');
      }
      return;
    }
    await runReply(contactId, withPlayer, id);
  };

  const retryMessage = async (contactId: string, message: PhoneMessage): Promise<void> => {
    if (sending) return;
    const base = saveRef.current;
    const updated = updatePhoneMessage(base, contactId, message.id, {
      replyState: 'pending',
      replyError: undefined,
    });
    if (updated === base) return;
    setFormError(null);
    setSending(true);
    const saved = await persist(updated);
    if (!saved) {
      if (mountedRef.current) {
        setSending(false);
        setFormError('Could not retry that message. Try again.');
      }
      return;
    }
    await runReply(contactId, updated, message.id);
  };

  if (selected) {
    const name = resolveCityTag(selected.member.name.trim() || selected.id, cityName);
    const messages = getThreadMessages(save, selected.id);
    const backToList = (): void => {
      setSelectedId(null);
      onClearTarget?.();
    };
    return (
      <div className={styles.appScreen}>
        <div className={styles.profileEditHead}>
          <button type="button" className={styles.ghost} onClick={backToList}>
            <span aria-hidden="true">←</span> Back
          </button>
          <h4>{name}</h4>
        </div>
        {messages.length === 0 ? (
          <div className={`${styles.appCard} ${styles.appCardPad} ${styles.contactCard}`}>
            <p className={styles.contactValue}>No messages yet — say hi to {name}.</p>
          </div>
        ) : (
          <div
            ref={chatLogRef}
            className={styles.chatLog}
            role="log"
            aria-label={`Conversation with ${name}`}
          >
            {messages.map((message) => {
              const fromPlayer = message.from === 'player';
              const failed = fromPlayer && message.replyState === 'failed';
              return (
                <div
                  key={message.id}
                  className={`${styles.chatRow} ${
                    fromPlayer ? styles.chatRowPlayer : styles.chatRowContact
                  }`}
                >
                  <div
                    className={`${styles.chatBubble} ${
                      fromPlayer ? styles.chatBubblePlayer : styles.chatBubbleContact
                    }`}
                  >
                    <p className={styles.chatText}>{resolveCityTag(message.text, cityName)}</p>
                    {failed && (
                      <div className={styles.chatError} role="alert">
                        <span>{message.replyError || 'Could not get a reply.'}</span>
                        <button
                          type="button"
                          className={styles.contactMessageLink}
                          disabled={sending}
                          onClick={() => void retryMessage(selected.id, message)}
                        >
                          Retry
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {sending && (
          <div className={styles.chatTyping} role="status">
            {name} is typing…
          </div>
        )}
        {formError && !sending && (
          <p className={styles.profileFieldError} role="alert">
            {formError}
          </p>
        )}
        <form className={styles.chatComposer} onSubmit={(event) => void handleSend(event)}>
          <input
            className={styles.chatInput}
            type="text"
            aria-label={`Message ${name}`}
            placeholder={sending ? 'Waiting for a reply…' : `Text ${name}…`}
            value={draft}
            maxLength={MESSAGE_TEXT_MAX}
            disabled={sending}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setDraft(event.target.value)}
          />
          <button type="submit" className={styles.profileSave} disabled={sending || !draft.trim()}>
            Send
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className={styles.appScreen}>
      <ul className={styles.contactList} aria-label="Message threads">
        {knownContacts.length === 0 ? (
          <li className={styles.contactListEmpty}>
            <div className={styles.rTitle}>No messages yet</div>
            <div className={styles.rSub}>Texts with people you meet will appear here.</div>
          </li>
        ) : (
          knownContacts.map(({ id, member }) => {
            const name = resolveCityTag(member.name.trim() || id, cityName);
            const thread = getThreadMessages(save, id);
            const last = thread[thread.length - 1];
            const preview = last
              ? `${last.from === 'player' ? 'You: ' : ''}${resolveCityTag(last.text, cityName)}`
              : 'No messages yet';
            return (
              <li key={id} className={styles.contactListItem}>
                <button
                  type="button"
                  className={styles.contactListRow}
                  aria-label={`Open message thread with ${name}`}
                  onClick={() => setSelectedId(id)}
                >
                  <span
                    className={styles.avatar}
                    style={avatarStyle(member.accentColor)}
                    aria-hidden="true"
                  >
                    {initialsOf(name)}
                  </span>
                  <span className={styles.rMain}>
                    <span className={styles.rTitle}>{name}</span>
                    <span className={styles.rSub}>{preview}</span>
                  </span>
                  <span className={styles.rSide}>
                    <span className={styles.calBadge} data-variant="meeting">
                      Text
                    </span>
                  </span>
                </button>
              </li>
            );
          })
        )}
      </ul>
    </div>
  );
}
