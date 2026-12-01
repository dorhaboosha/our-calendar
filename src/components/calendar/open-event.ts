// Opening an event from a notification (spec 4.6): the calendar goes to its date and
// shows its details. From another page, a link to the calendar carries the event
// (?date=...&event=...&occurrence=...); on the calendar itself, the bell asks it
// directly, since the calendar reads the URL only when it opens.

import type { CalendarEvent } from "@/modules/events/events";
import { isLocalDate, toLocal } from "@/modules/events/time";
import type { OpenEvent } from "@/modules/notifications/notifications";

const OPEN_EVENT = "ourcalendar:open-event";

/** The link to the calendar that opens the event. */
export function openEventHref(target: OpenEvent): string {
  const params = new URLSearchParams({ date: target.date, event: target.eventId });
  if (target.occurrence) params.set("occurrence", target.occurrence);
  return `/?${params}`;
}

/** The event a link asks to open, if any. */
export function readOpenEvent(search: string): OpenEvent | null {
  const params = new URLSearchParams(search);
  const date = params.get("date");
  const eventId = params.get("event");
  if (!eventId || !date || !isLocalDate(date)) return null;
  return { eventId, date, occurrence: params.get("occurrence") };
}

/** The query without the event to open, once it was opened. */
export function withoutOpenEvent(search: string): string {
  const params = new URLSearchParams(search);
  params.delete("event");
  params.delete("occurrence");
  const query = params.toString();
  return query ? `?${query}` : "";
}

/**
 * Whether a loaded event is the one to open: the occurrence by its original start, or
 * otherwise the event on that date.
 */
export function isOpenEvent(event: CalendarEvent, target: OpenEvent, timeZone: string): boolean {
  if (event.id !== target.eventId) return false;
  if (target.occurrence) return event.recurrence?.originalStart === target.occurrence;
  const date = event.isAllDay ? event.start : toLocal(new Date(event.start), timeZone).date;
  return date === target.date;
}

/** A request made before the calendar listened, kept this long for it. */
const WAITING_MS = 10_000;
let waiting: { target: OpenEvent; at: number } | null = null;

/**
 * From the bell, on the calendar's page. The calendar renders in the browser only and
 * may not be listening yet: then the request waits for it, briefly.
 */
export function requestOpenEvent(target: OpenEvent) {
  const request = new CustomEvent<OpenEvent>(OPEN_EVENT, { detail: target, cancelable: true });
  // The calendar cancels the request to say it took it.
  if (window.dispatchEvent(request)) waiting = { target, at: Date.now() };
}

/**
 * For the calendar: called with each request, and at once with one that waited for it.
 * Returns the unsubscribe.
 */
export function onOpenEventRequest(listener: (target: OpenEvent) => void): () => void {
  const handle = (event: Event) => {
    event.preventDefault();
    listener((event as CustomEvent<OpenEvent>).detail);
  };
  window.addEventListener(OPEN_EVENT, handle);
  const waited = waiting;
  waiting = null;
  if (waited && Date.now() - waited.at < WAITING_MS) listener(waited.target);
  return () => window.removeEventListener(OPEN_EVENT, handle);
}
