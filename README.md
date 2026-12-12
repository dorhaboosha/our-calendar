# OurCalendar

A private shared calendar for two people (Dor and Maayan), in Hebrew and right-to-left.
Each of us sees both calendars in one place, and events are exported automatically to a
dedicated "Our Calendar" calendar in each person's Google account, so they show up on
our phones.

> **Status:** the calendar, events and filters (Phase 2), repeating events (Phase 3),
> the export to Google Calendar (Phase 4), hardening and release (Phase 5: home-screen
> install, refresh on return, touch targets, faster export, security headers, backups),
> and notifications (Phase 6: a bell in the app, and notifications on the phone). See [`Project Spec.md`](Project%20Spec.md) for the full
> spec and decision log (Hebrew), [`docs/acceptance.md`](docs/acceptance.md) for where
> each acceptance criterion is checked, [`docs/operations.md`](docs/operations.md) for
> free-tier limits, backups and monitoring, and [`docs/discovery.md`](docs/discovery.md)
> for the Phase 0 discovery report.

## What it does

- **Month, week and day views**, in Hebrew and right to left. A computer opens in
  month view, a phone in day view. The view and date are kept in the URL, and a date
  picker jumps to any date (outlined in the month and week views). On a phone the
  calendar fills the screen, the date is in numbers (5/12/2026), and tapping it opens
  the date picker.
- **Events** have a title, an owner (Dor, Maayan, or shared), a category, a time or
  "all day" (one day or several), and an optional location and description. Both users
  create, edit and delete any event. New events start from where you clicked.
- **Repeating events:** every day, week, two weeks (on chosen weekdays), month or year,
  with no end, until a date, or a number of times. Editing or deleting one occurrence
  asks whether the change is for this occurrence, this one and the following ones, or
  all of them. The details show how the event repeats, in Hebrew.
- **Clicking an event** (or Enter on it) shows its details and who created and last
  edited it, with "edit" and "delete" (which asks first).
- **No lost edits:** if the other person changed or deleted an event while you were
  editing it, your save is refused with a message, instead of overwriting their change.
- **Colors** belong to owners: each user picks their own in settings, and either can
  change the shared events' color. Colors must stand out on white and differ clearly
  from each other.
- **Up to date on return:** there is no real-time sync; the calendar loads its events
  again when you come back to it (the tab or the installed app becomes visible) and when
  the internet is back. A failed load is tried again on its own, after growing delays,
  and meanwhile a notice under the header says there is no connection.
- **Filters** by owner and by category, kept in the URL. The owner chips are also the
  color legend.
- **Notifications:** when one of us creates, changes or deletes an event, the other is
  told: a bell in the header counts what's new, and its list says who changed what and
  opens the event. Each device can also get them as phone notifications, turned on in
  settings (see [Notifications on the phone](#notifications-on-the-phone)).
- **Reminders:** each of us sets our own, on any event: up to 5, from a list (when it
  starts, 15 minutes, an hour, 3 hours, a day, 2 days, a week before) or any time up to
  4 weeks before. They come in the bell and as phone notifications, to the one who set
  them only. An all-day event's count from 09:00 on its first day. Set in a new event's
  form, or in any event's details (see [Reminders](#reminders)).
- **Export to Google Calendar:** each of us connects our own Google account in settings.
  The app creates a calendar named "Our Calendar" there and keeps every event in it up
  to date (personal ones titled "Dor: ..." or "Maayan: ...", and colored by owner),
  repeating events and their changed occurrences too. Settings show the export's state;
  "export again" repairs the calendar (also one deleted in Google), and disconnecting
  asks whether to keep the calendar or delete it.

## How it works

- **The app is the source of truth.** Events live in the app's PostgreSQL database.
  Changes are exported one way to Google Calendar; nothing is imported back.
- **Only two people can sign in**, with their Google accounts. The allowed emails are
  environment variables; there is no sign-up.
- **Sign-in asks Google only for name and email.** Calendar permission is requested
  separately, when a user connects the export, and only for
  `calendar.app.created`: the app can reach only the calendar it creates, never the
  user's other calendars.
- **The export runs through a queue.** Saving a change also queues its export, in the
  same database transaction; the job runs right after the response, and a failure is
  tried again later (see [Google export jobs](#google-export-jobs)). Google event ids
  come from the app's ids, so a retry never makes a copy. Refresh tokens are encrypted
  (AES-256-GCM) with `TOKEN_ENCRYPTION_KEY`. Edits made in Google are overwritten by the
  next export.

## Installing on a phone

OurCalendar installs as an app (a PWA, spec 8.1): it gets its own icon on the home screen
and opens in its own window, without the browser's bar.

- **Android (Chrome):** open the site, then the menu (⋮) → "Install app" (or "Add to home
  screen"). Chrome may also offer it in a banner.
- **iPhone (Safari):** open the site, then Share (the square with an arrow) → "Add to Home
  Screen" → "Add". The iPhone never offers it by itself.

It still needs the internet: there is no offline mode, and without a connection a notice
says so.

### Notifications on the phone

Each device turns them on in settings, under "התראות לטלפון", and can send itself a
test notification there. On an iPhone this works only in the app installed on the home
screen (iOS 16.4 or later), not in Safari itself; settings say so. Chrome on a computer
or Android works in the browser too.

- A change is sent to the other user's devices right after it is saved, once, with the
  same words as the bell; tapping it opens the event. A later change to the same event
  replaces it on the lock screen. If sending fails, it is not tried again: the bell
  still has it.
- They go through the browsers' own push services (Apple, Google), signed with a VAPID
  key pair ([`web-push`](https://github.com/web-push-libs/web-push)); nothing to pay
  for. [`public/sw.js`](public/sw.js), the service worker, only shows them and opens
  taps: it has no cache, so the app still needs a connection.
- Without `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` they are off, and the bell still
  works. Make a pair with `npx web-push generate-vapid-keys`. **Keep the same pair**:
  a new one stops every device that turned notifications on, until it is turned on again.

### Reminders

A reminder belongs to one user and one event (every occurrence of a series), as minutes
before it starts; changing it isn't a change to the event, so it neither notifies the
other user nor goes to Google. When its time comes it becomes a "תזכורת" in the bell
and goes to that user's phones, like a notification. A late one is still sent until 10
minutes after the event started; of several late ones, only the last.

- **Waking on time:** the app runs only when called, so
  [Upstash QStash](https://upstash.com/docs/qstash) (free: 1,000 messages a day, up to
  7 days ahead) is asked to call `POST /api/reminders/run` at the next reminder's time.
  It gets only that time and the address, no event; the route accepts only QStash's
  signature. Polling every few minutes instead would keep Neon awake all month, past
  its free compute.
- **Safety nets:** Vercel's daily cron (`vercel.json`, 05:00 UTC) calls
  `GET /api/reminders/run` with `CRON_SECRET`, and opening the app sends what is due, in
  case a wake was lost.
- Without `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY` and `QSTASH_NEXT_SIGNING_KEY`
  (and an https `BETTER_AUTH_URL`), nothing wakes the app: reminders go only when it is
  opened and once a day. That is how local development runs.

**The logo:** [`public/logo.svg`](public/logo.svg) is the only source: a white month page
on the brand color, with three days marked in Dor's, Maayan's and the shared events'
colors, in the same style as OurBasket's logo. The favicon is the SVG itself; every PNG
(the 32×32 favicon, 192 and 512, the maskable 192 and 512 that Android crops to its own
shape, and the iPhone's 180) is made from it by
[`src/app/icons/[name]/route.tsx`](src/app/icons/[name]/route.tsx), at build time. To
change the logo, replace the SVG: keep its background the brand color
(`appConfig.themeColor`), and the drawing within the middle 80% circle. The manifest is
[`src/app/manifest.ts`](src/app/manifest.ts).

## Tech stack

| Area | Choice |
| --- | --- |
| App | [Next.js 16](https://nextjs.org) (App Router, Cache Components), React 19, TypeScript |
| UI | [Chakra UI 3](https://chakra-ui.com), Hebrew text via [next-intl](https://next-intl.dev) |
| Calendar | [FullCalendar 7](https://fullcalendar.io) (MIT), [Temporal](https://tc39.es/proposal-temporal/) via `temporal-polyfill` for dates and time zones, [rrule-temporal](https://github.com/ggaabe/rrule-temporal) for repeating events |
| Auth | [Better Auth](https://www.better-auth.com) with Google |
| Database | PostgreSQL 16 with [Prisma 7](https://www.prisma.io) |
| Tests | [Vitest](https://vitest.dev) (unit + integration), [Playwright](https://playwright.dev) (end-to-end), [axe-core](https://github.com/dequelabs/axe-core) (accessibility) |
| Hosting | [Vercel](https://vercel.com) (Hobby, functions in Frankfurt) + [Neon](https://neon.tech) (database, Frankfurt) |

## Running locally

**Requirements:** Node.js 24, npm, Docker Desktop, and Google Chrome (for the
end-to-end tests).

```bash
npm install                # also generates the Prisma client
cp .env.example .env       # then fill in the values, see below
npm run db:up              # Postgres 16 in Docker, on host port 5436
npm run db:migrate         # apply migrations, and regenerate the Prisma client
npm run dev                # http://localhost:3000
```

`npm run db:studio` opens Prisma Studio, to look at or clean up local data.

In `.env`, fill in:

- `BETTER_AUTH_SECRET`: any random string of 32+ characters:
  `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
- `USER_EMAIL_DOR`, `USER_EMAIL_MAAYAN`: the two Google accounts allowed to sign in.
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`: an OAuth client of type "Web application"
  in Google Cloud, with the redirect URIs
  `http://localhost:3000/api/auth/callback/google` (sign-in) and
  `http://localhost:3000/api/integrations/google/callback` (export, the value of
  `GOOGLE_OAUTH_REDIRECT_URI`). While the consent screen is in "Testing", both emails
  must be listed as test users.
- `TOKEN_ENCRYPTION_KEY` (32 random bytes, base64) and `CRON_SECRET` (32+ random
  characters): generate each with the same command as `BETTER_AUTH_SECRET`.

The database URLs in `.env.example` already match the Docker database.

## Dates and times

- Everything is shown in the configured time zone (`Asia/Jerusalem`), whatever the
  device's own time zone.
- Timed events are stored as exact instants (`timestamptz`).
- All-day events are stored as dates only. The stored end date is **exclusive** (the day
  after the last day), like Google Calendar; the form shows the last day itself.
- Database CHECK constraints keep every row consistent (one kind of time per event, end
  after start, an owner only for personal events). Deleting is a soft delete
  (`deletedAt`), so the Google export can remove its copy later. Every change raises
  `version`, which is also what detects edits made at the same time.

Repeating events:

- A series is one `event` row with an `rrule` ([RFC 5545](https://www.rfc-editor.org/rfc/rfc5545),
  without `DTSTART`: the series starts when the event starts, in its time zone). Weekly
  rules always say `WKST=SU`, so "every two weeks" counts weeks from Sunday.
- Occurrences are worked out on the server for the range being shown; they aren't
  stored. Each occurrence keeps the local times of the first one, also across a clock
  change.
- An occurrence that was changed or deleted on its own is a row in `event_exception`,
  found by its original start. Its columns are null where it is the same as the series,
  so a change to the whole series still reaches it.
- "This and the following ones" splits the series: the original ends before the
  occurrence and a new event (`splitFromEventId`) starts at it, the way Google does it.
- Changing the times, the days or the repeat of a series drops the changes and
  deletions of single occurrences, and the form warns before saving. A change to any
  occurrence raises the series' `version`.

## Configuration

Settings that aren't secret live in [`src/config/app.config.ts`](src/config/app.config.ts):
language and direction (`he`, `rtl`), time zone (`Asia/Jerusalem`), the two users with
their names and default colors, the default shared-events color, categories, and the
preset colors. All UI text is in [`messages/he.json`](messages/he.json).

Secrets and emails are environment variables only: see [`.env.example`](.env.example).

## Tests

```bash
npm run test:unit          # fast, no database
npm run test:integration   # against the our_calendar_test database (npm run db:up first)
npm test                   # both
npm run test:e2e           # production build + Playwright in Chrome, on port 3100
```

Integration and end-to-end tests use a separate `our_calendar_test` database and test
emails, so they never touch development data or real accounts. End-to-end tests sign in
by creating a session directly in the test database, without going through Google, and
fail on any browser console error.
No test calls the real Google: the export runs against an in-memory fake
([`tests/integration/fake-google.ts`](tests/integration/fake-google.ts)) that behaves as
the [Google spike](docs/google-spike.md) found the real API does.

- End-to-end tests fix the browser's clock (5 November 2026, Israel time), so the
  calendar always opens on the same month.
- They run on a desktop browser and on a phone-sized one (Pixel 7); phone-only tests
  are tagged `@mobile`.
- [`tests/e2e/accessibility.spec.ts`](tests/e2e/accessibility.spec.ts) scans every
  screen and dialog with axe-core (WCAG 2.1 A and AA).
- `E2E_SCREENSHOTS=<folder> npm run test:e2e -- calendar repeating-events google-export`
  saves screenshots of the calendar views, the repeat fields and the Google export
  section on a phone, to check them by eye.

Other checks: `npm run lint`, `npm run typecheck`, `npm run format:check`
(`npm run format` fixes formatting).

## CI

[GitHub Actions](.github/workflows/ci.yml) runs formatting, lint, types, the unit and
integration tests (against a Postgres 16 service), the build and the end-to-end tests on
every push and on every Pull Request into `main`.

## Workflow

`main` is protected: changes go through a branch per phase (for example
`phase-3-recurrence`) and a Pull Request.

## Deployment

The app runs on [Vercel](https://vercel.com) (Hobby), with the database on Neon. It
moved from Render in December 2026 (see the spec's decision log).

- [`vercel.json`](vercel.json): functions in `fra1` (Frankfurt, next to Neon), the build
  command `npm run vercel-build`, and no Preview deployments:
  [`scripts/vercel-ignore.mjs`](scripts/vercel-ignore.mjs) skips every build that isn't
  Production or `main` (a Preview would need a copy of the database, with the private
  events, and Google sign-in doesn't work at its changing URL; CI already runs every
  test on each Pull Request). Each skip shows in GitHub as "Canceled by Ignored Build
  Step", with the reason in its log.
- [`scripts/vercel-build.mjs`](scripts/vercel-build.mjs) builds the app and then, in
  Production only, runs `prisma migrate deploy`. A broken build never touches the
  database; a failed migration fails the deployment, and the previous one keeps serving.
- A Deployment Check (Settings > Build and Deployment) waits for the GitHub check "Lint,
  types, tests and build": a new version gets the Production address only after CI
  passed on `main`. The build and its migrations don't wait for CI, so a migration must
  work with the version still serving.
- A function may run up to 300 seconds on Hobby, `after()` included (with Fluid compute,
  the default): enough for the export, which takes no new batch of jobs after 2 minutes.
- No server sleeps as on Render (a cold function, or Neon's compute waking, adds only a
  short delay). `GET /api/health` answers `{"status":"ok"}` without querying the
  database, so a monitor calling it doesn't keep Neon awake.
- Free-tier limits, how far we are from them, backups (`npm run db:backup`) and
  monitoring: [`docs/operations.md`](docs/operations.md).

Setting it up from scratch:

1. **Neon:** a project in region `aws-eu-central-1` (Frankfurt) with Postgres 16. Copy
   both connection strings: the pooled one (host contains `-pooler`) for `DATABASE_URL`
   and the direct one for `DIRECT_URL`.
2. **Vercel:** import the GitHub repository (framework Next.js; the build settings come
   from `vercel.json`, Node.js from `engines`). Set the Production variables from
   [`.env.example`](.env.example). After the first deploy, `BETTER_AUTH_URL` is the
   app's address and `GOOGLE_OAUTH_REDIRECT_URI` is
   `<address>/api/integrations/google/callback`; redeploy once they're set. Then add the
   Deployment Check above.
3. **Google Cloud:** an OAuth client for production with the JavaScript origin
   `<address>` and the redirect URIs `<address>/api/auth/callback/google` and
   `<address>/api/integrations/google/callback`; on the consent screen, the domain in
   the authorized domains. Its client id and secret are `GOOGLE_CLIENT_ID` and
   `GOOGLE_CLIENT_SECRET` in Vercel; redeploy once they're set.
4. **GitHub:** the same `CRON_SECRET` as a repository secret, and the address as
   `APP_URL` in [`export-jobs.yml`](.github/workflows/export-jobs.yml) (see below).
5. For notifications on the phone, set `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` (see
   [Notifications on the phone](#notifications-on-the-phone)).
6. For reminders on time: an [Upstash](https://console.upstash.com) account, QStash in
   the EU region; its `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY` and
   `QSTASH_NEXT_SIGNING_KEY` in Vercel, then redeploy (see [Reminders](#reminders)).

Moving to another host or database later: keep the same `BETTER_AUTH_SECRET` (Better
Auth encrypts the sign-in tokens with it: `encryptOAuthTokens` in
[`src/lib/auth.ts`](src/lib/auth.ts)), `TOKEN_ENCRYPTION_KEY` (a new one would disconnect
both Google exports) and VAPID key pair (a new one would stop every phone's
notifications). On each phone, turn notifications off in the old app before deleting it,
install the app from the new address, sign in, and turn them on again.

### Google export jobs

Exports to Google run in the app's own requests, with no separate worker: right after each
change (once the response is sent), on page views for retries that came due, and every
30 minutes from [`export-jobs.yml`](.github/workflows/export-jobs.yml), which calls
`POST /api/jobs/run` with the shared secret `CRON_SECRET`.

- Set `CRON_SECRET` (at least 32 random characters) both on Vercel and as a repository
  secret on GitHub (Settings > Secrets and variables > Actions), with the same value.
- GitHub turns scheduled workflows off after 60 days without activity in the
  repository. If that happens, turn it on again under Actions > Export jobs. Until
  then, exports still run after every change; only the retries of failed ones wait for
  someone to open the app.
- It runs at 7 and 37 past the hour: GitHub delays (or drops) scheduled runs at busy
  times, the start of the hour most of all. Vercel's own cron jobs run at most once a
  day on Hobby, so they don't replace it (the one in `vercel.json` is the reminders'
  daily safety net).

### Production

- App: <https://our-calendar-iota.vercel.app> (Vercel project `our-calendar`).
  Health: `/api/health`.
- Database: Neon project `our-calendar`, Frankfurt, Postgres 16, database `our_calendar`.
- Reminders: Upstash QStash, EU region (Frankfurt), free plan.
- Google Cloud project `our-calendar-512817`: OAuth clients "Our Calendar (local dev)"
  and "Our Calendar (production)". The OAuth app is **In production** (not Testing), so
  refresh tokens don't expire after 7 days. Branding: home page `/login`, privacy
  policy `/privacy`. All scopes are non-sensitive, so no Google verification is needed.
- Google Search Console verifies an address of the site with
  `public/google4e80a75d4e54cc97.html` (so far the Render one; add the Vercel address as
  a property the same way before it's needed). Don't remove that file.

### Chrome "Dangerous site" warning

Right after the first deploy, Google Safe Browsing flagged the site as "Deceptive pages",
a common false positive for a new site whose whole page is a Google sign-in button.
Done so far: a false-positive report to Safe Browsing, a review request in Search
Console, and a login page that says what the site is and links to the privacy policy.
If it happens again, request a review in Search Console > Security issues. The lasting
fix is a custom domain instead of `vercel.app`. The flag was on the Render address
(`onrender.com`); the Vercel address hasn't been flagged so far.

## Security

- **Who gets in:** only the two Google accounts in `USER_EMAIL_DOR` and `USER_EMAIL_MAAYAN`.
  Every page, Server Action and API route checks the session on the server; the proxy's
  redirect to `/login` is only a shortcut.
- **Secrets** live only in environment variables (`.env` locally, Vercel in production,
  and `CRON_SECRET` as a GitHub Actions secret). Google refresh tokens are stored
  encrypted (AES-GCM, `TOKEN_ENCRYPTION_KEY`), and logs carry Google's status and
  reason only, never a token.
- **Notifications on the phone:** a device is kept only if its address is at one of the
  browsers' push services, so the server never sends to an address anyone could
  choose. `VAPID_PRIVATE_KEY` is a secret; logs carry only the push service's status.
  The service worker is served uncached, with its own `Content-Security-Policy`, and a
  tapped notification opens only the app's own pages.
- **Reminders:** `/api/reminders/run` runs only with a valid QStash signature (HMAC
  SHA-256, the current or next signing key, for this address, body and time) or with
  `CRON_SECRET`. QStash gets only a time and the address; `QSTASH_TOKEN` and the
  signing keys are secrets.
- **Connecting Google** uses a `state` and PKCE, kept in an httpOnly cookie for ten
  minutes; the jobs route compares its secret in constant time.
- **Headers** on every response (`next.config.ts`): no framing by any site
  (`frame-ancestors 'none'`, `X-Frame-Options`), HSTS, `nosniff`, a strict referrer
  policy, no camera, microphone or location, and no `x-powered-by`.
- **Dependencies:** `npm audit` is clean. `overrides` in `package.json` pin two
  development-time packages to fixed versions until their parents update: `effect`
  (used by Prisma's config loader; GHSA-7589-6fvf-x4pw) and `typescript-eslint` (its
  `minimatch`; GHSA-g3hv-75wg-m249). Remove each once `prisma` or `eslint-config-next`
  depends on a fixed version.

## Project structure

```
src/
  app/                 routes: (app)/ = signed-in pages and their server actions,
                       login/, privacy/, api/ (auth, events, notifications, health,
                       the export's connect and callback, jobs/run for the
                       scheduled trigger, and reminders/run for waking reminders),
                       icons/ (made from the logo), manifest.ts
  components/          providers (Chakra, Emotion), calendar/ (FullCalendar, URL
                       state, filters, opening an event from a notification),
                       events/ (event form, details, delete and "which occurrences"
                       dialogs, choosing reminders), notifications/ (the bell)
  config/              app.config.ts
  i18n/                next-intl setup (one fixed locale)
  lib/                 Prisma client, Better Auth server and client, the cron secret
  modules/             domain logic: auth/ (allowlist, session), users/ (colors),
                       events/ (time zones, repeat rules, validation, form behavior,
                       descriptions, data access), jobs/ (the export queue),
                       google-export/ (OAuth, token encryption, mapping to Google
                       events, running the jobs, connection state, triggers),
                       notifications/ (made with each change, their words, the list,
                       sending to phones), reminders/ (saving, their times, sending,
                       waking with QStash)
  proxy.ts             redirects to /login when there is no session cookie
public/logo.svg        the logo, source of every icon
public/sw.js           the service worker: notifications on the phone only
messages/he.json       all UI text
prisma/                schema and migrations
tests/integration/     tests against the test database
tests/e2e/             Playwright tests
```
