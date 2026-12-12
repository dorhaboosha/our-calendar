// How a reminder time reads, and the choices the form offers (spec 4.7). Pure, for the
// browser and the server alike.

import { MAX_MINUTES_BEFORE, PRESETS } from "./times";

/** Looks up a message by key, as next-intl's t() does. */
type Translate = (key: string, values?: Record<string, string | number>) => string;

export const UNITS = ["minutes", "hours", "days", "weeks"] as const;
export type ReminderUnit = (typeof UNITS)[number];

export const UNIT_MINUTES: Record<ReminderUnit, number> = {
  minutes: 1,
  hours: 60,
  days: 24 * 60,
  weeks: 7 * 24 * 60,
};

/**
 * The ready-made choices. An all-day event counts from 09:00 on its day, so it is
 * offered whole days only; a free time can still be any.
 */
export function presetsFor(isAllDay: boolean): readonly number[] {
  return isAllDay ? PRESETS.filter((minutes) => minutes % UNIT_MINUTES.days === 0) : PRESETS;
}

/** A free time ("3 days") in minutes, or null if it isn't a whole number from 1 to 4 weeks. */
export function minutesOf(amount: string, unit: ReminderUnit): number | null {
  if (!/^\d+$/.test(amount.trim())) return null;
  const minutes = Number(amount.trim()) * UNIT_MINUTES[unit];
  return minutes >= 1 && minutes <= MAX_MINUTES_BEFORE ? minutes : null;
}

/**
 * "בזמן האירוע", "15 דקות לפני", "שעתיים לפני", "יום לפני", "שבוע לפני": in the largest
 * unit it fits whole. For an all-day event, a whole number of days says it is at 09:00.
 */
export function describeMinutesBefore(minutes: number, isAllDay: boolean, t: Translate): string {
  if (minutes === 0) return t(isAllDay ? "reminders.atStartAllDay" : "reminders.atStart");
  const unit = [...UNITS].reverse().find((each) => minutes % UNIT_MINUTES[each] === 0) ?? "minutes";
  const text = t(`reminders.before.${unit}`, { count: minutes / UNIT_MINUTES[unit] });
  return isAllDay && minutes % UNIT_MINUTES.days === 0
    ? t("reminders.atNine", { when: text })
    : text;
}
