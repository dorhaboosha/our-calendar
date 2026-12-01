"use server";

import { requireUser } from "@/modules/auth/current-user";
import { markNotificationsRead } from "@/modules/notifications/notifications";

/**
 * The bell's list was opened: the user's notifications up to the latest one shown
 * (until, an ISO time) are read. Only the signed-in user's own notifications.
 */
export async function markNotificationsReadAction(until: unknown): Promise<void> {
  const user = await requireUser();
  if (typeof until !== "string") return;
  const date = new Date(until);
  if (Number.isNaN(date.getTime())) return;
  await markNotificationsRead(user.id, date);
}
