import { connection } from "next/server";

// A health check: the app is up and answering. It doesn't touch the database: an
// uptime monitor may call it often (Render, the earlier host, did every few seconds),
// and a query each time would keep Neon's compute from scaling to zero, using up the
// free plan's compute hours (docs/operations.md). Public, so it reveals nothing but ok.
export async function GET() {
  // Run on every request. Without request-time data, Cache Components would
  // prerender this handler once at build time.
  await connection();
  return Response.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
}
