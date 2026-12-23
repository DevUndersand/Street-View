import { useEffect, useState, type CSSProperties, type RefObject } from 'react';
import { resolveCityTag } from '@/city/cityTag';
import { TIME_OF_DAY_IDS, type TimeOfDayId } from '@/city/timeOfDay';
import { formatMoney } from '@/lib/format';
import { getThreadMessages, hasUnreadMessages } from '@/messaging/messages';
import type { GameSave } from '@/repositories/saveRepo';
import { useUI } from '@/store/uiStore';
import { HubIcon, type HubIconName } from './HubIcon';
import {
  dateKey,
  formatDayDate,
  formatShortDate,
  formatSlot,
  rentDueDate,
  runDate,
  weekdayForDate,
} from './hubFormat';
import type { HubWindowId, PhoneAppId } from './hubTypes';
import { useDeskDrag } from './useDeskDrag';
import styles from './HomeScreen.module.css';

interface PhoneAppDef {
  id: PhoneAppId;
  label: string;
  icon: HubIconName;
  tint: string;
}

/** The nine phone apps, in the mockup's 3 x 3 order. */
const PHONE_APPS: readonly PhoneAppDef[] = [
  { id: 'calendar', label: 'Calendar', icon: 'calendar', tint: 'calendar' },
  { id: 'inspector', label: 'Inspector', icon: 'inspector', tint: 'inspector' },
  { id: 'settings', label: 'Settings', icon: 'settings', tint: 'settings' },
  { id: 'saves', label: 'Save / Load', icon: 'saves', tint: 'saves' },
  { id: 'profile', label: 'Player Profile', icon: 'profile', tint: 'profile' },
  { id: 'contacts', label: 'Contacts', icon: 'contacts', tint: 'contacts' },
  { id: 'locations', label: 'Locations', icon: 'locations', tint: 'locations' },
  { id: 'messaging', label: 'Messaging', icon: 'messaging', tint: 'messaging' },
  { id: 'menu', label: 'Main Menu', icon: 'menu', tint: 'menu' },
];

interface PhoneNotification {
  id: string;
  dot: 'teal' | 'amber';
  headline: string;
  body: string;
  detail: string;
}

interface OwnCalendarOccurrence {
  day: number;
  slot: TimeOfDayId;
  title: string;
  detail: string;
}

/**
 * Next occurrences from the player's own calendar (never another character's):
 * once-off events on their run day and recurring events on their weekday,
 * starting from the current run day. Completed once-off events (with a
 * summary) are skipped as upcoming reminders.
 */
function upcomingOwnCalendarEvents(save: GameSave, limit: number): OwnCalendarOccurrence[] {
  const snapshot = save.snapshot;
  const city = snapshot.city.cityName;
  const calendar = snapshot.protagonist.calendar ?? [];
  const startDay = Math.max(1, save.clock.day);
  const occurrences: OwnCalendarOccurrence[] = [];
  for (let offset = 0; offset < 7 && occurrences.length < limit; offset += 1) {
    const day = startDay + offset;
    const date = runDate(snapshot.startDate, day);
    const weekday = weekdayForDate(date);
    const key = dateKey(date);
    const dayEvents = calendar.filter((entry) => {
      if (entry.kind === 'once') return entry.date === key && entry.summary.trim() === '';
      return entry.weekday === weekday;
    });
    dayEvents.sort((a, b) => TIME_OF_DAY_IDS.indexOf(a.time) - TIME_OF_DAY_IDS.indexOf(b.time));
    for (const entry of dayEvents) {
      occurrences.push({
        day,
        slot: entry.time,
        title: resolveCityTag(entry.title, city) || 'Scheduled',
        detail: resolveCityTag(entry.detail, city).trim(),
      });
      if (occurrences.length >= limit) break;
    }
  }
  return occurrences;
}

/**
 * Grounded notifications: incoming texts from the latest home check-in,
 * upcoming events from the player's own calendar, and the next rent morning.
 */
function buildNotifications(save: GameSave): PhoneNotification[] {
  const snapshot = save.snapshot;
  const city = snapshot.city.cityName;
  const startDate = snapshot.startDate;
  const incomingTexts: PhoneNotification[] = [];
  for (const id of snapshot.castIds) {
    const member = snapshot.cast[id];
    if (!member?.metProtagonist || !member.gaveContactInfo) continue;
    const messages = getThreadMessages(save, id);
    const last = messages[messages.length - 1];
    if (
      !last ||
      last.from !== 'contact' ||
      last.day !== save.clock.day ||
      last.slot !== save.clock.slot
    ) {
      continue;
    }
    incomingTexts.push({
      id: `text_${id}_${last.id}`,
      dot: 'teal',
      headline: resolveCityTag(member.name.trim() || id, city),
      body: resolveCityTag(last.text, city),
      detail: `Message · ${formatSlot(last.slot)}`,
    });
  }
  const upcoming = upcomingOwnCalendarEvents(save, 2).map<PhoneNotification>((event, index) => ({
    id: `calendar_${event.day}_${event.slot}_${index}`,
    dot: 'teal',
    headline: 'Calendar',
    body: `${event.title}, ${formatDayDate(runDate(startDate, event.day))} · ${formatSlot(event.slot)}`,
    detail: event.detail,
  }));

  const homeName = resolveCityTag(snapshot.apartment.name.trim() || 'Apartment', city);
  const rentReminder: PhoneNotification = {
    id: 'rent_due',
    dot: 'amber',
    headline: 'Calendar',
    body: `Rent due, ${formatDayDate(rentDueDate(startDate, save.clock.day))} · Morning`,
    detail: `${formatMoney(snapshot.rent)} · ${homeName}`,
  };

  const calendarNotifications = upcoming.length >= 2 ? upcoming : [...upcoming, rentReminder];
  return [...incomingTexts, ...calendarNotifications];
}

interface PhoneWidgetProps {
  save: GameSave;
  deskRef: RefObject<HTMLDivElement>;
  visible: boolean;
  openWindowIds?: readonly HubWindowId[];
  focusedWindowId?: HubWindowId | null;
  onOpenApp: (app: PhoneAppId) => void;
  nextZ: () => number;
}

/**
 * Kinetic HUD command dock floating on the right edge of the desk: status row,
 * live notifications, app launcher ribbon with open-window indicators, and
 * drag support clamped to the desk.
 */
export function PhoneWidget({
  save,
  deskRef,
  visible,
  openWindowIds = [],
  focusedWindowId = null,
  onOpenApp,
  nextZ,
}: PhoneWidgetProps) {
  const engineConnected = useUI((s) => s.engineConnected);
  const [screenHeight, setScreenHeight] = useState<number | null>(null);
  const [placement, setPlacement] = useState<{
    left: number | null;
    top: number | null;
    z: number;
  }>({ left: null, top: null, z: 11 });

  const { elementRef, dragging, startDrag } = useDeskDrag({
    deskRef,
    onStart: () => {
      const z = nextZ();
      setPlacement((current) => ({ ...current, z }));
    },
    onMove: (left, top) => {
      setPlacement((current) => ({ ...current, left, top }));
    },
  });

  useEffect(() => {
    if (!visible) return;
    const measure = (): void => {
      const desk = deskRef.current;
      if (!desk) return;
      const narrow =
        typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 860px)').matches;
      if (narrow) {
        setScreenHeight(null);
        return;
      }
      // Mockup sizing: taller phone that fits the desk; content scrolls inside.
      const maxH = desk.clientHeight - 14 - 20 - 8;
      setScreenHeight(Math.max(240, Math.min(630, maxH)));
    };
    measure();
    window.addEventListener('resize', measure);
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (observer && deskRef.current) observer.observe(deskRef.current);
    return () => {
      window.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, [deskRef, visible]);

  const snapshot = save.snapshot;
  const dayDate = runDate(snapshot.startDate, save.clock.day);
  const slotLabel = formatSlot(save.clock.slot);
  const shortDate = formatShortDate(dayDate);
  const notifications = buildNotifications(save);
  const unreadMessages = hasUnreadMessages(save);
  const metContactCount = snapshot.castIds.reduce(
    (count, id) => count + (snapshot.cast[id]?.metProtagonist ? 1 : 0),
    0,
  );
  // Compact cash chip: just the amount, no "cash" label, e.g. "$5000".
  const roundedCash = Math.round(save.cash);
  const cashLabel = roundedCash < 0 ? `-$${Math.abs(roundedCash)}` : `$${roundedCash}`;

  const style: CSSProperties = { zIndex: placement.z };
  if (placement.left !== null && placement.top !== null) {
    style.left = Math.round(placement.left);
    style.top = Math.round(placement.top);
    style.right = 'auto';
  }

  const className = [
    styles.phoneWidget,
    visible ? '' : styles.phoneHidden,
    dragging ? styles.dragging : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <section
      ref={elementRef}
      className={className}
      style={style}
      aria-label="Phone home screen"
      hidden={!visible}
      onPointerDown={(event) => startDrag(event)}
    >
      <div className={styles.phoneShell}>
        <div
          className={styles.phoneScreen}
          style={screenHeight !== null ? { height: `${screenHeight}px` } : undefined}
        >
          <div className={styles.pmStatus}>
            <span>
              {shortDate} · {slotLabel}
            </span>
            <span className={styles.pmHeaderRight}>
              <span className={styles.pmStats}>
                <strong className={save.cash < 0 ? styles.cashNegative : undefined}>
                  {cashLabel}
                </strong>
              </span>
              <span
                className={styles.pmDots}
                title={engineConnected ? 'Engine connected' : 'Engine not connected'}
                aria-label={engineConnected ? 'Engine connected' : 'Engine not connected'}
              >
                <i className={styles.pmDotTeal} />
                <i className={engineConnected ? styles.pmDotGreen : styles.pmDotOff} />
              </span>
            </span>
          </div>

          <div className={styles.hpNotifs} aria-label="Notifications">
            {notifications.map((notification) => (
              <div key={notification.id} className={styles.pmNotif}>
                <span
                  className={`${styles.pmNotifDot} ${
                    notification.dot === 'amber' ? styles.pmNotifDotAmber : styles.pmNotifDotTeal
                  }`}
                />
                <span>
                  <strong>{notification.headline}</strong> · {notification.body}
                  {notification.detail && <em>{notification.detail}</em>}
                </span>
              </div>
            ))}
          </div>

          <div className={styles.hpApps}>
            {PHONE_APPS.map((app) => {
              const isOpen = openWindowIds.includes(app.id as HubWindowId);
              const isFocused = focusedWindowId === app.id;
              return (
                <button
                  key={app.id}
                  type="button"
                  className={`${styles.pmApp} ${isOpen ? styles.pmAppOpen : ''} ${
                    isFocused ? styles.pmAppFocused : ''
                  }`}
                  data-unread-app={app.id === 'messaging' && unreadMessages ? 'true' : undefined}
                  onClick={() => onOpenApp(app.id)}
                >
                  <span className={`${styles.pmIcon} ${styles[`icon_${app.tint}`] ?? ''}`}>
                    <HubIcon name={app.icon} />
                    {app.id === 'messaging' && unreadMessages && (
                      <span
                        className={styles.pmUnreadDot}
                        data-unread-dot="true"
                        aria-hidden="true"
                      />
                    )}
                    {app.id === 'contacts' && metContactCount > 0 && (
                      <span
                        className={styles.pmBadge}
                        aria-label={`${metContactCount} met ${metContactCount === 1 ? 'contact' : 'contacts'}`}
                      >
                        {metContactCount}
                      </span>
                    )}
                  </span>
                  <span className={styles.pmAppLabel}>{app.label}</span>
                  {isOpen && <span className={styles.pmOpenPip} aria-hidden="true" />}
                </button>
              );
            })}
          </div>

          <div className={styles.hpHomeIndicator} aria-hidden="true">
            <span />
          </div>
        </div>
      </div>
    </section>
  );
}
