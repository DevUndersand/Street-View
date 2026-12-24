/**
 * The three ordered time-of-day slots the story clock moves through
 * (Morning → Afternoon → Evening). Place backgrounds are stored one image
 * per slot.
 */
export const TIME_OF_DAY_IDS = ['morning', 'afternoon', 'evening'] as const;

export type TimeOfDayId = (typeof TIME_OF_DAY_IDS)[number];

export const TIME_OF_DAY_LABELS: Record<TimeOfDayId, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
};

export function isTimeOfDayId(value: unknown): value is TimeOfDayId {
  return typeof value === 'string' && (TIME_OF_DAY_IDS as readonly string[]).includes(value);
}
