import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

// public/sw.js, run in a pretend service worker: what it shows for a push, and what it
// opens when a notification is tapped (spec 4.6). And what it doesn't do: no fetch
// handler, no cache (spec 8.1).

const SOURCE = readFileSync(new URL("../../../public/sw.js", import.meta.url), "utf8");
const ORIGIN = "https://our-calendar.example.com";

type Listener = (event: Record<string, unknown>) => void;

function serviceWorker(
  windows: { focus: () => Promise<void>; navigate?: (url: string) => Promise<void> }[] = [],
) {
  const listeners = new Map<string, Listener>();
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
    skipWaiting: vi.fn(),
    registration: { showNotification: vi.fn(async () => {}) },
    clients: {
      claim: vi.fn(async () => {}),
      matchAll: vi.fn(async () => windows),
      openWindow: vi.fn(async () => null),
    },
  };
  runInNewContext(SOURCE, { self, URL });
  /** Fires an event; resolves once what it waits on is done. */
  const fire = async (type: string, event: Record<string, unknown>) => {
    let waited: Promise<unknown> = Promise.resolve();
    listeners.get(type)!({
      ...event,
      waitUntil: (promise: Promise<unknown>) => (waited = promise),
    });
    await waited;
  };
  return { self, listeners, fire };
}

const pushed = (message: unknown) => ({
  data: { json: () => (typeof message === "string" ? JSON.parse(message) : message) },
});

describe("the service worker", () => {
  it("handles only install, activate, push and taps: no fetch, so nothing is cached", () => {
    const { listeners } = serviceWorker();
    expect([...listeners.keys()].sort()).toEqual([
      "activate",
      "install",
      "notificationclick",
      "push",
    ]);
    expect(SOURCE).not.toMatch(/addEventListener\("fetch"|\bcaches\./);
  });

  it("shows what was pushed, right to left, replacing one with the same tag", async () => {
    const { self, fire } = serviceWorker();
    await fire(
      "push",
      pushed({
        title: "מעיין · אירוע חדש",
        body: "יוגה",
        tag: "event-1",
        url: "/?date=2026-12-10&event=event-1",
      }),
    );
    expect(self.registration.showNotification).toHaveBeenCalledWith("מעיין · אירוע חדש", {
      body: "יוגה",
      tag: "event-1",
      icon: "/icons/icon-192.png",
      lang: "he",
      dir: "rtl",
      data: { url: "/?date=2026-12-10&event=event-1" },
    });
  });

  it("always shows something, even for an empty or broken push", async () => {
    const { self, fire } = serviceWorker();
    await fire("push", { data: null });
    await fire("push", pushed("{not json"));
    await fire("push", pushed(null));
    await fire("push", pushed(42));
    expect(self.registration.showNotification).toHaveBeenCalledTimes(4);
    expect(self.registration.showNotification).toHaveBeenLastCalledWith(
      "OurCalendar",
      expect.objectContaining({ body: "", data: { url: "/" } }),
    );
  });

  it("a tap opens the event in the app's window, or opens the app", async () => {
    const focus = vi.fn(async () => {});
    const navigate = vi.fn(async () => {});
    const open = serviceWorker([{ focus, navigate }]);
    const notification = { close: vi.fn(), data: { url: "/?date=2026-12-10&event=e1" } };
    await open.fire("notificationclick", { notification });
    expect(notification.close).toHaveBeenCalled();
    expect(focus).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(`${ORIGIN}/?date=2026-12-10&event=e1`);

    const closed = serviceWorker([]);
    await closed.fire("notificationclick", { notification });
    expect(closed.self.clients.openWindow).toHaveBeenCalledWith(
      `${ORIGIN}/?date=2026-12-10&event=e1`,
    );
  });

  it("never opens another site", async () => {
    const { self, fire } = serviceWorker([]);
    await fire("notificationclick", {
      notification: { close: vi.fn(), data: { url: "https://evil.example.com/" } },
    });
    expect(self.clients.openWindow).not.toHaveBeenCalled();
  });
});
