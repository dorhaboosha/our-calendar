import type { Page } from "@playwright/test";
import { db, expect, insertEvent, insertNotification, test } from "./fixtures";

// The bell (spec 4.6): the other user's changes, unread first counted, the list marked
// read when opened, and a notification opening its event in the calendar. The events
// are in December 2026, after the browser's fixed today (Thursday 5 November 2026, as in
// the other files): with the real clock, the calendar leaves today's date out of the URL.
const NOW = new Date("2026-11-05T09:20:00+02:00");

const YOGA = {
  title: "יוגה",
  owner: "maayan" as const,
  category: "personal",
  start: "2026-12-10T18:00:00+02:00",
  end: "2026-12-10T19:00:00+02:00",
};
const YOGA_DETAILS = {
  title: "יוגה",
  owner: "maayan",
  category: "personal",
  isAllDay: false,
  start: "2026-12-10T16:00:00.000Z",
  end: "2026-12-10T17:00:00.000Z",
  timezone: "Asia/Jerusalem",
  rrule: null,
  changed: [],
};

const bell = (page: Page) => page.getByRole("button", { name: /^התראות/ });
const list = (page: Page) => page.getByRole("dialog", { name: "התראות" });

async function maayanAddedYoga() {
  const eventId = await insertEvent(YOGA);
  await insertNotification({
    recipient: "dor",
    actor: "maayan",
    kind: "CREATED",
    eventId,
    details: YOGA_DETAILS,
  });
  return eventId;
}

async function readAtOf(eventId: string) {
  const { rows } = await db.query('SELECT "readAt" FROM "notification" WHERE "eventId" = $1', [
    eventId,
  ]);
  return rows.map((row) => row.readAt);
}

test.beforeEach(async ({ page, signInAs }) => {
  await page.clock.setFixedTime(NOW);
  await signInAs("maayan");
  await signInAs("dor");
});

test("the bell counts what's new; opening the list shows it and marks it read", async ({
  page,
}) => {
  const eventId = await maayanAddedYoga();
  await page.goto("/?view=month&date=2026-12-01");
  await expect(bell(page)).toHaveAccessibleName("התראות, 1 חדשה");
  await expect(page.getByTestId("notification-count")).toHaveText("1");

  await bell(page).click();
  const item = list(page).getByRole("link", { name: /יוגה/ });
  await expect(item).toContainText("מעיין · אירוע חדש · חדש");
  await expect(item).toContainText("יום חמישי, 10.12");
  await expect(bell(page)).toHaveAccessibleName("התראות");
  await expect(page.getByTestId("notification-count")).toBeHidden();
  await expect.poll(() => readAtOf(eventId)).not.toEqual([null]);

  // Closed and opened again: read, so no longer marked new.
  await page.keyboard.press("Escape");
  await expect(list(page)).toBeHidden();
  await bell(page).click();
  await expect(list(page).getByRole("link", { name: /יוגה/ })).not.toContainText("אירוע חדש · חדש");
});

test("a notification opens its event, on the calendar and from another page", async ({ page }) => {
  await maayanAddedYoga();

  // On the calendar, already showing its date.
  await page.goto("/?view=month&date=2026-12-01");
  await bell(page).click();
  await list(page).getByRole("link", { name: /יוגה/ }).click();
  await expect(list(page)).toBeHidden();
  const details = page.getByRole("dialog", { name: "יוגה" });
  await expect(details).toBeVisible();
  await details.getByRole("button", { name: "סגירה" }).first().click();
  await expect(details).toBeHidden();

  // On the calendar, at another month: it goes to the date first.
  await page.goto("/?view=week&date=2026-11-05");
  await bell(page).click();
  await list(page).getByRole("link", { name: /יוגה/ }).click();
  await expect(page.getByRole("dialog", { name: "יוגה" })).toBeVisible();
  await expect(page).toHaveURL(/date=2026-12-10/);
  await page
    .getByRole("dialog", { name: "יוגה" })
    .getByRole("button", { name: "סגירה" })
    .first()
    .click();

  // From settings: a link to the calendar, which opens the event, then forgets it.
  await page.goto("/settings");
  await bell(page).click();
  await list(page).getByRole("link", { name: /יוגה/ }).click();
  await expect(page.getByRole("dialog", { name: "יוגה" })).toBeVisible();
  await expect(page).toHaveURL(/date=2026-12-10/);
  await details.getByRole("button", { name: "סגירה" }).first().click();
  await expect(details).toBeHidden();
  await expect(page).not.toHaveURL(/event=/);

  // The same from settings opened inside the app: the calendar visited before is kept.
  await page.getByRole("banner").getByRole("link", { name: "הגדרות" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await bell(page).click();
  await list(page).getByRole("link", { name: /יוגה/ }).click();
  await expect(details).toBeVisible();
});

test("a notification opens an event added after the calendar loaded", async ({ page }) => {
  await page.goto("/?view=month&date=2026-12-01");
  await expect(page.getByTestId("calendar").getByRole("tab", { name: "חודש" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await maayanAddedYoga();
  await bell(page).click();
  await list(page).getByRole("link", { name: /יוגה/ }).click();
  await expect(page.getByRole("dialog", { name: "יוגה" })).toBeVisible();
});

test("a deletion says what was deleted, with nothing to open", async ({ page }) => {
  const eventId = await insertEvent(YOGA);
  await db.query('UPDATE "event" SET "deletedAt" = now() WHERE id = $1', [eventId]);
  await insertNotification({
    recipient: "dor",
    actor: "maayan",
    kind: "DELETED",
    eventId,
    details: YOGA_DETAILS,
  });
  await page.goto("/settings");
  await bell(page).click();
  await expect(list(page).getByText("מעיין · נמחק")).toBeVisible();
  await expect(list(page).getByText("יוגה", { exact: true })).toBeVisible();
  await expect(list(page).getByRole("link")).toHaveCount(0);
});

test("nothing yet: the list says so", async ({ page }) => {
  await page.goto("/settings");
  await expect(bell(page)).toHaveAccessibleName("התראות");
  await bell(page).click();
  await expect(list(page).getByText("אין התראות מ-30 הימים האחרונים.")).toBeVisible();
});

test("a change made in the app reaches the other user's bell, not one's own", async ({
  page,
  signInAs,
}) => {
  await page.goto("/?view=month&date=2026-12-01");
  await page.getByRole("button", { name: "אירוע חדש" }).click();
  const form = page.getByRole("dialog", { name: "אירוע חדש" });
  await form.getByLabel("כותרת", { exact: true }).fill("ארוחת ערב");
  await form.getByRole("button", { name: "שמירה" }).click();
  await expect(form).toBeHidden();
  await page.reload();
  await expect(bell(page)).toHaveAccessibleName("התראות");

  await signInAs("maayan");
  await page.reload();
  await expect(bell(page)).toHaveAccessibleName("התראות, 1 חדשה");
  await bell(page).click();
  await expect(list(page).getByRole("link", { name: /ארוחת ערב/ })).toContainText(
    "דור · אירוע חדש",
  );
});

test("coming back to the app loads new notifications", async ({ page }) => {
  await page.goto("/settings");
  await expect(bell(page)).toHaveAccessibleName("התראות");
  await maayanAddedYoga();
  // Until the page's code has loaded, nothing listens yet: try again until it does.
  await expect(async () => {
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(bell(page)).toHaveAccessibleName("התראות, 1 חדשה", { timeout: 1000 });
  }).toPass();
});
