const CACHE_NAME = "bodhi-offline-v11";
const USER_AUDIO_CACHE_NAME = "bodhi-user-audio-v1";
const NAVIGATION_TIMEOUT_MS = 3000;
const PRECACHE_FETCH_TIMEOUT_MS = 8000;

const PRECACHE_URLS = [
  "/manifest.webmanifest",
  "/icons/icon.svg",
  "/icons/favicon.png",
  "/icons/apple-touch-icon.png",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/audio/breath-inhale-short.mp3",
  "/audio/breath-exhale-short.mp3",
  "/audio/breath-inhale-medium.mp3",
  "/audio/breath-exhale-medium.mp3",
  "/audio/breath-inhale-long.mp3",
  "/audio/breath-exhale-long.mp3",
  "/audio/bells/singing-bowl.mp3",
  "/audio/bells/tibetan-healing-bowl.mp3",
  "/audio/bells/deep-gong.mp3",
  "/audio/bells/soft-chime.mp3",
  "/audio/bells/wood-block.mp3",
  "/audio/ambient/gentle-rain.mp3",
  "/audio/ambient/ocean-waves.mp3",
];

function isCrossOriginUrl(targetUrl) {
  if (!targetUrl) return false;
  try {
    return new URL(targetUrl, self.location.origin).origin !== self.location.origin;
  } catch {
    return false;
  }
}

function isHtmlResponse(response) {
  if (!response || !response.ok) return false;
  if (response.redirected && isCrossOriginUrl(response.url)) return false;
  const contentType = (response.headers.get("content-type") || "").toLowerCase();
  return contentType.includes("text/html");
}

function extractNextStaticAssets(html) {
  if (typeof html !== "string" || !html) return [];
  const normalized = html.replace(/\\\//g, "/");
  const matches = normalized.match(/\/_next\/static\/[^\s"'<>\\)]+/g) || [];
  const unique = new Set();

  for (const rawPath of matches) {
    const cleaned = rawPath.replace(/&amp;/g, "&").replace(/[.,;]+$/, "");
    if (
      cleaned.startsWith("/_next/static/") &&
      /\.(js|mjs|css|woff2?|ttf|otf|svg|png|webp|ico)(\?.*)?$/i.test(cleaned)
    ) {
      unique.add(cleaned);
    }
  }

  return Array.from(unique);
}

function isCriticalCodeAsset(assetPath) {
  return /\.(js|mjs|css)(\?.*)?$/i.test(assetPath);
}

async function fetchWithTimeout(input, init, timeoutMs) {
  if (typeof AbortController === "undefined" || !timeoutMs) {
    return fetch(input, init);
  }
  const controller = new AbortController();
  const timerId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timerId);
  }
}

async function cacheUrlResilient(cache, assetUrl, timeoutMs) {
  const alreadyCached = await cache.match(assetUrl);
  if (alreadyCached) return true;

  try {
    const response = await fetchWithTimeout(
      assetUrl,
      { credentials: "same-origin" },
      timeoutMs
    );
    if (response && response.ok) {
      await cache.put(assetUrl, response);
      return true;
    }
  } catch {
    // Fall through to reuse from a previous cache if available
  }

  const existing = await caches.match(assetUrl);
  if (existing) {
    await cache.put(assetUrl, existing.clone());
    return true;
  }

  return false;
}

/**
 * Caches the "/" HTML shell alongside every /_next/static/* JS, CSS, and font
 * asset it references so degraded-network launches never load an orphaned shell.
 */
async function cacheShellAndAssets(cache, htmlResponse) {
  if (!isHtmlResponse(htmlResponse)) return false;

  let html = "";
  try {
    html = await htmlResponse.clone().text();
  } catch {
    return false;
  }

  const assets = extractNextStaticAssets(html);
  const results = await Promise.all(
    assets.map(async (assetUrl) => ({
      assetUrl,
      ok: await cacheUrlResilient(cache, assetUrl, PRECACHE_FETCH_TIMEOUT_MS),
    }))
  );

  const criticalFailed = results.some(
    (entry) => isCriticalCodeAsset(entry.assetUrl) && !entry.ok
  );
  const hasExistingShell = Boolean(await cache.match("/"));

  // Never overwrite a working cached shell if the new deploy's JS/CSS chunks failed to cache
  if (criticalFailed && hasExistingShell) {
    return false;
  }

  await cache.put("/", htmlResponse);
  return true;
}

async function precacheAppShell(cache) {
  let rootCached = false;

  try {
    const rootResponse = await fetchWithTimeout(
      "/",
      { credentials: "same-origin" },
      PRECACHE_FETCH_TIMEOUT_MS
    );
    if (isHtmlResponse(rootResponse)) {
      rootCached = await cacheShellAndAssets(cache, rootResponse);
    }
  } catch {
    // Network unavailable or degraded during install; reuse previous cached shell below
  }

  if (!rootCached) {
    const previousRoot = await caches.match("/");
    if (previousRoot) {
      await cacheShellAndAssets(cache, previousRoot.clone());
    }
  }

  // Cache static icons, manifest, and all 13 audio files individually with bounded concurrency
  const queue = [...PRECACHE_URLS];
  const workerCount = Math.min(4, queue.length);
  await Promise.allSettled(
    Array.from({ length: workerCount }, async () => {
      while (queue.length > 0) {
        const assetUrl = queue.shift();
        if (!assetUrl) break;
        await cacheUrlResilient(cache, assetUrl, PRECACHE_FETCH_TIMEOUT_MS);
      }
    })
  );
}

async function matchCachedNavigation(request, url) {
  const cache = await caches.open(CACHE_NAME);
  const exact = await cache.match(request);
  if (exact) return exact;

  if (url.origin === self.location.origin && url.pathname === "/") {
    const root = await cache.match("/");
    if (root) return root;
  }

  const anyExact = await caches.match(request);
  if (anyExact) return anyExact;

  if (url.origin === self.location.origin && url.pathname === "/") {
    return caches.match("/");
  }

  return undefined;
}

function isUnhealthyNavigationResponse(response, url) {
  if (!response) return true;
  if (response.status >= 500) return true;
  if (response.redirected && isCrossOriginUrl(response.url)) return true;
  if (url.origin === self.location.origin && url.pathname === "/") {
    return !isHtmlResponse(response);
  }
  return false;
}

function scheduleShellCacheUpdate(event, response, url) {
  if (
    url.origin === self.location.origin &&
    url.pathname === "/" &&
    isHtmlResponse(response)
  ) {
    const copy = response.clone();
    event.waitUntil(
      caches
        .open(CACHE_NAME)
        .then((cache) => cacheShellAndAssets(cache, copy))
        .catch(() => {})
    );
  }
}

async function handleNavigateRequest(event, request, url) {
  // Pass navigation Request unmodified so browser navigation headers/mode stay intact
  // Attach .catch() immediately so fast network rejections never surface as unhandled rejections
  const networkResultPromise = fetch(request)
    .then((response) => ({ ok: true, response }))
    .catch(() => ({ ok: false, response: null }));

  const cached = await matchCachedNavigation(request, url);

  if (cached) {
    let timedOut = false;
    let timeoutId;

    const timeoutPromise = new Promise((resolve) => {
      timeoutId = setTimeout(() => {
        timedOut = true;
        resolve(null);
      }, NAVIGATION_TIMEOUT_MS);
    });

    const settled = await Promise.race([networkResultPromise, timeoutPromise]);

    clearTimeout(timeoutId);

    if (timedOut) {
      // Serve cached shell immediately; quietly refresh cache if slow network finishes later
      event.waitUntil(
        networkResultPromise
          .then((result) => {
            if (
              result.ok &&
              result.response &&
              url.origin === self.location.origin &&
              url.pathname === "/" &&
              isHtmlResponse(result.response)
            ) {
              return caches
                .open(CACHE_NAME)
                .then((cache) =>
                  cacheShellAndAssets(cache, result.response.clone())
                );
            }
            return undefined;
          })
          .catch(() => {})
      );
      return cached;
    }

    if (
      settled &&
      settled.ok &&
      settled.response &&
      !isUnhealthyNavigationResponse(settled.response, url)
    ) {
      scheduleShellCacheUpdate(event, settled.response, url);
      return settled.response;
    }

    return cached;
  }

  // First-ever visit with no cached shell yet: wait for network instead of failing prematurely
  const settled = await networkResultPromise;
  if (settled.ok && settled.response) {
    if (!isUnhealthyNavigationResponse(settled.response, url)) {
      scheduleShellCacheUpdate(event, settled.response, url);
      return settled.response;
    }
    const lateCached = await matchCachedNavigation(request, url);
    if (lateCached) return lateCached;
    return settled.response;
  }

  const lateCached = await matchCachedNavigation(request, url);
  if (lateCached) return lateCached;
  return new Response("Offline", {
    status: 503,
    headers: { "Content-Type": "text/plain" },
  });
}

async function respondWithRangeSupport(request, fullResponse) {
  const rangeHeader = request.headers.get("range");
  if (!rangeHeader) {
    return fullResponse;
  }

  const contentType =
    fullResponse.headers.get("Content-Type") || "audio/mpeg";
  const blob = await fullResponse.blob();
  const total = blob.size;
  const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
  if (!match) {
    return new Response(blob, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(total),
        "Accept-Ranges": "bytes",
      },
    });
  }

  const start = Math.min(Number.parseInt(match[1], 10), Math.max(0, total - 1));
  const rawEnd = match[2] ? Number.parseInt(match[2], 10) : total - 1;
  const end = Math.min(Math.max(start, rawEnd), Math.max(0, total - 1));
  const slice = blob.slice(start, end + 1, contentType);

  return new Response(slice, {
    status: 206,
    statusText: "Partial Content",
    headers: {
      "Content-Type": contentType,
      "Content-Range": `bytes ${start}-${end}/${total}`,
      "Content-Length": String(slice.size),
      "Accept-Ranges": "bytes",
    },
  });
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => precacheAppShell(cache))
      .catch(() => {
        // Ignore unexpected install failures; runtime caching will populate assets
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const currentCache = await caches.open(CACHE_NAME);
      const hasCurrentShell = Boolean(await currentCache.match("/"));
      const keys = await caches.keys();

      await Promise.all(
        keys
          .filter((key) => {
            if (
              !key.startsWith("bodhi-") ||
              key === CACHE_NAME ||
              key === USER_AUDIO_CACHE_NAME
            ) {
              return false;
            }
            // Keep prior offline cache intact if the new cache failed to store the "/" shell
            return hasCurrentShell;
          })
          .map((key) => caches.delete(key))
      );

      await self.clients.claim();
    })()
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  // Only handle GET requests
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Never intercept API or Auth routes — keep them strictly network-only
  if (url.origin === self.location.origin && url.pathname.startsWith("/api/")) {
    return;
  }

  // Navigation requests (HTML shell): Network-First with fast timeout + cached "/" fallback for lie-fi & Airplane Mode
  if (request.mode === "navigate") {
    event.respondWith(handleNavigateRequest(event, request, url));
    return;
  }

  // User-downloaded offline guided audio: strictly read from bodhi-user-audio-v1 with Blob.slice() Range 206 support
  if (
    url.origin === self.location.origin &&
    url.pathname.startsWith("/_bodhi_offline_audio/")
  ) {
    event.respondWith(
      (async () => {
        const userCache = await caches.open(USER_AUDIO_CACHE_NAME);
        const cached = await userCache.match(url.pathname);
        if (!cached) {
          return new Response("Offline audio not found", {
            status: 404,
            headers: { "Content-Type": "text/plain" },
          });
        }
        return respondWithRangeSupport(request, cached.clone());
      })()
    );
    return;
  }

  // Local audio samples: Cache-First with HTTP 206 Range support (required for iOS Safari offline <audio>)
  if (url.origin === self.location.origin && url.pathname.startsWith("/audio/")) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        let fullResponse = await cache.match(url.pathname);
        if (!fullResponse) {
          const networkResponse = await fetch(url.pathname);
          if (networkResponse.ok) {
            await cache.put(url.pathname, networkResponse.clone());
          }
          fullResponse = networkResponse;
        }
        return respondWithRangeSupport(request, fullResponse.clone());
      })()
    );
    return;
  }

  // Immutable Next.js build assets & local icons: Cache-First scoped strictly to CACHE_NAME
  if (
    url.origin === self.location.origin &&
    (url.pathname.startsWith("/_next/static/") ||
      url.pathname.startsWith("/icons/") ||
      url.pathname === "/manifest.webmanifest" ||
      url.pathname === "/favicon.ico")
  ) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(request);
        if (cached) return cached;
        const response = await fetch(request);
        if (response.ok) {
          void cache.put(request, response.clone());
        }
        return response;
      })()
    );
  }
});
