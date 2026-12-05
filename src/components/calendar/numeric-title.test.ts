import { describe, expect, it } from "vitest";
import { numericDayTitle, numericMonthTitle, numericWeekTitle } from "./numeric-title";

// FullCalendar's months count from 0: 11 is December.
const day = (year: number, month: number, date: number) => ({ year, month: month - 1, day: date });

describe("the phone's calendar title in numbers", () => {
  it("a day", () => {
    expect(numericDayTitle({ start: day(2026, 12, 5) })).toBe("5/12/2026");
  });

  it("a month", () => {
    expect(numericMonthTitle({ start: day(2026, 12, 1) })).toBe("12/2026");
  });

  it("a week, with the year once", () => {
    expect(numericWeekTitle({ start: day(2026, 11, 29), end: day(2026, 12, 5) })).toBe(
      "29/11-5/12/2026",
    );
  });

  it("a week that crosses into the next year has both years", () => {
    expect(numericWeekTitle({ start: day(2026, 12, 27), end: day(2027, 1, 2) })).toBe(
      "27/12/2026-2/1/2027",
    );
  });
});
