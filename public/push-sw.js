// Loaded by the generated service worker (vite.config.ts, importScripts).
// Raise its ?v= there after a change here.
// ---------- alerts from the server ----------

// Every push must show something, or iOS takes the permission away.
self.addEventListener("push", (event) => {
  let n = {};
  try {
    n = event.data.json() || {};
  } catch {
    /* the general text below */
  }
  event.waitUntil(
    self.registration.showNotification(n.title || "PRM", {
      body: n.body || "",
      tag: n.tag || "alert",
      renotify: true,
      icon: "/pwa-192x192.png",
      data: { url: typeof n.url === "string" && /^\/(?!\/)/.test(n.url) ? n.url : "/" },
    })
  );
});

// A tap opens that reminder, in the app that is already open if there is one.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(async ([open]) => {
      if (!open) return self.clients.openWindow(url);
      await open.focus();
      open.postMessage({ open: url });
    })
  );
});
