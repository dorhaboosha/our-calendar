"use server";

import { requireUser } from "@/modules/auth/current-user";
import {
  deletePushSubscription,
  parseSubscription,
  savePushSubscription,
  sendTestPush,
  vapidKeys,
} from "@/modules/notifications/push";

// Turning notifications on the phone on and off, for the device the settings page is
// open on (spec 4.6). Always the signed-in user's own devices.

/** Keeps this device for the user. False if it isn't a subscription we keep. */
export async function subscribePushAction(subscription: unknown): Promise<boolean> {
  const user = await requireUser();
  const device = parseSubscription(subscription);
  if (!device || !vapidKeys()) return false;
  await savePushSubscription(user.id, device);
  return true;
}

/** Forgets this device (turned off). */
export async function unsubscribePushAction(endpoint: unknown): Promise<void> {
  const user = await requireUser();
  if (typeof endpoint === "string" && endpoint.length <= 1000) {
    await deletePushSubscription(user.id, endpoint);
  }
}

/** A test notification to the user's devices: how many got it (null: push is off). */
export async function sendTestPushAction(): Promise<number | null> {
  const user = await requireUser();
  return sendTestPush(user.id);
}
