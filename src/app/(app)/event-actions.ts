"use server";

import { getTranslations } from "next-intl/server";
import { getUserConfig } from "@/config/app.config";
import { requireUser } from "@/modules/auth/current-user";
import {
  type CalendarEvent,
  type EventFailure,
  type OccurrenceTarget,
  createEvent,
  deleteEvent,
  getEvent,
  updateEvent,
} from "@/modules/events/events";
import { REPEAT_SCOPES } from "@/modules/events/recurrence";
import { exportSoon } from "@/modules/google-export/trigger";
import { pushSoon } from "@/modules/notifications/trigger";
import { parseMinutesBefore, setMyReminders } from "@/modules/reminders/reminders";
import { remindersSoon } from "@/modules/reminders/wake";
import { type EventField, validateEvent } from "@/modules/events/validation";

// Create, edit and delete events. Both users may change any event; the acting user
// always comes from the server-side session, never from the request.

export type EventActionResult =
  | { ok: true; event: CalendarEvent }
  /** Per-field messages for the form. */
  | { ok: false; fieldErrors: Partial<Record<EventField, string>> }
  /** A message for the whole form (deleted meanwhile, edited by someone else, ...). */
  | { ok: false; message: string };

export type DeleteEventResult = { ok: true } | { ok: false; message: string };

/** An event as stored; for a series, the series itself (its first occurrence). */
export async function getEventAction(
  id: unknown,
): Promise<{ ok: true; event: CalendarEvent } | { ok: false; message: string }> {
  await requireUser();
  const event = isId(id) ? await getEvent(id) : null;
  return event ? { ok: true, event } : failure({ ok: false, reason: "notFound" });
}

/**
 * Creates an event, with the creating user's own reminders for it (spec 4.7; none by
 * default). The reminders are checked first, so a refused one saves nothing.
 */
export async function createEventAction(
  input: unknown,
  reminders: unknown = [],
): Promise<EventActionResult> {
  const user = await requireUser();
  const validation = validateEvent(input);
  if (!validation.ok) return fieldErrors(validation.errors);
  const parsed = parseMinutesBefore(reminders);
  if (!parsed.ok) {
    const t = await getTranslations("reminders.errors");
    return { ok: false, message: t(parsed.reason) };
  }
  const result = await createEvent(validation.draft, user.id);
  if (result.ok && parsed.minutesBefore.length > 0) {
    await setMyReminders(user.id, result.event.id, parsed.minutesBefore);
  }
  return saved(result);
}

/**
 * Saves a change. For an occurrence of a series, target says which occurrences it is for
 * (see OccurrenceTarget); without one, the change is for the whole event.
 */
export async function updateEventAction(
  id: unknown,
  expectedVersion: unknown,
  input: unknown,
  target?: unknown,
): Promise<EventActionResult> {
  const user = await requireUser();
  const occurrence = parseTarget(target);
  if (!isId(id) || !isVersion(expectedVersion) || occurrence === "invalid") {
    return failure({ ok: false, reason: "notFound" });
  }
  const validation = validateEvent(input);
  if (!validation.ok) return fieldErrors(validation.errors);
  const result = await updateEvent(id, expectedVersion, validation.draft, user.id, occurrence);
  return saved(result);
}

export async function deleteEventAction(
  id: unknown,
  expectedVersion: unknown,
  target?: unknown,
): Promise<DeleteEventResult> {
  const user = await requireUser();
  const occurrence = parseTarget(target);
  if (!isId(id) || !isVersion(expectedVersion) || occurrence === "invalid") {
    return failure({ ok: false, reason: "notFound" });
  }
  const result = await deleteEvent(id, expectedVersion, user.id, occurrence);
  return saved(result);
}

/**
 * A change was saved: its export, its notification to the phones, and the reminders it
 * may have moved (spec 4.7) are taken care of once the response is sent.
 */
function saved<T extends { ok: true }>(result: T | EventFailure) {
  if (!result.ok) return failure(result);
  exportSoon();
  pushSoon();
  remindersSoon();
  return result;
}

function isId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 64;
}

function parseTarget(value: unknown): OccurrenceTarget | undefined | "invalid" {
  if (value === undefined || value === null) return undefined;
  const { scope, originalStart } = value as Partial<Record<keyof OccurrenceTarget, unknown>>;
  return typeof value === "object" &&
    REPEAT_SCOPES.includes(scope as OccurrenceTarget["scope"]) &&
    typeof originalStart === "string" &&
    originalStart.length <= 40
    ? { scope: scope as OccurrenceTarget["scope"], originalStart }
    : "invalid";
}

function isVersion(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 1;
}

async function fieldErrors(
  errors: Partial<Record<EventField, string>>,
): Promise<{ ok: false; fieldErrors: Partial<Record<EventField, string>> }> {
  const t = await getTranslations("events.errors");
  return {
    ok: false,
    fieldErrors: Object.fromEntries(
      Object.entries(errors).map(([field, code]) => [field, t(code)]),
    ),
  };
}

async function failure(result: EventFailure): Promise<{ ok: false; message: string }> {
  const t = await getTranslations("events.errors");
  if (result.reason === "ownerNotSignedIn") {
    const name = getUserConfig(result.userKey)?.displayName ?? result.userKey;
    return { ok: false, message: t("ownerNotSignedIn", { name }) };
  }
  return { ok: false, message: t(result.reason) };
}
