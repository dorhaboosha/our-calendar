"use client";

import { Button, HStack, Stack, Text } from "@chakra-ui/react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { sendTestPushAction, subscribePushAction, unsubscribePushAction } from "./push-actions";

/** Where notifications on the phone stand on this device. */
type State = "checking" | "notConfigured" | "unsupported" | "iosInstall" | "denied" | "off" | "on";

/** The VAPID public key as the browser wants it. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4))
    .replace(/-/g, "+")
    .replace(/_/g, "/");
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function isIPhone() {
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    // An iPad says it is a Mac, but has a touch screen.
    (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1)
  );
}

function isInstalled() {
  return (
    matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** This device's subscription, if notifications are on here. */
async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/**
 * Notifications on the phone, for the device this page is open on (spec 4.6): their
 * state here, turning them on and off, and a test notification. publicKey is null when
 * push isn't set up on the server.
 */
export function PushSettings({ publicKey }: { publicKey: string | null }) {
  const t = useTranslations("settings.push");
  const [state, setState] = useState<State>("checking");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const decide = async (): Promise<State> => {
      if (!publicKey) return "notConfigured";
      const supported =
        "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
      // On an iPhone, only the app installed on the home screen gets notifications.
      if (!supported) return isIPhone() && !isInstalled() ? "iosInstall" : "unsupported";
      if (Notification.permission === "denied") return "denied";
      const subscription = await currentSubscription();
      if (!subscription) return "off";
      // On here: make sure the server still has this device (it forgets ones that fail).
      // Refused: off. Not reached (offline, say): still on, as far as we know.
      const kept = await subscribePushAction(subscription.toJSON()).catch(() => null);
      return kept === false ? "off" : "on";
    };
    decide()
      .catch((): State => "off")
      .then((next) => !cancelled && setState(next));
    return () => {
      cancelled = true;
    };
  }, [publicKey]);

  async function turnOn() {
    if (!publicKey) return;
    setBusy(true);
    setMessage(null);
    try {
      // Asked first, straight from the tap: an iPhone allows the question only then.
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }
      const registration = await navigator.serviceWorker.register("/sw.js", {
        scope: "/",
        updateViaCache: "none",
      });
      await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(publicKey),
      });
      if (await subscribePushAction(subscription.toJSON())) {
        setState("on");
      } else {
        await subscription.unsubscribe();
        setMessage({ ok: false, text: t("failed") });
      }
    } catch {
      setMessage({ ok: false, text: t("failed") });
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    setMessage(null);
    try {
      const subscription = await currentSubscription();
      if (subscription) {
        const endpoint = subscription.endpoint;
        await subscription.unsubscribe();
        await unsubscribePushAction(endpoint);
      }
      setState("off");
    } catch {
      setMessage({ ok: false, text: t("failed") });
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    setMessage(null);
    try {
      const sent = await sendTestPushAction();
      setMessage(sent ? { ok: true, text: t("testSent") } : { ok: false, text: t("testNone") });
    } catch {
      setMessage({ ok: false, text: t("failed") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Stack gap="3" align="start">
      <Text fontWeight="medium">{t(`states.${state}`)}</Text>
      {state === "off" && (
        <Button onClick={turnOn} loading={busy}>
          {t("enable")}
        </Button>
      )}
      {state === "on" && (
        <HStack gap="3" wrap="wrap">
          <Button onClick={sendTest} loading={busy}>
            {t("test")}
          </Button>
          <Button onClick={turnOff} variant="outline" disabled={busy}>
            {t("disable")}
          </Button>
        </HStack>
      )}
      {message && (
        <Text role="status" color={message.ok ? "fg.success" : "fg.error"}>
          {message.text}
        </Text>
      )}
    </Stack>
  );
}
