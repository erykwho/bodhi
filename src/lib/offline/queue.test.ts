import { describe, expect, it, vi } from "vitest";
import type { KeyValueStorage } from "@bodhi/core/offline/storage";
import type { MeditationSessionItem } from "@/lib/history/types";
import {
  buildPendingSession,
  createOfflineSessionQueue,
  drainPendingSessionQueue,
  isPendingSessionId,
  mergeSessionsWithPending,
  parseCachedSessions,
  PENDING_STORAGE_KEY_PREFIX,
  pendingSessionToPayload,
} from "./queue";

function createMemoryStorage(
  initial: Record<string, string> = {}
): KeyValueStorage {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

describe("offline session queue", () => {
  it("builds a pending session with derived startedAt and pendingSync=true", () => {
    const endedAt = "2026-11-21T15:00:00.000Z";
    const pending = buildPendingSession(
      {
        mode: "TIMER",
        plannedDurationSec: 600,
        actualDurationSec: 600,
        completed: true,
        note: "  Calm morning  ",
        endedAt,
      },
      "pending-test-1"
    );

    expect(isPendingSessionId(pending.id)).toBe(true);
    expect(pending.pendingSync).toBe(true);
    expect(pending.note).toBe("Calm morning");
    expect(pending.startedAt).toBe("2026-11-21T14:50:00.000Z");
    expect(pending.endedAt).toBe(endedAt);
  });

  it("converts a pending session cleanly back to a save payload", () => {
    const pending = buildPendingSession(
      {
        mode: "TIMER",
        plannedDurationSec: 300,
        actualDurationSec: 180,
        completed: false,
        note: "Short break",
        startedAt: "2026-11-21T10:00:00.000Z",
        endedAt: "2026-11-21T10:03:00.000Z",
      },
      "pending-test-2"
    );

    expect(pendingSessionToPayload(pending)).toEqual({
      mode: "TIMER",
      trackId: null,
      trackTitle: null,
      trackProvider: null,
      breathingPattern: null,
      plannedDurationSec: 300,
      actualDurationSec: 180,
      completed: false,
      note: "Short break",
      startedAt: "2026-11-21T10:00:00.000Z",
      endedAt: "2026-11-21T10:03:00.000Z",
    });
  });

  it("merges synced and pending sessions newest-first without duplicates", () => {
    const synced = [
      {
        id: "srv-1",
        mode: "TIMER" as const,
        trackId: null,
        trackTitle: null,
        trackProvider: null,
        plannedDurationSec: 600,
        actualDurationSec: 600,
        completed: true,
        note: null,
        startedAt: "2026-11-20T09:00:00.000Z",
        endedAt: "2026-11-20T09:10:00.000Z",
      },
    ];

    const pending = [
      buildPendingSession(
        {
          mode: "TIMER",
          plannedDurationSec: 900,
          actualDurationSec: 900,
          completed: true,
          endedAt: "2026-11-21T09:15:00.000Z",
        },
        "pending-1"
      ),
    ];

    const merged = mergeSessionsWithPending(synced, pending);
    expect(merged.map((s) => s.id)).toEqual(["pending-1", "srv-1"]);
    expect(merged[0].pendingSync).toBe(true);
    expect(merged[1].pendingSync).toBe(false);
  });

  it("drops malformed session entries and normalizes optional fields in parseCachedSessions", () => {
    expect(parseCachedSessions(null)).toEqual([]);
    expect(parseCachedSessions("not-an-array")).toEqual([]);
    expect(parseCachedSessions({ id: "x" })).toEqual([]);

    const parsed = parseCachedSessions([
      null,
      42,
      { id: "", mode: "TIMER", actualDurationSec: 60, startedAt: "2026-11-21T09:00:00.000Z", endedAt: "2026-11-21T09:01:00.000Z" },
      { id: "bad-mode", mode: "INVALID", actualDurationSec: 60, startedAt: "2026-11-21T09:00:00.000Z", endedAt: "2026-11-21T09:01:00.000Z" },
      { id: "neg-duration", mode: "TIMER", actualDurationSec: -5, startedAt: "2026-11-21T09:00:00.000Z", endedAt: "2026-11-21T09:01:00.000Z" },
      { id: "bad-date", mode: "TIMER", actualDurationSec: 60, startedAt: "not-a-date", endedAt: "2026-11-21T09:01:00.000Z" },
      {
        id: "valid-1",
        mode: "TRACK",
        trackId: "trk-1",
        trackTitle: "Morning Calm",
        trackProvider: "UNKNOWN_PROVIDER",
        breathingPattern: "   ",
        plannedDurationSec: -10,
        actualDurationSec: 300,
        note: "   ",
        startedAt: "2026-11-21T09:00:00.000Z",
        endedAt: "2026-11-21T09:05:00.000Z",
      },
      {
        // Duplicate ID should be ignored
        id: "valid-1",
        mode: "TIMER",
        actualDurationSec: 600,
        completed: true,
        startedAt: "2026-11-21T10:00:00.000Z",
        endedAt: "2026-11-21T10:10:00.000Z",
      },
      {
        id: "valid-2",
        mode: "BREATHING",
        breathingPattern: "Box 4-4-4-4",
        plannedDurationSec: 180,
        actualDurationSec: 180,
        completed: true,
        note: "Steady",
        startedAt: "2026-11-21T11:00:00.000Z",
        endedAt: "2026-11-21T11:03:00.000Z",
      },
    ]);

    expect(parsed).toEqual([
      {
        id: "valid-1",
        mode: "TRACK",
        trackId: "trk-1",
        trackTitle: "Morning Calm",
        trackProvider: null,
        breathingPattern: null,
        plannedDurationSec: null,
        actualDurationSec: 300,
        completed: false,
        note: null,
        startedAt: "2026-11-21T09:00:00.000Z",
        endedAt: "2026-11-21T09:05:00.000Z",
      },
      {
        id: "valid-2",
        mode: "BREATHING",
        trackId: null,
        trackTitle: null,
        trackProvider: null,
        breathingPattern: "Box 4-4-4-4",
        plannedDurationSec: 180,
        actualDurationSec: 180,
        completed: true,
        note: "Steady",
        startedAt: "2026-11-21T11:00:00.000Z",
        endedAt: "2026-11-21T11:03:00.000Z",
      },
    ]);
  });

  it("handles corrupt storage gracefully in createOfflineSessionQueue", () => {
    const storage = createMemoryStorage({
      [`${PENDING_STORAGE_KEY_PREFIX}user-1`]: "{corrupt-json",
    });
    const queue = createOfflineSessionQueue(storage);
    expect(queue.readPendingSessions("user-1")).toEqual([]);
  });

  it("drains multiple (N >= 2) pending sessions oldest-first without premature cancellation", async () => {
    const queue = createOfflineSessionQueue(createMemoryStorage());
    const userId = "user-1";

    const s1 = queue.enqueuePendingSession(userId, {
      mode: "TIMER",
      plannedDurationSec: 300,
      actualDurationSec: 300,
      completed: true,
      endedAt: "2026-11-21T08:05:00.000Z",
    });
    const s2 = queue.enqueuePendingSession(userId, {
      mode: "BREATHING",
      breathingPattern: "Box 4-4-4-4",
      plannedDurationSec: 180,
      actualDurationSec: 180,
      completed: true,
      endedAt: "2026-11-21T09:03:00.000Z",
    });
    const s3 = queue.enqueuePendingSession(userId, {
      mode: "TIMER",
      plannedDurationSec: null,
      actualDurationSec: 420,
      completed: true,
      endedAt: "2026-11-21T10:07:00.000Z",
    });

    const syncedOrder: string[] = [];
    const remainingSnapshots: number[] = [];

    const result = await drainPendingSessionQueue({
      queue,
      userId,
      shouldContinue: () => true,
      syncSession: async (payload, pendingItem) => {
        syncedOrder.push(pendingItem.id);
        return {
          ...pendingItem,
          ...payload,
          id: `srv-${syncedOrder.length}`,
          trackId: payload.trackId ?? null,
          trackTitle: payload.trackTitle ?? null,
          trackProvider: payload.trackProvider ?? null,
          breathingPattern: payload.breathingPattern ?? null,
          plannedDurationSec: payload.plannedDurationSec ?? null,
          note: payload.note ?? null,
          startedAt: pendingItem.startedAt,
          endedAt: pendingItem.endedAt,
          pendingSync: false,
        };
      },
      onItemSynced: (_pending, _synced, remaining) => {
        remainingSnapshots.push(remaining.length);
      },
    });

    expect(result).toEqual({ syncedCount: 3, failedIds: [] });
    expect(syncedOrder).toEqual([s1.id, s2.id, s3.id]);
    expect(remainingSnapshots).toEqual([2, 1, 0]);
    expect(queue.readPendingSessions(userId)).toEqual([]);
  });

  it("drains items enqueued mid-flush and skips permanently rejected items without looping", async () => {
    const queue = createOfflineSessionQueue(createMemoryStorage());
    const userId = "user-1";

    const first = queue.enqueuePendingSession(userId, {
      mode: "TIMER",
      plannedDurationSec: 300,
      actualDurationSec: 300,
      completed: true,
      endedAt: "2026-11-21T08:05:00.000Z",
    });
    const rejected = queue.enqueuePendingSession(userId, {
      mode: "TIMER",
      plannedDurationSec: 600,
      actualDurationSec: 600,
      completed: true,
      endedAt: "2026-11-21T09:10:00.000Z",
    });

    let addedLateItem = false;
    let lateId = "";
    const attempts = new Map<string, number>();

    const result = await drainPendingSessionQueue({
      queue,
      userId,
      shouldContinue: () => true,
      syncSession: async (_payload, pendingItem) => {
        attempts.set(pendingItem.id, (attempts.get(pendingItem.id) ?? 0) + 1);
        if (pendingItem.id === first.id && !addedLateItem) {
          addedLateItem = true;
          lateId = queue.enqueuePendingSession(userId, {
            mode: "TIMER",
            plannedDurationSec: 120,
            actualDurationSec: 120,
            completed: true,
            endedAt: "2026-11-21T10:02:00.000Z",
          }).id;
        }
        if (pendingItem.id === rejected.id) {
          return null;
        }
        return {
          ...pendingItem,
          id: `srv-${pendingItem.id}`,
          pendingSync: false,
        } satisfies MeditationSessionItem;
      },
      onItemSynced: vi.fn(),
    });

    expect(result).toEqual({ syncedCount: 2, failedIds: [rejected.id] });
    expect(attempts.get(rejected.id)).toBe(1);
    expect(attempts.get(lateId)).toBe(1);
    expect(queue.readPendingSessions(userId).map((s) => s.id)).toEqual([
      rejected.id,
    ]);
  });

  it("stops cleanly on thrown network error or when shouldContinue becomes false mid-flush", async () => {
    const queue = createOfflineSessionQueue(createMemoryStorage());
    const userId = "user-1";

    const s1 = queue.enqueuePendingSession(userId, {
      mode: "TIMER",
      plannedDurationSec: 300,
      actualDurationSec: 300,
      completed: true,
      endedAt: "2026-11-21T08:05:00.000Z",
    });
    const s2 = queue.enqueuePendingSession(userId, {
      mode: "TIMER",
      plannedDurationSec: 600,
      actualDurationSec: 600,
      completed: true,
      endedAt: "2026-11-21T09:10:00.000Z",
    });

    let online = true;
    const onItemSynced = vi.fn();

    const result = await drainPendingSessionQueue({
      queue,
      userId,
      shouldContinue: () => online,
      syncSession: async (_payload, pendingItem) => {
        if (pendingItem.id === s1.id) {
          online = false;
          return {
            ...pendingItem,
            id: "srv-1",
            pendingSync: false,
          };
        }
        throw new Error("Should not attempt s2 after offline");
      },
      onItemSynced,
    });

    expect(result).toEqual({ syncedCount: 1, failedIds: [] });
    expect(onItemSynced).not.toHaveBeenCalled();
    expect(queue.readPendingSessions(userId).map((s) => s.id)).toEqual([s2.id]);
  });

  it("breaks cleanly on thrown network error while preserving all unsynced items", async () => {
    const queue = createOfflineSessionQueue(createMemoryStorage());
    const userId = "user-1";

    const s1 = queue.enqueuePendingSession(userId, {
      mode: "TIMER",
      plannedDurationSec: 300,
      actualDurationSec: 300,
      completed: true,
      endedAt: "2026-11-21T08:05:00.000Z",
    });
    const s2 = queue.enqueuePendingSession(userId, {
      mode: "TIMER",
      plannedDurationSec: 600,
      actualDurationSec: 600,
      completed: true,
      endedAt: "2026-11-21T09:10:00.000Z",
    });

    const syncSession = vi.fn(async () => {
      throw new Error("Network disconnected");
    });
    const onItemSynced = vi.fn();

    const result = await drainPendingSessionQueue({
      queue,
      userId,
      shouldContinue: () => true,
      syncSession,
      onItemSynced,
    });

    expect(result).toEqual({ syncedCount: 0, failedIds: [s1.id] });
    expect(syncSession).toHaveBeenCalledTimes(1);
    expect(onItemSynced).not.toHaveBeenCalled();
    expect(queue.readPendingSessions(userId).map((s) => s.id)).toEqual([
      s2.id,
      s1.id,
    ]);
  });
});
