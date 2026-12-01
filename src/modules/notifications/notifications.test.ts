import { describe, expect, it } from "vitest";
import { type EventSnapshot, changedFields, detailsOf, merge } from "./notifications";

const event: EventSnapshot = {
  title: "Yoga",
  owner: "maayan",
  category: "personal",
  isAllDay: false,
  start: "2026-12-03T16:00:00.000Z",
  end: "2026-12-03T17:00:00.000Z",
  timezone: "Asia/Jerusalem",
  rrule: "FREQ=WEEKLY;BYDAY=TH",
  description: null,
  location: "Studio",
};

describe("changedFields", () => {
  it("finds nothing when nothing changed", () => {
    expect(changedFields(event, { ...event })).toEqual([]);
  });

  it("lists every changed field, in a fixed order", () => {
    expect(
      changedFields(event, {
        ...event,
        description: "Bring a mat",
        owner: "shared",
        title: "Yoga class",
      }),
    ).toEqual(["title", "owner", "description"]);
  });

  it("any change to the times is one change", () => {
    expect(changedFields(event, { ...event, end: "2026-12-03T17:30:00.000Z" })).toEqual(["time"]);
    expect(
      changedFields(event, { ...event, isAllDay: true, start: "2026-12-03", end: "2026-12-04" }),
    ).toEqual(["time"]);
  });

  it("a series that stops repeating, or a cleared location", () => {
    expect(changedFields(event, { ...event, rrule: null, location: null })).toEqual([
      "repeat",
      "location",
    ]);
  });
});

describe("detailsOf", () => {
  it("keeps what the notification shows, without the description and location", () => {
    expect(detailsOf(event, ["time"])).toEqual({
      title: "Yoga",
      owner: "maayan",
      category: "personal",
      isAllDay: false,
      start: "2026-12-03T16:00:00.000Z",
      end: "2026-12-03T17:00:00.000Z",
      timezone: "Asia/Jerusalem",
      rrule: "FREQ=WEEKLY;BYDAY=TH",
      changed: ["time"],
    });
    expect(detailsOf(event).changed).toEqual([]);
  });
});

describe("merge", () => {
  it("a new event changed again is still new", () => {
    expect(merge({ kind: "CREATED", changed: [] }, { kind: "UPDATED", changed: ["time"] })).toEqual(
      { kind: "CREATED", changed: [] },
    );
  });

  it("changes add up", () => {
    expect(
      merge(
        { kind: "UPDATED", changed: ["time", "location"] },
        { kind: "UPDATED", changed: ["title", "time"] },
      ),
    ).toEqual({ kind: "UPDATED", changed: ["title", "time", "location"] });
  });

  it("a deletion wins, also over a new event", () => {
    expect(merge({ kind: "CREATED", changed: [] }, { kind: "DELETED", changed: [] })).toEqual({
      kind: "DELETED",
      changed: [],
    });
    expect(
      merge({ kind: "UPDATED", changed: ["title"] }, { kind: "DELETED", changed: [] }),
    ).toEqual({ kind: "DELETED", changed: [] });
  });
});
