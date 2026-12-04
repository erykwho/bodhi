import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";

const SW_SOURCE = fs.readFileSync(
  path.resolve(process.cwd(), "public/sw.js"),
  "utf8"
);

const ORIGIN = "https://bodhi.example.com";

function normalizeCacheKey(input: RequestInfo | URL): string {
  const raw =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  const resolved = new URL(raw, ORIGIN);
  return `${resolved.origin}${resolved.pathname}${resolved.search}`;
}

class MemoryCache {
  private readonly store = new Map<string, Response>();

  async match(request: RequestInfo | URL): Promise<Response | undefined> {
    const key = normalizeCacheKey(request);
    const hit = this.store.get(key);
    return hit ? hit.clone() : undefined;
  }

  async put(request: RequestInfo | URL, response: Response): Promise<void> {
    const key = normalizeCacheKey(request);
    this.store.set(key, response.clone());
  }

  keys(): string[] {
    return Array.from(this.store.keys());
  }
}

class MemoryCacheStorage {
  readonly buckets = new Map<string, MemoryCache>();

  async open(name: string): Promise<MemoryCache> {
    let bucket = this.buckets.get(name);
    if (!bucket) {
      bucket = new MemoryCache();
      this.buckets.set(name, bucket);
    }
    return bucket;
  }

  async keys(): Promise<string[]> {
    return Array.from(this.buckets.keys());
  }

  async delete(name: string): Promise<boolean> {
    return this.buckets.delete(name);
  }

  async match(request: RequestInfo | URL): Promise<Response | undefined> {
    for (const bucket of this.buckets.values()) {
      const hit = await bucket.match(request);
      if (hit) return hit;
    }
    return undefined;
  }
}

interface SwTestHarness {
  caches: MemoryCacheStorage;
  fetchMock: ReturnType<typeof vi.fn>;
  skipWaiting: ReturnType<typeof vi.fn>;
  clientsClaim: ReturnType<typeof vi.fn>;
  dispatchInstall: () => Promise<void>;
  dispatchActivate: () => Promise<void>;
  dispatchFetch: (request: {
    url: string;
    method?: string;
    mode?: string;
    headers?: Headers;
  }) => Promise<{
    intercepted: boolean;
    response: Response | undefined;
    waitUntilPromises: Promise<unknown>[];
  }>;
}

function createSwHarness(
  fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  initialCaches?: Record<string, Record<string, Response>>
): SwTestHarness {
  const caches = new MemoryCacheStorage();
  if (initialCaches) {
    for (const [cacheName, entries] of Object.entries(initialCaches)) {
      const bucket = new MemoryCache();
      for (const [url, res] of Object.entries(entries)) {
        void bucket.put(url, res);
      }
      caches.buckets.set(cacheName, bucket);
    }
  }

  const listeners = new Map<string, Array<(event: unknown) => void>>();
  const skipWaiting = vi.fn(async () => undefined);
  const clientsClaim = vi.fn(async () => undefined);
  const fetchMock = vi.fn(fetchImpl);

  const selfMock = {
    location: new URL(`${ORIGIN}/sw.js`),
    skipWaiting,
    clients: { claim: clientsClaim },
    addEventListener(type: string, listener: (event: unknown) => void) {
      const list = listeners.get(type) ?? [];
      list.push(listener);
      listeners.set(type, list);
    },
  };

  const sandbox = {
    self: selfMock,
    caches,
    fetch: fetchMock,
    URL,
    Headers,
    Response,
    Request,
    AbortController,
    setTimeout,
    clearTimeout,
    Promise,
    Set,
    Array,
    Number,
    Math,
    Boolean,
  };

  vm.runInNewContext(SW_SOURCE, sandbox, { filename: "public/sw.js" });

  return {
    caches,
    fetchMock,
    skipWaiting,
    clientsClaim,
    async dispatchInstall() {
      const pending: Promise<unknown>[] = [];
      for (const listener of listeners.get("install") ?? []) {
        listener({
          waitUntil(promise: Promise<unknown>) {
            pending.push(promise);
          },
        });
      }
      await Promise.all(pending);
    },
    async dispatchActivate() {
      const pending: Promise<unknown>[] = [];
      for (const listener of listeners.get("activate") ?? []) {
        listener({
          waitUntil(promise: Promise<unknown>) {
            pending.push(promise);
          },
        });
      }
      await Promise.all(pending);
    },
    async dispatchFetch(reqSpec) {
      const waitUntilPromises: Promise<unknown>[] = [];
      let responsePromise: Promise<Response> | undefined;
      const request = {
        url: new URL(reqSpec.url, ORIGIN).href,
        method: reqSpec.method ?? "GET",
        mode: reqSpec.mode ?? "cors",
        headers: reqSpec.headers ?? new Headers(),
      };

      for (const listener of listeners.get("fetch") ?? []) {
        listener({
          request,
          waitUntil(promise: Promise<unknown>) {
            waitUntilPromises.push(promise);
          },
          respondWith(promise: Promise<Response>) {
            responsePromise = promise;
          },
        });
      }

      if (!responsePromise) {
        return {
          intercepted: false,
          response: undefined,
          waitUntilPromises,
        };
      }

      const response = await responsePromise;
      return {
        intercepted: true,
        response,
        waitUntilPromises,
      };
    },
  };
}

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8" },
  });
}

describe("public/sw.js degraded-network & offline resilience", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("falls back to cached '/' shell within 3s when navigation hangs on degraded internet (lie-fi)", async () => {
    vi.useFakeTimers();

    const cachedHtml = "<!doctype html><html><body>cached-shell</body></html>";
    const freshHtml =
      '<!doctype html><html><head><script src="/_next/static/chunks/app-v2.js"></script></head><body>fresh-shell</body></html>';

    let resolveSlowNav!: (res: Response) => void;
    const slowNavPromise = new Promise<Response>((resolve) => {
      resolveSlowNav = resolve;
    });

    const harness = createSwHarness(
      async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url.endsWith("/_next/static/chunks/app-v2.js")) {
          return new Response("console.log('v2');", {
            status: 200,
            headers: { "Content-Type": "application/javascript" },
          });
        }
        return slowNavPromise;
      },
      {
        "bodhi-offline-v11": {
          "/": htmlResponse(cachedHtml),
        },
      }
    );

    const navPromise = harness.dispatchFetch({
      url: "/?tab=guided",
      mode: "navigate",
    });

    // Advance past the 3000ms navigation timeout while the network is still hung
    await vi.advanceTimersByTimeAsync(3050);

    const result = await navPromise;
    expect(result.intercepted).toBe(true);
    expect(result.response?.status).toBe(200);
    expect(await result.response?.text()).toBe(cachedHtml);

    // When the slow network response eventually arrives later, background refresh updates cache
    resolveSlowNav(htmlResponse(freshHtml));
    await Promise.all(result.waitUntilPromises);

    const updated = await harness.caches.match("/");
    expect(await updated?.text()).toBe(freshHtml);
    expect(
      await harness.caches.match("/_next/static/chunks/app-v2.js")
    ).toBeDefined();
  });

  it("falls back to cached '/' shell on HTTP 502/503/504 server errors and captive-portal redirects", async () => {
    const cachedHtml = "<!doctype html><html><body>cached-ok</body></html>";

    const serverErrorHarness = createSwHarness(
      async () => new Response("Bad Gateway", { status: 502 }),
      {
        "bodhi-offline-v11": {
          "/": htmlResponse(cachedHtml),
        },
      }
    );

    const errorRes = await serverErrorHarness.dispatchFetch({
      url: "/",
      mode: "navigate",
    });
    expect(errorRes.response?.status).toBe(200);
    expect(await errorRes.response?.text()).toBe(cachedHtml);

    // Simulate a captive portal redirecting "/" to a third-party login origin
    const captiveResponse = htmlResponse("<html>Login to WiFi</html>", 200);
    Object.defineProperty(captiveResponse, "redirected", { value: true });
    Object.defineProperty(captiveResponse, "url", {
      value: "http://captive.airport.local/login",
    });

    const captiveHarness = createSwHarness(async () => captiveResponse, {
      "bodhi-offline-v11": {
        "/": htmlResponse(cachedHtml),
      },
    });

    const captiveRes = await captiveHarness.dispatchFetch({
      url: "/",
      mode: "navigate",
    });
    expect(captiveRes.response?.status).toBe(200);
    expect(await captiveRes.response?.text()).toBe(cachedHtml);
  });

  it("waits for network on first-ever visit when no cached shell exists", async () => {
    vi.useFakeTimers();

    const firstVisitHtml =
      "<!doctype html><html><body>first-visit-shell</body></html>";
    let resolveFirstVisit!: (res: Response) => void;
    const firstVisitPromise = new Promise<Response>((resolve) => {
      resolveFirstVisit = resolve;
    });

    const harness = createSwHarness(async () => firstVisitPromise);

    const navPromise = harness.dispatchFetch({
      url: "/",
      mode: "navigate",
    });

    // Advance well past 3s — must NOT prematurely fail with 503 on first visit
    await vi.advanceTimersByTimeAsync(5000);
    resolveFirstVisit(htmlResponse(firstVisitHtml));

    const result = await navPromise;
    await Promise.all(result.waitUntilPromises);
    expect(result.response?.status).toBe(200);
    expect(await result.response?.text()).toBe(firstVisitHtml);
  });

  it("precaches '/' plus referenced /_next/static/* assets resiliently without atomic failure", async () => {
    const shellHtml = [
      "<!doctype html><html><head>",
      '<link rel="stylesheet" href="/_next/static/chunks/styles-abc.css?dpl=dpl_1">',
      '<link rel="preload" href="/_next/static/media/jakarta-123.woff2" as="font">',
      '<script src="/_next/static/chunks/main-abc.js?dpl=dpl_1"></script>',
      '<script>self.__next_f.push([1,"\\/_next\\/static\\/chunks\\/extra-def.js"])</script>',
      "</head><body>Bodhi</body></html>",
    ].join("");

    const harness = createSwHarness(async (input) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "/" || url === `${ORIGIN}/`) {
        return htmlResponse(shellHtml);
      }
      // Simulate one audio file failing during degraded install
      if (url.includes("ocean-waves.mp3")) {
        throw new TypeError("Network timeout");
      }
      return new Response("asset-bytes", {
        status: 200,
        headers: { "Content-Type": "application/octet-stream" },
      });
    });

    await harness.dispatchInstall();

    const cache = await harness.caches.open("bodhi-offline-v11");
    expect(await cache.match("/")).toBeDefined();
    expect(
      await cache.match("/_next/static/chunks/styles-abc.css?dpl=dpl_1")
    ).toBeDefined();
    expect(
      await cache.match("/_next/static/chunks/main-abc.js?dpl=dpl_1")
    ).toBeDefined();
    expect(
      await cache.match("/_next/static/chunks/extra-def.js")
    ).toBeDefined();
    expect(
      await cache.match("/_next/static/media/jakarta-123.woff2")
    ).toBeDefined();
    // Other audio assets must still be cached even though ocean-waves.mp3 failed
    expect(await cache.match("/audio/bells/singing-bowl.mp3")).toBeDefined();
    expect(await cache.match("/audio/ambient/gentle-rain.mp3")).toBeDefined();
    expect(harness.skipWaiting).toHaveBeenCalledTimes(1);
  });

  it("refuses to overwrite a working cached '/' shell when a new deploy's critical JS chunk fails to cache", async () => {
    const workingOldHtml =
      '<!doctype html><html><head><script src="/_next/static/chunks/old.js"></script></head><body>old-working</body></html>';
    const brokenNewHtml =
      '<!doctype html><html><head><script src="/_next/static/chunks/new-missing.js"></script></head><body>new-broken</body></html>';

    const harness = createSwHarness(
      async (input) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url === `${ORIGIN}/`) {
          return htmlResponse(brokenNewHtml);
        }
        if (url.includes("new-missing.js")) {
          throw new TypeError("Failed to fetch chunk");
        }
        return new Response("ok", { status: 200 });
      },
      {
        "bodhi-offline-v11": {
          "/": htmlResponse(workingOldHtml),
          "/_next/static/chunks/old.js": new Response("old-js", { status: 200 }),
        },
      }
    );

    const res = await harness.dispatchFetch({ url: "/", mode: "navigate" });
    await Promise.all(res.waitUntilPromises);

    // Cached shell must remain the working old shell whose chunk is cached
    const cachedRoot = await harness.caches.match("/");
    expect(await cachedRoot?.text()).toBe(workingOldHtml);
  });

  it("preserves bodhi-user-audio-v1 on activate and never intercepts /api/* routes", async () => {
    const harness = createSwHarness(
      async () => new Response("ok", { status: 200 }),
      {
        "bodhi-offline-v10": {
          "/": htmlResponse("<html>old</html>"),
        },
        "bodhi-offline-v11": {
          "/": htmlResponse("<html>new</html>"),
        },
        "bodhi-user-audio-v1": {
          "/_bodhi_offline_audio/t1": new Response("audio", { status: 200 }),
        },
      }
    );

    await harness.dispatchActivate();

    const keys = await harness.caches.keys();
    expect(keys).toContain("bodhi-offline-v11");
    expect(keys).toContain("bodhi-user-audio-v1");
    expect(keys).not.toContain("bodhi-offline-v10");

    const apiResult = await harness.dispatchFetch({
      url: "/api/sessions",
      mode: "cors",
    });
    expect(apiResult.intercepted).toBe(false);

    const authResult = await harness.dispatchFetch({
      url: "/api/auth/session",
      mode: "navigate",
    });
    expect(authResult.intercepted).toBe(false);
  });

  it("streams /_bodhi_offline_audio/* strictly from bodhi-user-audio-v1 with HTTP 206 Range support", async () => {
    const audioPayload = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const harness = createSwHarness(
      async () => new Response("should-not-hit-network", { status: 500 }),
      {
        "bodhi-user-audio-v1": {
          "/_bodhi_offline_audio/t-offline": new Response(audioPayload, {
            status: 200,
            headers: { "Content-Type": "audio/mpeg" },
          }),
        },
      }
    );

    const rangeRes = await harness.dispatchFetch({
      url: "/_bodhi_offline_audio/t-offline",
      headers: new Headers({ Range: "bytes=2-5" }),
    });
    expect(rangeRes.intercepted).toBe(true);
    expect(rangeRes.response?.status).toBe(206);
    expect(rangeRes.response?.headers.get("Content-Range")).toBe("bytes 2-5/10");
    expect(rangeRes.response?.headers.get("Content-Length")).toBe("4");
    expect(new Uint8Array(await rangeRes.response!.arrayBuffer())).toEqual(
      new Uint8Array([2, 3, 4, 5])
    );

    const missingRes = await harness.dispatchFetch({
      url: "/_bodhi_offline_audio/missing",
    });
    expect(missingRes.intercepted).toBe(true);
    expect(missingRes.response?.status).toBe(404);
    expect(harness.fetchMock).not.toHaveBeenCalled();
  });
});
