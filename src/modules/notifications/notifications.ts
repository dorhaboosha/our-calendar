// Notifications: when one user creates, changes or deletes an event, the other is told
// (spec 4.6). A notification is added in the same transaction as the change, like the
// export's job, so a saved change always has its notification.
//
// The events module calls notifyChange with what changed; it knows nothing else about
// notifications.

import "server-only";
import { appConfig } from "@/config/app.config";
import type { NotificationKind, NotificationScope, Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { occurrencesBetween } from "@/modules/events/recurrence";
import { type LocalDate, toLocal } from "@/modules/events/time";

/** Notifications older than this are deleted. */
export const KEEP_DAYS = 30;
/** A later change within this time, before it was read, updates the notification. */
export const MERGE_MINUTES = 10;

const MINUTE = 60 * 1000;

/** What a change can change, in the order a notification lists them. */
export const CHANGED_FIELDS = [
  "title",
  "time",
  "repeat",
  "owner",
  "category",
  "location",
  "description",
] as const;
export type ChangedField = (typeof CHANGED_FIELDS)[number];

/**
 * An event, or one occurrence of a series, as the notification compares it. Times are
 * as the API sends them: ISO instants, or "YYYY-MM-DD" dates with an exclusive end.
 */
export type EventSnapshot = {
  title: string;
  /** A user key from app.config.ts, or "shared". */
  owner: string;
  category: string;
  isAllDay: boolean;
  start: string;
  end: string;
  timezone: string;
  /** The series' rule, or null for a one-off event. */
  rrule: string | null;
  description: string | null;
  location: string | null;
};

/** What a notification keeps of the event (Notification.details). */
export type NotificationDetails = Omit<EventSnapshot, "description" | "location"> & {
  /** For a change: which fields changed. Empty otherwise. */
  changed: ChangedField[];
};

export type EventChange = {
  actorUserId: string;
  kind: NotificationKind;
  /** The event, or the series. */
  eventId: string;
  /** A change to some occurrences of a series: which, and the one it was made from. */
  occurrence?: { scope: "this" | "following"; originalStart: string };
  details: NotificationDetails;
};

/** The fields that differ between an event before and after a change. */
export function changedFields(before: EventSnapshot, after: EventSnapshot): ChangedField[] {
  const differs: Record<ChangedField, boolean> = {
    title: before.title !== after.title,
    time:
      before.isAllDay !== after.isAllDay ||
      before.start !== after.start ||
      before.end !== after.end ||
      before.timezone !== after.timezone,
    repeat: before.rrule !== after.rrule,
    owner: before.owner !== after.owner,
    category: before.category !== after.category,
    location: before.location !== after.location,
    description: before.description !== after.description,
  };
  return CHANGED_FIELDS.filter((field) => differs[field]);
}

export function detailsOf(event: EventSnapshot, changed: ChangedField[] = []): NotificationDetails {
  const { title, owner, category, isAllDay, start, end, timezone, rrule } = event;
  return { title, owner, category, isAllDay, start, end, timezone, rrule, changed };
}

/**
 * A notification that wasn't read yet, updated by a later change: a new event stays new
 * (with its latest details), a deletion is a deletion, and changes add up.
 */
export function merge(
  earlier: { kind: NotificationKind; changed: ChangedField[] },
  later: { kind: NotificationKind; changed: ChangedField[] },
): { kind: NotificationKind; changed: ChangedField[] } {
  if (later.kind === "DELETED") return { kind: "DELETED", changed: [] };
  if (earlier.kind === "CREATED") return { kind: "CREATED", changed: [] };
  const all = new Set([...earlier.changed, ...later.changed]);
  return { kind: "UPDATED", changed: CHANGED_FIELDS.filter((field) => all.has(field)) };
}

const SCOPES: Record<"this" | "following", NotificationScope> = {
  this: "THIS",
  following: "FOLLOWING",
};

/**
 * Within the transaction that made the change: tells every other user. A change that
 * changed nothing tells no one. A notification of the same user's change to the same
 * event (and occurrence) from the last MERGE_MINUTES, not read yet, is updated instead
 * of adding another. Each recipient's notifications older than KEEP_DAYS go.
 */
export async function notifyChange(
  tx: Prisma.TransactionClient,
  change: EventChange,
  now = new Date(),
): Promise<void> {
  if (change.kind === "UPDATED" && change.details.changed.length === 0) return;
  const recipients = await tx.user.findMany({
    where: { id: { not: change.actorUserId } },
    select: { id: true },
  });
  const scope = change.occurrence ? SCOPES[change.occurrence.scope] : null;
  const originalStart = change.occurrence?.originalStart ?? null;

  for (const { id: recipientUserId } of recipients) {
    await tx.notification.deleteMany({
      where: {
        recipientUserId,
        updatedAt: { lt: new Date(now.getTime() - KEEP_DAYS * 24 * 60 * MINUTE) },
      },
    });
    const recent = await tx.notification.findFirst({
      where: {
        recipientUserId,
        actorUserId: change.actorUserId,
        eventId: change.eventId,
        scope,
        originalStart,
        readAt: null,
        updatedAt: { gte: new Date(now.getTime() - MERGE_MINUTES * MINUTE) },
      },
      orderBy: { updatedAt: "desc" },
    });
    if (recent) {
      const earlier = recent.details as NotificationDetails;
      const { kind, changed } = merge(
        { kind: recent.kind, changed: earlier.changed },
        { kind: change.kind, changed: change.details.changed },
      );
      // Only while still unread: read just now, it stays as read, and this is a new one.
      const { count } = await tx.notification.updateMany({
        where: { id: recent.id, readAt: null },
        data: { kind, details: { ...change.details, changed }, updatedAt: now },
      });
      if (count === 1) continue;
    }
    await tx.notification.create({
      data: {
        recipientUserId,
        actorUserId: change.actorUserId,
        kind: change.kind,
        eventId: change.eventId,
        scope,
        originalStart,
        details: change.details,
        createdAt: now,
        updatedAt: now,
      },
    });
  }
}

/** The most notifications the list shows. */
export const LIST_LIMIT = 50;
/** How far ahead to look for a series' next occurrence. */
const NEXT_OCCURRENCE_DAYS = 400;

/**
 * Where a notification takes the calendar: the event on a date, and for a series the
 * occurrence (its original start). The calendar opens that date and the event's details.
 */
export type OpenEvent = { eventId: string; date: LocalDate; occurrence: string | null };

/** A notification as the bell shows it. */
export type NotificationItem = {
  id: string;
  kind: NotificationKind;
  scope: "this" | "following" | null;
  originalStart: string | null;
  /** The user key of who made the change; null for a reminder. */
  actor: string | null;
  details: NotificationDetails;
  unread: boolean;
  /** When it last happened (ISO). */
  at: string;
  /** Null for a deletion: nothing to open. */
  open: OpenEvent | null;
};

const cutoff = (now: Date) => new Date(now.getTime() - KEEP_DAYS * 24 * 60 * MINUTE);

/**
 * Where to open: one occurrence at its date (where it was moved to); a series at its
 * next occurrence from now (or its first, if none is coming); a one-off event at its
 * date.
 */
export function openEventOf(
  notification: { kind: NotificationKind; scope: NotificationScope | null; eventId: string },
  originalStart: string | null,
  details: NotificationDetails,
  now: Date,
  timeZone = appConfig.timeZone,
): OpenEvent | null {
  if (notification.kind === "DELETED") return null;
  const eventId = notification.eventId;
  const dateOf = (start: string) =>
    details.isAllDay ? start : toLocal(new Date(start), timeZone).date;
  if (notification.scope === "THIS") {
    return { eventId, date: dateOf(details.start), occurrence: originalStart };
  }
  if (details.rrule) {
    const series = { ...details, rrule: details.rrule };
    const later = new Date(now.getTime() + NEXT_OCCURRENCE_DAYS * 24 * 60 * MINUTE);
    const start = occurrencesBetween(series, now, later)[0]?.start ?? details.start;
    return { eventId, date: dateOf(start), occurrence: start };
  }
  return { eventId, date: dateOf(details.start), occurrence: null };
}

/** How many of a user's notifications (from the last KEEP_DAYS) weren't read yet. */
export function countUnread(userId: string, now = new Date()): Promise<number> {
  return prisma.notification.count({
    where: { recipientUserId: userId, readAt: null, updatedAt: { gte: cutoff(now) } },
  });
}

/** A user's notifications from the last KEEP_DAYS, the latest first, and how many are unread. */
export async function listNotifications(
  userId: string,
  now = new Date(),
): Promise<{ unread: number; notifications: NotificationItem[] }> {
  const [rows, users, unread] = await Promise.all([
    prisma.notification.findMany({
      where: { recipientUserId: userId, updatedAt: { gte: cutoff(now) } },
      orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
      take: LIST_LIMIT,
    }),
    prisma.user.findMany({ select: { id: true, configKey: true } }),
    countUnread(userId, now),
  ]);
  const userKeys = new Map(users.map((user) => [user.id, user.configKey]));
  return {
    unread,
    // A user deleted meanwhile takes their notifications along; skip any read before.
    // A reminder has no actor.
    notifications: rows.flatMap((row) => {
      const actor = row.actorUserId === null ? null : userKeys.get(row.actorUserId);
      if (actor === undefined) return [];
      const details = row.details as NotificationDetails;
      return {
        id: row.id,
        kind: row.kind,
        scope: row.scope === "THIS" ? "this" : row.scope === "FOLLOWING" ? "following" : null,
        originalStart: row.originalStart,
        actor,
        details,
        unread: row.readAt === null,
        at: row.updatedAt.toISOString(),
        open: openEventOf(row, row.originalStart, details, now),
      };
    }),
  };
}

/**
 * Marks a user's notifications as read, up to the latest one they saw (until): one that
 * came or changed after the list was loaded stays unread. In SQL, because Prisma would
 * also move updatedAt, which says when the change happened.
 */
export async function markNotificationsRead(
  userId: string,
  until: Date,
  now = new Date(),
): Promise<void> {
  await prisma.$executeRaw`
    UPDATE "notification" SET "readAt" = ${now}
     WHERE "recipientUserId" = ${userId} AND "readAt" IS NULL AND "updatedAt" <= ${until}`;
}
