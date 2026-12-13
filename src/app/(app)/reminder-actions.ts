"use server";

import { getTranslations } from "next-intl/server";
import { requireUser } from "@/modules/auth/current-user";
import { setMyReminders } from "@/modules/reminders/reminders";
import { remindersSoon } from "@/modules/reminders/wake";

// A user's own reminders for an event (spec 4.7). The user always comes from the
// server-side session, so each user can change only their own reminders.

export type SetRemindersActionResult =
  /** The reminders as saved: minutes before, sorted. */
  { ok: true; minutesBefore: number[] } | { ok: false; message: string };

/** Replaces the signed-in user's reminders for an event (a series: all its occurrences). */
export async function setMyRemindersAction(
  eventId: unknown,
  minutesBefore: unknown,
): Promise<SetRemindersActionResult> {
  const user = await requireUser();
  const result =
    typeof eventId === "string" && eventId.length > 0 && eventId.length <= 64
      ? await setMyReminders(user.id, eventId, minutesBefore)
      : ({ ok: false, reason: "notFound" } as const);
  if (result.ok) {
    // Once the response is sent: one already due goes now, and the next gets its wake.
    remindersSoon();
    return result;
  }
  const t = await getTranslations("reminders.errors");
  return { ok: false, message: t(result.reason) };
}
