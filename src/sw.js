// Keeps a copy of the app's own files so it works without a connection.
// It never sees statement data and only ever requests files from its own site.
const RATE = "https://api.frankfurter.dev";
const CACHE = "mis-gastos-__VERSION__";
const FILES = __FILES__;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(["./", ...FILES].map((f) => new Request(f, { cache: "reload" })))),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("mis-gastos-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "activate") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  // The exchange rate the person asked for goes straight to the network.
  if (request.method === "GET" && new URL(request.url).origin === RATE) return;
  if (request.method !== "GET" || new URL(request.url).origin !== self.location.origin) {
    event.respondWith(Response.error());
    return;
  }
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      // Hosts often send "Vary: Origin", which would hide the saved scripts.
      const options = { ignoreSearch: true, ignoreVary: true };
      const hit = await cache.match(request.mode === "navigate" ? "./" : request, options);
      return hit ?? fetch(request);
    }),
  );
});
