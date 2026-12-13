import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { type CalendarEvent, createEvent } from "@/modules/events/events";
import { type EventInput, validateEvent } from "@/modules/events/validation";
import type { PushSender } from "@/modules/notifications/push";
import { setMyReminders } from "@/modules/reminders/reminders";
import { runReminders, scheduleNextWake } from "@/modules/reminders/wake";

// Waking the app for reminders (spec 4.7): QStash is asked to call at the next
// reminder's time, only when no earlier wake is pending; a fake stands in for QStash.

let dorId: string;

beforeEach(async () => {
  await prisma.event.deleteMany();
  await prisma.user.deleteMany();
  await prisma.reminderWake.deleteMany();
  dorId = (
    await prisma.user.create({
      data: { id: randomUUID(), name: "dor", email: "dor@example.com", configKey: "dor" },
    })
  ).id;
});

afterAll(async () => {
  await prisma.event.deleteMany();
  await prisma.user.deleteMany();
  await prisma.reminderWake.deleteMany();
  await prisma.$disconnect();
});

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

async function withReminders(
  minutes: number[],
  input: EventInput = dentist,
): Promise<CalendarEvent> {
  const validation = validateEvent(input);
  if (!validation.ok) throw new Error(JSON.stringify(validation.errors));
  const result = await createEvent(validation.draft, dorId);
  if (!result.ok) throw new Error(result.reason);
  const saved = await setMyReminders(dorId, result.event.id, minutes);
  if (!saved.ok) throw new Error(saved.reason);
  return result.event;
}

/** A fake QStash: the times it was asked to call at. */
function fakeQstash() {
  const asked: string[] = [];
  return { asked, publish: async (at: Date) => void asked.push(at.toISOString()) };
}

const quiet: PushSender = async () => {};
const wakeAt = async () => (await prisma.reminderWake.findUnique({ where: { id: 1 } }))?.wakeAt;

describe("scheduleNextWake", () => {
  it("asks for the next reminder's time, and remembers it", async () => {
    await withReminders([60, 1440]);
    const qstash = fakeQstash();
    const next = await scheduleNextWake({ now: new Date("2026-12-13T12:00:00Z"), ...qstash });
    expect(next?.toISOString()).toBe("2026-12-14T08:00:00.000Z");
    expect(qstash.asked).toEqual(["2026-12-14T08:00:00.000Z"]);
    expect((await wakeAt())?.toISOString()).toBe("2026-12-14T08:00:00.000Z");
  });

  it("asks again only for an earlier reminder, or once the wake asked for has passed", async () => {
    await withReminders([60]);
    const qstash = fakeQstash();
    const now = new Date("2026-12-13T12:00:00Z");
    await scheduleNextWake({ now, ...qstash });
    await scheduleNextWake({ now, ...qstash });
    expect(qstash.asked).toEqual(["2026-12-15T07:00:00.000Z"]);

    await withReminders([0], { ...dentist, startDate: "2026-12-14", endDate: "2026-12-14" });
    await scheduleNextWake({ now, ...qstash });
    expect(qstash.asked).toEqual(["2026-12-15T07:00:00.000Z", "2026-12-14T08:00:00.000Z"]);

    // Woken at 2026-12-14 08:00: the next is the one still to come.
    await scheduleNextWake({ now: new Date("2026-12-14T08:00:00Z"), ...qstash });
    expect(qstash.asked.at(-1)).toBe("2026-12-15T07:00:00.000Z");
  });

  it("asks nothing without reminders, for one more than 7 days ahead, or without QStash", async () => {
    const qstash = fakeQstash();
    expect(await scheduleNextWake({ now: new Date("2026-12-13T12:00:00Z"), ...qstash })).toBeNull();
    await withReminders([60]);
    expect(await scheduleNextWake({ now: new Date("2026-12-08T06:59:00Z"), ...qstash })).toBeNull();
    expect(qstash.asked).toEqual([]);
    // Exactly 7 days ahead is still asked for.
    expect(
      (await scheduleNextWake({ now: new Date("2026-12-08T07:00:00Z"), ...qstash }))?.toISOString(),
    ).toBe("2026-12-15T07:00:00.000Z");
    await prisma.reminderWake.deleteMany();
    expect(
      await scheduleNextWake({ now: new Date("2026-12-13T12:00:00Z"), publish: null }),
    ).toBeNull();
    expect(await wakeAt()).toBeUndefined();
  });
});

describe("runReminders", () => {
  it("sends what is due, then asks for the next", async () => {
    await withReminders([60, 1440]);
    const qstash = fakeQstash();
    const result = await runReminders({
      now: new Date("2026-12-14T08:00:00Z"),
      send: quiet,
      ...qstash,
    });
    expect(result).toEqual({ sent: 1, ok: true });
    expect(qstash.asked).toEqual(["2026-12-15T07:00:00.000Z"]);
  });

  it("never throws: a refused wake is logged, reported, and asked for again next time", async () => {
    await withReminders([60]);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const publish = async () => {
      throw new Error("QStash publish failed: 500");
    };
    await expect(
      runReminders({ now: new Date("2026-12-13T12:00:00Z"), send: quiet, publish }),
    ).resolves.toEqual({ sent: 0, ok: false });
    expect(error).toHaveBeenCalledWith(
      "Scheduling reminders failed:",
      "QStash publish failed: 500",
    );
    expect(await wakeAt()).toBeUndefined();
    error.mockRestore();
    const qstash = fakeQstash();
    await runReminders({ now: new Date("2026-12-13T12:05:00Z"), send: quiet, ...qstash });
    expect(qstash.asked).toEqual(["2026-12-15T07:00:00.000Z"]);
  });
});
