import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import type { CurrentUser } from "@/modules/auth/current-user";
import { type CalendarEvent, createEvent, deleteEvent, updateEvent } from "@/modules/events/events";
import { toInstant } from "@/modules/events/time";
import { type EventInput, validateEvent } from "@/modules/events/validation";
import {
  KEEP_DAYS,
  countUnread,
  listNotifications,
  markNotificationsRead,
  openEventOf,
} from "@/modules/notifications/notifications";

// The bell's side of notifications: the list, what is unread, marking read, and where
// a notification opens the calendar (spec 4.6).

let signedIn: CurrentUser | null = null;

vi.mock("@/modules/auth/current-user", () => ({
  getCurrentUser: async () => signedIn,
  requireUser: async () => {
    if (!signedIn) throw new Error("REDIRECT:/login");
    return signedIn;
  },
}));

const { GET } = await import("@/app/api/notifications/route");
const { markNotificationsReadAction } = await import("@/app/(app)/notification-actions");

const TZ = "Asia/Jerusalem";
const DAY = 24 * 60 * 60 * 1000;
let dorId: string;
let maayanId: string;

beforeEach(async () => {
  await prisma.event.deleteMany();
  await prisma.user.deleteMany();
  dorId = (await createUser("dor")).id;
  maayanId = (await createUser("maayan")).id;
  signedIn = { id: dorId, configKey: "dor", displayName: "דור", color: "#1d4ed8" };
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

const dinner: EventInput = {
  title: "Dinner",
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

/** A moment later, so the next notification is later. */
const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

/** Maayan's change, which Dor is told about. */
async function maayanCreates(input: EventInput): Promise<CalendarEvent> {
  const result = await createEvent(draft(input), maayanId);
  if (!result.ok) throw new Error(result.reason);
  return result.event;
}

describe("listNotifications", () => {
  it("the latest first, with who and where it opens; deletions open nothing", async () => {
    const dinnerEvent = await maayanCreates(dinner);
    await tick();
    const lunch = await maayanCreates({
      ...dinner,
      title: "Lunch",
      startDate: "2026-12-12",
      endDate: "2026-12-12",
    });
    await prisma.notification.updateMany({ data: { readAt: new Date() } });
    await deleteEvent(lunch.id, lunch.version, maayanId);

    const { unread, notifications } = await listNotifications(dorId);
    expect(unread).toBe(1);
    expect(notifications.map((each) => [each.kind, each.details.title, each.unread])).toEqual([
      ["DELETED", "Lunch", true],
      ["CREATED", "Lunch", false],
      ["CREATED", "Dinner", false],
    ]);
    expect(notifications[0]).toMatchObject({ actor: "maayan", scope: null, open: null });
    expect(notifications[2].open).toEqual({
      eventId: dinnerEvent.id,
      date: "2026-12-11",
      occurrence: null,
    });
    expect(await listNotifications(maayanId)).toEqual({ unread: 0, notifications: [] });
  });

  it(`only the last ${KEEP_DAYS} days`, async () => {
    await maayanCreates(dinner);
    const later = new Date(Date.now() + (KEEP_DAYS + 1) * DAY);
    expect(await listNotifications(dorId, later)).toEqual({ unread: 0, notifications: [] });
    expect(await countUnread(dorId, later)).toBe(0);
  });
});

describe("where a notification opens", () => {
  const yoga: EventInput = {
    ...dinner,
    title: "Yoga",
    owner: "maayan",
    startDate: "2026-12-03",
    endDate: "2026-12-03",
    startTime: "18:00",
    endTime: "19:00",
    repeat: { frequency: "weekly", weekdays: ["TH"], end: "never" },
  };
  const at = (date: string) => toInstant(date, "18:00", TZ).toISOString();

  it("a series at its next occurrence from now", async () => {
    const series = await maayanCreates(yoga);
    const [notification] = (await listNotifications(dorId, new Date(at("2026-12-12"))))
      .notifications;
    expect(notification.open).toEqual({
      eventId: series.id,
      date: "2026-12-17",
      occurrence: at("2026-12-17"),
    });
    // Before it starts: its first occurrence.
    const before = (await listNotifications(dorId, new Date("2026-11-01T00:00:00Z"))).notifications;
    expect(before[0].open).toMatchObject({ date: "2026-12-03", occurrence: at("2026-12-03") });
  });

  it("one occurrence at the date it was moved to, by its original start", async () => {
    const series = await maayanCreates(yoga);
    await updateEvent(
      series.id,
      series.version,
      // One occurrence: the form sends it without the rule.
      draft({ ...yoga, repeat: undefined, startDate: "2026-12-11", endDate: "2026-12-11" }),
      maayanId,
      { scope: "this", originalStart: at("2026-12-10") },
    );
    const [moved] = (await listNotifications(dorId)).notifications;
    expect(moved.scope).toBe("this");
    expect(moved.open).toEqual({
      eventId: series.id,
      date: "2026-12-11",
      occurrence: at("2026-12-10"),
    });
  });

  it("an all-day series by its dates", () => {
    expect(
      openEventOf(
        { kind: "CREATED", scope: null, eventId: "e1" },
        null,
        {
          title: "Birthday",
          owner: "shared",
          category: "other",
          isAllDay: true,
          start: "2026-12-20",
          end: "2026-12-21",
          timezone: TZ,
          rrule: "FREQ=YEARLY",
          changed: [],
        },
        new Date("2027-01-05T00:00:00Z"),
      ),
    ).toEqual({ eventId: "e1", date: "2027-12-20", occurrence: "2027-12-20" });
  });
});

describe("marking read", () => {
  it("up to the latest one shown; one that came after stays unread", async () => {
    await maayanCreates(dinner);
    const shown = await listNotifications(dorId);
    await tick();
    await maayanCreates({ ...dinner, title: "Lunch" });
    await markNotificationsRead(dorId, new Date(shown.notifications[0].at));
    const { unread, notifications } = await listNotifications(dorId);
    expect(unread).toBe(1);
    expect(notifications.map((each) => [each.details.title, each.unread])).toEqual([
      ["Lunch", true],
      ["Dinner", false],
    ]);
  });

  it("keeps when each happened, so the order stays", async () => {
    await maayanCreates(dinner);
    const before = (await listNotifications(dorId)).notifications[0].at;
    await markNotificationsRead(dorId, new Date(before), new Date(Date.now() + DAY));
    expect((await listNotifications(dorId)).notifications[0].at).toBe(before);
  });

  it("the action marks only the signed-in user's, and ignores a bad time", async () => {
    await maayanCreates(dinner);
    const dorsEvent = await createEvent(draft(dinner), dorId);
    if (!dorsEvent.ok) throw new Error("fixture");
    const later = new Date(Date.now() + DAY).toISOString();

    await markNotificationsReadAction("not a time");
    await markNotificationsReadAction(42);
    expect(await countUnread(dorId)).toBe(1);

    await markNotificationsReadAction(later);
    expect(await countUnread(dorId)).toBe(0);
    expect(await countUnread(maayanId)).toBe(1);
  });
});

describe("GET /api/notifications", () => {
  it("the signed-in user's list, never cached", async () => {
    await maayanCreates(dinner);
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(body.unread).toBe(1);
    expect(body.notifications[0]).toMatchObject({ kind: "CREATED", actor: "maayan" });
  });

  it("refuses a request without a session", async () => {
    signedIn = null;
    const response = await GET();
    expect(response.status).toBe(401);
  });
});
