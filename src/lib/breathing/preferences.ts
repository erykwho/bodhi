import {
  BREATHING_PREFERENCES_STORAGE_KEY,
  DEFAULT_BREATHING_PREFERENCES,
  parseBreathingPreferences,
} from "@bodhi/core/breathing/preferences";
import type { BreathingPreferences } from "@bodhi/core/breathing/types";

export {
  BREATHING_PREFERENCES_STORAGE_KEY,
  DEFAULT_BREATHING_PREFERENCES,
  parseBreathingPreferences,
} from "@bodhi/core/breathing/preferences";

export function loadBreathingPreferences(): BreathingPreferences {
  if (typeof window === "undefined") {
    return DEFAULT_BREATHING_PREFERENCES;
  }

  try {
    const stored = window.localStorage.getItem(
      BREATHING_PREFERENCES_STORAGE_KEY
    );
    if (!stored) return DEFAULT_BREATHING_PREFERENCES;
    return parseBreathingPreferences(JSON.parse(stored));
  } catch {
    return DEFAULT_BREATHING_PREFERENCES;
  }
}

export const BREATHING_PREFERENCES_SAVE_DEBOUNCE_MS = 150;

let pendingSaveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingPrefsToSave: BreathingPreferences | null = null;
let boundPagehideWindow: Window | null = null;

function cancelPendingBreathingPreferencesSave(): void {
  if (pendingSaveTimer !== null) {
    clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }
  pendingPrefsToSave = null;
}

function ensurePagehideFlushListener(): void {
  if (
    typeof window === "undefined" ||
    typeof window.addEventListener !== "function" ||
    boundPagehideWindow === window
  ) {
    return;
  }
  window.addEventListener("pagehide", flushPendingBreathingPreferences);
  boundPagehideWindow = window;
}

export function saveBreathingPreferences(prefs: BreathingPreferences): void {
  cancelPendingBreathingPreferencesSave();
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      BREATHING_PREFERENCES_STORAGE_KEY,
      JSON.stringify(prefs)
    );
  } catch {
    // Ignore storage quota or private-browsing errors
  }
}

export function flushPendingBreathingPreferences(): void {
  const pending = pendingPrefsToSave;
  cancelPendingBreathingPreferencesSave();
  if (pending) {
    saveBreathingPreferences(pending);
  }
}

export function scheduleSaveBreathingPreferences(
  prefs: BreathingPreferences,
  delayMs: number = BREATHING_PREFERENCES_SAVE_DEBOUNCE_MS
): void {
  if (typeof window === "undefined") return;
  ensurePagehideFlushListener();
  pendingPrefsToSave = prefs;
  if (pendingSaveTimer !== null) {
    clearTimeout(pendingSaveTimer);
  }
  pendingSaveTimer = setTimeout(() => {
    flushPendingBreathingPreferences();
  }, delayMs);
}

let cachedClientSnapshot: BreathingPreferences | null = null;
const preferenceListeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of preferenceListeners) {
    listener();
  }
}

export function getBreathingPreferencesServerSnapshot(): BreathingPreferences {
  return DEFAULT_BREATHING_PREFERENCES;
}

export function getBreathingPreferencesSnapshot(): BreathingPreferences {
  if (typeof window === "undefined") {
    return DEFAULT_BREATHING_PREFERENCES;
  }
  if (!cachedClientSnapshot) {
    cachedClientSnapshot = loadBreathingPreferences();
  }
  return cachedClientSnapshot;
}

export function subscribeBreathingPreferences(
  listener: () => void
): () => void {
  preferenceListeners.add(listener);

  if (typeof window === "undefined") {
    return () => {
      preferenceListeners.delete(listener);
    };
  }

  const handleStorage = (event: StorageEvent) => {
    if (event.key === BREATHING_PREFERENCES_STORAGE_KEY) {
      cancelPendingBreathingPreferencesSave();
      cachedClientSnapshot = loadBreathingPreferences();
      notifyListeners();
    }
  };

  window.addEventListener("storage", handleStorage);
  return () => {
    preferenceListeners.delete(listener);
    window.removeEventListener("storage", handleStorage);
  };
}

export function updateBreathingPreferences(
  patch: Partial<BreathingPreferences>
): BreathingPreferences {
  const current = getBreathingPreferencesSnapshot();
  const next = parseBreathingPreferences({ ...current, ...patch });
  cachedClientSnapshot = next;
  saveBreathingPreferences(next);
  notifyListeners();
  return next;
}

export function updateBreathingPreferencesDebounced(
  patch: Partial<BreathingPreferences>,
  delayMs: number = BREATHING_PREFERENCES_SAVE_DEBOUNCE_MS
): BreathingPreferences {
  const current = getBreathingPreferencesSnapshot();
  const next = parseBreathingPreferences({ ...current, ...patch });
  cachedClientSnapshot = next;
  scheduleSaveBreathingPreferences(next, delayMs);
  notifyListeners();
  return next;
}
