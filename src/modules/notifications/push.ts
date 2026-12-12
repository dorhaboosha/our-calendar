// Notifications on the phone (Web Push, spec 4.6): the devices that turned them on, and
// sending. Sent right after the change that made the notification (pushSoon, with
// Next's after()), or the reminder came due (spec 4.7), once; nothing is retried. The
// bell keeps the notification anyway.
//
// Sending needs the VAPID keys (VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY): without them push
// is off, and settings say so. The private key is a secret.

import "server-only";
import { createTranslator } from "next-intl";
import webpush, { WebPushError } from "web-push";
import { openEventHref } from "@/components/calendar/open-event";
import { appConfig } from "@/config/app.config";
import { prisma } from "@/lib/prisma";
import messages from "../../../messages/he.json";
import { LATE_MINUTES, referenceTime } from "@/modules/reminders/times";
import { describeNotification } from "./display";
import {
  type NotificationDetails,
  type NotificationItem,
  MERGE_MINUTES,
  openEventOf,
} from "./notifications";

/** Most devices a user keeps; the oldest goes when another is added. */
export const MAX_DEVICES = 10;

const MINUTE = 60 * 1000;
/** A notification not sent within this long after its change isn't sent any more. */
const SEND_WITHIN_MINUTES = MERGE_MINUTES;
/** How long a push service keeps trying a device that is off: one day. */
const TTL_SECONDS = 24 * 60 * 60;
/** A reminder is kept at least this long: it may come due right at its deadline. */
const MIN_REMINDER_TTL_SECONDS = 60;

export type VapidKeys = { publicKey: string; privateKey: string; subject: string };

/** The VAPID keys, or null if push isn't set up on this server. */
export function vapidKeys(): VapidKeys | null {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  return publicKey && privateKey ? { publicKey, privateKey, subject: vapidSubject() } : null;
}

/**
 * Who sends, for the push services: an https address or a mailto. The app's own address
 * in production; in development (http://localhost, which they refuse), the project's
 * public page.
 */
function vapidSubject(): string {
  const site = process.env.BETTER_AUTH_URL ?? "";
  return (
    process.env.VAPID_SUBJECT ||
    (site.startsWith("https://") ? site : "https://github.com/dorhaboosha/our-calendar")
  );
}

/** What a browser gives when it subscribes (PushSubscription.toJSON()). */
export type DeviceSubscription = { endpoint: string; keys: { p256dh: string; auth: string } };

/**
 * The push services of the browsers we know: Apple (Safari, iPhone), Google (Chrome,
 * Android), Mozilla (Firefox), Microsoft (Edge). Only addresses there are kept, so the
 * server never sends to an address anyone could choose.
 */
function isPushService(host: string): boolean {
  return (
    host === "web.push.apple.com" ||
    host.endsWith(".push.apple.com") ||
    host === "fcm.googleapis.com" ||
    host === "updates.push.services.mozilla.com" ||
    host.endsWith(".push.services.mozilla.com") ||
    host.endsWith(".notify.windows.com")
  );
}

const KEY = /^[A-Za-z0-9_-]{1,200}={0,2}$/;

/** A subscription sent by the browser, checked; null if it isn't one we keep. */
export function parseSubscription(value: unknown): DeviceSubscription | null {
  if (typeof value !== "object" || value === null) return null;
  const { endpoint, keys } = value as { endpoint?: unknown; keys?: unknown };
  if (typeof endpoint !== "string" || endpoint.length > 1000) return null;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !isPushService(url.hostname)) return null;
  const { p256dh, auth } = (keys ?? {}) as { p256dh?: unknown; auth?: unknown };
  if (typeof p256dh !== "string" || typeof auth !== "string") return null;
  if (!KEY.test(p256dh) || !KEY.test(auth)) return null;
  return { endpoint, keys: { p256dh, auth } };
}

/**
 * Keeps a device for a user. A device already kept (the same endpoint) is updated, also
 * if it was another user's: whoever turned it on last gets its notifications.
 */
export async function savePushSubscription(userId: string, device: DeviceSubscription) {
  const data = { userId, p256dh: device.keys.p256dh, auth: device.keys.auth };
  await prisma.pushSubscription.upsert({
    where: { endpoint: device.endpoint },
    create: { ...data, endpoint: device.endpoint },
    update: data,
  });
  const extra = await prisma.pushSubscription.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    skip: MAX_DEVICES,
    select: { id: true },
  });
  if (extra.length > 0) {
    await prisma.pushSubscription.deleteMany({ where: { id: { in: extra.map((e) => e.id) } } });
  }
}

/** Forgets a device of the user (turned off in settings). */
export async function deletePushSubscription(userId: string, endpoint: string) {
  await prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
}

/** What the service worker (public/sw.js) shows. */
export type PushMessage = {
  title: string;
  body: string;
  /** A later message with the same tag replaces this one on the screen. */
  tag: string;
  /** Opened when the notification is tapped. */
  url: string;
};

/** Sends one message to a device; web-push's sendNotification, or a fake in tests. */
export type PushSender = (
  device: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  options: webpush.RequestOptions,
) => Promise<unknown>;

const webPushSender: PushSender = (device, payload, options) =>
  webpush.sendNotification(device, payload, options);

/**
 * Sends a message to every device of a user. A device the push service says is gone
 * (404, 410) is deleted; other failures are only logged, with the status. Returns how
 * many devices got it.
 */
async function sendToUser(
  userId: string,
  message: PushMessage,
  keys: VapidKeys,
  send: PushSender,
  now: Date,
  ttlSeconds = TTL_SECONDS,
): Promise<number> {
  const devices = await prisma.pushSubscription.findMany({ where: { userId } });
  const results = await Promise.all(
    devices.map(async (device) => {
      try {
        await send(
          { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
          JSON.stringify(message),
          {
            vapidDetails: keys,
            TTL: ttlSeconds,
            urgency: "normal",
          },
        );
      } catch (error) {
        const status = error instanceof WebPushError ? error.statusCode : null;
        if (status === 404 || status === 410) {
          await prisma.pushSubscription.deleteMany({ where: { id: device.id } });
        } else {
          // Never the endpoint or keys: only what went wrong.
          console.error("Push failed:", status ?? (error instanceof Error ? error.message : error));
        }
        return false;
      }
      // Sent. Noting when is only bookkeeping: failing at it doesn't undo the send.
      await prisma.pushSubscription
        .updateMany({ where: { id: device.id }, data: { lastSuccessAt: now } })
        .catch(() => {});
      return true;
    }),
  );
  return results.filter(Boolean).length;
}

const translator = createTranslator({ locale: "he", messages });
const t = (key: string, values?: Record<string, string | number>) =>
  translator(key as never, values as never);

/** A notification as the phone shows it: the same words as in the bell. */
export function pushMessageOf(
  item: Pick<NotificationItem, "kind" | "scope" | "originalStart" | "actor" | "details">,
  eventId: string,
  url: string,
): PushMessage {
  const text = describeNotification(item, t, {
    timeZone: appConfig.timeZone,
    locale: appConfig.intlLocale,
  });
  // A reminder replaces only an earlier reminder for the event, not news of a change.
  const tag = item.kind === "REMINDER" ? `reminder:${eventId}` : eventId;
  return { title: text.headline, body: `${text.title}\n${text.summary}`, tag, url };
}

type Claimed = {
  id: string;
  recipientUserId: string;
  actorUserId: string | null;
  kind: NotificationItem["kind"];
  eventId: string;
  scope: "THIS" | "FOLLOWING" | null;
  originalStart: string | null;
  details: NotificationDetails;
};

/**
 * Sends the notifications not sent yet (new, or updated by a later change since sent),
 * from the last few minutes. Each is taken in one statement, so two runs never send the
 * same one. Never throws. Returns how many were sent to at least one device.
 */
export async function sendPendingPushes({
  now = new Date(),
  send = webPushSender,
}: { now?: Date; send?: PushSender } = {}): Promise<number> {
  const keys = vapidKeys();
  if (!keys) return 0;
  try {
    const since = new Date(now.getTime() - SEND_WITHIN_MINUTES * MINUTE);
    const claimed = await prisma.$queryRaw<Claimed[]>`
      UPDATE "notification" SET "pushedAt" = GREATEST(${now}, "updatedAt")
       WHERE ("pushedAt" IS NULL OR "pushedAt" < "updatedAt") AND "updatedAt" >= ${since}
      RETURNING "id", "recipientUserId", "actorUserId", "kind", "eventId", "scope",
                "originalStart", "details"`;
    if (claimed.length === 0) return 0;
    const users = await prisma.user.findMany({ select: { id: true, configKey: true } });
    const keyOf = new Map(users.map((user) => [user.id, user.configKey]));
    let sent = 0;
    for (const notification of claimed) {
      // A reminder has no actor; a change by a user deleted meanwhile isn't sent.
      const actor = notification.actorUserId === null ? null : keyOf.get(notification.actorUserId);
      if (actor === undefined) continue;
      const open = openEventOf(notification, notification.originalStart, notification.details, now);
      const scope =
        notification.scope === "THIS"
          ? "this"
          : notification.scope === "FOLLOWING"
            ? "following"
            : null;
      const message = pushMessageOf(
        { ...notification, scope, actor },
        notification.eventId,
        open ? openEventHref(open) : "/",
      );
      const ttl =
        notification.kind === "REMINDER" ? reminderTtl(notification.details, now) : undefined;
      if ((await sendToUser(notification.recipientUserId, message, keys, send, now, ttl)) > 0) {
        sent++;
      }
    }
    return sent;
  } catch (error) {
    console.error("Sending push failed:", error instanceof Error ? error.message : error);
    return 0;
  }
}

/**
 * How long a push service may hold a reminder for a device that is off: until the
 * occurrence is LATE_MINUTES under way, as for a reminder sent late (spec 4.7).
 */
function reminderTtl(details: NotificationDetails, now: Date): number {
  const deadline = referenceTime(details).getTime() + LATE_MINUTES * MINUTE;
  return Math.max(MIN_REMINDER_TTL_SECONDS, Math.floor((deadline - now.getTime()) / 1000));
}

/**
 * The "send a test notification" button: to every device of the user. Null if push
 * isn't set up; otherwise how many devices got it.
 */
export async function sendTestPush(
  userId: string,
  { now = new Date(), send = webPushSender }: { now?: Date; send?: PushSender } = {},
): Promise<number | null> {
  const keys = vapidKeys();
  if (!keys) return null;
  return sendToUser(
    userId,
    { title: "OurCalendar", body: t("notifications.push.test"), tag: "test", url: "/settings" },
    keys,
    send,
    now,
  );
}
