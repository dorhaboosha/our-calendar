import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import webpush from "web-push";
import { openEventHref } from "@/components/calendar/open-event";
import { prisma } from "@/lib/prisma";
import {
  type CalendarEvent,
  type OccurrenceTarget,
  createEvent,
  deleteEvent,
  updateEvent,
} from "@/modules/events/events";
import { toInstant } from "@/modules/events/time";
import { type EventInput, validateEvent } from "@/modules/events/validation";
import { listNotifications } from "@/modules/notifications/notifications";
import {
  type PushMessage,
  type PushSender,
  savePushSubscription,
} from "@/modules/notifications/push";
import { setMyReminders } from "@/modules/reminders/reminders";
import { sendDueReminders } from "@/modules/reminders/send";

// Sending reminders (spec 4.7): a bell notification for the user who set the reminder,
// then a push to that user's devices, once per reminder and occurrence. A fake push
// service stands in for web-push's sendNotification.

const TZ = "Asia/Jerusalem";
let dorId: string;
let maayanId: string;

beforeEach(async () => {
  await prisma.event.deleteMany();
  await prisma.user.deleteMany();
  dorId = (await createUser("dor")).id;
  maayanId = (await createUser("maayan")).id;
  const keys = webpush.generateVAPIDKeys();
  vi.stubEnv("VAPID_PUBLIC_KEY", keys.publicKey);
  vi.stubEnv("VAPID_PRIVATE_KEY", keys.privateKey);
  vi.stubEnv("VAPID_SUBJECT", "https://calendar.example.com");
  await savePushSubscription(dorId, {
    endpoint: "https://web.push.apple.com/push/dor-phone",
    keys: { p256dh: "BPdor-p256dh_key", auth: "dor-auth" },
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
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

/** A fake push service: what each device got, and how long the service may keep it. */
function fakePushService() {
  const got: { endpoint: string; message: PushMessage; ttl: number | undefined }[] = [];
  const send: PushSender = async (to, payload, options) => {
    got.push({
      endpoint: to.endpoint,
      message: JSON.parse(payload) as PushMessage,
      ttl: options.TTL,
    });
  };
  return { got, send };
}

const dentist: EventInput = {
  title: "רופא שיניים",
  owner: "dor",
  category: "personal",
  isAllDay: false,
  startDate: "2026-12-15",
  endDate: "2026-12-15",
  startTime: "10:00",
  endTime: "11:00",
};

const pilates: EventInput = {
  title: "פילאטיס",
  owner: "shared",
  category: "couple",
  isAllDay: false,
  startDate: "2026-11-05",
  endDate: "2026-11-05",
  startTime: "10:00",
  endTime: "11:00",
  repeat: { frequency: "weekly", weekdays: ["TH"], end: "never" },
};

function draft(input: EventInput) {
  const result = validateEvent(input);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.draft;
}

/** A push service that takes everything, for runs that don't look at what was sent. */
const quiet: PushSender = async () => {};

/** Clears the notifications of changes, to see only reminders. */
const clearChanges = () => prisma.notification.deleteMany({ where: { kind: { not: "REMINDER" } } });

/** Creates an event, without its notification of the change. */
async function create(input: EventInput): Promise<CalendarEvent> {
  const result = await createEvent(draft(input), dorId);
  if (!result.ok) throw new Error(result.reason);
  await clearChanges();
  return result.event;
}

async function change(
  event: CalendarEvent,
  input: EventInput,
  target?: OccurrenceTarget,
): Promise<CalendarEvent> {
  const { version } = await prisma.event.findUniqueOrThrow({ where: { id: event.id } });
  const result = await updateEvent(event.id, version, draft(input), dorId, target);
  if (!result.ok) throw new Error(result.reason);
  await clearChanges();
  return result.event;
}

const remind = async (event: CalendarEvent, minutes: number[], userId = dorId) => {
  const result = await setMyReminders(userId, event.id, minutes);
  if (!result.ok) throw new Error(result.reason);
};

const reminders = () =>
  prisma.notification.findMany({ where: { kind: "REMINDER" }, orderBy: { createdAt: "asc" } });

describe("sendDueReminders", () => {
  it("at its time: a notification in the user's bell and a push to the user's devices", async () => {
    const event = await create(dentist);
    await remind(event, [60]);
    const push = fakePushService();

    expect(await sendDueReminders({ now: new Date("2026-12-15T06:59:59Z"), send: push.send })).toBe(
      0,
    );
    const now = new Date("2026-12-15T07:00:00Z"); // 09:00, an hour before
    expect(await sendDueReminders({ now, send: push.send })).toBe(1);

    const [row] = await reminders();
    expect(row).toMatchObject({
      recipientUserId: dorId,
      actorUserId: null,
      eventId: event.id,
      scope: null,
      originalStart: null,
    });
    const open = { eventId: event.id, date: "2026-12-15", occurrence: null };
    expect(push.got).toEqual([
      {
        endpoint: "https://web.push.apple.com/push/dor-phone",
        message: {
          title: "תזכורת",
          body: "רופא שיניים\nיום שלישי, 15.12, ⁦10:00–11:00⁩",
          tag: `reminder:${event.id}`,
          url: openEventHref(open),
        },
        // The push service may keep it until 10 minutes after the start: 70 minutes.
        ttl: 70 * 60,
      },
    ]);
    const { unread, notifications } = await listNotifications(dorId, now);
    expect(unread).toBe(1);
    expect(notifications).toMatchObject([{ kind: "REMINDER", actor: null, open }]);
    expect((await listNotifications(maayanId, now)).notifications).toEqual([]);
  });

  it("once: runs again, or two at once, add nothing", async () => {
    const event = await create(dentist);
    await remind(event, [60]);
    const push = fakePushService();
    const now = new Date("2026-12-15T07:01:00Z");
    const counts = await Promise.all([
      sendDueReminders({ now, send: push.send }),
      sendDueReminders({ now, send: push.send }),
    ]);
    expect(counts.sort()).toEqual([0, 1]);
    expect(await sendDueReminders({ now: new Date("2026-12-15T07:05:00Z"), send: push.send })).toBe(
      0,
    );
    expect(await reminders()).toHaveLength(1);
    expect(push.got).toHaveLength(1);
  });

  it("only to the user who set it, each user at their own time", async () => {
    const event = await create(dentist);
    await remind(event, [60]);
    await remind(event, [1440], maayanId);
    await sendDueReminders({ now: new Date("2026-12-14T08:00:00Z"), send: quiet });
    await sendDueReminders({ now: new Date("2026-12-15T07:00:00Z"), send: quiet });
    expect((await reminders()).map((row) => row.recipientUserId)).toEqual([maayanId, dorId]);
  });

  it("a series: each occurrence at its time, a moved one at its new time, none for a cancelled one", async () => {
    const series = await create(pilates);
    await remind(series, [60]);
    const at = (day: number) =>
      toInstant(`2026-11-${String(day).padStart(2, "0")}`, "10:00", TZ).toISOString();
    const { version } = await prisma.event.findUniqueOrThrow({ where: { id: series.id } });
    await deleteEvent(series.id, version, dorId, { scope: "this", originalStart: at(12) });
    await change(
      series,
      {
        ...pilates,
        startDate: "2026-11-19",
        endDate: "2026-11-19",
        startTime: "12:00",
        endTime: "13:00",
      },
      { scope: "this", originalStart: at(19) },
    );

    const run = async (time: string) => sendDueReminders({ now: new Date(time), send: quiet });
    expect(await run("2026-11-05T07:00:00Z")).toBe(1); // 09:00
    expect(await run("2026-11-12T07:00:00Z")).toBe(0); // cancelled
    expect(await run("2026-11-19T07:00:00Z")).toBe(0); // moved to 12:00
    expect(await run("2026-11-19T09:00:00Z")).toBe(1);
    expect(await run("2026-11-26T07:00:00Z")).toBe(1);

    const rows = await reminders();
    expect(rows.map((row) => [row.scope, row.originalStart, row.eventId])).toEqual([
      ["THIS", at(5), series.id],
      ["THIS", at(19), series.id],
      ["THIS", at(26), series.id],
    ]);
    const { notifications } = await listNotifications(dorId, new Date("2026-11-26T07:00:00Z"));
    expect(notifications.map((item) => item.open)).toEqual([
      { eventId: series.id, date: "2026-11-26", occurrence: at(26) },
      { eventId: series.id, date: "2026-11-19", occurrence: at(19) },
      { eventId: series.id, date: "2026-11-05", occurrence: at(5) },
    ]);
  });

  it("an event moved to another time gets its reminder again", async () => {
    const event = await create(dentist);
    await remind(event, [60]);
    expect(await sendDueReminders({ now: new Date("2026-12-15T07:00:00Z"), send: quiet })).toBe(1);
    await change(event, { ...dentist, startDate: "2026-12-16", endDate: "2026-12-16" });
    expect(await sendDueReminders({ now: new Date("2026-12-16T07:00:00Z"), send: quiet })).toBe(1);
    expect(await reminders()).toHaveLength(2);
  });

  it("a series split from an occurrence: what was sent isn't sent again, unless its time changed", async () => {
    const series = await create(pilates);
    await remind(series, [60]);
    const at = (day: number, time = "10:00") =>
      toInstant(`2026-11-${String(day).padStart(2, "0")}`, time, TZ).toISOString();
    const run = async (time: string) => sendDueReminders({ now: new Date(time), send: quiet });
    expect(await run("2026-11-19T07:00:00Z")).toBe(1); // 09:00, an hour before the 19th

    // A new title from the 19th on: same times, so the 19th's reminder isn't sent again.
    const renamed = await change(
      series,
      { ...pilates, title: "יוגה", startDate: "2026-11-19", endDate: "2026-11-19" },
      { scope: "following", originalStart: at(19) },
    );
    expect(await run("2026-11-19T07:05:00Z")).toBe(0);
    expect(await run("2026-11-26T07:00:00Z")).toBe(1);

    // From the 26th on, an hour later: the 26th's reminder goes again, for 11:00.
    await change(
      renamed,
      {
        ...pilates,
        title: "יוגה",
        startDate: "2026-11-26",
        endDate: "2026-11-26",
        startTime: "11:00",
        endTime: "12:00",
      },
      { scope: "following", originalStart: at(26) },
    );
    expect(await run("2026-11-26T08:00:00Z")).toBe(1);
    expect(await reminders()).toHaveLength(3);
  });

  it("a reminder added by a run that stopped before its push goes out on the next run", async () => {
    const event = await create(dentist);
    await remind(event, [60]);
    const push = fakePushService();
    // Without the keys the push isn't taken: as if the run had stopped after the bell.
    vi.stubEnv("VAPID_PUBLIC_KEY", "");
    expect(await sendDueReminders({ now: new Date("2026-12-15T07:00:00Z"), send: push.send })).toBe(
      1,
    );
    expect(push.got).toEqual([]);
    vi.stubEnv("VAPID_PUBLIC_KEY", webpush.generateVAPIDKeys().publicKey);
    expect(await sendDueReminders({ now: new Date("2026-12-15T07:01:00Z"), send: push.send })).toBe(
      0,
    );
    expect(push.got).toHaveLength(1);
  });

  it("a deleted event sends nothing", async () => {
    const event = await create(dentist);
    await remind(event, [60]);
    await deleteEvent(event.id, event.version, dorId);
    expect(await sendDueReminders({ now: new Date("2026-12-15T07:00:00Z"), send: quiet })).toBe(0);
  });

  it("late: sent while the event hasn't started, up to 10 minutes after; of several, the latest", async () => {
    const event = await create(dentist);
    // Set after its time (a day before) had passed.
    await remind(event, [1440, 60, 15]);
    expect(await sendDueReminders({ now: new Date("2026-12-15T07:50:00Z"), send: quiet })).toBe(1);
    expect(await sendDueReminders({ now: new Date("2026-12-15T07:55:00Z"), send: quiet })).toBe(0);
    const [row] = await reminders();
    expect(row.reminderKey).toMatch(/@2026-12-15T08:00:00.000Z$/);
    const quarter = await prisma.reminder.findFirstOrThrow({ where: { minutesBefore: 15 } });
    expect(row.reminderKey).toBe(`${quarter.id}@2026-12-15T08:00:00.000Z`);

    const later = await create({ ...dentist, startDate: "2026-12-16", endDate: "2026-12-16" });
    await remind(later, [0]);
    expect(await sendDueReminders({ now: new Date("2026-12-16T08:10:00Z"), send: quiet })).toBe(0);
    expect(await sendDueReminders({ now: new Date("2026-12-16T08:09:00Z"), send: quiet })).toBe(1);
  });

  it("an all-day event: from 09:00 on its first day", async () => {
    const day = await create({ ...dentist, title: "יום הולדת", isAllDay: true });
    await remind(day, [1440]);
    const push = fakePushService();
    expect(await sendDueReminders({ now: new Date("2026-12-14T06:59:00Z"), send: push.send })).toBe(
      0,
    );
    expect(await sendDueReminders({ now: new Date("2026-12-14T07:00:00Z"), send: push.send })).toBe(
      1,
    );
    expect(push.got[0].message.body).toBe("יום הולדת\nיום שלישי, 15.12");
  });
});
