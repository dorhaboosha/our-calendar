import { getCurrentUser } from "@/modules/auth/current-user";
import { listNotifications } from "@/modules/notifications/notifications";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * GET /api/notifications
 * The signed-in user's notifications from the last 30 days, the latest first, and how
 * many are unread (spec 4.6). The bell loads it when opened and on return.
 */
export async function GET() {
  // Reading the session also makes this run on every request (never prerendered).
  const user = await getCurrentUser();
  if (!user) return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  return Response.json(await listNotifications(user.id), { headers: NO_STORE });
}
