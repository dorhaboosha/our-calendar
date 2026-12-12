// How a notification reads (spec 4.6): who did what, then the event. The same words in
// the bell and on the phone. Neutral wording: a name and a noun, no verb that would need
// the user's gender ("מעיין · אירוע חדש"). A reminder (spec 4.7) reads "תזכורת", then
// the occurrence it is for.

import { getUserConfig } from "@/config/app.config";
import { describeRepeat, summarizeRepeat } from "@/modules/events/display";
import { type LocalDate, exclusiveEndToLastDay, isLocalDate, toLocal } from "@/modules/events/time";
import type { NotificationItem } from "./notifications";

/** Looks up a message by key, as next-intl's t() does. */
type Translate = (key: string, values?: Record<string, string | number>) => string;

export type NotificationText = {
  /** "מעיין · אירוע חדש" */
  headline: string;
  /** The event's title. */
  title: string;
  /** "יום חמישי, 3.12, 18:00–19:00 · חוזר כל שבוע ביום חמישי" */
  summary: string;
};

// Times read left to right inside the Hebrew text: right to left, "18:00–19:00" would
// show as "19:00–18:00". The isolate marks (LRI, PDI) keep them in order.
const ltr = (text: string) => `⁦${text}⁩`;

function shortDate(date: LocalDate, locale: string, withWeekday: boolean): string {
  // A date-only value: formatted at UTC midnight, in UTC, so it never shifts a day.
  return new Intl.DateTimeFormat(locale, {
    ...(withWeekday && { weekday: "long" }),
    day: "numeric",
    month: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

/** "יום חמישי, 3.12, 18:00–19:00", "יום חמישי, 3.12" all day, or a range of dates. */
export function shortWhen(
  event: { isAllDay: boolean; start: string; end: string },
  timeZone: string,
  locale: string,
): string {
  if (event.isAllDay) {
    const lastDay = exclusiveEndToLastDay(event.end);
    return lastDay === event.start
      ? shortDate(event.start, locale, true)
      : ltr(`${shortDate(event.start, locale, false)}–${shortDate(lastDay, locale, false)}`);
  }
  const start = toLocal(new Date(event.start), timeZone);
  const end = toLocal(new Date(event.end), timeZone);
  if (start.date === end.date) {
    return `${shortDate(start.date, locale, true)}, ${ltr(`${start.time}–${end.time}`)}`;
  }
  return `${shortDate(start.date, locale, true)}, ${ltr(start.time)} – ${shortDate(end.date, locale, true)}, ${ltr(end.time)}`;
}

/** The local date of an occurrence's original start: a date, or an instant. */
function dateOf(start: string, timeZone: string): LocalDate {
  return isLocalDate(start) ? start : toLocal(new Date(start), timeZone).date;
}

export function describeNotification(
  item: Pick<NotificationItem, "kind" | "scope" | "originalStart" | "actor" | "details">,
  t: Translate,
  { timeZone, locale }: { timeZone: string; locale: string },
): NotificationText {
  const { details } = item;
  if (item.kind === "REMINDER" || item.actor === null) {
    return {
      headline: t("notifications.kind.REMINDER"),
      title: details.title,
      summary: shortWhen(details, timeZone, locale),
    };
  }
  const actor = getUserConfig(item.actor)?.displayName ?? item.actor;
  const what =
    item.scope && item.originalStart
      ? t(`notifications.kind.${item.kind}_${item.scope}`, {
          date: shortDate(dateOf(item.originalStart, timeZone), locale, false),
        })
      : t(`notifications.kind.${item.kind}`);

  const parts = [shortWhen(details, timeZone, locale)];
  // A series as a whole: how it repeats. One occurrence is just its date.
  if (details.rrule && item.scope !== "this") {
    const startDate = dateOf(details.start, timeZone);
    parts.push(
      describeRepeat(
        summarizeRepeat(details.rrule, startDate, details.isAllDay, timeZone, locale),
        t,
        locale,
      ),
    );
  }
  if (item.kind === "UPDATED" && details.changed.length > 0) {
    const fields = new Intl.ListFormat(locale, { type: "conjunction" }).format(
      details.changed.map((field) => t(`notifications.fields.${field}`)),
    );
    parts.push(t("notifications.changed", { fields }));
  }
  return { headline: `${actor} · ${what}`, title: details.title, summary: parts.join(" · ") };
}
