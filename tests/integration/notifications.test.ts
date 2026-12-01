import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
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
import { KEEP_DAYS, MERGE_MINUTES } from "@/modules/notifications/notifications";

// Every change to an event tells the other user, in the same transaction (spec 4.6).

const TZ = "Asia/Jerusalem";
const MINUTE = 60 * 1000;
let dorId: string;
let maayanId: string;

beforeEach(async () => {
  await prisma.event.deleteMany();
  await prisma.user.deleteMany();
  dorId = (await createUser("dor")).id;
  maayanId = (await createUser("maayan")).id;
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

const yoga: EventInput = {
  title: "Yoga",
  owner: "maayan",
  category: "personal",
  isAllDay: false,
  startDate: "2026-12-03",
  endDate: "2026-12-03",
  startTime: "18:00",
  endTime: "19:00",
  repeat: { frequency: "weekly", weekdays: ["TH"], end: "never" },
};

function draft(input: EventInput) {
  const result = validateEvent(input);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.draft;
}

async function create(input: EventInput, actor: string) {
  const result = await createEvent(draft(input), actor);
  if (!result.ok) throw new Error(result.reason);
  return result.event;
}

async function update(
  event: CalendarEvent,
  input: EventInput,
  actor: string,
  target?: OccurrenceTarget,
) {
  const result = await updateEvent(event.id, event.version, draft(input), actor, target);
  if (!result.ok) throw new Error(result.reason);
  return result.event;
}

async function remove(event: CalendarEvent, actor: string, target?: OccurrenceTarget) {
  const result = await deleteEvent(event.id, event.version, actor, target);
  if (!result.ok) throw new Error(result.reason);
}

async function version(id: string) {
  return (await prisma.event.findUniqueOrThrow({ where: { id } })).version;
}

/** A user's notifications, oldest first. */
function notificationsOf(userId: string) {
  return prisma.notification.findMany({
    where: { recipientUserId: userId },
    orderBy: { updatedAt: "asc" },
  });
}

/** Moves every notification back in time, as if it happened minutes ago. */
async function age(minutes: number) {
  const notifications = await prisma.notification.findMany();
  for (const notification of notifications) {
    await prisma.notification.update({
      where: { id: notification.id },
      data: { updatedAt: new Date(notification.updatedAt.getTime() - minutes * MINUTE) },
    });
  }
}

/** 18:00 in Israel on a day of December 2026, as an occurrence's original start. */
const at = (day: number) =>
  toInstant(`2026-12-${String(day).padStart(2, "0")}`, "18:00", TZ).toISOString();

describe("who is told", () => {
  it("a new event tells the other user only, with what it is", async () => {
    const event = await create(dinner, dorId);
    expect(await notificationsOf(dorId)).toEqual([]);
    const [notification] = await notificationsOf(maayanId);
    expect(notification).toMatchObject({
      actorUserId: dorId,
      kind: "CREATED",
      eventId: event.id,
      scope: null,
      originalStart: null,
      readAt: null,
      details: {
        title: "Dinner",
        owner: "shared",
        category: "couple",
        isAllDay: false,
        start: toInstant("2026-12-11", "19:30", TZ).toISOString(),
        end: toInstant("2026-12-11", "22:00", TZ).toISOString(),
        timezone: TZ,
        rrule: null,
        changed: [],
      },
    });
  });

  it("the other way around, and an event made for the other user", async () => {
    await create({ ...dinner, owner: "dor" }, maayanId);
    expect(await notificationsOf(maayanId)).toEqual([]);
    const [notification] = await notificationsOf(dorId);
    expect(notification).toMatchObject({ actorUserId: maayanId, details: { owner: "dor" } });
  });

  it("no one to tell before the other user's first sign-in", async () => {
    await prisma.user.delete({ where: { id: maayanId } });
    await create(dinner, dorId);
    expect(await prisma.notification.count()).toBe(0);
  });

  it("a change that fails tells no one", async () => {
    const event = await create(dinner, dorId);
    await prisma.notification.updateMany({ data: { readAt: new Date() } });
    const stale = await updateEvent(event.id, event.version + 1, draft(dinner), dorId);
    expect(stale).toEqual({ ok: false, reason: "conflict" });
    expect(await deleteEvent(event.id, event.version + 1, dorId)).toEqual({
      ok: false,
      reason: "conflict",
    });
    expect(await prisma.notification.count()).toBe(1);
  });
});

describe("changes and deletions", () => {
  it("a change says which fields changed; saving with no change tells no one", async () => {
    const event = await create(dinner, dorId);
    await prisma.notification.updateMany({ data: { readAt: new Date() } });

    const moved = await update(
      event,
      { ...dinner, title: "Dinner out", startTime: "20:00", location: "Port" },
      dorId,
    );
    const [, notification] = await notificationsOf(maayanId);
    expect(notification).toMatchObject({
      kind: "UPDATED",
      eventId: event.id,
      details: { title: "Dinner out", changed: ["title", "time", "location"] },
    });

    await prisma.notification.updateMany({ data: { readAt: new Date() } });
    await update(
      moved,
      { ...dinner, title: "Dinner out", startTime: "20:00", location: "Port" },
      dorId,
    );
    expect(await notificationsOf(maayanId)).toHaveLength(2);
    expect(await version(event.id)).toBe(3);
  });

  it("a deletion keeps what the event was", async () => {
    const event = await create(dinner, maayanId);
    await prisma.notification.updateMany({ data: { readAt: new Date() } });
    await remove(event, maayanId);
    const [, notification] = await notificationsOf(dorId);
    expect(notification).toMatchObject({
      kind: "DELETED",
      eventId: event.id,
      details: { title: "Dinner", changed: [] },
    });
  });
});

describe("changes in a row", () => {
  it("a new event changed again within minutes, before it was read: one new event", async () => {
    const event = await create(dinner, dorId);
    await update(event, { ...dinner, title: "Dinner out" }, dorId);
    const notifications = await notificationsOf(maayanId);
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      kind: "CREATED",
      details: { title: "Dinner out", changed: [] },
    });
  });

  it("changes add up, and a deletion replaces them", async () => {
    const event = await create(dinner, dorId);
    await prisma.notification.updateMany({ data: { readAt: new Date() } });
    const renamed = await update(event, { ...dinner, title: "Dinner out" }, dorId);
    const moved = await update(
      renamed,
      { ...dinner, title: "Dinner out", startTime: "20:00" },
      dorId,
    );
    let [, notification] = await notificationsOf(maayanId);
    expect(notification).toMatchObject({
      kind: "UPDATED",
      details: { changed: ["title", "time"] },
    });
    expect(await notificationsOf(maayanId)).toHaveLength(2);

    await remove(moved, dorId);
    [, notification] = await notificationsOf(maayanId);
    expect(notification).toMatchObject({ kind: "DELETED", details: { changed: [] } });
    expect(await notificationsOf(maayanId)).toHaveLength(2);
  });

  it("not once it was read, nor after a while", async () => {
    const event = await create(dinner, dorId);
    await prisma.notification.updateMany({ data: { readAt: new Date() } });
    const renamed = await update(event, { ...dinner, title: "Dinner out" }, dorId);
    await age(MERGE_MINUTES + 1);
    await update(renamed, { ...dinner, title: "Dinner out", startTime: "20:00" }, dorId);
    const notifications = await notificationsOf(maayanId);
    expect(
      notifications.map((each) => [each.kind, (each.details as { changed: string[] }).changed]),
    ).toEqual([
      ["CREATED", []],
      ["UPDATED", ["title"]],
      ["UPDATED", ["time"]],
    ]);
  });

  it("not the other user's change of the same event", async () => {
    const event = await create(dinner, dorId);
    await update(event, { ...dinner, title: "Dinner out" }, maayanId);
    expect(await notificationsOf(maayanId)).toHaveLength(1);
    expect(await notificationsOf(dorId)).toHaveLength(1);
  });
});

describe("a series", () => {
  it("one notification for the series, with its rule", async () => {
    await create(yoga, maayanId);
    const notifications = await notificationsOf(dorId);
    expect(notifications).toHaveLength(1);
    expect(notifications[0].details).toMatchObject({
      title: "Yoga",
      start: at(3),
      rrule: "FREQ=WEEKLY;BYDAY=TH;WKST=SU",
    });
  });

  it("one occurrence changed or deleted: which one, apart from the others", async () => {
    const series = await create(yoga, maayanId);
    await prisma.notification.updateMany({ data: { readAt: new Date() } });

    const moved = await update(
      series,
      {
        ...yoga,
        startDate: "2026-12-10",
        endDate: "2026-12-10",
        startTime: "19:00",
        endTime: "20:00",
      },
      maayanId,
      { scope: "this", originalStart: at(10) },
    );
    await remove({ ...series, version: moved.version }, maayanId, {
      scope: "this",
      originalStart: at(17),
    });
    const [, changed, deleted] = await notificationsOf(dorId);
    expect(changed).toMatchObject({
      kind: "UPDATED",
      eventId: series.id,
      scope: "THIS",
      originalStart: at(10),
      details: {
        start: toInstant("2026-12-10", "19:00", TZ).toISOString(),
        owner: "maayan",
        rrule: "FREQ=WEEKLY;BYDAY=TH;WKST=SU",
        changed: ["time"],
      },
    });
    expect(deleted).toMatchObject({
      kind: "DELETED",
      eventId: series.id,
      scope: "THIS",
      originalStart: at(17),
      details: { start: at(17), changed: [] },
    });
  });

  it("this and following: about the new series, from the occurrence", async () => {
    const series = await create(yoga, maayanId);
    await prisma.notification.updateMany({ data: { readAt: new Date() } });
    const split = await update(
      series,
      { ...yoga, title: "Pilates", startDate: "2026-12-17", endDate: "2026-12-17" },
      maayanId,
      { scope: "following", originalStart: at(17) },
    );
    const [, notification] = await notificationsOf(dorId);
    expect(notification).toMatchObject({
      kind: "UPDATED",
      eventId: split.id,
      scope: "FOLLOWING",
      originalStart: at(17),
      // The new series' end is counted from the occurrence: not a change of its own.
      details: { title: "Pilates", start: at(17), changed: ["title"] },
    });
  });

  it("this and following compares with the series, not with the occurrence's own changes", async () => {
    const series = await create(yoga, maayanId);
    const renamed = await update(
      series,
      { ...yoga, title: "Yoga special", startDate: "2026-12-17", endDate: "2026-12-17" },
      maayanId,
      { scope: "this", originalStart: at(17) },
    );
    await prisma.notification.updateMany({ data: { readAt: new Date() } });
    // The occurrence already had this title; the ones after it get it now.
    await update(
      { ...series, version: renamed.version },
      { ...yoga, title: "Yoga special", startDate: "2026-12-17", endDate: "2026-12-17" },
      maayanId,
      { scope: "following", originalStart: at(17) },
    );
    const notifications = await notificationsOf(dorId);
    expect(notifications.at(-1)).toMatchObject({
      scope: "FOLLOWING",
      details: { changed: ["title"] },
    });
  });

  it("this and following: the same times left is no change, fewer is", async () => {
    const counted = { ...yoga, repeat: { ...yoga.repeat!, end: "count" as const, count: "5" } };
    const series = await create(counted, maayanId);
    await prisma.notification.updateMany({ data: { readAt: new Date() } });
    // 3, 10, then 17, 24, 31: three left from the 17th.
    const from17 = { ...counted, startDate: "2026-12-17", endDate: "2026-12-17" };
    const split = await update(
      series,
      { ...from17, title: "Pilates", repeat: { ...counted.repeat, count: "3" } },
      maayanId,
      { scope: "following", originalStart: at(17) },
    );
    expect((await notificationsOf(dorId)).at(-1)).toMatchObject({
      details: { changed: ["title"] },
    });

    await prisma.notification.updateMany({ data: { readAt: new Date() } });
    // The new series is 17, 24, 31: two left from the 24th, and only one asked for.
    await update(
      split,
      {
        ...counted,
        title: "Pilates",
        startDate: "2026-12-24",
        endDate: "2026-12-24",
        repeat: { ...counted.repeat, count: "1" },
      },
      maayanId,
      { scope: "following", originalStart: at(24) },
    );
    expect((await notificationsOf(dorId)).at(-1)).toMatchObject({
      scope: "FOLLOWING",
      details: { changed: ["repeat"] },
    });
  });

  it("deleting this and following, and the whole series", async () => {
    const series = await create(yoga, maayanId);
    await prisma.notification.updateMany({ data: { readAt: new Date() } });
    await remove(series, maayanId, { scope: "following", originalStart: at(17) });
    await remove({ ...series, version: series.version + 1 }, maayanId);
    const [, following, all] = await notificationsOf(dorId);
    expect(following).toMatchObject({
      kind: "DELETED",
      scope: "FOLLOWING",
      originalStart: at(17),
      details: { start: at(17) },
    });
    expect(all).toMatchObject({
      kind: "DELETED",
      scope: null,
      details: { title: "Yoga", start: at(3), rrule: expect.stringContaining("UNTIL=") },
    });
  });
});

describe("keeping", () => {
  it(`notifications older than ${KEEP_DAYS} days go when a new one comes`, async () => {
    await create(dinner, dorId);
    await age(KEEP_DAYS * 24 * 60 + 1);
    await create({ ...dinner, title: "Lunch" }, dorId);
    const notifications = await notificationsOf(maayanId);
    expect(notifications.map((each) => (each.details as { title: string }).title)).toEqual([
      "Lunch",
    ]);
  });

  it("an occurrence is always named with its scope (a database check)", async () => {
    const event = await create(dinner, dorId);
    await expect(
      prisma.notification.create({
        data: {
          recipientUserId: maayanId,
          actorUserId: dorId,
          kind: "UPDATED",
          eventId: event.id,
          scope: "THIS",
          details: {},
        },
      }),
    ).rejects.toThrow();
  });
});
