import { checkCronSecret } from "@/lib/cron-secret";
import { verifyQstashSignature } from "@/modules/reminders/qstash";
import { runReminders } from "@/modules/reminders/wake";

const NO_STORE = { "Cache-Control": "no-store" };

/** A failed run answers 500, so QStash calls again (3 retries) and the cron's log shows it. */
async function run() {
  const { sent, ok } = await runReminders();
  return Response.json(ok ? { sent } : { sent, error: "failed" }, {
    status: ok ? 200 : 500,
    headers: NO_STORE,
  });
}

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
  return run();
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
  return run();
}
