import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import messages from "../../messages/he.json";
import { appConfig } from "@/config/app.config";
import { prisma } from "@/lib/prisma";
import type { CurrentUser } from "@/modules/auth/current-user";
import { createEvent, deleteEvent, updateEvent } from "@/modules/events/events";
import { toInstant } from "@/modules/events/time";
import { type EventInput, validateEvent } from "@/modules/events/validation";
import { remindersByEvent, setMyReminders } from "@/modules/reminders/reminders";

// Saving a user's reminders (spec 4.7): only one's own, on any event, not a change to
// the event, and carried over when a series is split.

const TZ = "Asia/Jerusalem";
let signedIn: CurrentUser | null = null;
let dorId: string;
let maayanId: string;

vi.mock("@/modules/auth/current-user", () => ({
  requireUser: async () => {
    if (!signedIn) throw new Error("REDIRECT:/login");
    return signedIn;
  },
  getCurrentUser: async () => signedIn,
}));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  return {
    getTranslations: async (namespace?: string) =>
      createTranslator({ locale: "he", messages, namespace: namespace as never }),
  };
});

const { setMyRemindersAction } = await import("@/app/(app)/reminder-actions");
const { createEventAction } = await import("@/app/(app)/event-actions");
const { GET } = await import("@/app/api/events/route");

beforeEach(async () => {
  signedIn = null;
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

function createUser(configKey: "dor" | "maayan") {
  return prisma.user.create({
    data: { id: randomUUID(), name: configKey, email: `${configKey}@example.com`, configKey },
  });
}

function signInAs(configKey: "dor" | "maayan") {
  const config = appConfig.users.find((user) => user.key === configKey)!;
  signedIn = {
    id: configKey === "dor" ? dorId : maayanId,
    configKey,
    displayName: config.displayName,
    color: config.defaultColor,
  };
}

const yoga: EventInput = {
  title: "Yoga",
  owner: "maayan",
  category: "personal",
  isAllDay: false,
  startDate: "2026-11-05",
  endDate: "2026-11-05",
  startTime: "10:00",
  endTime: "11:00",
  repeat: { frequency: "weekly", weekdays: ["TH"], end: "never" },
};

async function create(input: EventInput = yoga, by = maayanId) {
  const validation = validateEvent(input);
  if (!validation.ok) throw new Error(JSON.stringify(validation.errors));
  const result = await createEvent(validation.draft, by);
  if (!result.ok) throw new Error(result.reason);
  return result.event;
}

const mine = async (userId: string, eventId: string) =>
  (await remindersByEvent(userId, [eventId])).get(eventId) ?? [];

describe("setMyReminders", () => {
  it("replaces the user's reminders for the event, sorted, each once", async () => {
    const event = await create();
    expect(await setMyReminders(dorId, event.id, [1440, 60, 60])).toEqual({
      ok: true,
      minutesBefore: [60, 1440],
    });
    expect(await mine(dorId, event.id)).toEqual([60, 1440]);
    await setMyReminders(dorId, event.id, [15, 1440]);
    expect(await mine(dorId, event.id)).toEqual([15, 1440]);
    await setMyReminders(dorId, event.id, []);
    expect(await mine(dorId, event.id)).toEqual([]);
  });

  it("keeps each user's reminders apart, on any event", async () => {
    const event = await create();
    await setMyReminders(dorId, event.id, [60]);
    await setMyReminders(maayanId, event.id, [10080]);
    expect(await mine(dorId, event.id)).toEqual([60]);
    expect(await mine(maayanId, event.id)).toEqual([10080]);
  });

  it("refuses times out of range, a wrong shape, and more than 5", async () => {
    const event = await create();
    for (const value of [[-1], [40321], [1.5], ["60"], 60, null]) {
      expect(await setMyReminders(dorId, event.id, value)).toEqual({
        ok: false,
        reason: "invalid",
      });
    }
    expect(await setMyReminders(dorId, event.id, [0, 15, 60, 180, 1440, 2880])).toEqual({
      ok: false,
      reason: "tooMany",
    });
    expect(await prisma.reminder.count()).toBe(0);
  });

  it("refuses an event that doesn't exist or was deleted", async () => {
    const event = await create();
    expect(await setMyReminders(dorId, randomUUID(), [60])).toEqual({
      ok: false,
      reason: "notFound",
    });
    await deleteEvent(event.id, event.version, maayanId);
    expect(await setMyReminders(dorId, event.id, [60])).toEqual({ ok: false, reason: "notFound" });
  });

  it("is not a change to the event: no new version, notification or export", async () => {
    const event = await create();
    const counts = async () => [await prisma.notification.count(), await prisma.exportJob.count()];
    const before = await counts();
    await setMyReminders(dorId, event.id, [60]);
    const row = await prisma.event.findUniqueOrThrow({ where: { id: event.id } });
    expect([row.version, row.updatedAt.toISOString()]).toEqual([event.version, event.updatedAt]);
    expect(await counts()).toEqual(before);
  });
});

describe("splitting a series", () => {
  it("copies every user's reminders to the new series, and keeps them on the old one", async () => {
    const series = await create();
    await setMyReminders(dorId, series.id, [60, 1440]);
    await setMyReminders(maayanId, series.id, [15]);
    const originalStart = toInstant("2026-11-19", "10:00", TZ).toISOString();
    const validation = validateEvent({
      ...yoga,
      title: "Pilates",
      startDate: "2026-11-19",
      endDate: "2026-11-19",
    });
    if (!validation.ok) throw new Error("invalid");
    const split = await updateEvent(series.id, series.version, validation.draft, dorId, {
      scope: "following",
      originalStart,
    });
    if (!split.ok) throw new Error(split.reason);
    expect(split.event.id).not.toBe(series.id);
    expect(await mine(dorId, split.event.id)).toEqual([60, 1440]);
    expect(await mine(maayanId, split.event.id)).toEqual([15]);
    expect(await mine(dorId, series.id)).toEqual([60, 1440]);
  });
});

describe("createEvent with reminders", () => {
  it("saves both or neither", async () => {
    const validation = validateEvent({ ...yoga, repeat: undefined });
    if (!validation.ok) throw new Error("invalid");
    // A reminder the database refuses (beyond 4 weeks) leaves no event behind.
    await expect(createEvent(validation.draft, dorId, [99999])).rejects.toThrow();
    expect(await prisma.event.count()).toBe(0);
    const result = await createEvent(validation.draft, dorId, [15]);
    if (!result.ok) throw new Error(result.reason);
    expect(await mine(dorId, result.event.id)).toEqual([15]);
  });
});

describe("setMyRemindersAction", () => {
  it("needs a signed-in user", async () => {
    const event = await create();
    await expect(setMyRemindersAction(event.id, [60])).rejects.toThrow("REDIRECT:/login");
    expect(await prisma.reminder.count()).toBe(0);
  });

  it("saves the signed-in user's own reminders", async () => {
    const event = await create();
    signInAs("dor");
    expect(await setMyRemindersAction(event.id, [60, 15])).toEqual({
      ok: true,
      minutesBefore: [15, 60],
    });
    expect(await mine(dorId, event.id)).toEqual([15, 60]);
    expect(await mine(maayanId, event.id)).toEqual([]);
  });

  it("answers in Hebrew", async () => {
    const event = await create();
    signInAs("dor");
    expect(await setMyRemindersAction(event.id, [1, 2, 3, 4, 5, 6])).toEqual({
      ok: false,
      message: messages.reminders.errors.tooMany,
    });
    expect(await setMyRemindersAction(event.id, [99999])).toEqual({
      ok: false,
      message: messages.reminders.errors.invalid,
    });
    for (const id of [randomUUID(), 42, "", "x".repeat(65)]) {
      expect(await setMyRemindersAction(id, [60])).toEqual({
        ok: false,
        message: messages.reminders.errors.notFound,
      });
    }
  });
});

describe("createEventAction with reminders", () => {
  const dentist = { ...yoga, title: "Dentist", owner: "dor", repeat: undefined };

  it("saves the creating user's reminders with the event", async () => {
    signInAs("dor");
    const result = await createEventAction(dentist, [1440, 60]);
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(await mine(dorId, result.event.id)).toEqual([60, 1440]);
    expect(await mine(maayanId, result.event.id)).toEqual([]);
  });

  it("a reminder that isn't valid saves nothing, not even the event", async () => {
    signInAs("dor");
    expect(await createEventAction(dentist, [99999])).toEqual({
      ok: false,
      message: messages.reminders.errors.invalid,
    });
    expect(await prisma.event.count()).toBe(0);
  });
});

describe("GET /api/events", () => {
  it("gives each event the signed-in user's reminders only", async () => {
    const series = await create();
    const dentist = await create(
      {
        ...yoga,
        title: "Dentist",
        owner: "dor",
        startTime: "09:00",
        endTime: "09:30",
        repeat: undefined,
      },
      dorId,
    );
    await setMyReminders(dorId, series.id, [60]);
    await setMyReminders(maayanId, series.id, [15]);
    await setMyReminders(maayanId, dentist.id, [1440]);
    signInAs("dor");
    const response = await GET(
      new Request(
        "http://localhost:3000/api/events?start=2026-11-01T00:00:00Z&end=2026-11-15T00:00:00Z",
      ),
    );
    const { events } = (await response.json()) as {
      events: { title: string; start: string; reminders: number[] }[];
    };
    expect(events.map((event) => [event.title, event.start.slice(0, 10), event.reminders])).toEqual(
      [
        ["Dentist", "2026-11-05", []],
        ["Yoga", "2026-11-05", [60]],
        ["Yoga", "2026-11-12", [60]],
      ],
    );
  });
});
