import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";

// Database-level rules for reminders (spec 4.7): the CHECK constraints and unique keys
// of the add_reminders migration, so even a bug in the app can't store a reminder out of
// range, send one twice, or make a reminder look like a change.

let dorId: string;
let maayanId: string;
let eventId: string;

beforeAll(async () => {
  await prisma.event.deleteMany();
  await prisma.user.deleteMany();
  dorId = (await createUser("dor")).id;
  maayanId = (await createUser("maayan")).id;
});

beforeEach(async () => {
  await prisma.event.deleteMany();
  await prisma.reminderWake.deleteMany();
  eventId = (
    await prisma.event.create({
      data: {
        title: "Dentist",
        ownerType: "USER",
        ownerUserId: dorId,
        category: "personal",
        isAllDay: false,
        startAt: new Date("2026-12-15T08:00:00Z"),
        endAt: new Date("2026-12-15T09:00:00Z"),
        createdByUserId: dorId,
        updatedByUserId: dorId,
      },
    })
  ).id;
});

afterAll(async () => {
  await prisma.event.deleteMany();
  await prisma.reminderWake.deleteMany();
  await prisma.user.deleteMany();
  await prisma.$disconnect();
});

function createUser(configKey: string) {
  return prisma.user.create({
    data: { id: randomUUID(), name: configKey, email: `${configKey}@example.com`, configKey },
  });
}

const reminder = (minutesBefore: number, userId = dorId) =>
  prisma.reminder.create({ data: { userId, eventId, minutesBefore } });

const details = { title: "Dentist" };

describe("reminder", () => {
  it("takes from when it starts to 4 weeks before", async () => {
    await expect(reminder(0)).resolves.toBeDefined();
    await expect(reminder(4 * 7 * 24 * 60)).resolves.toBeDefined();
    await expect(reminder(-1)).rejects.toThrow(/reminder_minutes_before_check/);
    await expect(reminder(4 * 7 * 24 * 60 + 1)).rejects.toThrow(/reminder_minutes_before_check/);
  });

  it("the same time once per user and event; each user has their own", async () => {
    await reminder(60);
    await expect(reminder(60)).rejects.toThrow();
    await expect(reminder(60, maayanId)).resolves.toBeDefined();
  });

  it("goes with its event and its user", async () => {
    await reminder(60);
    await reminder(60, maayanId);
    await prisma.user.delete({ where: { id: maayanId } });
    expect(await prisma.reminder.count()).toBe(1);
    await prisma.event.delete({ where: { id: eventId } });
    expect(await prisma.reminder.count()).toBe(0);
    maayanId = (await createUser("maayan")).id;
  });
});

describe("a reminder's notification", () => {
  const notify = (data: {
    kind: "REMINDER" | "UPDATED";
    actorUserId?: string;
    reminderKey?: string;
  }) => prisma.notification.create({ data: { recipientUserId: dorId, eventId, details, ...data } });

  it("has no actor and has a key; a change has an actor and no key", async () => {
    await expect(notify({ kind: "REMINDER", reminderKey: "r1@a" })).resolves.toBeDefined();
    await expect(notify({ kind: "UPDATED", actorUserId: maayanId })).resolves.toBeDefined();
    const broken = [
      { kind: "REMINDER", actorUserId: maayanId, reminderKey: "r1@b" },
      { kind: "REMINDER" },
      { kind: "UPDATED" },
      { kind: "UPDATED", actorUserId: maayanId, reminderKey: "r1@c" },
    ] as const;
    for (const data of broken) {
      await expect(notify(data)).rejects.toThrow(/notification_reminder_check/);
    }
  });

  it("is saved once per key", async () => {
    await notify({ kind: "REMINDER", reminderKey: "r1@a" });
    await expect(notify({ kind: "REMINDER", reminderKey: "r1@a" })).rejects.toThrow();
  });
});

describe("reminder_wake", () => {
  it("has one row only", async () => {
    await prisma.reminderWake.create({ data: { wakeAt: new Date() } });
    await expect(
      prisma.reminderWake.create({ data: { id: 2, wakeAt: new Date() } }),
    ).rejects.toThrow(/reminder_wake_single_row_check/);
  });
});
