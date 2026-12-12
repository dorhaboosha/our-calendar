import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../messages/he.json";
import { describeNotification, shortWhen } from "./display";
import type { NotificationDetails } from "./notifications";

const OPTIONS = { timeZone: "Asia/Jerusalem", locale: "he-IL" };
const translator = createTranslator({ locale: "he", messages });
const t = (key: string, values?: Record<string, string | number>) =>
  translator(key as never, values as never);

/** The times without the marks that keep them left to right. */
const plain = (text: string) => text.replace(/[⁦⁩]/g, "");

const yoga: NotificationDetails = {
  title: "יוגה",
  owner: "maayan",
  category: "personal",
  isAllDay: false,
  start: "2026-12-03T16:00:00.000Z",
  end: "2026-12-03T17:00:00.000Z",
  timezone: "Asia/Jerusalem",
  rrule: "FREQ=WEEKLY;BYDAY=TH;WKST=SU",
  changed: [],
};

describe("shortWhen", () => {
  it("a timed event: weekday, day and month, and the times left to right", () => {
    const text = shortWhen(yoga, OPTIONS.timeZone, OPTIONS.locale);
    expect(plain(text)).toBe("יום חמישי, 3.12, 18:00–19:00");
    expect(text).toContain("⁦18:00–19:00⁩");
  });

  it("across midnight, each end with its day", () => {
    expect(
      plain(
        shortWhen(
          { isAllDay: false, start: "2026-12-11T20:00:00.000Z", end: "2026-12-11T23:00:00.000Z" },
          OPTIONS.timeZone,
          OPTIONS.locale,
        ),
      ),
    ).toBe("יום שישי, 11.12, 22:00 – יום שבת, 12.12, 01:00");
  });

  it("all day: one day, or a range of days", () => {
    expect(
      shortWhen({ isAllDay: true, start: "2026-12-20", end: "2026-12-21" }, "UTC", "he-IL"),
    ).toBe("יום ראשון, 20.12");
    expect(
      plain(shortWhen({ isAllDay: true, start: "2026-12-14", end: "2026-12-17" }, "UTC", "he-IL")),
    ).toBe("14.12–16.12");
  });
});

describe("describeNotification", () => {
  it("a reminder: 'תזכורת', then the occurrence's title and time, without how it repeats", () => {
    const text = describeNotification(
      {
        kind: "REMINDER",
        scope: "this",
        originalStart: yoga.start,
        actor: null,
        details: yoga,
      },
      t,
      OPTIONS,
    );
    expect({ ...text, summary: plain(text.summary) }).toEqual({
      headline: "תזכורת",
      title: "יוגה",
      summary: "יום חמישי, 3.12, 18:00–19:00",
    });
  });

  it("a new series: who and what, then when and how it repeats", () => {
    const text = describeNotification(
      { kind: "CREATED", scope: null, originalStart: null, actor: "maayan", details: yoga },
      t,
      OPTIONS,
    );
    expect(text.headline).toBe("מעיין · אירוע חדש");
    expect(text.title).toBe("יוגה");
    expect(plain(text.summary)).toBe("יום חמישי, 3.12, 18:00–19:00 · חוזר כל שבוע ביום חמישי");
  });

  it("a change lists what changed", () => {
    const text = describeNotification(
      {
        kind: "UPDATED",
        scope: null,
        originalStart: null,
        actor: "dor",
        details: { ...yoga, rrule: null, changed: ["title", "time"] },
      },
      t,
      OPTIONS,
    );
    expect(text.headline).toBe("דור · שינוי");
    expect(plain(text.summary)).toBe("יום חמישי, 3.12, 18:00–19:00 · מה השתנה: כותרת וזמן");
  });

  it("one occurrence, or this and the following: from which date, without the rule", () => {
    const occurrence = {
      scope: "this" as const,
      originalStart: "2026-12-10T16:00:00.000Z",
      actor: "maayan",
    };
    expect(
      describeNotification(
        { ...occurrence, kind: "UPDATED", details: { ...yoga, changed: ["time"] } },
        t,
        OPTIONS,
      ),
    ).toMatchObject({ headline: "מעיין · שינוי במופע של 10.12" });
    const deleted = describeNotification(
      { ...occurrence, kind: "DELETED", details: yoga },
      t,
      OPTIONS,
    );
    expect(deleted.headline).toBe("מעיין · המופע של 10.12 נמחק");
    expect(plain(deleted.summary)).toBe("יום חמישי, 3.12, 18:00–19:00");

    expect(
      describeNotification(
        {
          kind: "DELETED",
          scope: "following",
          originalStart: "2026-12-17T16:00:00.000Z",
          actor: "maayan",
          details: yoga,
        },
        t,
        OPTIONS,
      ).headline,
    ).toBe("מעיין · נמחק מ-17.12 והלאה");
  });

  it("an all-day series names its occurrence by date", () => {
    expect(
      describeNotification(
        {
          kind: "UPDATED",
          scope: "following",
          originalStart: "2026-12-20",
          actor: "dor",
          details: {
            ...yoga,
            isAllDay: true,
            start: "2026-12-20",
            end: "2026-12-21",
            rrule: "FREQ=YEARLY",
            changed: ["title"],
          },
        },
        t,
        OPTIONS,
      ).headline,
    ).toBe("דור · שינוי מ-20.12 והלאה");
  });
});
