import { describe, expect, it } from "vitest";
import {
  type ReminderOccurrence,
  type UserReminder,
  MAX_MINUTES_BEFORE,
  dueReminders,
  isMinutesBefore,
  nextSendTime,
  referenceTime,
  reminderKey,
  sendTime,
} from "./times";

const TZ = "Asia/Jerusalem";
const HOUR = 60;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

// Israel clock changes used below:
// - 2026-10-25 02:00 summer time ends: clocks go back to 01:00.
// - 2027-03-26 02:00 summer time starts: clocks jump to 03:00.

const timed = (start: string, eventId = "e1"): ReminderOccurrence => ({
  eventId,
  isAllDay: false,
  start: new Date(start).toISOString(),
  timezone: TZ,
});
const allDay = (date: string, eventId = "e1"): ReminderOccurrence => ({
  eventId,
  isAllDay: true,
  start: date,
  timezone: TZ,
});
const reminder = (minutesBefore: number, userId = "dor", eventId = "e1"): UserReminder => ({
  id: `${userId}-${eventId}-${minutesBefore}`,
  userId,
  eventId,
  minutesBefore,
});
const iso = (date: Date) => date.toISOString();

describe("isMinutesBefore", () => {
  it("takes whole minutes from when it starts to 4 weeks before", () => {
    expect(isMinutesBefore(0)).toBe(true);
    expect(isMinutesBefore(15)).toBe(true);
    expect(isMinutesBefore(MAX_MINUTES_BEFORE)).toBe(true);
    expect(isMinutesBefore(MAX_MINUTES_BEFORE + 1)).toBe(false);
    expect(isMinutesBefore(-1)).toBe(false);
    expect(isMinutesBefore(1.5)).toBe(false);
    expect(isMinutesBefore("60")).toBe(false);
  });
});

describe("referenceTime", () => {
  it("is a timed event's start", () => {
    expect(iso(referenceTime(timed("2026-12-15T10:00:00+02:00")))).toBe("2026-12-15T08:00:00.000Z");
  });

  it("is 09:00 on an all-day event's first day, in winter and in summer", () => {
    expect(iso(referenceTime(allDay("2026-12-15")))).toBe("2026-12-15T07:00:00.000Z");
    expect(iso(referenceTime(allDay("2027-06-15")))).toBe("2027-06-15T06:00:00.000Z");
  });
});

describe("sendTime", () => {
  const event = timed("2026-12-15T10:00:00+02:00");

  it("counts minutes and hours back from the start", () => {
    expect(iso(sendTime(event, 0))).toBe("2026-12-15T08:00:00.000Z");
    expect(iso(sendTime(event, 15))).toBe("2026-12-15T07:45:00.000Z");
    expect(iso(sendTime(event, HOUR))).toBe("2026-12-15T07:00:00.000Z");
    expect(iso(sendTime(event, 3 * HOUR))).toBe("2026-12-15T05:00:00.000Z");
  });

  it("counts days at the same clock time, then the rest of the minutes", () => {
    expect(iso(sendTime(event, DAY))).toBe("2026-12-14T08:00:00.000Z");
    expect(iso(sendTime(event, DAY + 3 * HOUR))).toBe("2026-12-14T05:00:00.000Z");
    expect(iso(sendTime(event, WEEK))).toBe("2026-12-08T08:00:00.000Z");
    expect(iso(sendTime(event, MAX_MINUTES_BEFORE))).toBe("2026-11-17T08:00:00.000Z");
  });

  it("an all-day event: from 09:00 on its first day", () => {
    const day = allDay("2026-12-15");
    expect(iso(sendTime(day, 0))).toBe("2026-12-15T07:00:00.000Z");
    expect(iso(sendTime(day, DAY))).toBe("2026-12-14T07:00:00.000Z");
    expect(iso(sendTime(day, 3 * HOUR))).toBe("2026-12-15T04:00:00.000Z");
  });

  it("a day or a week before keeps the clock time when summer time starts between", () => {
    // 10:00 on Saturday 2027-03-27 is summer time (UTC+3).
    const after = timed("2027-03-27T10:00:00+03:00");
    expect(iso(sendTime(after, DAY))).toBe("2027-03-26T07:00:00.000Z"); // 10:00, summer
    expect(iso(sendTime(after, WEEK))).toBe("2027-03-20T08:00:00.000Z"); // 10:00, winter
    expect(iso(sendTime(allDay("2027-03-27"), WEEK))).toBe("2027-03-20T07:00:00.000Z"); // 09:00
  });

  it("and when summer time ends between", () => {
    const after = allDay("2026-10-26");
    expect(iso(sendTime(after, DAY))).toBe("2026-10-25T07:00:00.000Z"); // 09:00, winter
    expect(iso(sendTime(after, 2 * DAY))).toBe("2026-10-24T06:00:00.000Z"); // 09:00, summer
  });

  it("hours count as real time across a clock change", () => {
    // 03:00 on 2027-03-26 is an hour after 01:00 that night: 02:00-03:00 doesn't exist.
    const early = timed("2027-03-26T03:00:00+03:00");
    expect(iso(sendTime(early, HOUR))).toBe("2027-03-25T23:00:00.000Z"); // 01:00, winter
  });
});

describe("reminderKey", () => {
  it("names the reminder and where the occurrence is now, so a move sends it again", () => {
    const before = timed("2026-12-15T10:00:00+02:00");
    const moved = timed("2026-12-16T10:00:00+02:00");
    expect(reminderKey("r1", before)).toBe("r1@2026-12-15T08:00:00.000Z");
    expect(reminderKey("r1", moved)).not.toBe(reminderKey("r1", before));
    expect(reminderKey("r1", allDay("2026-12-15"))).toBe("r1@2026-12-15");
  });
});

describe("dueReminders", () => {
  const event = timed("2026-12-15T10:00:00+02:00"); // 08:00Z
  const at = (time: string) => new Date(`2026-12-15T${time}Z`);

  it("sends a reminder once its time comes, not before", () => {
    const hour = reminder(HOUR);
    expect(dueReminders([hour], [event], at("06:59:59"))).toEqual([]);
    expect(dueReminders([hour], [event], at("07:00:00"))).toEqual([
      { reminder: hour, occurrence: event, sendAt: at("07:00:00") },
    ]);
  });

  it("of several whose time has come, only the latest", () => {
    const due = dueReminders(
      [reminder(DAY), reminder(HOUR), reminder(15)],
      [event],
      at("07:50:00"),
    );
    expect(due.map((each) => each.reminder.minutesBefore)).toEqual([15]);
  });

  it("a late one only until 10 minutes after the start", () => {
    const start = reminder(0);
    expect(dueReminders([start], [event], at("08:09:59"))).toHaveLength(1);
    expect(dueReminders([start], [event], at("08:10:00"))).toEqual([]);
    // Set after its time had passed, while the event hasn't started: sent now.
    expect(dueReminders([reminder(DAY)], [event], at("07:30:00"))).toHaveLength(1);
  });

  it("an all-day event is late from 09:00 on its first day", () => {
    const day = allDay("2026-12-15");
    expect(dueReminders([reminder(DAY)], [day], at("07:09:59"))).toHaveLength(1);
    expect(dueReminders([reminder(DAY)], [day], at("07:10:00"))).toEqual([]);
  });

  it("each user and each occurrence on its own", () => {
    const next = timed("2026-12-22T09:00:00+02:00"); // a week later, an hour earlier
    const other = timed("2026-12-15T10:00:00+02:00", "e2");
    const due = dueReminders(
      [
        reminder(HOUR, "dor"),
        reminder(HOUR, "maayan"),
        reminder(WEEK, "dor"),
        reminder(HOUR, "dor", "e2"),
      ],
      [event, next, other],
      at("07:30:00"),
    );
    expect(due.map((each) => `${each.reminder.id} ${each.occurrence.start}`).sort()).toEqual([
      "dor-e1-10080 2026-12-22T07:00:00.000Z",
      "dor-e1-60 2026-12-15T08:00:00.000Z",
      "dor-e2-60 2026-12-15T08:00:00.000Z",
      "maayan-e1-60 2026-12-15T08:00:00.000Z",
    ]);
  });

  it("an event with no occurrence here sends nothing", () => {
    expect(dueReminders([reminder(HOUR, "dor", "gone")], [event], at("07:30:00"))).toEqual([]);
  });
});

describe("nextSendTime", () => {
  const event = timed("2026-12-15T10:00:00+02:00");

  it("is the earliest reminder time after now", () => {
    const reminders = [reminder(DAY), reminder(HOUR), reminder(15)];
    expect(iso(nextSendTime(reminders, [event], new Date("2026-12-14T00:00:00Z"))!)).toBe(
      "2026-12-14T08:00:00.000Z",
    );
    expect(iso(nextSendTime(reminders, [event], new Date("2026-12-15T07:00:00Z"))!)).toBe(
      "2026-12-15T07:45:00.000Z",
    );
  });

  it("is null when every reminder time has passed, or there are none", () => {
    expect(nextSendTime([reminder(HOUR)], [event], new Date("2026-12-15T07:00:00Z"))).toBeNull();
    expect(nextSendTime([], [event], new Date("2026-12-14T00:00:00Z"))).toBeNull();
  });
});
