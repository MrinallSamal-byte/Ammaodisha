const VERSION = "v3";
const CACHE_NAME = "ao-static-" + VERSION;
const BYPASS_PATTERN = /(\/api\.|supabase|functions|chrome-extension)/i;
const SHELL_URL = "/index.html";
const SHELL_EXTRAS = ["/manifest.json", "/logo.png", "/Favicon.svg", "/bmc-boundary.json", "/bbsr-political-mapping.json", "/ward-boundaries.json"];

// Cache everything needed to start offline: the HTML, its entry assets, and the
// lazy chunks (map), which are only named inside the entry script.
async function precacheShell() {
  const cache = await caches.open(CACHE_NAME);
  const response = await fetch(SHELL_URL, { cache: "reload" });
  if (!response.ok) return;
  const html = await response.clone().text();
  await cache.put(SHELL_URL, response);

  const urls = new Set(SHELL_EXTRAS);
  for (const [, url] of html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) {
    urls.add(url);
    if (!url.endsWith(".js")) continue;
    const script = await fetch(url);
    if (!script.ok) continue;
    for (const [asset] of (await script.text()).matchAll(/assets\/[\w.-]+\.(?:js|css)/g)) urls.add("/" + asset);
  }
  await Promise.allSettled([...urls].map((url) => cache.add(url)));
}

self.addEventListener("install", (event) => {
  event.waitUntil(precacheShell().catch(() => undefined));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names.filter((name) => name.startsWith("ao-static-") && name !== CACHE_NAME).map((name) => caches.delete(name))
      );
      await self.clients.claim();
    })()
  );
});

function isCacheableResponse(response) {
  return response && response.status === 200 && response.type !== "opaque";
}

async function networkFirstNavigation(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    // Every app route serves the same HTML, so keep the offline shell current.
    if (isCacheableResponse(response) && (response.headers.get("content-type") ?? "").includes("text/html")) {
      await cache.put(SHELL_URL, response.clone()).catch(() => undefined);
    }
    return response;
  } catch {
    return (await cache.match(SHELL_URL)) ?? Response.error();
  }
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then(async (response) => {
      if (isCacheableResponse(response)) {
        await cache.put(request, response.clone());
      }
      return response;
    })
    .catch(() => undefined);
  return cached ?? (await network) ?? Response.error();
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (BYPASS_PATTERN.test(url.pathname + url.search)) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstNavigation(request));
    return;
  }
  event.respondWith(staleWhileRevalidate(request));
});
