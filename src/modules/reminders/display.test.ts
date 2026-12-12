import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import messages from "../../../messages/he.json";
import { describeMinutesBefore, minutesOf, presetsFor } from "./display";

const translator = createTranslator({ locale: "he", messages });
const t = (key: string, values?: Record<string, string | number>) =>
  translator(key as never, values as never);

describe("describeMinutesBefore", () => {
  it("in the largest unit it fits whole, in Hebrew", () => {
    const say = (minutes: number) => describeMinutesBefore(minutes, false, t);
    expect(say(0)).toBe("בזמן האירוע");
    expect(say(1)).toBe("דקה לפני");
    expect(say(15)).toBe("15 דקות לפני");
    expect(say(60)).toBe("שעה לפני");
    expect(say(120)).toBe("שעתיים לפני");
    expect(say(180)).toBe("3 שעות לפני");
    expect(say(90)).toBe("90 דקות לפני");
    expect(say(1440)).toBe("יום לפני");
    expect(say(2880)).toBe("יומיים לפני");
    expect(say(1620)).toBe("27 שעות לפני");
    expect(say(10080)).toBe("שבוע לפני");
    expect(say(20160)).toBe("שבועיים לפני");
    expect(say(40320)).toBe("4 שבועות לפני");
  });

  it("an all-day event: whole days at 09:00", () => {
    const say = (minutes: number) => describeMinutesBefore(minutes, true, t);
    expect(say(0)).toBe("ביום האירוע, 09:00");
    expect(say(1440)).toBe("יום לפני, 09:00");
    expect(say(10080)).toBe("שבוע לפני, 09:00");
    expect(say(180)).toBe("3 שעות לפני");
  });
});

describe("presetsFor", () => {
  it("offers minutes and hours only for an event with times", () => {
    expect(presetsFor(false)).toEqual([0, 15, 60, 180, 1440, 2880, 10080]);
    expect(presetsFor(true)).toEqual([0, 1440, 2880, 10080]);
  });
});

describe("minutesOf", () => {
  it("a whole number of a unit, from 1 minute to 4 weeks", () => {
    expect(minutesOf("3", "days")).toBe(4320);
    expect(minutesOf(" 45 ", "minutes")).toBe(45);
    expect(minutesOf("4", "weeks")).toBe(40320);
    expect(minutesOf("29", "days")).toBeNull();
    expect(minutesOf("0", "hours")).toBeNull();
    expect(minutesOf("1.5", "hours")).toBeNull();
    expect(minutesOf("", "hours")).toBeNull();
    expect(minutesOf("-2", "hours")).toBeNull();
  });
});
