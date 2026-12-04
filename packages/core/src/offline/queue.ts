import type {
  MeditationSessionItem,
  SaveSessionPayload,
  SessionModeType,
} from "../history/types";
import { isValidTrackProvider } from "../tracks/providers";
import type { KeyValueStorage } from "./storage";

export const PENDING_SESSION_PREFIX = "pending-";
export const PENDING_STORAGE_KEY_PREFIX = "bodhi-pending-sessions:";
export const HISTORY_CACHE_KEY_PREFIX = "bodhi-history-cache:";

export function isPendingSessionId(id: string): boolean {
  return id.startsWith(PENDING_SESSION_PREFIX);
}

function generateClientId(): string {
  const globalCrypto = (
    globalThis as { crypto?: { randomUUID?: () => string } }
  ).crypto;
  if (globalCrypto && typeof globalCrypto.randomUUID === "function") {
    return `${PENDING_SESSION_PREFIX}${globalCrypto.randomUUID()}`;
  }
  return `${PENDING_SESSION_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Creates a local pending MeditationSessionItem from a save payload.
 */
export function buildPendingSession(
  payload: SaveSessionPayload,
  id: string = generateClientId()
): MeditationSessionItem {
  const endedAt = payload.endedAt ?? new Date().toISOString();
  const startedAt =
    payload.startedAt ??
    new Date(
      new Date(endedAt).getTime() - payload.actualDurationSec * 1000
    ).toISOString();

  return {
    id,
    mode: payload.mode,
    trackId: payload.trackId ?? null,
    trackTitle: payload.trackTitle ?? null,
    trackProvider: payload.trackProvider ?? null,
    breathingPattern: payload.breathingPattern ?? null,
    plannedDurationSec: payload.plannedDurationSec ?? null,
    actualDurationSec: payload.actualDurationSec,
    completed: payload.completed,
    note: payload.note?.trim() || null,
    startedAt,
    endedAt,
    pendingSync: true,
  };
}

/**
 * Converts a pending session back into the POST /api/sessions payload.
 */
export function pendingSessionToPayload(
  session: MeditationSessionItem
): SaveSessionPayload {
  return {
    mode: session.mode,
    trackId: session.trackId,
    trackTitle: session.trackTitle,
    trackProvider: session.trackProvider,
    breathingPattern: session.breathingPattern ?? null,
    plannedDurationSec: session.plannedDurationSec,
    actualDurationSec: session.actualDurationSec,
    completed: session.completed,
    note: session.note,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
  };
}

/**
 * Merges synced server sessions with locally queued pending sessions,
 * deduplicating by id and sorting newest-first by endedAt.
 */
export function mergeSessionsWithPending(
  syncedSessions: ReadonlyArray<MeditationSessionItem>,
  pendingSessions: ReadonlyArray<MeditationSessionItem>
): MeditationSessionItem[] {
  const byId = new Map<string, MeditationSessionItem>();

  for (const session of syncedSessions) {
    byId.set(session.id, { ...session, pendingSync: false });
  }
  for (const pending of pendingSessions) {
    if (!byId.has(pending.id)) {
      byId.set(pending.id, { ...pending, pendingSync: true });
    }
  }

  const entries: Array<{ session: MeditationSessionItem; endedAtMs: number }> =
    [];
  for (const session of byId.values()) {
    entries.push({ session, endedAtMs: Date.parse(session.endedAt) });
  }

  entries.sort((a, b) => b.endedAtMs - a.endedAtMs);
  return entries.map((entry) => entry.session);
}

function isValidSessionMode(value: unknown): value is SessionModeType {
  return value === "TIMER" || value === "TRACK" || value === "BREATHING";
}

function isValidIsoTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    Number.isFinite(Date.parse(value))
  );
}

/**
 * Defensively parses cached or pending MeditationSessionItem arrays from storage,
 * dropping malformed entries and normalizing optional/nullable fields.
 */
export function parseCachedSessions(raw: unknown): MeditationSessionItem[] {
  if (!Array.isArray(raw)) return [];
  const result: MeditationSessionItem[] = [];
  const seenIds = new Set<string>();

  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const item = entry as Partial<MeditationSessionItem>;

    if (
      typeof item.id !== "string" ||
      item.id.trim().length === 0 ||
      !isValidSessionMode(item.mode) ||
      typeof item.actualDurationSec !== "number" ||
      !Number.isFinite(item.actualDurationSec) ||
      item.actualDurationSec < 0 ||
      !isValidIsoTimestamp(item.startedAt) ||
      !isValidIsoTimestamp(item.endedAt)
    ) {
      continue;
    }

    if (seenIds.has(item.id)) continue;
    seenIds.add(item.id);

    const plannedDurationSec =
      typeof item.plannedDurationSec === "number" &&
      Number.isFinite(item.plannedDurationSec) &&
      item.plannedDurationSec >= 0
        ? item.plannedDurationSec
        : null;

    result.push({
      id: item.id,
      mode: item.mode,
      trackId:
        typeof item.trackId === "string" && item.trackId.trim().length > 0
          ? item.trackId
          : null,
      trackTitle:
        typeof item.trackTitle === "string" && item.trackTitle.trim().length > 0
          ? item.trackTitle
          : null,
      trackProvider: isValidTrackProvider(item.trackProvider)
        ? item.trackProvider
        : null,
      breathingPattern:
        typeof item.breathingPattern === "string" &&
        item.breathingPattern.trim().length > 0
          ? item.breathingPattern
          : null,
      plannedDurationSec,
      actualDurationSec: item.actualDurationSec,
      completed: Boolean(item.completed),
      note:
        typeof item.note === "string" && item.note.trim().length > 0
          ? item.note
          : null,
      startedAt: item.startedAt,
      endedAt: item.endedAt,
      ...(typeof item.pendingSync === "boolean"
        ? { pendingSync: item.pendingSync }
        : {}),
    });
  }

  return result;
}

function safeParseArray(raw: string | null): MeditationSessionItem[] {
  if (!raw) return [];
  try {
    return parseCachedSessions(JSON.parse(raw));
  } catch {
    return [];
  }
}

export interface DrainPendingSessionsOptions {
  queue: Pick<
    OfflineSessionQueue,
    "readPendingSessions" | "removePendingSession"
  >;
  userId: string;
  shouldContinue: () => boolean;
  syncSession: (
    payload: SaveSessionPayload,
    pendingItem: MeditationSessionItem
  ) => Promise<MeditationSessionItem | null>;
  onItemSynced: (
    pendingItem: MeditationSessionItem,
    synced: MeditationSessionItem,
    remainingPending: MeditationSessionItem[]
  ) => void;
}

export interface DrainPendingSessionsResult {
  syncedCount: number;
  failedIds: string[];
}

/**
 * Drains all locally queued pending sessions for `userId` in chronological
 * order (oldest first). Re-reads storage on each iteration so items added
 * mid-flush are also drained, while tracking `failedIds` per pass so a
 * permanently failing item never spins infinitely.
 */
export async function drainPendingSessionQueue({
  queue,
  userId,
  shouldContinue,
  syncSession,
  onItemSynced,
}: DrainPendingSessionsOptions): Promise<DrainPendingSessionsResult> {
  const failedIds = new Set<string>();
  let syncedCount = 0;

  while (shouldContinue()) {
    const pendingList = queue.readPendingSessions(userId);
    // Sync oldest first to preserve chronological order
    const nextItem = [...pendingList]
      .reverse()
      .find((item) => !failedIds.has(item.id));

    if (!nextItem) break;

    let synced: MeditationSessionItem | null = null;
    try {
      synced = await syncSession(pendingSessionToPayload(nextItem), nextItem);
    } catch {
      failedIds.add(nextItem.id);
      break;
    }

    if (!synced || isPendingSessionId(synced.id)) {
      failedIds.add(nextItem.id);
      if (!shouldContinue()) break;
      continue;
    }

    queue.removePendingSession(userId, nextItem.id);
    syncedCount += 1;

    if (shouldContinue()) {
      onItemSynced(nextItem, synced, queue.readPendingSessions(userId));
    }
  }

  return {
    syncedCount,
    failedIds: Array.from(failedIds),
  };
}

export interface OfflineSessionQueue {
  readPendingSessions(userId: string): MeditationSessionItem[];
  writePendingSessions(userId: string, sessions: MeditationSessionItem[]): void;
  enqueuePendingSession(
    userId: string,
    payload: SaveSessionPayload
  ): MeditationSessionItem;
  updatePendingSessionNote(
    userId: string,
    sessionId: string,
    note: string | null
  ): MeditationSessionItem | null;
  removePendingSession(userId: string, sessionId: string): void;
  readCachedHistory(userId: string): MeditationSessionItem[];
  writeCachedHistory(
    userId: string,
    sessions: ReadonlyArray<MeditationSessionItem>
  ): void;
}

/**
 * Creates a platform-agnostic offline session queue & history cache backed by
 * any KeyValueStorage (Web localStorage or React Native MMKV).
 */
export function createOfflineSessionQueue(
  storage: KeyValueStorage
): OfflineSessionQueue {
  const readPendingSessions = (userId: string): MeditationSessionItem[] => {
    if (!userId) return [];
    try {
      return safeParseArray(
        storage.getItem(`${PENDING_STORAGE_KEY_PREFIX}${userId}`)
      ).map((item) => ({ ...item, pendingSync: true }));
    } catch {
      return [];
    }
  };

  const writePendingSessions = (
    userId: string,
    sessions: MeditationSessionItem[]
  ): void => {
    if (!userId) return;
    try {
      storage.setItem(
        `${PENDING_STORAGE_KEY_PREFIX}${userId}`,
        JSON.stringify(sessions)
      );
    } catch {
      // Ignore storage quota errors
    }
  };

  const enqueuePendingSession = (
    userId: string,
    payload: SaveSessionPayload
  ): MeditationSessionItem => {
    const pending = buildPendingSession(payload);
    const existing = readPendingSessions(userId);
    writePendingSessions(userId, [pending, ...existing]);
    return pending;
  };

  const updatePendingSessionNote = (
    userId: string,
    sessionId: string,
    note: string | null
  ): MeditationSessionItem | null => {
    const existing = readPendingSessions(userId);
    let updatedItem: MeditationSessionItem | null = null;
    const next = existing.map((item) => {
      if (item.id === sessionId) {
        updatedItem = {
          ...item,
          note: note?.trim() || null,
          pendingSync: true,
        };
        return updatedItem;
      }
      return item;
    });
    if (updatedItem) {
      writePendingSessions(userId, next);
    }
    return updatedItem;
  };

  const removePendingSession = (userId: string, sessionId: string): void => {
    const existing = readPendingSessions(userId);
    writePendingSessions(
      userId,
      existing.filter((item) => item.id !== sessionId)
    );
  };

  const readCachedHistory = (userId: string): MeditationSessionItem[] => {
    if (!userId) return [];
    try {
      return safeParseArray(
        storage.getItem(`${HISTORY_CACHE_KEY_PREFIX}${userId}`)
      ).map((item) => ({ ...item, pendingSync: false }));
    } catch {
      return [];
    }
  };

  const writeCachedHistory = (
    userId: string,
    sessions: ReadonlyArray<MeditationSessionItem>
  ): void => {
    if (!userId) return;
    try {
      const syncedOnly = sessions
        .filter((item) => !item.pendingSync && !isPendingSessionId(item.id))
        .slice(0, 200);
      storage.setItem(
        `${HISTORY_CACHE_KEY_PREFIX}${userId}`,
        JSON.stringify(syncedOnly)
      );
    } catch {
      // Ignore storage quota errors
    }
  };

  return {
    readPendingSessions,
    writePendingSessions,
    enqueuePendingSession,
    updatePendingSessionNote,
    removePendingSession,
    readCachedHistory,
    writeCachedHistory,
  };
}
