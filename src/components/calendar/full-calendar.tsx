"use client";

import "@fullcalendar/react/skeleton.css";
import "@fullcalendar/react/themes/classic/theme.css";
import "@fullcalendar/react/themes/classic/palette.css";
import "./calendar.css";

import { Box, Button, Field, HStack, IconButton, Input, Text } from "@chakra-ui/react";
import FullCalendar, {
  type CalendarRef,
  type DateClickInfo,
  type DatesSetInfo,
  type DayCellInfo,
  type DayLaneInfo,
  type EventClickInfo,
  type EventDisplayInfo,
  type EventInput,
  type EventSourceFuncInfo,
} from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/react/daygrid";
import interactionPlugin from "@fullcalendar/react/interaction";
import classicThemePlugin from "@fullcalendar/react/themes/classic";
import timeGridPlugin from "@fullcalendar/react/timegrid";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { appConfig } from "@/config/app.config";
import { reportRequest } from "@/components/connection/connection-state";
import { DeleteEventDialog } from "@/components/events/delete-event-dialog";
import { EventDetailsDialog } from "@/components/events/event-details-dialog";
import { EventFormDialog } from "@/components/events/event-form-dialog";
import { EditScopeDialog } from "@/components/events/repeat-scope";
import { getEventAction } from "@/app/(app)/event-actions";
import type { CalendarEvent, OccurrenceTarget } from "@/modules/events/events";
import type { OpenEvent } from "@/modules/notifications/notifications";
import type { RepeatScope } from "@/modules/events/recurrence";
import {
  type EventFormValues,
  type NewEventClick,
  eventFormValues,
  newEventValues,
} from "@/modules/events/form";
import { isLocalDate, toLocal } from "@/modules/events/time";
import { SHARED_OWNER } from "@/modules/events/validation";
import { textColorFor } from "@/modules/users/colors";
import { CalendarFilterChips } from "./calendar-filters";
import { type CalendarFilters, isVisible, readFilters, writeFilters } from "./filters";
import { fullCalendarLocale } from "./locales";
import { numericDayTitle, numericMonthTitle, numericWeekTitle } from "./numeric-title";
import { isOpenEvent, onOpenEventRequest, readOpenEvent, withoutOpenEvent } from "./open-event";
import { useRefreshOnReturn } from "./refresh";
import {
  CALENDAR_VIEWS,
  PHONE_MAX_WIDTH,
  readCalendarPlace,
  viewNameOf,
  writeCalendarPlace,
} from "./url-state";

export type CalendarProps = {
  /** Event color per owner: each user key, plus "shared". */
  ownerColors: Record<string, string>;
  /** Hebrew category label per category key. */
  categoryLabels: Record<string, string>;
  goToDateLabel: string;
  newEventLabel: string;
  /** The signed-in user: the default owner of a new event. */
  currentUserKey: string;
};

const TIME_FORMAT = { hour: "2-digit", minute: "2-digit", hour12: false } as const;
// Timed events in the month view as colored blocks, like all-day events, not dots.
const EVENT_DISPLAY = "block";
const OWNER_KEYS = [...appConfig.users.map((user) => user.key), SHARED_OWNER];
const ignoreFailure = () => {};

const phoneScreen = () => window.matchMedia(`(max-width: ${PHONE_MAX_WIDTH}px)`);
function subscribeToPhoneScreen(onChange: () => void) {
  const query = phoneScreen();
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
const isPhoneScreen = () => phoneScreen().matches;

// On a phone, three rows: moving around, where the date itself opens the date picker;
// the views, and a new event; and the filters (styled in calendar.css).
const TOOLBAR = {
  start: "prev,next today",
  center: "title",
  end: "dayGridMonth,timeGridWeek,timeGridDay",
};
const PHONE_TOOLBAR = {
  start: "prev,next title,goToDate today",
  center: "dayGridMonth,timeGridWeek,timeGridDay newEvent",
  end: "filters",
};
const toolbarSectionClass = (info: { name: string }) => `toolbar-${info.name}`;
// On a phone the title is in numbers, short enough for one line: "5/12/2026".
const PHONE_VIEWS = {
  [CALENDAR_VIEWS.month]: { titleFormat: numericMonthTitle },
  [CALENDAR_VIEWS.week]: { titleFormat: numericWeekTitle },
  [CALENDAR_VIEWS.day]: { titleFormat: numericDayTitle },
};

/** A filtered-out event stays loaded, with display "none". */
function displayFor(event: CalendarEvent, filters: CalendarFilters) {
  return isVisible(event, filters) ? EVENT_DISPLAY : "none";
}

/** Takes the event to open out of the URL. */
function forgetLinkedEvent() {
  const search = withoutOpenEvent(window.location.search);
  if (search === window.location.search) return;
  window.history.replaceState(window.history.state, "", `${window.location.pathname}${search}`);
}

/** The window open over the calendar, if any. */
/** An event as loaded: with the signed-in user's own reminders (spec 4.7). */
type LoadedEvent = CalendarEvent & { reminders?: number[] };

type Panel =
  | { kind: "create"; values: EventFormValues }
  | { kind: "details"; event: LoadedEvent }
  /** An occurrence of a series: which occurrences to edit, before the form opens. */
  | { kind: "editScope"; event: CalendarEvent }
  /** For "all", event is the series itself rather than the occurrence clicked. */
  | {
      kind: "edit";
      event: CalendarEvent;
      target?: OccurrenceTarget;
      hasChangedOccurrences?: boolean;
    }
  | { kind: "delete"; event: CalendarEvent };

export function Calendar({
  ownerColors,
  categoryLabels,
  goToDateLabel,
  newEventLabel,
  currentUserKey,
}: CalendarProps) {
  const t = useTranslations();
  const calendarRef = useRef<CalendarRef>(null);
  // Where to open: the URL's view and date, or the defaults. This component renders in
  // the browser only, so reading window here is safe.
  const [initial] = useState(() => readCalendarPlace(window.location.search, isPhoneScreen()));
  const isPhone = useSyncExternalStore(subscribeToPhoneScreen, isPhoneScreen, () => false);
  const [isTimeGrid, setIsTimeGrid] = useState(initial.view !== "month");
  const [currentDate, setCurrentDate] = useState(
    initial.date ?? toLocal(new Date(), appConfig.timeZone).date,
  );
  // The date chosen in the date picker, outlined in the month and week views so it is
  // clear where the calendar jumped to. Cleared by any other navigation.
  const [pickedDate, setPickedDate] = useState<string | null>(null);

  // After every navigation: remember the view and date in the URL (replacing the current
  // history entry, so Back still leaves the calendar) and update the date picker.
  const onDatesSet = useCallback((info: DatesSetInfo) => {
    const view = viewNameOf(info.view.type);
    setIsTimeGrid(info.view.type.startsWith("timeGrid"));
    if (!view) return;
    // getDate() is a real instant; its local date is the calendar's current day.
    const date = toLocal(info.view.calendar.getDate(), appConfig.timeZone).date;
    setCurrentDate(date);
    // Switching views keeps the picked date; the arrows and "today" move away from it.
    setPickedDate((picked) => (picked === date ? picked : null));
    const today = toLocal(new Date(), appConfig.timeZone).date;
    const search = writeCalendarPlace(window.location.search, {
      view,
      date: date === today ? null : date,
    });
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${search}`);
  }, []);

  // Which owners and categories are shown; kept in the URL like the view and date.
  const [filters, setFilters] = useState(() =>
    readFilters(window.location.search, OWNER_KEYS, Object.keys(categoryLabels)),
  );
  // The latest filters, for events loaded later (another month, or after a save).
  const filtersRef = useRef(filters);
  useEffect(() => {
    filtersRef.current = filters;
    // Hide or show the loaded events at once, without loading them again.
    for (const event of calendarRef.current?.getApi().getEvents() ?? []) {
      event.setProp("display", displayFor(event.extendedProps.event as CalendarEvent, filters));
    }
    const search = writeFilters(window.location.search, filters);
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${search}`);
  }, [filters]);

  const [panel, setPanel] = useState<Panel | null>(null);
  const closePanel = () => setPanel(null);

  // An event to open from a notification (spec 4.6): from the link the calendar was
  // opened with, or asked by the bell while it is on screen. It opens once the events of
  // its date are loaded; if they don't include it (deleted or moved since), only the
  // date shows.
  const [linkedEvent] = useState(() => readOpenEvent(window.location.search));
  const pendingOpen = useRef(linkedEvent);
  // Whether the events on screen are still loading: then their load opens the event.
  const loading = useRef(false);
  const openPending = useCallback((events: CalendarEvent[]) => {
    const target = pendingOpen.current;
    if (!target) return;
    const match = events.find((event) => isOpenEvent(event, target, appConfig.timeZone));
    pendingOpen.current = null;
    // A window the user opened meanwhile (a new event, say) stays.
    if (match) setPanel((current) => current ?? { kind: "details", event: match });
    else forgetLinkedEvent();
  }, []);
  const refetchEvents = useCallback(() => calendarRef.current?.getApi().refetchEvents(), []);
  useEffect(() => {
    const open = (target: OpenEvent) => {
      const api = calendarRef.current?.getApi();
      if (!api) return;
      pendingOpen.current = target;
      // The load of its dates opens it. If they are on screen already they load again:
      // the event may have been added or changed since.
      const from = toLocal(api.view.activeStart, appConfig.timeZone).date;
      const to = toLocal(api.view.activeEnd, appConfig.timeZone).date;
      const shown = from <= target.date && target.date < to;
      api.gotoDate(target.date);
      if (shown && !loading.current) api.refetchEvents();
    };
    // Next.js keeps a page left for another one, and this runs again on coming back to
    // it: the link may then have an event the calendar didn't open with.
    const linked = readOpenEvent(window.location.search);
    if (linked && !pendingOpen.current) open(linked);
    return onOpenEventRequest(open);
  }, []);
  // The link keeps the event until its window closes: coming from another page, Next.js
  // may mount the calendar twice, and the second one has to open it again.
  // After the effect above, which reads the link.
  useEffect(() => {
    if (panel === null && !pendingOpen.current) forgetLinkedEvent();
  }, [panel]);
  // Loads again on return and when back online, and retries a failed load (spec 4.5).
  // Open windows and typed text stay: only the events on screen are replaced.
  const refresher = useRefreshOnReturn(refetchEvents);

  // After a save: if the filters would hide the event just saved, show its owner and
  // category again, so it doesn't look as if the save failed.
  function onEventSaved(event: CalendarEvent) {
    if (!isVisible(event, filters)) {
      setFilters({
        hiddenOwners: filters.hiddenOwners.filter((key) => key !== event.owner),
        hiddenCategories: filters.hiddenCategories.filter((key) => key !== event.category),
      });
    }
    refetchEvents();
  }

  function openNewEvent(click?: NewEventClick) {
    // The user moved on: an event still waiting to open from a notification doesn't.
    pendingOpen.current = null;
    const now = new Date();
    setPanel({
      kind: "create",
      values: newEventValues({
        owner: currentUserKey,
        category: appConfig.defaultCategory,
        now,
        timeZone: appConfig.timeZone,
        today: toLocal(now, appConfig.timeZone).date,
        click,
      }),
    });
  }

  // A click (or Enter) on an event opens its details. The event is as last loaded; if
  // it changed since, saving or deleting is refused and the calendar reloads it.
  function onEventClick(info: EventClickInfo) {
    pendingOpen.current = null;
    setPanel({ kind: "details", event: info.event.extendedProps.event as CalendarEvent });
  }

  // The latest choice in the "which occurrences" window. Going back from it while the
  // series is still loading makes the late answer stale, so it no longer opens the form.
  const scopeRequest = useRef(0);

  // Editing all occurrences starts from the series itself, as now stored: the occurrence
  // clicked may have its own changes and its own date.
  async function chooseEditScope(event: CalendarEvent, scope: RepeatScope) {
    const request = ++scopeRequest.current;
    const { originalStart, originalEnd, changedOccurrences } = event.recurrence!;
    const target = { scope, originalStart };
    if (scope === "this") {
      setPanel({ kind: "edit", event, target });
      return null;
    }
    if (scope === "following") {
      // The new series starts where the rule puts this occurrence, even if it alone was
      // moved: its days stay the series' days, and a change of title alone keeps the
      // move. Original starts compare as text: all ISO instants, or all dates.
      const later = changedOccurrences.some((start) => start >= originalStart);
      const atOriginalTimes = {
        ...event,
        isAllDay: isLocalDate(originalStart),
        start: originalStart,
        end: originalEnd,
      };
      setPanel({ kind: "edit", event: atOriginalTimes, target, hasChangedOccurrences: later });
      return null;
    }
    const result = await getEventAction(event.id);
    if (request !== scopeRequest.current) return null;
    if (!result.ok) {
      refetchEvents();
      return result.message;
    }
    const series = result.event;
    setPanel({
      kind: "edit",
      event: series,
      target,
      hasChangedOccurrences: (series.recurrence?.changedOccurrences.length ?? 0) > 0,
    });
    return null;
  }

  const colorOf = (event: CalendarEvent) => ownerColors[event.owner] ?? appConfig.sharedColor;

  // A click on an empty spot: a day in the month view, a time slot or the "all day" row
  // in the week and day views.
  function onDateClick(info: DateClickInfo) {
    const local = toLocal(info.date, appConfig.timeZone);
    if (info.view.type === CALENDAR_VIEWS.month) openNewEvent({ kind: "day", date: local.date });
    else if (info.allDay) openNewEvent({ kind: "allDay", date: local.date });
    else openNewEvent({ kind: "time", date: local.date, time: local.time });
  }

  function goToDate(value: string) {
    setCurrentDate(value);
    // An incomplete date while typing is ignored until it is a real date.
    if (!isLocalDate(value)) return;
    setPickedDate(value);
    calendarRef.current?.getApi().gotoDate(value);
  }

  // Day cells (month view) and day columns (week view) get a class for the picked date.
  const pickedDateClass = useCallback(
    (info: DayCellInfo | DayLaneInfo) =>
      pickedDate &&
      info.view.type !== CALENDAR_VIEWS.day &&
      toLocal(info.date, appConfig.timeZone).date === pickedDate
        ? "picked-date"
        : "",
    [pickedDate],
  );

  // The latest load: an earlier one that ends after it doesn't report how it went.
  const latestLoad = useRef(0);

  // Loads the events of the dates on screen; FullCalendar calls it on every navigation.
  const fetchEvents = useCallback(
    async (info: EventSourceFuncInfo): Promise<EventInput[]> => {
      const load = ++latestLoad.current;
      const isLatest = () => load === latestLoad.current;
      refresher.loadStarted();
      loading.current = true;
      const query = new URLSearchParams({
        start: info.start.toISOString(),
        end: info.end.toISOString(),
      });
      let events: LoadedEvent[];
      try {
        const response = await fetch(`/api/events?${query}`, { cache: "no-store" });
        if (response.status === 401) {
          // The session ended (expired, or signed out in another tab).
          window.location.replace("/login");
          return [];
        }
        if (!response.ok) throw new Error(`GET /api/events: ${response.status}`);
        ({ events } = (await response.json()) as { events: LoadedEvent[] });
      } catch (error) {
        // A failed load (no connection, or the server down or waking up): the notice
        // under the header says so until a retry works.
        if (isLatest()) {
          refresher.loadFailed();
          loading.current = false;
          reportRequest(false);
        }
        throw error;
      }
      if (isLatest()) {
        refresher.loadSucceeded();
        loading.current = false;
        reportRequest(true);
        openPending(events);
      }
      return events.map((event) => {
        const color = ownerColors[event.owner] ?? appConfig.sharedColor;
        return {
          id: event.key,
          title: event.title,
          start: event.start,
          end: event.end,
          allDay: event.isAllDay,
          display: displayFor(event, filtersRef.current),
          color,
          contrastColor: textColorFor(color),
          extendedProps: { event },
        };
      });
    },
    [ownerColors, refresher, openPending],
  );

  // Time, title, and the category as text, so meaning never depends on color alone.
  const renderEvent = useCallback(
    (arg: EventDisplayInfo) => {
      const category = categoryLabels[(arg.event.extendedProps.event as CalendarEvent).category];
      return (
        <Box px="1" overflow="hidden" whiteSpace="nowrap" textOverflow="ellipsis" fontSize="xs">
          {arg.timeText && (
            // bdi keeps "10:00" left to right inside the Hebrew text; the space separates it.
            <Text as="bdi" fontWeight="bold">
              {arg.timeText}
            </Text>
          )}
          {arg.timeText && " "}
          <Text as="span" fontWeight="medium">
            {arg.event.title}
          </Text>
          {category && <Text as="span">{` · ${category}`}</Text>}
        </Box>
      );
    },
    [categoryLabels],
  );

  const dateInput = (
    <Input
      type="date"
      size="sm"
      value={currentDate}
      onChange={(event) => {
        const value = event.target.value;
        // An iPhone keeps its date picker open after a pick, until the field loses
        // focus. Let go of it once a day is tapped: the day of the month changes.
        // Not while moving between months or years, which keeps the day number.
        // Touch screens only: on a computer a date may be typed digit by digit,
        // and each digit of the year already makes a valid date.
        const dayPicked = isLocalDate(value) && value.slice(8) !== currentDate.slice(8);
        goToDate(value);
        if (dayPicked && matchMedia("(pointer: coarse)").matches) event.target.blur();
      }}
    />
  );

  const filterChips = (
    <CalendarFilterChips
      owners={[
        ...appConfig.users.map((user) => ({ key: user.key, label: user.displayName })),
        { key: SHARED_OWNER, label: t("common.shared") },
      ]}
      ownerColors={ownerColors}
      categories={Object.entries(categoryLabels).map(([key, label]) => ({ key, label }))}
      filters={filters}
      onChange={setFilters}
    />
  );

  return (
    <Box h={isPhone ? "full" : undefined}>
      {!isPhone && (
        <HStack mb="3" gap="3" align="end" wrap="wrap">
          <Button onClick={() => openNewEvent()}>{newEventLabel}</Button>
          <Field.Root maxW="xs">
            <Field.Label>{goToDateLabel}</Field.Label>
            {dateInput}
          </Field.Root>
        </HStack>
      )}
      {!isPhone && filterChips}
      {panel?.kind === "create" && (
        <EventFormDialog
          initialValues={panel.values}
          onClose={closePanel}
          onSaved={onEventSaved}
          onStale={refetchEvents}
        />
      )}
      {panel?.kind === "details" && (
        <EventDetailsDialog
          event={panel.event}
          color={colorOf(panel.event)}
          onEdit={() =>
            setPanel({ kind: panel.event.recurrence ? "editScope" : "edit", event: panel.event })
          }
          onDelete={() => setPanel({ kind: "delete", event: panel.event })}
          onClose={closePanel}
          onRemindersSaved={(eventId, reminders) => {
            // Kept in whichever window now shows the event (the details, or "edit" or
            // "delete", which go back to them), and loaded again for the calendar's other
            // occurrences of it. A save that ends after another event was opened leaves
            // that one alone.
            setPanel((current) =>
              current && current.kind !== "create" && current.event.id === eventId
                ? ({ ...current, event: { ...current.event, reminders } } as Panel)
                : current,
            );
            refetchEvents();
          }}
        />
      )}
      {panel?.kind === "editScope" && (
        <EditScopeDialog
          onChoose={(scope) => chooseEditScope(panel.event, scope)}
          onCancel={() => {
            scopeRequest.current++;
            setPanel({ kind: "details", event: panel.event });
          }}
        />
      )}
      {panel?.kind === "edit" && (
        <EventFormDialog
          initialValues={eventFormValues(panel.event, appConfig.timeZone)}
          editing={{ id: panel.event.id, version: panel.event.version }}
          target={panel.target}
          hasChangedOccurrences={panel.hasChangedOccurrences}
          onClose={closePanel}
          onSaved={onEventSaved}
          onStale={refetchEvents}
        />
      )}
      {panel?.kind === "delete" && (
        <DeleteEventDialog
          event={panel.event}
          onCancel={() => setPanel({ kind: "details", event: panel.event })}
          onDeleted={() => {
            closePanel();
            refetchEvents();
          }}
          onStale={refetchEvents}
        />
      )}
      {/* FullCalendar keeps a hidden measuring element far to the left (left: -9909px).
          In a right-to-left page that overflows into a huge horizontal scroll, so the
          calendar clips it. "clip", unlike "hidden", keeps the sticky headers working. */}
      <Box
        data-testid="calendar"
        position="relative"
        overflowX="clip"
        h={isPhone ? "full" : undefined}
      >
        <FullCalendar
          ref={calendarRef}
          plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin, classicThemePlugin]}
          dateClick={onDateClick}
          eventClick={onEventClick}
          locale={fullCalendarLocale(appConfig.locale)}
          direction={appConfig.direction}
          timeZone={appConfig.timeZone}
          initialView={CALENDAR_VIEWS[initial.view]}
          initialDate={initial.date ?? undefined}
          headerToolbar={isPhone ? PHONE_TOOLBAR : TOOLBAR}
          views={isPhone ? PHONE_VIEWS : undefined}
          toolbarSectionClass={toolbarSectionClass}
          toolbarElements={{
            filters: () => filterChips,
            newEvent: () => (
              <IconButton
                aria-label={newEventLabel}
                onClick={() => openNewEvent()}
                borderRadius="full"
              >
                <PlusIcon />
              </IconButton>
            ),
            // Next to the title; the field itself lies over both, unseen, so a tap on the
            // date opens the phone's own date picker.
            goToDate: () => (
              <Field.Root className="go-to-date">
                <ChevronDownIcon />
                <Field.Label srOnly>{goToDateLabel}</Field.Label>
                {dateInput}
              </Field.Root>
            ),
          }}
          events={fetchEvents}
          // Failures are handled in fetchEvents; this keeps FullCalendar from logging them.
          eventSourceFailure={ignoreFailure}
          eventContent={renderEvent}
          dayCellClass={pickedDateClass}
          dayLaneClass={pickedDateClass}
          eventTimeFormat={TIME_FORMAT}
          slotHeaderFormat={TIME_FORMAT}
          dayMaxEvents
          moreLinkClass="more-link"
          eventDisplay={EVENT_DISPLAY}
          nowIndicator
          scrollTime="08:00:00"
          // On a phone, what is left of the screen (page.tsx). On a computer the month view
          // grows with its content; day and week views scroll inside a fixed height.
          height={isPhone ? "100%" : isTimeGrid ? "75vh" : "auto"}
          datesSet={onDatesSet}
        />
      </Box>
    </Box>
  );
}

function PlusIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      focusable="false"
      aria-hidden
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function ChevronDownIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
      aria-hidden
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}
