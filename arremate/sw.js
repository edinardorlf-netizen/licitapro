/* O Arremate mudou para https://arremate.auraxistec.com.br/ : este service worker antigo se remove. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.registration.unregister()));
