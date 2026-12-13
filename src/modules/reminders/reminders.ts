// Saving and reading a user's reminders (spec 4.7). A reminder belongs to one user and
// one event; it isn't part of the event, so setting one neither changes the event's
// version nor notifies the other user nor goes to Google.

import "server-only";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import type { CalendarEvent } from "@/modules/events/events";
import { MAX_REMINDERS, isMinutesBefore } from "./times";

/** An event as the calendar gets it: with the signed-in user's reminders (minutes before). */
export type EventWithReminders = CalendarEvent & { reminders: number[] };

export type SetRemindersResult =
  { ok: true; minutesBefore: number[] } | { ok: false; reason: "invalid" | "tooMany" | "notFound" };

/**
 * A list of reminder times as sent by the browser: whole minutes from 0 to 4 weeks,
 * each once, at most MAX_REMINDERS. Sorted, the earliest reminder (most minutes) last.
 */
export function parseMinutesBefore(
  value: unknown,
): { ok: true; minutesBefore: number[] } | { ok: false; reason: "invalid" | "tooMany" } {
  if (!Array.isArray(value) || !value.every(isMinutesBefore))
    return { ok: false, reason: "invalid" };
  const minutesBefore = [...new Set(value)].sort((a, b) => a - b);
  return minutesBefore.length > MAX_REMINDERS
    ? { ok: false, reason: "tooMany" }
    : { ok: true, minutesBefore };
}

/**
 * Replaces a user's reminders for an event (an empty list removes them). The event must
 * exist and not be deleted.
 */
export async function setMyReminders(
  userId: string,
  eventId: string,
  value: unknown,
): Promise<SetRemindersResult> {
  const parsed = parseMinutesBefore(value);
  if (!parsed.ok) return parsed;
  const { minutesBefore } = parsed;
  return prisma.$transaction(async (tx) => {
    // Locks the event, so a deletion that commits meanwhile can't leave reminders behind
    // on it (it would wait for this, or this sees it deleted), and two saves for it run
    // one after the other: the later one replaces the earlier, never a mix of both.
    const [event] = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "event" WHERE "id" = ${eventId} AND "deletedAt" IS NULL FOR UPDATE`;
    if (!event) return { ok: false, reason: "notFound" } as const;
    await tx.reminder.deleteMany({
      where: { userId, eventId, minutesBefore: { notIn: minutesBefore } },
    });
    await tx.reminder.createMany({
      data: minutesBefore.map((minutes) => ({ userId, eventId, minutesBefore: minutes })),
      skipDuplicates: true,
    });
    return { ok: true, minutesBefore } as const;
  });
}

/** A user's reminders for the given events: event id -> minutes before, sorted. */
export async function remindersByEvent(
  userId: string,
  eventIds: string[],
): Promise<Map<string, number[]>> {
  const rows = await prisma.reminder.findMany({
    where: { userId, eventId: { in: [...new Set(eventIds)] } },
    select: { eventId: true, minutesBefore: true },
    orderBy: { minutesBefore: "asc" },
  });
  const byEvent = new Map<string, number[]>();
  for (const row of rows) {
    byEvent.set(row.eventId, [...(byEvent.get(row.eventId) ?? []), row.minutesBefore]);
  }
  return byEvent;
}

/**
 * Within a transaction: gives a new series every user's reminders of the series it was
 * split from ("this and following", from the occurrence at fromStart), so they go on for
 * the later occurrences. A reminder already sent for one of them is kept as sent for its
 * copy: it goes again only if the occurrence's time changes (reminderKey).
 */
export async function copyReminders(
  tx: Prisma.TransactionClient,
  fromEventId: string,
  toEventId: string,
  fromStart: string,
): Promise<void> {
  const reminders = await tx.reminder.findMany({
    where: { eventId: fromEventId },
    select: { id: true, userId: true, minutesBefore: true },
  });
  if (reminders.length === 0) return;
  const copies = await tx.reminder.createManyAndReturn({
    data: reminders.map(({ userId, minutesBefore }) => ({
      userId,
      minutesBefore,
      eventId: toEventId,
    })),
    select: { id: true, userId: true, minutesBefore: true },
  });
  const copyOf = new Map(
    reminders.map((reminder) => [
      reminder.id,
      copies.find(
        (copy) => copy.userId === reminder.userId && copy.minutesBefore === reminder.minutesBefore,
      )!.id,
    ]),
  );
  // Original starts compare as text: all ISO instants, or all dates.
  const sent = await tx.notification.findMany({
    where: { kind: "REMINDER", eventId: fromEventId, originalStart: { gte: fromStart } },
    select: { id: true, reminderKey: true },
  });
  for (const { id, reminderKey } of sent) {
    const at = reminderKey!.indexOf("@");
    const copy = copyOf.get(reminderKey!.slice(0, at));
    if (!copy) continue;
    await tx.notification.update({
      where: { id },
      data: { reminderKey: `${copy}${reminderKey!.slice(at)}` },
    });
  }
}
