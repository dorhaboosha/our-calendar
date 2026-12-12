import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The route that wakes reminders (spec 4.7): from QStash only with its signature, from
// Vercel's cron only with CRON_SECRET.

const runReminders = vi.fn(async () => ({ sent: 2, ok: true }));
vi.mock("@/modules/reminders/wake", () => ({ runReminders }));

const { GET, POST } = await import("@/app/api/reminders/run/route");

const SECRET = "a".repeat(40);
const KEY = "sig_current_key";
const URL = "https://calendar.example.com/api/reminders/run";

beforeEach(() => {
  vi.stubEnv("BETTER_AUTH_URL", "https://calendar.example.com");
  vi.stubEnv("QSTASH_CURRENT_SIGNING_KEY", KEY);
  vi.stubEnv("QSTASH_NEXT_SIGNING_KEY", "sig_next_key");
  vi.stubEnv("CRON_SECRET", SECRET);
});

afterEach(() => {
  vi.unstubAllEnvs();
  runReminders.mockClear();
});

const b64 = (value: string | Buffer) => Buffer.from(value).toString("base64url");

function sign(body: string, key = KEY) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64(
    JSON.stringify({
      iss: "Upstash",
      sub: URL,
      exp: now + 300,
      nbf: now,
      iat: now,
      jti: "jwt_1",
      body: b64(createHash("sha256").update(body).digest()),
    }),
  );
  return `${header}.${payload}.${createHmac("sha256", key).update(`${header}.${payload}`).digest("base64url")}`;
}

const post = (headers: Record<string, string>, body = "") =>
  POST(new Request("http://localhost:3000/api/reminders/run", { method: "POST", headers, body }));
const get = (headers: Record<string, string>) =>
  GET(new Request("http://localhost:3000/api/reminders/run", { headers }));

describe("POST /api/reminders/run (QStash)", () => {
  it("runs the reminders with QStash's signature", async () => {
    const response = await post({ "upstash-signature": sign("") });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sent: 2 });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(runReminders).toHaveBeenCalledOnce();
  });

  it.each([
    ["no signature", {}],
    ["another key", { "upstash-signature": sign("", "someone_else") }],
    ["the cron secret instead", { authorization: `Bearer ${SECRET}` }],
  ])("refuses %s, and runs nothing", async (_, headers) => {
    const response = await post(headers);
    expect(response.status).toBe(401);
    expect(runReminders).not.toHaveBeenCalled();
  });

  it("answers 500 when the run failed, so QStash calls again", async () => {
    runReminders.mockResolvedValueOnce({ sent: 0, ok: false });
    const response = await post({ "upstash-signature": sign("") });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ sent: 0, error: "failed" });
  });

  it("refuses a signature for another body", async () => {
    const response = await post({ "upstash-signature": sign("") }, "something");
    expect(response.status).toBe(401);
    expect(runReminders).not.toHaveBeenCalled();
  });
});

describe("GET /api/reminders/run (Vercel's daily cron)", () => {
  it("runs the reminders with CRON_SECRET", async () => {
    const response = await get({ authorization: `Bearer ${SECRET}` });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sent: 2 });
    expect(runReminders).toHaveBeenCalledOnce();
  });

  it("refuses a wrong secret, or a QStash signature", async () => {
    expect((await get({ authorization: `Bearer ${"b".repeat(40)}` })).status).toBe(401);
    expect((await get({ "upstash-signature": sign("") })).status).toBe(401);
    expect(runReminders).not.toHaveBeenCalled();
  });

  it("answers 503 when CRON_SECRET isn't set", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await get({ authorization: `Bearer ${SECRET}` })).status).toBe(503);
    expect(runReminders).not.toHaveBeenCalled();
  });
});
