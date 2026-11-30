// Notifications: when one user creates, changes or deletes an event, the other is told
// (spec 4.6). A notification is added in the same transaction as the change, like the
// export's job, so a saved change always has its notification.
//
// The events module calls notifyChange with what changed; it knows nothing else about
// notifications.

import "server-only";
import type { NotificationKind, NotificationScope, Prisma } from "@/generated/prisma/client";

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
      await tx.notification.update({
        where: { id: recent.id },
        data: { kind, details: { ...change.details, changed }, updatedAt: now },
      });
    } else {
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
}
