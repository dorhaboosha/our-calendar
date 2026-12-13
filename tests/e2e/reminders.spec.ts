import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { db, expect, insertEvent, test } from "./fixtures";

// Choosing one's reminders (spec 4.7): in the form of a new event, and in any event's
// details. The clock is Thursday 5 November 2026, 09:20 in Israel; Dor is signed in.
const NOW = new Date("2026-11-05T09:20:00+02:00");

let dorId: string;
let maayanId: string;

test.beforeEach(async ({ page, signInAs }) => {
  await page.clock.setFixedTime(NOW);
  maayanId = (await signInAs("maayan")).id;
  dorId = (await signInAs("dor")).id;
});

const calendar = (page: Page) => page.getByTestId("calendar");
const newEvent = (page: Page) => page.getByRole("dialog", { name: "אירוע חדש" });
const details = (page: Page, title: string) => page.getByRole("dialog", { name: title });

async function remindersOf(userId: string, eventId?: string): Promise<number[]> {
  const { rows } = await db.query(
    `SELECT "minutesBefore" FROM "reminder" WHERE "userId" = $1 ${eventId ? `AND "eventId" = $2` : ""}
      ORDER BY "minutesBefore"`,
    eventId ? [userId, eventId] : [userId],
  );
  return rows.map((row) => row.minutesBefore as number);
}

async function addReminder(userId: string, eventId: string, minutesBefore: number) {
  await db.query(
    `INSERT INTO "reminder" (id, "userId", "eventId", "minutesBefore") VALUES ($1, $2, $3, $4)`,
    [randomUUID(), userId, eventId, minutesBefore],
  );
}

async function openDetails(page: Page, title: string) {
  await calendar(page)
    .getByRole("button", { name: new RegExp(title) })
    .first()
    .click();
  await expect(details(page, title)).toBeVisible();
}

test("a new event with reminders from the list and a free time", async ({ page }) => {
  await page.goto("/?view=month");
  await page.getByRole("button", { name: "אירוע חדש" }).click();
  const form = newEvent(page);
  await form.getByLabel("כותרת", { exact: true }).fill("רופא שיניים");

  const add = form.getByRole("combobox", { name: "תזכורות" });
  await add.selectOption({ label: "יום לפני" });
  await add.selectOption({ label: "זמן אחר…" });
  await form.getByRole("spinbutton", { name: "כמה" }).fill("2");
  await form.getByRole("combobox", { name: "יחידה" }).selectOption({ label: "שעות" });
  await form.getByRole("button", { name: "הוספה" }).click();

  const chosen = form.getByRole("list", { name: "תזכורות" });
  await expect(chosen.getByRole("listitem")).toHaveText(["שעתיים לפני", "יום לפני"]);
  // A time already chosen isn't offered again.
  await expect(add.locator("option", { hasText: "יום לפני" })).toHaveCount(0);

  await form.getByRole("button", { name: "שמירה" }).click();
  await expect(form).toBeHidden();
  await expect(calendar(page).getByText("רופא שיניים", { exact: true })).toBeVisible();
  expect(await remindersOf(dorId)).toEqual([120, 1440]);
  expect(await remindersOf(maayanId)).toEqual([]);
});

test("a free time beyond 4 weeks is refused, and removing one before saving", async ({ page }) => {
  await page.goto("/?view=month");
  await page.getByRole("button", { name: "אירוע חדש" }).click();
  const form = newEvent(page);
  await form.getByLabel("כותרת", { exact: true }).fill("טיסה");
  const add = form.getByRole("combobox", { name: "תזכורות" });
  await add.selectOption({ label: "זמן אחר…" });
  await form.getByRole("spinbutton", { name: "כמה" }).fill("5");
  await form.getByRole("combobox", { name: "יחידה" }).selectOption({ label: "שבועות" });
  await form.getByRole("button", { name: "הוספה" }).click();
  await expect(form.getByText("יש לכתוב מספר שלם, עד 4 שבועות לפני.")).toBeVisible();
  await form.getByRole("button", { name: "ביטול הזמן האחר" }).click();
  await expect(form.getByRole("spinbutton", { name: "כמה" })).toBeHidden();

  await add.selectOption({ label: "שבוע לפני" });
  await add.selectOption({ label: "שעה לפני" });
  await form.getByRole("button", { name: "הסרת התזכורת: שבוע לפני" }).click();
  await expect(form.getByRole("list", { name: "תזכורות" }).getByRole("listitem")).toHaveText([
    "שעה לפני",
  ]);
  await form.getByRole("button", { name: "שמירה" }).click();
  await expect(form).toBeHidden();
  expect(await remindersOf(dorId)).toEqual([60]);
});

test("the details show one's own reminders, and change them at once", async ({ page }) => {
  const dentist = await insertEvent({
    title: "רופא שיניים",
    owner: "dor",
    category: "personal",
    start: "2026-11-05T10:00:00+02:00",
    end: "2026-11-05T11:00:00+02:00",
  });
  await addReminder(dorId, dentist, 60);
  await addReminder(maayanId, dentist, 1440);

  await page.goto("/?view=month");
  await openDetails(page, "רופא שיניים");
  const dialog = details(page, "רופא שיניים");
  const mine = dialog.getByRole("list", { name: "התזכורות שלי" });
  // Maayan's reminder ("יום לפני") isn't Dor's to see.
  await expect(mine.getByRole("listitem")).toHaveText(["שעה לפני"]);
  await expect(dialog.getByText("רק לך, בפעמון ובטלפון.")).toBeVisible();

  await dialog.getByRole("button", { name: "הסרת התזכורת: שעה לפני" }).click();
  await expect(mine).toBeHidden();
  await dialog
    .getByRole("combobox", { name: "התזכורות שלי" })
    .selectOption({ label: "15 דקות לפני" });
  await expect(mine.getByRole("listitem")).toHaveText(["15 דקות לפני"]);
  await expect.poll(() => remindersOf(dorId, dentist)).toEqual([15]);
  expect(await remindersOf(maayanId, dentist)).toEqual([1440]);

  // Saved: still there after closing and opening again, and after a reload.
  await dialog.getByRole("button", { name: "סגירה" }).click();
  await openDetails(page, "רופא שיניים");
  await expect(
    details(page, "רופא שיניים").getByRole("list", { name: "התזכורות שלי" }).getByRole("listitem"),
  ).toHaveText(["15 דקות לפני"]);
  await page.reload();
  await openDetails(page, "רופא שיניים");
  await expect(
    details(page, "רופא שיניים").getByRole("list", { name: "התזכורות שלי" }).getByRole("listitem"),
  ).toHaveText(["15 דקות לפני"]);
});

test("an all-day event offers whole days, at 09:00", async ({ page }) => {
  await insertEvent({
    title: "יום הולדת",
    owner: "shared",
    category: "couple",
    startDate: "2026-11-12",
    endDate: "2026-11-13",
  });
  await page.goto("/?view=month");
  await openDetails(page, "יום הולדת");
  const dialog = details(page, "יום הולדת");
  const add = dialog.getByRole("combobox", { name: "התזכורות שלי" });
  await expect(add.locator("option")).toHaveText([
    "הוספת תזכורת",
    "ביום האירוע, 09:00",
    "יום לפני, 09:00",
    "יומיים לפני, 09:00",
    "שבוע לפני, 09:00",
    "זמן אחר…",
  ]);
  await expect(
    dialog.getByText("רק לך, בפעמון ובטלפון. ביום שלם, מ-09:00 ביום הראשון."),
  ).toBeVisible();
});

test("up to 5 reminders for an event", async ({ page }) => {
  const dentist = await insertEvent({
    title: "רופא שיניים",
    owner: "dor",
    category: "personal",
    start: "2026-11-05T10:00:00+02:00",
    end: "2026-11-05T11:00:00+02:00",
  });
  for (const minutes of [0, 15, 60, 180]) await addReminder(dorId, dentist, minutes);
  await page.goto("/?view=month");
  await openDetails(page, "רופא שיניים");
  const dialog = details(page, "רופא שיניים");
  await dialog.getByRole("combobox", { name: "התזכורות שלי" }).selectOption({ label: "יום לפני" });
  await expect(dialog.getByText("אפשר עד 5 תזכורות לאירוע.")).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "התזכורות שלי" })).toBeDisabled();
  await expect.poll(() => remindersOf(dorId, dentist)).toEqual([0, 15, 60, 180, 1440]);
});

test("on a phone: in the details and in the new event's form @mobile", async ({ page }) => {
  test.skip(test.info().project.name !== "mobile", "phone only");
  const dentist = await insertEvent({
    title: "רופא שיניים",
    owner: "dor",
    category: "personal",
    start: "2026-11-05T10:00:00+02:00",
    end: "2026-11-05T11:00:00+02:00",
  });
  await addReminder(dorId, dentist, 60);
  await addReminder(dorId, dentist, 1440);
  await page.goto("/?view=day");
  await openDetails(page, "רופא שיניים");
  const dialog = details(page, "רופא שיניים");
  const remove = dialog.getByRole("button", { name: "הסרת התזכורת: שעה לפני" });
  await expect(remove).toBeVisible();
  // Polled: the dialog scales in, so it is a little smaller for a moment while opening.
  await expect
    .poll(async () => {
      const box = (await remove.boundingBox())!;
      return Math.min(box.width, box.height);
    })
    .toBeGreaterThanOrEqual(44);
  if (process.env.E2E_SCREENSHOTS) {
    await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/mobile-reminders-details.png` });
  }
  await dialog.getByRole("button", { name: "סגירה" }).click();

  await page.getByRole("button", { name: "אירוע חדש" }).click();
  const form = newEvent(page);
  await form.getByRole("combobox", { name: "תזכורות" }).selectOption({ label: "יום לפני" });
  await expect(form.getByRole("list", { name: "תזכורות" }).getByRole("listitem")).toHaveText([
    "יום לפני",
  ]);
  if (process.env.E2E_SCREENSHOTS) {
    await page.screenshot({ path: `${process.env.E2E_SCREENSHOTS}/mobile-reminders-form.png` });
  }
});
