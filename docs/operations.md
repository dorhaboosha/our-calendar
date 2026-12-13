# Operations: free-tier limits, backups and monitoring

OurCalendar runs on free plans only: Vercel (the web app), Neon (Postgres), GitHub
Actions (CI and the scheduled export run), Upstash QStash (waking the app for reminders)
and the Google Calendar API. This page lists
their limits, how far we are from them, what happens if one is reached, and how to back
up the database and notice problems (spec 9).

The figures were read from the official pages on **2026-11-27** (Vercel's on
**2026-12-07**). Free plans change; the links are where to check again. The app ran on
Render until December 2026; the measured use below is from that time.

## Limits and our use

### Vercel: the web app (Hobby)

Sources: [Hobby plan](https://vercel.com/docs/plans/hobby),
[function duration](https://vercel.com/docs/functions/configuring-functions/duration),
[cron jobs](https://vercel.com/docs/cron-jobs/usage-and-pricing).

| Limit                                                                                                           | Our use                                                                                    |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| **1,000,000 function invocations, 4 hours of active CPU, 360 GB-hours of memory, 100 GB transfer a month**      | Two people's page views and the scheduled export run: a small fraction.                    |
| **A function runs up to 300 seconds** (Fluid compute, the default), and `after()` work counts toward it         | After 2 minutes (`RUN_BUDGET_MS`) the export takes no new batch of jobs (up to 20 each), but a batch already started goes on past that, each Google request giving up after 15 seconds. If Vercel ends the function at 300 seconds, the jobs it held are taken again once their lock is 5 minutes old (`STALE_LOCK_MINUTES`). |
| **Cron jobs at most once a day**, within the hour                                                               | One: the reminders' safety net, `GET /api/reminders/run` at 05:00 UTC. The export run stays on GitHub Actions. |
| **Runtime logs are kept for 1 hour**                                                                            | Look at a problem soon after it happens, or reproduce it.                                  |
| Over a limit, the feature stops until 30 days have passed                                                       | Far from every limit.                                                                      |

There is no server to wake as on Render (about a minute); a function's cold start, or
Neon's compute starting again after 5 idle minutes, adds only a short delay. Nothing
calls the health check (`/api/health`) on its own; it doesn't query the database anyway,
so an uptime monitor calling it often wouldn't keep Neon's compute awake.

### Neon: the database (Free plan)

Sources: [Neon plans](https://neon.com/docs/introduction/plans),
[history window](https://neon.com/docs/introduction/restore-window).

| Limit                                                                 | Our use                                                                                                                                                                                                                                         | If reached                                                                                                   |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| **100 CU-hours of compute a month, per project**; compute scales to zero after 5 minutes idle (can't be turned off) | Compute wakes only for real requests and for each export run (48 a day, about 5 minutes each: about 4 hours a day). At the smallest size (0.25 CU) that is **about 30 CU-hours a month**, plus the time we use the app. | Compute is suspended until the next month (or an upgrade): the app can't reach its database. Data isn't lost. |
| **1 GB storage per project**                                          | A few MB: two users, events and their exports.                                                                                                                                                                                                  | Inserts, updates and deletes fail.                                                                           |
| **5 GB public network transfer a month, per project**                 | Small queries from Vercel; far below.                                                                                                                                                                                                           | Compute is suspended until the next month.                                                                  |
| **6 hours of history** (instant restore), 1 manual snapshot, 1 day of monitoring history | See [Backups](#backups-and-restore).                                                                                                                                                                                                            |                                                                                                              |

### Upstash QStash: waking the app for reminders (Free)

Sources: [QStash pricing](https://upstash.com/pricing/qstash),
[delay](https://upstash.com/docs/qstash/features/delay),
[retries](https://upstash.com/docs/qstash/features/retry). Read on 2026-12-11.

| Limit                                                        | Our use                                                                                                                        |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| **1,000 messages a day** (each delivery attempt counts)      | One message per reminder time that comes first, plus one after a save makes a reminder earlier: a few a day.                   |
| **A message waits at most 7 days**                           | A reminder further ahead is asked for by a later run: the daily cron, a save, or a page view.                                  |
| A failed call is retried 3 times (after 12 s, 2.5 min, 30 min) | A wake that still fails is caught by the daily cron or the next page view. A late reminder still goes until 10 minutes after the start. |
| Logs and failed messages are kept 3 days                     | Upstash console > QStash > Logs.                                                                                                |

Each wake starts Neon's compute for about 5 minutes (it scales to zero after 5 idle
minutes): a few reminders a day are a few CU-minutes. Asking every few minutes instead
would have kept it awake all month, about 720 hours, past the free 100 CU-hours (about
400 hours at 0.25 CU); see the spec's decision log, 2026-12-11.

### GitHub Actions: CI and the scheduled export run

Sources: [Actions billing](https://docs.github.com/en/billing/concepts/product-billing/github-actions),
[schedule event](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows).

- The repository is public, so the standard runners are **free and unlimited**: CI on
  every push and pull request, and [`export-jobs.yml`](../.github/workflows/export-jobs.yml)
  48 times a day.
- Scheduled runs can be **delayed, or dropped, at busy times**, the start of every hour
  most of all. The export runs at 7 and 37 minutes past.
- **After 60 days without activity in the repository, GitHub turns scheduled workflows
  off.** Exports still run right after every change; only the retries of failed ones
  then wait until someone opens the app. Turn it on again under Actions > Export jobs.

### Google Calendar API

Sources: [Calendar API quotas](https://developers.google.com/workspace/calendar/api/guides/quotas),
[Calendar use limits](https://support.google.com/a/answer/2905486).

- **600 requests a minute per user** and 10,000 a minute per project, in a sliding
  window. The export runs up to four jobs at once, so a large full export could pass
  the per-user limit; the client keeps each user under **500 a minute**
  ([`rate-limit.ts`](../src/modules/google-export/rate-limit.ts)). A request Google
  refuses for its rate (403 or 429, `usageLimits`) is a temporary failure, tried again
  later.
- No daily request limit on the Standard Tier, which is free and on by default. From
  2027-04-01 every project is held to the Standard Tier unless enrolled in the paid
  Scaled Tier; we need nothing more. (The requirement from 2027-02-01 to use Google's
  MCP servers is for AI agents, not for this app.)
- Calendar's use limits block, for a few hours, someone who creates very many events or
  calendars in a short time (for example more than 60 calendars). The app creates one
  calendar per connection.

### Notifications on the phone (Web Push)

Library: [web-push](https://github.com/web-push-libs/web-push).

- Sent through the browsers' push services (Apple's for the iPhones), which cost
  nothing. A few notifications a day, one per change and device: nowhere near any
  limit a push service sets.
- Every push shows a notification: browsers stop delivering to a site whose pushes show
  nothing.
- Each send happens right after the change, in the same request's `after()`: a few
  more database queries and writes (`sendPendingPushes` claims and marks the
  notifications) and one HTTPS request per device, which add a little function time and
  Neon compute. At a few a day, a tiny part of the free limits.

## Checking actual use

All read-only:

- **Vercel:** the team's Usage page: function invocations, active CPU, memory
  (GB-hours) and data transfer this month.
- **Neon:** the project's Billing / Usage page: compute (CU-hours), storage, network
  transfer. Settings > Compute: the compute size range.
- **GitHub:** Actions > Export jobs: recent runs, and whether the workflow is enabled.
- **Google Cloud:** APIs & Services > Google Calendar API > Metrics and Quotas.
- **Upstash:** the console's QStash page: messages this day and month, and the logs.

Measured use is recorded below and in the spec's decision log when checked.

### Measured use

**2026-11-28**, on Render (the month so far; the export to Google has run since
2026-11-25):

| Service        | Used                                                                          | Limit                        |
| -------------- | ----------------------------------------------------------------------------- | ---------------------------- |
| Render         | 43.22 free instance hours (the whole workspace); 68 MB bandwidth; 14 build minutes; $0 | 750 hours; 5 GB; 500 minutes |
| Neon           | 5.41 CU-hours; 32.12 MB storage; 2.28 MB network transfer; compute 0.25–2 CU, scales to zero after 5 minutes | 100 CU-hours; 1 GB; 5 GB     |
| GitHub Actions | Export jobs: 8 runs since 2026-11-26 (one by hand), 6 succeeded; the 2 failures were before the `CRON_SECRET` repository secret was set | free                         |
| Google         | 39 Calendar API requests in 7 days; 1 error (410: deleting an event already gone, which counts as done) | 600 a minute per user        |

- **The Render workspace is shared:** three other free web services of the same owner
  run in it and share the 750 hours. So far all of them together used 43 hours.
- **GitHub ran the schedule far less often than asked:** `*/30` should be 48 runs a day,
  but it ran about every 8 hours (7 scheduled runs from 26 to 28 November). That is why Render used so
  few hours: the estimate above assumes a wake-up every 30 minutes. Exports after
  changes don't depend on it, and every page view runs what is due; only retries of
  failed exports wait longer when nobody opens the app. The schedule moves to 7 and 37
  minutes past with Phase 5; check again a few days later. If it still runs only a few
  times a day, a free external scheduler (such as cron-job.org) calling the same
  endpoint with the same secret is the fallback.

## Backups and restore

- **The last six hours:** Neon's instant restore rolls the database back to any moment
  in its six-hour history window (Neon Console > the project > Restore). Use it right
  after a mistake.
- **Anything older:** a full backup with `npm run db:backup`
  ([`scripts/backup-db.mjs`](../scripts/backup-db.mjs)). It runs `pg_dump` in Docker,
  so only Docker is needed.
  1. In `.env`, set `BACKUP_DATABASE_URL` to the production `DIRECT_URL` (Neon's
     direct, not pooled, connection string). It is never printed.
  2. `npm run db:backup` writes `backups/our-calendar-<date>.dump`. `backups/` is
     git-ignored.
  - Back up once a month, and before a risky migration.
  - **A backup is secret:** it holds the users' emails, their sessions and the export's
    refresh tokens (encrypted with `TOKEN_ENCRYPTION_KEY`). Keep it on your own
    computer only.
- **Restoring:** always into a new, empty database, never over the one the app uses.
  Check it, and only then switch the app to it.
  1. Create an empty database: Neon Console > the project > the production branch >
     Databases > New database (for example `restore_20261128`). To try a backup out,
     the local Docker database works too.
  2. Restore into it. `read -rs` takes its **direct** connection string without showing
     it or keeping it in the shell's history; `export` passes it on to Docker:

     ```sh
     read -rs RESTORE_DATABASE_URL && export RESTORE_DATABASE_URL
     docker run --rm -e RESTORE_DATABASE_URL -v "$PWD/backups:/backups" postgres:16 \
       sh -c 'pg_restore --no-owner --no-privileges --single-transaction \
              --dbname="$RESTORE_DATABASE_URL" /backups/our-calendar-<date>.dump'
     unset RESTORE_DATABASE_URL
     ```

     `--single-transaction`: the first error rolls the whole restore back, so the
     database is either fully restored or left as it was.
  3. Check it: the tables and their row counts (`user`, `event`, `event_exception`,
     `google_export_target`), and the latest events.
  4. Switch production to it. First stop everything that writes to the old database:
     disable Actions > Export jobs, and agree that nobody uses the app meanwhile, not
     even to sign in: sign-ins, saves and the exports they start all write to the
     database (a Vercel app can't be paused on Hobby). Then, in Vercel > Settings >
     Environment Variables, point `DATABASE_URL` (pooled) and `DIRECT_URL` (direct) at
     the new database, and redeploy; its build runs the migrations, which are already
     applied. Anything written before the new deployment is live is only in the old
     database: compare the latest events (`updatedAt`) in both and redo the missing ones
     in the app; a lost session only means signing in again. Check the app, then enable
     Export jobs again. Keep the old database until you are sure.

  Tested on 2026-11-28 with the local database: a backup restored into an empty
  database with the same row counts, and restoring it again into the now full database
  failed at the first object and changed nothing.
- The image is `postgres:16` because the Neon project runs Postgres 16; `pg_dump` must be
  at least as new as the server. If Neon's version is raised, raise the image too (here
  and in the script).

## Monitoring

- **The export run:** a failed run of Actions > Export jobs means the app (or its
  database) didn't answer, or the secret doesn't match. GitHub can email failed
  workflow runs (Settings > Notifications > Actions).
- **The app:** the settings page shows each user's export state, and the header links
  to it when the export needs the user. Failed exports are retried on their own.
- **Vercel:** deployments and runtime logs in the dashboard. Hobby keeps runtime logs
  for **one hour** only, so look soon after a problem, or reproduce it.
- **Neon:** the Monitoring page (1 day of history) and the usage page above.
- **Reminders:** a run that failed is logged as `Sending reminders failed:` or
  `Scheduling reminders failed:` with the message only, and the run answers 500, so
  QStash calls again. QStash's logs (3 days) show each wake and whether the app
  answered; a wake that keeps failing (401: the signing keys in Vercel don't match; 500:
  the run fails) ends in its dead-letter queue.
- **Notifications on the phone:** a send that failed is logged as `Push failed:` with the
  push service's status (never the device's address). A device the service says is
  gone is deleted on its own; its user turns notifications on again in settings.
