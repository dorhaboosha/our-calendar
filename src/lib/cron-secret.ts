import { createHash, timingSafeEqual } from "node:crypto";

/** A shorter CRON_SECRET is treated as not set: it would be too easy to guess. */
const MIN_SECRET_LENGTH = 32;

/**
 * Checks "Authorization: Bearer <CRON_SECRET>", as GitHub Actions and Vercel's cron send
 * it. Compared in constant time; hashing first makes both sides the same length.
 */
export function checkCronSecret(header: string | null): "ok" | "notConfigured" | "unauthorized" {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < MIN_SECRET_LENGTH) return "notConfigured";
  if (!header?.startsWith("Bearer ")) return "unauthorized";
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(header.slice("Bearer ".length)), digest(secret))
    ? "ok"
    : "unauthorized";
}
