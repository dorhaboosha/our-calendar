import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { qstashPublisher, runUrl, verifyQstashSignature } from "./qstash";

const URL = "https://calendar.example.com/api/reminders/run";
const CURRENT = "sig_current_key";
const NEXT = "sig_next_key";
const NOW = new Date("2026-12-15T07:00:00Z");
const seconds = NOW.getTime() / 1000;

beforeEach(() => {
  vi.stubEnv("BETTER_AUTH_URL", "https://calendar.example.com");
  vi.stubEnv("QSTASH_TOKEN", "qstash-token");
  vi.stubEnv("QSTASH_CURRENT_SIGNING_KEY", CURRENT);
  vi.stubEnv("QSTASH_NEXT_SIGNING_KEY", NEXT);
  vi.stubEnv("QSTASH_URL", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const b64 = (value: string | Buffer) => Buffer.from(value).toString("base64url");

/** A JWT as QStash signs it, with claims for this URL and body unless overridden. */
function sign(body: string, key = CURRENT, claims: Record<string, unknown> = {}) {
  const header = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64(
    JSON.stringify({
      iss: "Upstash",
      sub: URL,
      exp: seconds + 300,
      nbf: seconds,
      iat: seconds,
      jti: "jwt_1",
      body: b64(createHash("sha256").update(body).digest()),
      ...claims,
    }),
  );
  const mac = createHmac("sha256", key).update(`${header}.${payload}`).digest("base64url");
  return `${header}.${payload}.${mac}`;
}

describe("runUrl", () => {
  it("is the run route at the app's https address, or null without one", () => {
    expect(runUrl()).toBe(URL);
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
    expect(runUrl()).toBeNull();
  });
});

describe("verifyQstashSignature", () => {
  it("takes a signature by the current or the next key, for this body", () => {
    expect(verifyQstashSignature(sign(""), "", NOW)).toBe(true);
    expect(verifyQstashSignature(sign("", NEXT), "", NOW)).toBe(true);
    expect(verifyQstashSignature(sign("hello"), "hello", NOW)).toBe(true);
  });

  it("refuses another key, another body, a changed payload or no signature", () => {
    expect(verifyQstashSignature(sign("", "someone_else"), "", NOW)).toBe(false);
    expect(verifyQstashSignature(sign("hello"), "hello!", NOW)).toBe(false);
    const [header, , mac] = sign("").split(".");
    const forged = b64(JSON.stringify({ iss: "Upstash", sub: URL, exp: seconds + 300, nbf: 0 }));
    expect(verifyQstashSignature(`${header}.${forged}.${mac}`, "", NOW)).toBe(false);
    expect(verifyQstashSignature(null, "", NOW)).toBe(false);
    expect(verifyQstashSignature("not-a-jwt", "", NOW)).toBe(false);
  });

  it("refuses another address, another issuer, or another algorithm", () => {
    expect(
      verifyQstashSignature(sign("", CURRENT, { sub: "https://evil.example/x" }), "", NOW),
    ).toBe(false);
    expect(verifyQstashSignature(sign("", CURRENT, { iss: "Someone" }), "", NOW)).toBe(false);
    const payload = sign("").split(".")[1];
    const header = b64(JSON.stringify({ alg: "none", typ: "JWT" }));
    const mac = createHmac("sha256", CURRENT).update(`${header}.${payload}`).digest("base64url");
    expect(verifyQstashSignature(`${header}.${payload}.${mac}`, "", NOW)).toBe(false);
  });

  it("only in its time window, with half a minute of leeway", () => {
    const expired = sign("", CURRENT, { exp: seconds - 31 });
    expect(verifyQstashSignature(expired, "", NOW)).toBe(false);
    expect(verifyQstashSignature(sign("", CURRENT, { exp: seconds - 29 }), "", NOW)).toBe(true);
    expect(verifyQstashSignature(sign("", CURRENT, { nbf: seconds + 31 }), "", NOW)).toBe(false);
  });

  it("refuses everything when the keys or the address aren't set", () => {
    const signature = sign("");
    vi.stubEnv("QSTASH_CURRENT_SIGNING_KEY", "");
    vi.stubEnv("QSTASH_NEXT_SIGNING_KEY", "");
    expect(verifyQstashSignature(signature, "", NOW)).toBe(false);
    vi.stubEnv("QSTASH_CURRENT_SIGNING_KEY", CURRENT);
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
    expect(verifyQstashSignature(signature, "", NOW)).toBe(false);
  });
});

describe("qstashPublisher", () => {
  it("asks QStash in Frankfurt to call the run route, not before the time", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 201 }));
    await qstashPublisher(fetchImpl as unknown as typeof fetch)!(
      new Date("2026-12-15T07:00:00.400Z"),
    );
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://qstash-eu-central-1.upstash.io/v2/publish/${URL}`);
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      Authorization: "Bearer qstash-token",
      "Upstash-Not-Before": String(
        Math.ceil(new Date("2026-12-15T07:00:00.400Z").getTime() / 1000),
      ),
    });
    expect(init.body).toBeUndefined();
  });

  it("uses QSTASH_URL when set, and fails on a refusal without the token in the message", async () => {
    vi.stubEnv("QSTASH_URL", "https://qstash-us-east-1.upstash.io/");
    const fetchImpl = vi.fn(async () => new Response("no", { status: 401 }));
    const publish = qstashPublisher(fetchImpl as unknown as typeof fetch)!;
    await expect(publish(NOW)).rejects.toThrow("QStash publish failed: 401");
    const [url] = fetchImpl.mock.calls[0] as unknown as [string];
    expect(url.startsWith("https://qstash-us-east-1.upstash.io/v2/publish/")).toBe(true);
  });

  it("is off without a token or an https address", () => {
    vi.stubEnv("QSTASH_TOKEN", "");
    expect(qstashPublisher()).toBeNull();
    vi.stubEnv("QSTASH_TOKEN", "qstash-token");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
    expect(qstashPublisher()).toBeNull();
  });
});
