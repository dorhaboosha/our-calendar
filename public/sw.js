// OurCalendar's service worker: notifications only (spec 4.6). It shows what the server
// pushes, and opens the app when one is tapped. There is no "fetch" handler and no
// cache: the app still needs a connection, and never shows old data (spec 8.1).
// Registered from settings, when notifications are turned on.

self.addEventListener("install", () => {
  // A new version takes over at once; it holds no state.
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data ? event.data.json() : {};
  } catch {
    message = {};
  }
  // "null", a number or a string: shown as an empty message.
  if (typeof message !== "object" || message === null) message = {};
  // Every push shows a notification: browsers stop sending to a site that pushes
  // silently.
  event.waitUntil(
    self.registration.showNotification(message.title || "OurCalendar", {
      body: message.body || "",
      tag: message.tag || undefined,
      icon: "/icons/icon-192.png",
      lang: "he",
      dir: "rtl",
      data: { url: message.url || "/" },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = new URL(
    (event.notification.data && event.notification.data.url) || "/",
    self.location.origin,
  );
  // Only the app's own pages.
  if (url.origin !== self.location.origin) return;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((client) => "focus" in client);
      if (open) {
        await open.focus();
        if ("navigate" in open) await open.navigate(url.href);
        return;
      }
      await self.clients.openWindow(url.href);
    })(),
  );
});
