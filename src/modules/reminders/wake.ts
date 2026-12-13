// When reminders run (spec 4.7): when QStash wakes the app at a reminder's time, once a
// day from Vercel's cron, after a save, and when the calendar loads. Each run sends what is due
// and asks QStash to wake the app at the next reminder's time.

import "server-only";
import { after } from "next/server";
import { prisma } from "@/lib/prisma";
import type { PushSender } from "@/modules/notifications/push";
import { type WakePublisher, MAX_DELAY_DAYS, qstashPublisher } from "./qstash";
import { remindersWithOccurrences, sendDueReminders } from "./send";
import { MAX_MINUTES_BEFORE, nextSendTime } from "./times";

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
/** Page views look for due reminders at most this often (each look is a database query). */
export const IDLE_CHECK_INTERVAL_MS = MINUTE;

/**
 * Asks QStash to wake the app at the next reminder's time, if that is within the days
 * QStash can wait and no wake already asked for comes at or before it. A reminder further
 * ahead is scheduled by a later run (the daily cron at the latest). Returns the time
 * asked for, or null.
 */
export async function scheduleNextWake({
  now = new Date(),
  publish = qstashPublisher(),
}: { now?: Date; publish?: WakePublisher | null } = {}): Promise<Date | null> {
  if (!publish) return null;
  const horizon = new Date(now.getTime() + MAX_DELAY_DAYS * DAY);
  // A reminder within the horizon belongs to an occurrence up to MAX_MINUTES_BEFORE
  // after it (and a day more for whole days counted across a clock change).
  const { reminders, occurrences } = await remindersWithOccurrences(
    now,
    new Date(horizon.getTime() + MAX_MINUTES_BEFORE * MINUTE + DAY),
  );
  const next = nextSendTime(reminders, occurrences, now);
  if (!next || next > horizon) return null;
  const pending = await prisma.reminderWake.findUnique({ where: { id: 1 } });
  if (pending && pending.wakeAt > now && pending.wakeAt <= next) return null;
  await publish(next);
  await prisma.reminderWake.upsert({
    where: { id: 1 },
    create: { wakeAt: next },
    update: { wakeAt: next },
  });
  return next;
}

/**
 * Sends the reminders that are due, then schedules the next wake, even if sending
 * failed. Never throws: a failure is logged (only its message) and reported as ok:
 * false, so the caller can ask to be called again (QStash retries). Returns how many
 * reminders were sent.
 */
export async function runReminders({
  now = new Date(),
  send,
  publish,
}: { now?: Date; send?: PushSender; publish?: WakePublisher | null } = {}): Promise<{
  sent: number;
  ok: boolean;
}> {
  let sent = 0;
  let ok = true;
  try {
    sent = await sendDueReminders({ now, ...(send && { send }) });
  } catch (error) {
    ok = false;
    console.error("Sending reminders failed:", error instanceof Error ? error.message : error);
  }
  try {
    await scheduleNextWake({ now, ...(publish !== undefined && { publish }) });
  } catch (error) {
    ok = false;
    console.error("Scheduling reminders failed:", error instanceof Error ? error.message : error);
  }
  return { sent, ok };
}

let lastIdleCheck = 0;

/**
 * After a save (an event or reminders): runs once the response is sent, so a reminder
 * already due goes now and a new earlier one gets its wake. Outside a request (tests,
 * scripts) nothing runs.
 */
export function remindersSoon() {
  try {
    after(() => runReminders());
  } catch {
    // Not in a request.
  }
}

/**
 * When the calendar loads its events or the bell its notifications: runs after the
 * response, at most once a minute.
 */
export function remindersWhenDue(now = Date.now()) {
  if (now - lastIdleCheck < IDLE_CHECK_INTERVAL_MS) return;
  lastIdleCheck = now;
  remindersSoon();
}
