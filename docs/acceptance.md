# Acceptance criteria: where each one is checked

The criteria of spec section 14, each with the automated tests that check it and the
check on the live site. Criteria 1-22 were gone through on **2026-11-28**, at the end of
Phase 5; 23-27 (notifications) were added in Phase 6, and 28-33 (reminders) in Phase 7.
28-32 were checked live by **2026-12-24**; 33 only by the automated tests.

- **Unit:** `src/**/*.test.ts`. **Integration:** `tests/integration` (a real Postgres,
  and a fake Google, [`fake-google.ts`](../tests/integration/fake-google.ts)).
  **E2E:** `tests/e2e` (Playwright, the production build, desktop and phone).
- **Live** checks are done on https://our-calendar-iota.vercel.app (until December 2026
  on Render, https://our-calendar-ay05.onrender.com) with the real Google accounts after
  each phase is deployed. The Phase 5, 6 and 7 live checks are
  below.

| #   | Criterion                                                         | Automated tests                                                                                                                                                                                                                                                                                                                                                                     | Live                                                                  |
| --- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| 1   | An allowed user signs in with Google                              | `auth.test.ts` "allows the two configured emails"; E2E `auth.spec.ts` "the Google button starts sign-in at Google", "shows the header with the user's name and color"                                                                                                                                                                                                                | Phase 1, both users                                                   |
| 2   | Anyone else can't sign in, see or change events                   | `auth.test.ts` (rejects other emails, blocks creating the user, refuses a session once no longer allowed); `api-events.test.ts` "refuses a request without a session"; `event-actions.test.ts` "require a signed-in user and change nothing otherwise"; `proxy.test.ts`; E2E `auth.spec.ts` "shows the not-allowed message after a rejected sign-in", "a forged session cookie does not get in" | Phase 1                                                               |
| 3   | Both users see every event and create, edit and delete any        | `event-actions.test.ts`; E2E `event-form.spec.ts`, `event-details.spec.ts` (editing and deleting, "an edit made meanwhile by the other user is not overwritten")                                                                                                                                                                                                                     | Phases 2 and 3                                                        |
| 4   | An all-day event has no made-up hours, in the app or in Google    | E2E `event-form.spec.ts` "'all day' hides the times and saves dates only", `calendar.spec.ts` "an all-day event spans exactly its days"; `mapping.test.ts` "an all-day event has dates only, with the same exclusive end"; `google-export.test.ts` "an all-day series..."                                                                                                           | Phase 4 part 2 (all-day event in Google)                              |
| 5   | "All day" hides the times; unticking brings them back             | E2E `event-form.spec.ts` "'all day' hides the times...", "unticking 'all day' brings the times back from 09:00", "the first click on 'יום שלם' ticks it"                                                                                                                                                                                                                             | Phase 2                                                               |
| 6   | Connecting creates "Our Calendar" with every existing event       | `google-connect.test.ts` "the first time: an encrypted token, a target, and the calendar to create"; `google-export.test.ts`                                                                                                                                                                                                                                                       | Phase 4 part 1 and part 4 (both accounts)                             |
| 7   | Before connecting, what is exported and what the app can reach   | E2E `google-export.spec.ts` "not connected: the explanation and a link to connect"                                                                                                                                                                                                                                                                                                  | Phase 4                                                               |
| 8   | Changes reach every connected user's calendar                    | `export-jobs.test.ts` "a new event queues one job per active target..."; `google-export.test.ts` "both connected: each gets every event, and one disconnecting leaves the other"                                                                                                                                                                                                     | Phase 4 part 2                                                        |
| 9   | A retried export job makes no duplicate                          | `google-export.test.ts` "a retry after a failure part way doesn't make a second copy" (ids chosen in advance)                                                                                                                                                                                                                                                                      | Phase 4 part 2 (no duplicates)                                        |
| 10  | A temporary failure loses no change; a retry completes it        | `export-jobs.test.ts` "retries a temporary failure later each time, then stops", "a failure doesn't hold up a change queued while the job ran..."; `google-export.test.ts` "a missing event while the calendar is still there is tried again"                                                                                                                                       | —                                                                     |
| 11  | "Export again" fixes events edited or deleted in Google, one occurrence of a series too, with no duplicates | `google-export.test.ts` "export again brings back events deleted or edited by hand in Google", "export again undoes them, and keeps the app's own changes", "an all-day series, and an occurrence no longer in the series"; `google-client.test.ts` "changed occurrences"                                                                                       | One-off events: Phase 4 part 3; one occurrence: Phase 5 live check    |
| 12  | A calendar deleted in Google shows "action needed" and can be made again | `google-export.test.ts` "a calendar deleted in Google waits for the user", "connecting again keeps the calendar, or makes a new one if it was deleted"; E2E `google-export.spec.ts` "a deleted calendar: the header points to settings, where it is created again"                                                                                                       | —                                                                     |
| 13  | Repeating events and their changes are consistent in the app and Google | `recurrence.test.ts`, `event-series.test.ts`, `mapping.test.ts`; `google-export.test.ts` "a series: its occurrences changed, deleted, and changed back", "this and the following ones..."; E2E `repeating-events.spec.ts`                                                                                                                                                  | Phase 3; Phase 4 part 2 and part 3                                    |
| 14  | Clock changes and events across midnight are right               | `time.test.ts`, `recurrence.test.ts` (summer time starts and ends), `validation.test.ts`, `display.test.ts`, `mapping.test.ts` "summer time gets its own offset"; `events.test.ts` "finds an event that crosses midnight from either day"                                                                                                                                         | —                                                                     |
| 15  | Revoked or expired access is shown, with a way to connect again  | `google-client.test.ts` (refused tokens are revoked access); `google-connect.test.ts` "export again waits for signing in again..."; E2E `google-export.spec.ts` "access to Google revoked: connect again, and the calendar can't be deleted"                                                                                                                                       | —                                                                     |
| 16  | Disconnecting revokes the token and does what the user chose with the calendar | `google-connect.test.ts` (keeping or deleting the calendar, an already deleted calendar, a failed revoke, no access); E2E `google-export.spec.ts` "disconnecting: choose what happens to the calendar, or cancel"                                                                                                                                              | —                                                                     |
| 17  | No OAuth tokens or secrets in logs or API answers                | `token-crypto.test.ts` (stored encrypted); the logs carry only Google's status and reason ([`GoogleApiError`](../src/modules/google-export/google-api.ts)); the settings page gets the export state, never a token; security review 2026-11-27 (spec decision log)                                                                                                               | —                                                                     |
| 18  | Installs on the home screen on Android and iPhone, with its name and icon, without the browser's bar | E2E `pwa.spec.ts` (manifest, icons, `appleWebApp`)                                                                                                                                                                                                                                                                                                                      | Phase 5 live check, iPhone only (no Android phone to check on)        |
| 19  | Without a connection a clear notice shows, and no change is queued for later | E2E `refresh.spec.ts` "offline shows the notice...", "saving without a connection fails and keeps the form, and nothing is sent later", "the notice shows on other pages too"; no service worker                                                                                                                                                                  | Phase 5 live check, iPhone                                            |
| 20  | The other user's changes show on return or reconnection, keeping an open form | E2E `refresh.spec.ts` "returning to the page loads the events again, keeping an open form and its text", "a return and a reconnection together load once"                                                                                                                                                                                                                    | Phase 5 live check, iPhone                                            |
| 21  | On a phone every control is at least 44×44, except events in the calendar | E2E `touch-targets.spec.ts` (every phone screen)                                                                                                                                                                                                                                                                                                                         | —                                                                     |
| 22  | A failed load is retried and the calendar updates when access is back, even without an `online` event; the notice then goes | `refresh.test.ts`; E2E `refresh.spec.ts` "a failed load shows the notice, and is tried again until it works" (no `online` event)                                                                                                                                                                                                                              | —                                                                     |
| 23  | A created, changed or deleted event tells the other user once, not the one who made it; a series once; changes in a row merge | `notifications.test.ts` (unit: changed fields, merging); integration `notifications.test.ts` (who is told, changes and deletions, changes in a row, a series, keeping); E2E `notifications.spec.ts` "a change made in the app reaches the other user's bell, not one's own" | Phase 6 live check, iPhones |
| 24  | The bell counts what's unread; opening the list marks it read; a notification opens its event on its date | `display.test.ts`, `open-event.test.ts`; integration `notifications-list.test.ts`; E2E `notifications.spec.ts` (counting and reading, opening on the calendar and from another page, a deletion, return to the app), `accessibility.spec.ts`, `touch-targets.spec.ts` | Phase 6 live check, iPhones |
| 25  | Turned on in settings, the installed app on an iPhone gets notifications while closed, and a tap opens the event | `service-worker.test.ts`; integration `push.test.ts` (sending, with a fake push service); E2E `push.spec.ts` (turning on and off, refused, Safari outside the installed app) | Phase 6 live check, iPhones |
| 26  | A failed push neither fails nor slows the save; a device that is gone is deleted | integration `push.test.ts` "a device the push service says is gone is deleted; other failures keep it", "no devices: nothing sent..." (sent after the response, with `after()`) | — |
| 27  | The service worker caches nothing: without a connection the app behaves as in criterion 19 | `service-worker.test.ts` "handles only install, activate, push and taps: no fetch, so nothing is cached"; E2E `push.spec.ts` "the service worker is served fresh, for notifications only" | Phase 6 live check, iPhones |
| 28  | A user sets reminders on any event, from the list or a free time, up to 5; only that user sees and gets them, and the other isn't notified | integration `reminders.test.ts` (each user's own, on any event; up to 5, within 4 weeks; not a change to the event: no version, notification or export; the action needs a session; `GET /api/events` gives only one's own); E2E `reminders.spec.ts` (a new event with reminders from the list and a free time; beyond 4 weeks refused; the details show and change one's own at once; all-day whole days; up to 5; on a phone, 44 px controls) | Phase 7 live check |
| 29  | A reminder arrives on time (within about a minute) in the bell and on the phone, also with the app closed, and a tap opens the occurrence | integration `reminders-send.test.ts` "at its time: a notification in the user's bell and a push to the user's devices" (and its link to the occurrence), "only to the user who set it"; `display.test.ts` "a reminder"; waking on time: `reminders-wake.test.ts` (QStash asked for the next reminder's time; asked again only for an earlier one or once passed; a refused wake is asked for again), `qstash.test.ts` "asks QStash in Frankfurt to call the run route, not before the time" | Phase 7 live check, iPhones |
| 30  | Each reminder is sent once per occurrence: each occurrence of a series at its own time, none for a cancelled occurrence or a deleted event; a moved event gets its reminders at the new time | `times.test.ts` (`reminderKey`: a move sends it again; each user and each occurrence on its own); integration `reminders-schema.test.ts` "is saved once per key", `reminders.test.ts` "splitting a series" (copied to the new series); `reminders-send.test.ts` "once: runs again, or two at once, add nothing", "a series: each occurrence at its time, a moved one at its new time, none for a cancelled one", "an event moved to another time gets its reminder again", "a deleted event sends nothing" | Phase 7 live check |
| 31  | An all-day event's reminders count from 09:00 on its first day, across clock changes too | `times.test.ts` "an all-day event: from 09:00 on its first day", "a day or a week before keeps the clock time when summer time starts between", "and when summer time ends between" | Phase 7 live check |
| 32  | A late reminder is sent only if the event hasn't started (up to 10 minutes after), and of several late ones for an occurrence only the last | `times.test.ts` "of several whose time has come, only the latest", "a late one only until 10 minutes after the start", "an all-day event is late from 09:00 on its first day"; `reminders-send.test.ts` "late: sent while the event hasn't started, up to 10 minutes after; of several, the latest" (and the push service keeps it only that long) | Phase 7 live check (one late reminder; several only in tests) |
| 33  | The wake-up route refuses a request without a valid QStash signature or `CRON_SECRET` | `qstash.test.ts` (`verifyQstashSignature`: the current or next key, this address and body, its time window); integration `reminders-route.test.ts` (QStash's signature for POST, `CRON_SECRET` for Vercel's cron, not the other way round) | — |

## Phase 5 live check

Done on **2026-11-28**, after merging, on the live site. Both users have iPhones, so
Android wasn't checked on a phone (its manifest and icons are covered by `pwa.spec.ts`).

1. **Installed on both iPhones** (Safari, Share > Add to Home Screen): named
   OurCalendar, with the logo, and it opens without Safari's bars. Passed.
2. **Return and connection, on the iPhones:** an event added on one phone shows on the
   other when coming back to the app, without reloading, and an open form keeps its
   text. In airplane mode the notice shows and saving fails with its message, keeping
   the form; once the connection is back the notice goes and nothing is saved on its
   own. Passed.
3. **One occurrence changed in Google:** a daily series of five; in Google one
   occurrence was edited (title and time) and another deleted ("This event" only).
   "Export again" set both back, one copy per day, nothing left over. Then the series'
   title was changed in the app, and every occurrence took it, the two set back too.
   Deleting the series in the app removed it from Google. Passed.
4. **Timing:** a new event reached Google in under 20 seconds, a change to the series
   and its deletion in about 25 seconds. "Export again" with every event took
   **4 seconds** (about 2.5 minutes in Phase 4, when events were sent one at a time).
   "N events left" didn't show: it counts the per-event jobs, and they were all done
   before the settings page's first reload, 3 seconds later. It shows when there are
   many events (`google-export.spec.ts`).
5. **Consent screen:** the app is renamed OurCalendar on Google's consent screen
   (Branding, name only). Google asked for no verification, and the publishing status
   didn't change.
6. **Still to check, a few days after merging:** the scheduled export runs at 7 and 37
   minutes past, and how often it really runs (see
   [operations](operations.md#measured-use)); Neon's compute sleeps between runs.

## Phase 6 live check

Done on **2026-12-02**, after merging, on the live site, on both iPhones (each in the
app installed on the home screen) and on a computer. Every step passed.

1. **Turning on:** in settings, "התראות לטלפון" turned on after the iPhone asked for
   permission, and "שליחת התראת ניסיון" arrived. The first time it said "not set up on
   the server": the VAPID keys weren't set on Render yet. Once set, with a deploy, it
   worked.
2. **A new event, a change and a deletion** by one user arrived on the other's phone
   while the app was closed, and tapping one opened the event. The same the other way
   around.
3. **The bell** on the phones and on a computer: the count, the list, marking read, and
   opening an event.
4. **Without a connection:** with notifications on, airplane mode still showed the
   notice and saving still failed.
5. **Turning off** on one phone: no more notifications there, while the bell still had
   them.

## Phase 7 live check

Done from **2026-12-19** to **2026-12-24**, after merging, on the live site, on both
iPhones (in the app installed on the home screen, closed) and on a computer. Every step
passed.

The first try, on 2026-12-13, found two problems, fixed before the check:

- `QSTASH_URL` had been entered in Vercel with quotes, so no wake could be scheduled
  ("Failed to parse URL"). It was entered again without them.
- The page-view check ran in the app's layout, where `after()` counts as a prerender
  after a Server Action, so its `fetch()` was refused. PR #27 moved it to
  `GET /api/events` and `GET /api/notifications`.

1. **On time, with the app closed:** on Dor's iPhone, reminders at 14:25, 14:50 and
   15:00 arrived at their minute, each woken by QStash. Two on the same event ("10
   דקות לפני", a free time, and "בזמן האירוע") both arrived. The bell had them too.
2. **Only one's own:** Maayan got only "דור · אירוע חדש" for Dor's test events, none of
   his reminders. Her own, on 2026-12-24, reached only her: "15 דקות לפני" on her
   event, "בזמן האירוע" on one of Dor's, and then two on the same event of hers. Dor
   got none.
3. **Late:** a reminder whose time had passed when it was set arrived right after
   saving.
4. **Moved:** an event moved later, after its reminder was set, got the reminder at the
   new time, and nothing at the old one. Adding and removing in the details is covered
   by `reminders.spec.ts`.
5. **Behind the scenes:** Upstash > QStash > Logs showed the wakes, answered 200
   (Vercel's log too: `POST /api/reminders/run`, from QStash, 200). Vercel lists the
   daily cron `/api/reminders/run` (`0 5 * * *`, 07:00 in Israel) under Schedules >
   Cron Jobs, marked "Legacy", enabled. Hobby keeps no history of its runs.
6. **All day:** an all-day event on 2026-12-20 with "ביום האירוע, 09:00" arrived at
   09:00.

**A device that turned on notifications only on Render doesn't get them from Vercel.**
Maayan's first reminder, at 19:25 on 2026-12-24, reached her bell on time but not her
phone: notifications had been turned on in the app installed from Render, not in the one
from Vercel. After turning them on in the new app's settings, the reminders after it
arrived. Whoever moved from Render turns notifications on again in the new app, and
removes the old one from the home screen.

## Phone design live check

To do after merging, on the live site, in the app installed on an iPhone:

1. Tapping a field doesn't zoom the page.
2. The top of the screen isn't blurred while scrolling.
3. Tapping the date opens the date picker, and picking a day closes it.
4. Only the calendar scrolls, in the week and day views; the month fits the screen.
5. A new event's form fits the screen, its buttons clear of the bar at the bottom, and the
   keyboard opens only on tapping a field.
6. Tapping a notification in the bell while in settings opens its event.
7. The date is in numbers: 5/12/2026 in day view, 29/11-5/12/2026 in week view, 12/2026 in
   month view.
