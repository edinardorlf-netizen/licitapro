/* O Arremate mudou para https://edinardorlf-netizen.github.io/arremate/ : este service worker antigo se remove. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.registration.unregister()));
