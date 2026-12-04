import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_TIMER_PREFERENCES,
  TIMER_PREFERENCES_SAVE_DEBOUNCE_MS,
  TIMER_PREFERENCES_STORAGE_KEY,
  flushPendingTimerPreferences,
  getTimerPreferencesSnapshot,
  parseTimerPreferences,
  updateTimerPreferences,
  updateTimerPreferencesDebounced,
} from "./preferences";

describe("timer preferences", () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    flushPendingTimerPreferences();
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (originalWindow === undefined) {
      delete (globalThis as { window?: Window }).window;
    } else {
      globalThis.window = originalWindow;
    }
  });

  it("returns defaults for null, undefined, or non-object payloads", () => {
    expect(parseTimerPreferences(null)).toEqual(DEFAULT_TIMER_PREFERENCES);
    expect(parseTimerPreferences(undefined)).toEqual(DEFAULT_TIMER_PREFERENCES);
    expect(parseTimerPreferences("invalid")).toEqual(DEFAULT_TIMER_PREFERENCES);
  });

  it("parses valid preferences accurately", () => {
    const parsed = parseTimerPreferences({
      durationMinutes: 20,
      openEnded: true,
      warmupSeconds: 10,
      startBell: "tibetan-healing-bowl",
      endBell: "none",
      endBellStrikes: 3,
      bellVolume: 0.7,
      intervalEnabled: true,
      intervalMinutes: 5,
      intervalBell: "wood-block",
      ambientSound: "gentle-rain",
      ambientVolume: 0.65,
    });

    expect(parsed).toEqual({
      durationMinutes: 20,
      openEnded: true,
      warmupSeconds: 10,
      startBell: "tibetan-healing-bowl",
      endBell: "none",
      endBellStrikes: 3,
      bellVolume: 0.7,
      intervalEnabled: true,
      intervalMinutes: 5,
      intervalBell: "wood-block",
      ambientSound: "gentle-rain",
      ambientVolume: 0.65,
    });
  });

  it("clamps numeric fields and falls back for unknown sound IDs or legacy shapes", () => {
    const parsed = parseTimerPreferences({
      durationMinutes: 999,
      openEnded: "yes",
      warmupSeconds: 99,
      startBell: "unknown-bell",
      endBell: 123,
      endBellStrikes: 5,
      bellVolume: 1.5,
      intervalEnabled: "yes",
      intervalMinutes: 0,
      intervalBell: "none",
      ambientSound: "thunderstorm",
      ambientVolume: 1.5,
    });

    expect(parsed).toEqual({
      durationMinutes: 180,
      openEnded: false,
      warmupSeconds: DEFAULT_TIMER_PREFERENCES.warmupSeconds,
      startBell: DEFAULT_TIMER_PREFERENCES.startBell,
      endBell: DEFAULT_TIMER_PREFERENCES.endBell,
      endBellStrikes: DEFAULT_TIMER_PREFERENCES.endBellStrikes,
      bellVolume: 1,
      intervalEnabled: false,
      intervalMinutes: 1,
      intervalBell: DEFAULT_TIMER_PREFERENCES.intervalBell,
      ambientSound: DEFAULT_TIMER_PREFERENCES.ambientSound,
      ambientVolume: 1,
    });
  });

  it("debounces slider writes, flushes on pagehide, and cancels stale timers on synchronous saves", () => {
    vi.useFakeTimers();
    const store = new Map<string, string>();
    const setItem = vi.fn((k: string, v: string) => {
      store.set(k, v);
    });
    const pagehideListeners = new Set<() => void>();

    (globalThis as unknown as { window: Record<string, unknown> }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem,
      },
      addEventListener: vi.fn((event: string, cb: () => void) => {
        if (event === "pagehide") pagehideListeners.add(cb);
      }),
      removeEventListener: vi.fn((event: string, cb: () => void) => {
        if (event === "pagehide") pagehideListeners.delete(cb);
      }),
    };

    // Rapid volume slider drags update snapshot immediately but coalesce localStorage writes
    updateTimerPreferencesDebounced({ ambientVolume: 0.2 });
    updateTimerPreferencesDebounced({ ambientVolume: 0.5 });
    updateTimerPreferencesDebounced({ bellVolume: 0.6 });
    expect(getTimerPreferencesSnapshot().ambientVolume).toBe(0.5);
    expect(getTimerPreferencesSnapshot().bellVolume).toBe(0.6);
    expect(setItem).not.toHaveBeenCalled();

    vi.advanceTimersByTime(TIMER_PREFERENCES_SAVE_DEBOUNCE_MS);
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse(store.get(TIMER_PREFERENCES_STORAGE_KEY) ?? "{}")
    ).toMatchObject({ ambientVolume: 0.5, bellVolume: 0.6 });

    // Synchronous discrete update cancels pending debounced save without stale overwrite
    updateTimerPreferencesDebounced({ ambientVolume: 0.25 });
    updateTimerPreferences({ durationMinutes: 25, ambientVolume: 0.9 });
    expect(setItem).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(TIMER_PREFERENCES_SAVE_DEBOUNCE_MS * 2);
    expect(setItem).toHaveBeenCalledTimes(2);
    expect(
      JSON.parse(store.get(TIMER_PREFERENCES_STORAGE_KEY) ?? "{}")
    ).toMatchObject({ durationMinutes: 25, ambientVolume: 0.9 });

    // pagehide flushes pending debounced save immediately
    updateTimerPreferencesDebounced({ bellVolume: 0.4 });
    expect(setItem).toHaveBeenCalledTimes(2);
    for (const cb of pagehideListeners) cb();
    expect(setItem).toHaveBeenCalledTimes(3);
    expect(
      JSON.parse(store.get(TIMER_PREFERENCES_STORAGE_KEY) ?? "{}")
    ).toMatchObject({ bellVolume: 0.4 });
  });
});
