// When reminders go out (spec 4.7). Pure: the occurrences come from listEvents, with a
// series' exceptions applied, so a moved occurrence counts at its new time and a
// cancelled one isn't there.

import { type LocalDate, addDays, toInstant, toLocal } from "@/modules/events/time";

/** Reminders a user may set on one event. */
export const MAX_REMINDERS = 5;
/** The earliest a reminder may be: 4 weeks before. */
export const MAX_MINUTES_BEFORE = 4 * 7 * 24 * 60;
/** What an all-day event's reminders count back from, on its first day. */
export const ALL_DAY_TIME = "09:00";
/** A late reminder is still sent until this long after its occurrence started. */
export const LATE_MINUTES = 10;
/** The ready-made choices: when it starts, 15 minutes, an hour, 3 hours, a day, 2 days, a week. */
export const PRESETS = [0, 15, 60, 3 * 60, 24 * 60, 2 * 24 * 60, 7 * 24 * 60] as const;

const MINUTE = 60 * 1000;
const DAY_MINUTES = 24 * 60;

/** An event, or one occurrence of a series, where it is now. */
export type ReminderOccurrence = {
  /** The event's id; every occurrence of a series has the series' id. */
  eventId: string;
  isAllDay: boolean;
  /** An ISO instant; for an all-day event, its first date ("YYYY-MM-DD"). */
  start: string;
  timezone: string;
};

/** What a reminder's time depends on: an occurrence's start, or a notification's details. */
type OccurrenceTime = Pick<ReminderOccurrence, "isAllDay" | "start" | "timezone">;

export type UserReminder = {
  id: string;
  userId: string;
  eventId: string;
  minutesBefore: number;
};

/** A reminder to send, with its occurrence (as given, with anything else it carries). */
export type DueReminder<O extends ReminderOccurrence = ReminderOccurrence> = {
  reminder: UserReminder;
  occurrence: O;
  sendAt: Date;
};

/** True for a whole number of minutes from 0 to 4 weeks. */
export function isMinutesBefore(value: unknown): value is number {
  return (
    Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_MINUTES_BEFORE
  );
}

/** What the occurrence's reminders count back from: its start, or 09:00 on its first day. */
export function referenceTime(occurrence: OccurrenceTime): Date {
  return occurrence.isAllDay
    ? toInstant(occurrence.start as LocalDate, ALL_DAY_TIME, occurrence.timezone)
    : new Date(occurrence.start);
}

/**
 * When a reminder goes out for an occurrence. Whole days count by the calendar, at the
 * same clock time ("a day before" 10:00 is 10:00 the day before, even across a clock
 * change); the rest of the minutes are counted back from there.
 */
export function sendTime(occurrence: OccurrenceTime, minutesBefore: number): Date {
  const reference = referenceTime(occurrence);
  const days = Math.floor(minutesBefore / DAY_MINUTES);
  const rest = minutesBefore % DAY_MINUTES;
  const local = toLocal(reference, occurrence.timezone);
  const sameTime =
    days === 0 ? reference : toInstant(addDays(local.date, -days), local.time, occurrence.timezone);
  return new Date(sameTime.getTime() - rest * MINUTE);
}

/**
 * Identifies one reminder for one occurrence, where the occurrence is now: sent once,
 * and again only if the occurrence moves to another time.
 */
export function reminderKey(reminderId: string, occurrence: ReminderOccurrence): string {
  return `${reminderId}@${occurrence.start}`;
}

/** Each user's reminders, matched with the occurrences of their events. */
function* pairs<O extends ReminderOccurrence>(
  reminders: UserReminder[],
  occurrences: O[],
): Generator<DueReminder<O>> {
  const byEvent = Map.groupBy(occurrences, (occurrence) => occurrence.eventId);
  for (const reminder of reminders) {
    for (const occurrence of byEvent.get(reminder.eventId) ?? []) {
      yield { reminder, occurrence, sendAt: sendTime(occurrence, reminder.minutesBefore) };
    }
  }
}

/**
 * The reminders to send at now: for each user and occurrence, of the reminders whose
 * time has come, only the latest, and only until LATE_MINUTES after the occurrence
 * started. One already sent is left out by its reminderKey, when it is saved.
 */
export function dueReminders<O extends ReminderOccurrence>(
  reminders: UserReminder[],
  occurrences: O[],
  now: Date,
): DueReminder<O>[] {
  const latest = new Map<string, DueReminder<O>>();
  for (const due of pairs(reminders, occurrences)) {
    const deadline = referenceTime(due.occurrence).getTime() + LATE_MINUTES * MINUTE;
    if (due.sendAt > now || now.getTime() >= deadline) continue;
    const group = `${due.reminder.userId}|${due.occurrence.eventId}|${due.occurrence.start}`;
    const kept = latest.get(group);
    if (!kept || due.sendAt > kept.sendAt) latest.set(group, due);
  }
  return [...latest.values()];
}

/** When the next reminder goes out after now, or null if none does. */
export function nextSendTime(
  reminders: UserReminder[],
  occurrences: ReminderOccurrence[],
  now: Date,
): Date | null {
  let next: Date | null = null;
  for (const { sendAt } of pairs(reminders, occurrences)) {
    if (sendAt > now && (!next || sendAt < next)) next = sendAt;
  }
  return next;
}
