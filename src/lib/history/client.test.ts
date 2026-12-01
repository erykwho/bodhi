import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveMeditationSession } from "./client";
import { isPendingSessionId, readPendingSessions } from "@/lib/offline/queue";

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

const samplePayload = {
  mode: "TIMER" as const,
  plannedDurationSec: 600,
  actualDurationSec: 600,
  completed: true,
  startedAt: "2026-12-01T10:00:00.000Z",
  endedAt: "2026-12-01T10:10:00.000Z",
};

describe("saveMeditationSession degraded-network resilience", () => {
  beforeEach(() => {
    const storage = createMemoryStorage();
    vi.stubGlobal("window", { localStorage: storage });
    vi.stubGlobal("navigator", { onLine: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("queues session locally when /api/sessions hangs past timeout on degraded internet", async () => {
    vi.useFakeTimers();

    const fetchMock = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        })
    );
    vi.stubGlobal("fetch", fetchMock);

    const savePromise = saveMeditationSession(samplePayload, "user-123");
    await vi.advanceTimersByTimeAsync(8_100);

    const saved = await savePromise;
    expect(saved).not.toBeNull();
    expect(isPendingSessionId(saved!.id)).toBe(true);
    expect(saved?.pendingSync).toBe(true);
    expect(readPendingSessions("user-123")).toHaveLength(1);
  });

  it("queues session locally on HTTP 503 server errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("Unavailable", { status: 503 }))
    );

    const saved = await saveMeditationSession(samplePayload, "user-456");
    expect(saved).not.toBeNull();
    expect(isPendingSessionId(saved!.id)).toBe(true);
    expect(readPendingSessions("user-456")).toHaveLength(1);
  });
});
