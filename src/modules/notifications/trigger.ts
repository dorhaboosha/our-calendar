// When notifications go to the phones: right after the change that made them, once the
// response is sent (Next's after()), like the export (google-export/trigger.ts). There is
// no later run: a notification not sent then stays in the bell only.

import "server-only";
import { after } from "next/server";
import { sendPendingPushes } from "./push";

/** Sends the new notifications after the response. Outside a request, nothing runs. */
export function pushSoon() {
  try {
    after(() => sendPendingPushes());
  } catch {
    // Not in a request.
  }
}
