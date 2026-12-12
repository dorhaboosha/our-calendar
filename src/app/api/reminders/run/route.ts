import { checkCronSecret } from "@/lib/cron-secret";
import { verifyQstashSignature } from "@/modules/reminders/qstash";
import { runReminders } from "@/modules/reminders/wake";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * POST /api/reminders/run, from QStash at a reminder's time, signed (Upstash-Signature).
 * Sends the reminders that are due and schedules the next wake (spec 4.7).
 */
export async function POST(request: Request) {
  const signature = request.headers.get("upstash-signature");
  const body = await request.text();
  if (!verifyQstashSignature(signature, body)) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  const sent = await runReminders();
  return Response.json({ sent }, { headers: NO_STORE });
}

/**
 * GET /api/reminders/run, with "Authorization: Bearer <CRON_SECRET>": Vercel's daily
 * cron (vercel.json), in case a wake from QStash was lost.
 */
export async function GET(request: Request) {
  // Reading the request first also makes this run on every request (never prerendered).
  const check = checkCronSecret(request.headers.get("authorization"));
  if (check !== "ok") {
    return Response.json(
      { error: check === "notConfigured" ? "not configured" : "unauthorized" },
      { status: check === "notConfigured" ? 503 : 401, headers: NO_STORE },
    );
  }
  const sent = await runReminders();
  return Response.json({ sent }, { headers: NO_STORE });
}
