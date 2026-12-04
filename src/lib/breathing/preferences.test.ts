import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BREATHING_PREFERENCES_SAVE_DEBOUNCE_MS,
  BREATHING_PREFERENCES_STORAGE_KEY,
  DEFAULT_BREATHING_PREFERENCES,
  flushPendingBreathingPreferences,
  getBreathingPreferencesSnapshot,
  parseBreathingPreferences,
  updateBreathingPreferences,
  updateBreathingPreferencesDebounced,
} from "./preferences";

describe("breathing preferences", () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    flushPendingBreathingPreferences();
    vi.useRealTimers();
    vi.restoreAllMocks();
    if (originalWindow === undefined) {
      delete (globalThis as { window?: Window }).window;
    } else {
      globalThis.window = originalWindow;
    }
  });

  it("falls back safely on null, undefined, or malformed payloads", () => {
    expect(parseBreathingPreferences(null)).toEqual(
      DEFAULT_BREATHING_PREFERENCES
    );
    expect(parseBreathingPreferences("bad")).toEqual(
      DEFAULT_BREATHING_PREFERENCES
    );
  });

  it("parses legacy v1 payloads without mode or retention fields using safe defaults", () => {
    const parsed = parseBreathingPreferences({
      patternId: "4-7-8",
      customRhythm: {
        inhaleSec: 5,
        holdInSec: 3,
        exhaleSec: 7,
        holdOutSec: 1,
      },
      durationMinutes: 6,
      cueMode: "chime",
      hapticsEnabled: false,
      ambientSound: "ocean-waves",
      ambientVolume: 0.4,
    });

    expect(parsed).toEqual({
      mode: "rhythmic",
      patternId: "4-7-8",
      customRhythm: {
        inhaleSec: 5,
        holdInSec: 3,
        exhaleSec: 7,
        holdOutSec: 1,
      },
      durationMinutes: 6,
      retention: DEFAULT_BREATHING_PREFERENCES.retention,
      cueMode: "chime",
      hapticsEnabled: false,
      ambientSound: "ocean-waves",
      ambientVolume: 0.4,
    });
  });

  it("parses valid retention preferences, ignores legacy retentionMinuteChime, and clamps out-of-range values", () => {
    const parsed = parseBreathingPreferences({
      mode: "retention",
      retention: {
        rounds: 4,
        breathsPerRound: 40,
        pace: "fast",
        recoveryHoldSec: 18,
        retentionMinuteChime: true,
      },
    });

    expect(parsed.mode).toBe("retention");
    expect(parsed.retention).toEqual({
      rounds: 4,
      breathsPerRound: 40,
      pace: "fast",
      recoveryHoldSec: 18,
    });

    const sanitized = parseBreathingPreferences({
      mode: "unknown-mode",
      patternId: "unknown",
      durationMinutes: 120,
      retention: {
        rounds: 99,
        breathsPerRound: 3,
        pace: "turbo",
        recoveryHoldSec: 120,
        retentionMinuteChime: "nope",
      },
      cueMode: "loud",
      hapticsEnabled: "yes",
      ambientSound: "forest",
      ambientVolume: 2.5,
    });

    expect(sanitized.mode).toBe("rhythmic");
    expect(sanitized.patternId).toBe(DEFAULT_BREATHING_PREFERENCES.patternId);
    expect(sanitized.durationMinutes).toBe(30);
    expect(sanitized.retention).toEqual({
      rounds: 5,
      breathsPerRound: 15,
      pace: "standard",
      recoveryHoldSec: 20,
    });
    expect(sanitized.cueMode).toBe(DEFAULT_BREATHING_PREFERENCES.cueMode);
    expect(sanitized.hapticsEnabled).toBe(true);
    expect(sanitized.ambientSound).toBe("silence");
    expect(sanitized.ambientVolume).toBe(1);
  });

  it("debounces ambient volume slider writes, flushes on pagehide, and cancels stale timers on synchronous saves", () => {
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

    updateBreathingPreferencesDebounced({ ambientVolume: 0.3 });
    updateBreathingPreferencesDebounced({ ambientVolume: 0.7 });
    expect(getBreathingPreferencesSnapshot().ambientVolume).toBe(0.7);
    expect(setItem).not.toHaveBeenCalled();

    vi.advanceTimersByTime(BREATHING_PREFERENCES_SAVE_DEBOUNCE_MS);
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(
      JSON.parse(store.get(BREATHING_PREFERENCES_STORAGE_KEY) ?? "{}")
    ).toMatchObject({ ambientVolume: 0.7 });

    // Synchronous discrete update cancels pending debounced save
    updateBreathingPreferencesDebounced({ ambientVolume: 0.15 });
    updateBreathingPreferences({ durationMinutes: 8, ambientVolume: 0.85 });
    expect(setItem).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(BREATHING_PREFERENCES_SAVE_DEBOUNCE_MS * 2);
    expect(setItem).toHaveBeenCalledTimes(2);
    expect(
      JSON.parse(store.get(BREATHING_PREFERENCES_STORAGE_KEY) ?? "{}")
    ).toMatchObject({ durationMinutes: 8, ambientVolume: 0.85 });

    // pagehide flushes immediately
    updateBreathingPreferencesDebounced({ ambientVolume: 0.45 });
    for (const cb of pagehideListeners) cb();
    expect(setItem).toHaveBeenCalledTimes(3);
    expect(
      JSON.parse(store.get(BREATHING_PREFERENCES_STORAGE_KEY) ?? "{}")
    ).toMatchObject({ ambientVolume: 0.45 });
  });
});
