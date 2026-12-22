/**
 * The five ordered time-of-day slots the story clock moves through
 * (Morning → Midday → Afternoon → Evening → Night). Place backgrounds are
 * stored one image per slot.
 */
export const TIME_OF_DAY_IDS = ['morning', 'midday', 'afternoon', 'evening', 'night'] as const;

export type TimeOfDayId = (typeof TIME_OF_DAY_IDS)[number];

export const TIME_OF_DAY_LABELS: Record<TimeOfDayId, string> = {
  morning: 'Morning',
  midday: 'Midday',
  afternoon: 'Afternoon',
  evening: 'Evening',
  night: 'Night',
};

export function isTimeOfDayId(value: unknown): value is TimeOfDayId {
  return typeof value === 'string' && (TIME_OF_DAY_IDS as readonly string[]).includes(value);
}
