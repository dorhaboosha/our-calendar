// Sending the reminders whose time has come (spec 4.7): each becomes a notification in
// its user's bell, then goes to the user's phones like any notification. Run when
// something wakes the app for a reminder, and as a safety net on page views and once a
// day.

import "server-only";
import { appConfig } from "@/config/app.config";
import { prisma } from "@/lib/prisma";
import { type CalendarEvent, listEvents } from "@/modules/events/events";
import { KEEP_DAYS, detailsOf } from "@/modules/notifications/notifications";
import { type PushSender, sendPendingPushes } from "@/modules/notifications/push";
import {
  type UserReminder,
  LATE_MINUTES,
  MAX_MINUTES_BEFORE,
  dueReminders,
  reminderKey,
} from "./times";

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;

/** An occurrence that has reminders, as the reminder times need it, with the event. */
export type OccurrenceWithEvent = {
  eventId: string;
  isAllDay: boolean;
  start: string;
  timezone: string;
  event: CalendarEvent;
};

/**
 * Every reminder, and the occurrences of their events that overlap [from, to): a series'
 * exceptions applied, deleted events left out (listEvents).
 */
export async function remindersWithOccurrences(
  from: Date,
  to: Date,
): Promise<{ reminders: UserReminder[]; occurrences: OccurrenceWithEvent[] }> {
  const reminders = await prisma.reminder.findMany({
    select: { id: true, userId: true, eventId: true, minutesBefore: true },
  });
  if (reminders.length === 0) return { reminders, occurrences: [] };
  const eventIds = [...new Set(reminders.map((reminder) => reminder.eventId))];
  const events = await listEvents(from, to, appConfig.timeZone, eventIds);
  const occurrences = events.map((event) => ({
    eventId: event.id,
    isAllDay: event.isAllDay,
    start: event.start,
    timezone: event.timezone,
    event,
  }));
  return { reminders, occurrences };
}

/**
 * Adds a bell notification for each reminder whose time has come (once per reminder and
 * occurrence, even with two runs at once: reminderKey is unique), then sends them to the
 * phones; also any added by an earlier run that stopped before sending them. Returns how
 * many were added.
 */
export async function sendDueReminders({
  now = new Date(),
  send,
}: { now?: Date; send?: PushSender } = {}): Promise<number> {
  // An occurrence still gets a late reminder until LATE_MINUTES after its start, and
  // its earliest reminder is MAX_MINUTES_BEFORE ahead of it; a day more for whole days
  // counted across a clock change.
  const { reminders, occurrences } = await remindersWithOccurrences(
    new Date(now.getTime() - LATE_MINUTES * MINUTE),
    new Date(now.getTime() + MAX_MINUTES_BEFORE * MINUTE + DAY),
  );
  const due = dueReminders(reminders, occurrences, now);
  if (due.length === 0) return 0;

  const { count } = await prisma.notification.createMany({
    data: due.map(({ reminder, occurrence }) => {
      const { event } = occurrence;
      return {
        recipientUserId: reminder.userId,
        actorUserId: null,
        kind: "REMINDER" as const,
        eventId: event.id,
        // An occurrence of a series opens as that occurrence.
        scope: event.recurrence ? ("THIS" as const) : null,
        originalStart: event.recurrence?.originalStart ?? null,
        details: detailsOf({ ...event, rrule: event.recurrence?.rrule ?? null }),
        reminderKey: reminderKey(reminder.id, occurrence),
        createdAt: now,
        updatedAt: now,
      };
    }),
    skipDuplicates: true,
  });
  await sendPendingPushes({ now, ...(send && { send }) });
  if (count > 0) {
    await prisma.notification.deleteMany({
      where: {
        recipientUserId: { in: [...new Set(due.map(({ reminder }) => reminder.userId))] },
        updatedAt: { lt: new Date(now.getTime() - KEEP_DAYS * DAY) },
      },
    });
  }
  return count;
}
