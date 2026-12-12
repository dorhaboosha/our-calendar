// Upstash QStash (spec 4.7): asked to call /api/reminders/run at the next reminder's
// time, so the app (and Neon) wakes only when there is something to send. QStash gets
// only that time and the address: no event, no user. Plain fetch and node:crypto, no
// SDK, like the Google client.
//
// Configured by QSTASH_TOKEN (to ask), QSTASH_CURRENT_SIGNING_KEY and
// QSTASH_NEXT_SIGNING_KEY (to check that a call came from QStash), and optionally
// QSTASH_URL (Frankfurt by default, next to the app and Neon). The address it calls is
// BETTER_AUTH_URL's; QStash reaches only a public https address, so without one
// (local development) nothing is asked.

import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** The route QStash calls. */
export const RUN_PATH = "/api/reminders/run";
/** The furthest ahead QStash's free plan schedules a message. */
export const MAX_DELAY_DAYS = 7;
const DEFAULT_QSTASH_URL = "https://qstash-eu-central-1.upstash.io";
/** Leeway for the clocks of QStash and the app. */
const CLOCK_LEEWAY_SECONDS = 30;

/** Where the app's run route is: QStash calls it, and its signature names it. */
export function runUrl(): string | null {
  const base = process.env.BETTER_AUTH_URL;
  if (!base?.startsWith("https://")) return null;
  return new URL(RUN_PATH, base).toString();
}

/** Asks QStash to call the run route at a time. Throws if QStash refuses. */
export type WakePublisher = (at: Date) => Promise<void>;

/** The QStash publisher, or null if QStash isn't set up. */
export function qstashPublisher(fetchImpl: typeof fetch = fetch): WakePublisher | null {
  const token = process.env.QSTASH_TOKEN;
  const destination = runUrl();
  if (!token || !destination) return null;
  const base = (process.env.QSTASH_URL || DEFAULT_QSTASH_URL).replace(/\/+$/, "");
  return async (at) => {
    const response = await fetchImpl(`${base}/v2/publish/${destination}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        // Not before this second (Unix time); QStash calls then, or soon after.
        "Upstash-Not-Before": String(Math.ceil(at.getTime() / 1000)),
      },
      signal: AbortSignal.timeout(10_000),
    });
    // Never the token: only the status.
    if (!response.ok) throw new Error(`QStash publish failed: ${response.status}`);
  };
}

type Claims = { iss?: unknown; sub?: unknown; exp?: unknown; nbf?: unknown; body?: unknown };

const base64url = (data: Buffer) => data.toString("base64url");
const unpadded = (value: string) => value.replace(/=+$/, "");

/**
 * Whether a request came from QStash: the Upstash-Signature header is a JWT signed
 * (HMAC SHA-256) with the current or the next signing key, for this route's address,
 * in its time window, and for exactly this body. False if the keys aren't set.
 */
export function verifyQstashSignature(
  signature: string | null,
  body: string,
  now: Date = new Date(),
): boolean {
  const keys = [process.env.QSTASH_CURRENT_SIGNING_KEY, process.env.QSTASH_NEXT_SIGNING_KEY].filter(
    (key): key is string => Boolean(key),
  );
  const url = runUrl();
  if (!signature || keys.length === 0 || !url) return false;
  const parts = signature.split(".");
  if (parts.length !== 3) return false;
  const [header, payload, mac] = parts;

  const signed = keys.some((key) => {
    const expected = Buffer.from(
      base64url(createHmac("sha256", key).update(`${header}.${payload}`).digest()),
    );
    const given = Buffer.from(unpadded(mac));
    return expected.length === given.length && timingSafeEqual(expected, given);
  });
  if (!signed) return false;

  let claims: Claims;
  try {
    const decodedHeader = JSON.parse(Buffer.from(header, "base64url").toString("utf8")) as {
      alg?: unknown;
    };
    if (decodedHeader.alg !== "HS256") return false;
    claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Claims;
  } catch {
    return false;
  }
  const seconds = now.getTime() / 1000;
  const bodyHash = base64url(createHash("sha256").update(body).digest());
  return (
    claims.iss === "Upstash" &&
    claims.sub === url &&
    typeof claims.exp === "number" &&
    seconds <= claims.exp + CLOCK_LEEWAY_SECONDS &&
    typeof claims.nbf === "number" &&
    seconds >= claims.nbf - CLOCK_LEEWAY_SECONDS &&
    typeof claims.body === "string" &&
    unpadded(claims.body) === unpadded(bodyHash)
  );
}
