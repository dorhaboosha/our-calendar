import { checkCronSecret } from "@/lib/cron-secret";
import { runExportsNow } from "@/modules/google-export/trigger";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * POST /api/jobs/run, with "Authorization: Bearer <CRON_SECRET>".
 * Runs the export jobs that are due. Called every 30 minutes by GitHub Actions
 * (.github/workflows/export-jobs.yml), so retries happen even when nobody uses the app.
 */
export async function POST(request: Request) {
  const check = checkCronSecret(request.headers.get("authorization"));
  if (check === "notConfigured") {
    return Response.json({ error: "not configured" }, { status: 503, headers: NO_STORE });
  }
  if (check === "unauthorized") {
    return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }
  const ran = await runExportsNow();
  return Response.json({ ran }, { headers: NO_STORE });
}
