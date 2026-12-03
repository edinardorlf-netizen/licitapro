/* Arremate · rede primeiro (sempre a versão nova); existe para o app instalado ser só do Arremate. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", () => {});
