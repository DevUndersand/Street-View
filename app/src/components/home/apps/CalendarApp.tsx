import { useState } from 'react';
import {
  importantDatesOnDate,
  mergeImportantDates,
  type ImportantDate,
} from '@/city/calendarDates';
import { resolveCityTag } from '@/city/cityTag';
import { TIME_OF_DAY_IDS, type TimeOfDayId } from '@/city/timeOfDay';
import { formatMoney } from '@/lib/format';
import type { GameSave } from '@/repositories/saveRepo';
import {
  dateKey,
  dayNumberForDate,
  formatLongDateNoYear,
  formatMonthName,
  formatMonthYear,
  formatSlot,
  runDate,
} from '../hubFormat';
import styles from '../HomeScreen.module.css';
import type { AppProps } from './appShared';

type BadgeVariant =
  | 'neutral'
  | 'meeting'
  | 'work'
  | 'rent'
  | 'outing'
  | 'major'
  | 'medium'
  | 'minor'
  | 'birthday';

interface AgendaEvent {
  id: string;
  slot?: TimeOfDayId;
  timeLabel?: string;
  title: string;
  detail: string;
  location: string;
  badge: string;
  variant: BadgeVariant;
  attendees?: string;
  summary?: string;
}

function importantDateBadge(entry: ImportantDate): { badge: string; variant: BadgeVariant } {
  if (entry.kind === 'birthday') return { badge: 'Birthday', variant: 'birthday' };
  if (entry.scale === 'major') return { badge: 'Major', variant: 'major' };
  if (entry.scale === 'minor') return { badge: 'Minor', variant: 'minor' };
  return { badge: 'Local', variant: 'medium' };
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

function eventsForDate(save: GameSave, date: Date): AgendaEvent[] {
  const snapshot = save.snapshot;
  const cityName = snapshot.city.cityName;
  const day = dayNumberForDate(snapshot.startDate, date);
  const key = dateKey(date);
  const homeName = resolveCityTag(snapshot.apartment.name.trim() || 'Apartment', cityName);
  const events: AgendaEvent[] = [];

  const allImportantDates = mergeImportantDates(
    snapshot.city.importantDates,
    snapshot.cast,
    cityName,
  );
  for (const entry of importantDatesOnDate(allImportantDates, key)) {
    const { badge, variant } = importantDateBadge(entry);
    const location = entry.locationId
      ? calendarLocationLabel(save, { locationId: entry.locationId }, cityName)
      : '';
    events.push({
      id: `imp_${entry.id}`,
      timeLabel: 'All day',
      title: resolveCityTag(entry.title, cityName),
      detail: resolveCityTag(entry.detail, cityName).trim(),
      location,
      badge,
      variant,
    });
  }
  const attendeeLabel = (entry: { attendees: string[] }): string | undefined => {
    if (entry.attendees.length === 0) return undefined;
    return entry.attendees
      .map((id) =>
        id === 'protagonist'
          ? resolveCityTag(snapshot.protagonist.name.trim() || 'You', cityName)
          : resolveCityTag(snapshot.cast[id]?.name.trim() || id, cityName),
      )
      .join(', ');
  };

  if (day >= 1) {
    for (const entry of snapshot.protagonist.calendar ?? []) {
      if (entry.kind !== 'once' || entry.date !== key) continue;
      const attendees = attendeeLabel(entry);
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
  events.sort((a, b) => {
    const aOrder = a.slot ? TIME_OF_DAY_IDS.indexOf(a.slot) : -1;
    const bOrder = b.slot ? TIME_OF_DAY_IDS.indexOf(b.slot) : -1;
    return aOrder - bOrder;
  });
  return events;
}

/**
 * Player-only calendar: month grid with selectable days and a day agenda.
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
              <span className={styles.calItemTime}>
                {event.slot ? formatSlot(event.slot) : (event.timeLabel ?? 'All day')}
              </span>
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
