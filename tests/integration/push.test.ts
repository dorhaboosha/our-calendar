import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import webpush, { WebPushError } from "web-push";
import { prisma } from "@/lib/prisma";
import type { CurrentUser } from "@/modules/auth/current-user";
import { type CalendarEvent, createEvent, updateEvent } from "@/modules/events/events";
import { type EventInput, validateEvent } from "@/modules/events/validation";
import {
  MAX_DEVICES,
  type PushMessage,
  type PushSender,
  parseSubscription,
  savePushSubscription,
  sendPendingPushes,
  sendTestPush,
  vapidKeys,
} from "@/modules/notifications/push";

// Notifications on the phone (spec 4.6): the devices, and sending, with a fake push
// service in place of web-push's sendNotification.

let signedIn: CurrentUser | null = null;

vi.mock("@/modules/auth/current-user", () => ({
  requireUser: async () => {
    if (!signedIn) throw new Error("REDIRECT:/login");
    return signedIn;
  },
}));

const { subscribePushAction, unsubscribePushAction } =
  await import("@/app/(app)/settings/push-actions");

const MINUTE = 60 * 1000;
let dorId: string;
let maayanId: string;

beforeEach(async () => {
  await prisma.event.deleteMany();
  await prisma.user.deleteMany();
  dorId = (await createUser("dor")).id;
  maayanId = (await createUser("maayan")).id;
  signedIn = { id: dorId, configKey: "dor", displayName: "דור", color: "#1d4ed8" };
  const keys = webpush.generateVAPIDKeys();
  vi.stubEnv("VAPID_PUBLIC_KEY", keys.publicKey);
  vi.stubEnv("VAPID_PRIVATE_KEY", keys.privateKey);
  vi.stubEnv("VAPID_SUBJECT", "https://calendar.example.com");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await prisma.event.deleteMany();
  await prisma.user.deleteMany();
  await prisma.$disconnect();
});

function createUser(configKey: string) {
  return prisma.user.create({
    data: { id: randomUUID(), name: configKey, email: `${configKey}@example.com`, configKey },
  });
}

/** A device's subscription, as a browser gives it (keys in the right shape). */
function device(name: string, host = "web.push.apple.com") {
  return {
    endpoint: `https://${host}/push/${name}`,
    keys: { p256dh: `BP${name}-p256dh_key`, auth: `${name}-auth` },
  };
}

/** A fake push service: records what each device got; failures by endpoint. */
function fakePushService(failures: Record<string, number> = {}) {
  const got: { endpoint: string; message: PushMessage }[] = [];
  const send: PushSender = async (to, payload) => {
    const status = failures[to.endpoint];
    if (status) {
      throw new WebPushError("failed", status, {}, "", to.endpoint);
    }
    got.push({ endpoint: to.endpoint, message: JSON.parse(payload) as PushMessage });
  };
  return { got, send };
}

const dinner: EventInput = {
  title: "ארוחת ערב",
  owner: "shared",
  category: "couple",
  isAllDay: false,
  startDate: "2026-12-11",
  endDate: "2026-12-11",
  startTime: "19:30",
  endTime: "22:00",
};

function draft(input: EventInput) {
  const result = validateEvent(input);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.draft;
}

async function maayanCreates(input: EventInput): Promise<CalendarEvent> {
  const result = await createEvent(draft(input), maayanId);
  if (!result.ok) throw new Error(result.reason);
  return result.event;
}

describe("vapidKeys", () => {
  it("the sender is an https address: the site, or the project's page in development", () => {
    vi.stubEnv("VAPID_SUBJECT", "");
    vi.stubEnv("BETTER_AUTH_URL", "https://our-calendar.example.com");
    expect(vapidKeys()?.subject).toBe("https://our-calendar.example.com");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
    expect(vapidKeys()?.subject).toBe("https://github.com/dorhaboosha/our-calendar");
    vi.stubEnv("VAPID_SUBJECT", "mailto:someone@example.com");
    expect(vapidKeys()?.subject).toBe("mailto:someone@example.com");
  });
});

describe("parseSubscription", () => {
  it("keeps subscriptions of the known push services", () => {
    for (const host of [
      "web.push.apple.com",
      "fcm.googleapis.com",
      "updates.push.services.mozilla.com",
      "wns2-db5p.notify.windows.com",
    ]) {
      expect(parseSubscription(device("a", host)), host).toEqual(device("a", host));
    }
  });

  it("refuses any other address, plain http, and bad keys", () => {
    expect(parseSubscription(device("a", "evil.example.com"))).toBeNull();
    expect(parseSubscription(device("a", "web.push.apple.com.evil.example.com"))).toBeNull();
    expect(
      parseSubscription({ ...device("a"), endpoint: "http://web.push.apple.com/push/a" }),
    ).toBeNull();
    expect(parseSubscription({ ...device("a"), keys: { p256dh: "a b", auth: "x" } })).toBeNull();
    expect(parseSubscription({ endpoint: device("a").endpoint })).toBeNull();
    expect(parseSubscription("not an object")).toBeNull();
    expect(parseSubscription(null)).toBeNull();
  });
});

describe("devices", () => {
  it("the action keeps a device for the signed-in user, once", async () => {
    expect(await subscribePushAction(device("phone"))).toBe(true);
    expect(await subscribePushAction(device("phone"))).toBe(true);
    const devices = await prisma.pushSubscription.findMany();
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({ userId: dorId, endpoint: device("phone").endpoint });
  });

  it("refuses an address that isn't a push service, or when push is off", async () => {
    expect(await subscribePushAction(device("phone", "evil.example.com"))).toBe(false);
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    expect(await subscribePushAction(device("phone"))).toBe(false);
    expect(await prisma.pushSubscription.count()).toBe(0);
  });

  it("a device turned on by the other user moves to them", async () => {
    await savePushSubscription(maayanId, device("shared-ipad"));
    await subscribePushAction(device("shared-ipad"));
    expect(await prisma.pushSubscription.findMany()).toMatchObject([{ userId: dorId }]);
  });

  it(`keeps the newest ${MAX_DEVICES} devices of a user`, async () => {
    for (let i = 0; i <= MAX_DEVICES; i++) {
      await savePushSubscription(dorId, device(`d${i}`));
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    const kept = await prisma.pushSubscription.findMany({ where: { userId: dorId } });
    expect(kept).toHaveLength(MAX_DEVICES);
    expect(kept.map((each) => each.endpoint)).not.toContain(device("d0").endpoint);
  });

  it("turning off forgets only the user's own device", async () => {
    await savePushSubscription(maayanId, device("maayan-phone"));
    await savePushSubscription(dorId, device("dor-phone"));
    await unsubscribePushAction(device("maayan-phone").endpoint);
    await unsubscribePushAction(device("dor-phone").endpoint);
    expect(await prisma.pushSubscription.findMany()).toMatchObject([{ userId: maayanId }]);
  });
});

describe("sendPendingPushes", () => {
  it("sends a new notification to the recipient's devices, once", async () => {
    await savePushSubscription(dorId, device("dor-phone"));
    await savePushSubscription(dorId, device("dor-chrome", "fcm.googleapis.com"));
    await savePushSubscription(maayanId, device("maayan-phone"));
    const event = await maayanCreates(dinner);
    const push = fakePushService();

    expect(await sendPendingPushes({ send: push.send })).toBe(1);
    expect(push.got.map((each) => each.endpoint).sort()).toEqual(
      [device("dor-chrome", "fcm.googleapis.com").endpoint, device("dor-phone").endpoint].sort(),
    );
    const { message } = push.got[0];
    expect(message.title).toBe("מעיין · אירוע חדש");
    expect(message.body.replace(/[⁦⁩]/g, "")).toBe("ארוחת ערב\nיום שישי, 11.12, 19:30–22:00");
    expect(message.tag).toBe(event.id);
    expect(message.url).toBe(`/?date=2026-12-11&event=${event.id}`);
    expect(
      (
        await prisma.pushSubscription.findFirstOrThrow({
          where: { endpoint: device("dor-phone").endpoint },
        })
      ).lastSuccessAt,
    ).not.toBeNull();

    // Sent: not again.
    expect(await sendPendingPushes({ send: push.send })).toBe(0);
    expect(push.got).toHaveLength(2);
  });

  it("a later change merged into it is sent again, with the same tag", async () => {
    await savePushSubscription(dorId, device("dor-phone"));
    const event = await maayanCreates(dinner);
    const push = fakePushService();
    await sendPendingPushes({ send: push.send });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await updateEvent(event.id, event.version, draft({ ...dinner, title: "ארוחה" }), maayanId);
    await sendPendingPushes({ send: push.send });
    expect(push.got.map((each) => [each.message.title, each.message.tag])).toEqual([
      ["מעיין · אירוע חדש", event.id],
      ["מעיין · אירוע חדש", event.id],
    ]);
    expect(push.got[1].message.body).toContain("ארוחה");
  });

  it("one changed after the run started is taken once, not again by the next run", async () => {
    await savePushSubscription(dorId, device("dor-phone"));
    const started = new Date();
    await new Promise((resolve) => setTimeout(resolve, 5));
    await maayanCreates(dinner);
    const push = fakePushService();
    expect(await sendPendingPushes({ now: started, send: push.send })).toBe(1);
    expect(await sendPendingPushes({ send: push.send })).toBe(0);
    expect(push.got).toHaveLength(1);
  });

  it("not one from more than a few minutes ago, and nothing without the keys", async () => {
    await savePushSubscription(dorId, device("dor-phone"));
    await maayanCreates(dinner);
    const push = fakePushService();

    vi.stubEnv("VAPID_PUBLIC_KEY", "");
    expect(await sendPendingPushes({ send: push.send })).toBe(0);
    // Not taken either: once the keys are there, it goes.
    vi.stubEnv("VAPID_PUBLIC_KEY", webpush.generateVAPIDKeys().publicKey);
    const later = new Date(Date.now() + 11 * MINUTE);
    expect(await sendPendingPushes({ now: later, send: push.send })).toBe(0);
    expect(await sendPendingPushes({ send: push.send })).toBe(1);
  });

  it("a device the push service says is gone is deleted; other failures keep it", async () => {
    await savePushSubscription(dorId, device("gone"));
    await savePushSubscription(dorId, device("busy"));
    await savePushSubscription(dorId, device("fine"));
    await maayanCreates(dinner);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const push = fakePushService({
      [device("gone").endpoint]: 410,
      [device("busy").endpoint]: 503,
    });

    expect(await sendPendingPushes({ send: push.send })).toBe(1);
    const kept = await prisma.pushSubscription.findMany();
    expect(kept.map((each) => each.endpoint).sort()).toEqual(
      [device("busy").endpoint, device("fine").endpoint].sort(),
    );
    // Only the status is logged, never the address.
    expect(errors).toHaveBeenCalledWith("Push failed:", 503);
    expect(JSON.stringify(errors.mock.calls)).not.toContain("push/busy");
  });

  it("no devices: nothing sent, and the notification still in the bell", async () => {
    await maayanCreates(dinner);
    const push = fakePushService();
    expect(await sendPendingPushes({ send: push.send })).toBe(0);
    expect(await prisma.notification.count({ where: { recipientUserId: dorId } })).toBe(1);
  });
});

describe("sendTestPush", () => {
  it("to the user's own devices; null when push is off", async () => {
    await savePushSubscription(dorId, device("dor-phone"));
    await savePushSubscription(maayanId, device("maayan-phone"));
    const push = fakePushService();
    expect(await sendTestPush(dorId, { send: push.send })).toBe(1);
    expect(push.got).toEqual([
      {
        endpoint: device("dor-phone").endpoint,
        message: {
          title: "OurCalendar",
          body: "התראת ניסיון: ההתראות פועלות במכשיר הזה.",
          tag: "test",
          url: "/settings",
        },
      },
    ]);
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    expect(await sendTestPush(dorId, { send: push.send })).toBeNull();
  });
});
