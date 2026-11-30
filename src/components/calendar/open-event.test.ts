import { describe, expect, it } from "vitest";
import type { CalendarEvent } from "@/modules/events/events";
import { isOpenEvent, openEventHref, readOpenEvent, withoutOpenEvent } from "./open-event";

const TZ = "Asia/Jerusalem";

describe("the link to an event", () => {
  it("goes to its date, and reads back the same", () => {
    const target = {
      eventId: "e1",
      date: "2026-12-10",
      occurrence: "2026-12-10T16:00:00.000Z",
    };
    const href = openEventHref(target);
    expect(href).toBe("/?date=2026-12-10&event=e1&occurrence=2026-12-10T16%3A00%3A00.000Z");
    expect(readOpenEvent(href.slice(1))).toEqual(target);
    expect(openEventHref({ ...target, occurrence: null })).toBe("/?date=2026-12-10&event=e1");
  });

  it("nothing to open without an event or a valid date", () => {
    expect(readOpenEvent("?date=2026-12-10")).toBeNull();
    expect(readOpenEvent("?event=e1")).toBeNull();
    expect(readOpenEvent("?event=e1&date=2026-13-40")).toBeNull();
  });

  it("once opened, the rest of the query stays", () => {
    expect(withoutOpenEvent("?view=week&date=2026-12-10&event=e1&occurrence=x")).toBe(
      "?view=week&date=2026-12-10",
    );
    expect(withoutOpenEvent("?event=e1")).toBe("");
  });
});

describe("isOpenEvent", () => {
  const event = (overrides: Partial<CalendarEvent>) =>
    ({
      id: "e1",
      isAllDay: false,
      start: "2026-12-10T16:00:00.000Z",
      end: "2026-12-10T17:00:00.000Z",
      recurrence: null,
      ...overrides,
    }) as CalendarEvent;
  const occurrence = (originalStart: string, start = originalStart) =>
    event({ start, recurrence: { originalStart } as CalendarEvent["recurrence"] });

  it("an occurrence by its original start, even moved to another day", () => {
    const target = { eventId: "e1", date: "2026-12-11", occurrence: "2026-12-10T16:00:00.000Z" };
    expect(
      isOpenEvent(occurrence("2026-12-10T16:00:00.000Z", "2026-12-11T16:00:00.000Z"), target, TZ),
    ).toBe(true);
    expect(isOpenEvent(occurrence("2026-12-17T16:00:00.000Z"), target, TZ)).toBe(false);
  });

  it("otherwise the event on that date, in Israel time", () => {
    const target = { eventId: "e1", date: "2026-12-11", occurrence: null };
    // 22:30 UTC on the 10th is already the 11th in Israel.
    expect(isOpenEvent(event({ start: "2026-12-10T22:30:00.000Z" }), target, TZ)).toBe(true);
    expect(isOpenEvent(event({}), target, TZ)).toBe(false);
    expect(isOpenEvent(event({ id: "e2", start: "2026-12-10T22:30:00.000Z" }), target, TZ)).toBe(
      false,
    );
    expect(
      isOpenEvent(event({ isAllDay: true, start: "2026-12-11", end: "2026-12-12" }), target, TZ),
    ).toBe(true);
  });
});
