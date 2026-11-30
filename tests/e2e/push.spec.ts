import type { Page } from "@playwright/test";
import { db, expect, test } from "./fixtures";

// Notifications on the phone, in settings (spec 4.6). The browser's push service can't
// be reached from tests, so where a subscription is needed, the browser's service
// worker is replaced by a pretend one that gives a subscription of the shape a real
// browser gives.

const ENDPOINT = "https://fcm.googleapis.com/fcm/send/e2e-device";
const section = (page: Page) => page.getByRole("region", { name: "התראות לטלפון" });

/** A pretend service worker and push manager; permission is answered with `answer`. */
async function pretendPush(page: Page, answer: NotificationPermission) {
  await page.addInitScript(
    ({ endpoint, answer }) => {
      let current: unknown = null;
      const subscription = {
        endpoint,
        toJSON: () => ({ endpoint, keys: { p256dh: "BE2E-p256dh-key", auth: "e2e-auth" } }),
        unsubscribe: async () => {
          current = null;
          return true;
        },
      };
      const registration = {
        pushManager: {
          getSubscription: async () => current,
          subscribe: async () => (current = subscription),
        },
      };
      Object.defineProperty(Navigator.prototype, "serviceWorker", {
        get: () => ({
          register: async () => registration,
          getRegistration: async () => registration,
          ready: Promise.resolve(registration),
        }),
      });
      Notification.requestPermission = async () => answer;
    },
    { endpoint: ENDPOINT, answer },
  );
}

async function devices() {
  const { rows } = await db.query(
    `SELECT s.endpoint, u."configKey" FROM "push_subscription" s JOIN "user" u ON u.id = s."userId"`,
  );
  return rows;
}

test.beforeEach(async ({ signInAs }) => {
  await signInAs("dor");
});

test("the service worker is served fresh, for notifications only", async ({ request }) => {
  const response = await request.get("/sw.js");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("application/javascript");
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect(response.headers()["content-security-policy"]).toContain("default-src 'self'");
  expect(await response.text()).toContain('addEventListener("push"');
});

test("off at first; turning on keeps this device for the user, turning off forgets it", async ({
  page,
}) => {
  await pretendPush(page, "granted");
  await page.goto("/settings");
  await expect(section(page).getByText("כבויות במכשיר הזה.")).toBeVisible();

  await section(page).getByRole("button", { name: "הפעלת התראות במכשיר הזה" }).click();
  await expect(section(page).getByText("פועלות במכשיר הזה.")).toBeVisible();
  await expect(section(page).getByRole("button", { name: "שליחת התראת ניסיון" })).toBeVisible();
  expect(await devices()).toEqual([{ endpoint: ENDPOINT, configKey: "dor" }]);

  await section(page).getByRole("button", { name: "כיבוי ההתראות במכשיר הזה" }).click();
  await expect(section(page).getByText("כבויות במכשיר הזה.")).toBeVisible();
  expect(await devices()).toEqual([]);
});

test("permission refused: says how to allow it", async ({ page }) => {
  await pretendPush(page, "denied");
  await page.goto("/settings");
  await section(page).getByRole("button", { name: "הפעלת התראות במכשיר הזה" }).click();
  await expect(section(page).getByText(/ההתראות חסומות במכשיר הזה/)).toBeVisible();
  expect(await devices()).toEqual([]);
});

test.describe("an iPhone, in Safari rather than the installed app", () => {
  test.use({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  });

  test("says to install it on the home screen first", async ({ page }) => {
    // Safari outside the installed app has no push.
    await page.addInitScript(() => {
      delete (window as { PushManager?: unknown }).PushManager;
    });
    await page.goto("/settings");
    await expect(section(page).getByText(/רק מהאפליקציה שבמסך הבית/)).toBeVisible();
    await expect(section(page).getByRole("button")).toHaveCount(0);
  });
});
