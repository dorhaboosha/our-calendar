/** A day as FullCalendar gives it to a title formatter: the month counts from 0. */
export type TitleDay = { year: number; month: number; day: number };

const dayMonth = (date: TitleDay) => `${date.day}/${date.month + 1}`;
const fullDate = (date: TitleDay) => `${dayMonth(date)}/${date.year}`;

/** The phone's calendar title in numbers: "5/12/2026", "12/2026". */
export const numericDayTitle = ({ start }: { start: TitleDay }) => fullDate(start);
export const numericMonthTitle = ({ start }: { start: TitleDay }) =>
  `${start.month + 1}/${start.year}`;

/**
 * A week: "29/11-5/12/2026", the year once unless the week crosses into the next one.
 * A hyphen, not a dash: between numbers it keeps them one left-to-right run, so the
 * first day stays on the left even in a right-to-left page.
 */
export function numericWeekTitle({ start, end }: { start: TitleDay; end?: TitleDay | null }) {
  if (!end) return fullDate(start);
  const first = start.year === end.year ? dayMonth(start) : fullDate(start);
  return `${first}-${fullDate(end)}`;
}
