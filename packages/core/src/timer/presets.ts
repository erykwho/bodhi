import { getAmbientSoundOption } from "../audio/sounds";
import { parseTimerPreferences } from "./preferences";
import type { TimerPreferences } from "./types";

export const MAX_TIMER_PRESETS = 12;
export const MAX_PRESET_NAME_LENGTH = 36;
export const LOCAL_PRESETS_STORAGE_KEY = "bodhi.timer.presets.v1";

export interface TimerPresetItem {
  id: string;
  name: string;
  preferences: TimerPreferences;
  createdAt: string;
}

/**
 * Normalizes and clamps a user-provided preset name.
 */
export function sanitizePresetName(raw: string): string {
  return raw
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_PRESET_NAME_LENGTH);
}

/**
 * Checks whether a saved preset matches the active TimerPreferences exactly.
 */
export function doesPresetMatchPreferences(
  preset: Pick<TimerPresetItem, "preferences">,
  prefs: TimerPreferences
): boolean {
  const p = preset.preferences;
  return (
    p.openEnded === prefs.openEnded &&
    (p.openEnded || p.durationMinutes === prefs.durationMinutes) &&
    p.warmupSeconds === prefs.warmupSeconds &&
    p.startBell === prefs.startBell &&
    p.endBell === prefs.endBell &&
    (p.endBell === "none" || p.endBellStrikes === prefs.endBellStrikes) &&
    Math.abs(p.bellVolume - prefs.bellVolume) < 0.001 &&
    p.intervalEnabled === prefs.intervalEnabled &&
    (!p.intervalEnabled ||
      (p.intervalMinutes === prefs.intervalMinutes &&
        p.intervalBell === prefs.intervalBell)) &&
    p.ambientSound === prefs.ambientSound &&
    (p.ambientSound === "silence" ||
      Math.abs(p.ambientVolume - prefs.ambientVolume) < 0.001)
  );
}

export interface PresetSummaryLabels {
  openLabel?: string;
  ambientLabel?: string;
  everyMinutes?: (minutes: number) => string;
}

/**
 * Builds a compact human-readable subtitle for a preset (e.g., "15m · Gentle Rain" or "Open · Gentle Rain").
 */
export function formatPresetSummary(
  prefs: TimerPreferences,
  labels?: PresetSummaryLabels
): string {
  const parts = [
    prefs.openEnded ? (labels?.openLabel ?? "Open") : `${prefs.durationMinutes}m`,
  ];
  if (prefs.ambientSound !== "silence") {
    parts.push(
      labels?.ambientLabel ?? getAmbientSoundOption(prefs.ambientSound).name
    );
  }
  if (prefs.intervalEnabled) {
    parts.push(
      labels?.everyMinutes
        ? labels.everyMinutes(prefs.intervalMinutes)
        : `Every ${prefs.intervalMinutes}m`
    );
  }
  return parts.join(" · ");
}

/**
 * Safely parses an untrusted JSON value into a validated list of TimerPresetItem.
 */
export function parseLocalPresets(raw: unknown): TimerPresetItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (item): item is Record<string, unknown> =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as Record<string, unknown>).id === "string" &&
        typeof (item as Record<string, unknown>).name === "string"
    )
    .map((item) => ({
      id: String(item.id),
      name: sanitizePresetName(String(item.name)) || "Preset",
      preferences: parseTimerPreferences(item.preferences),
      createdAt:
        typeof item.createdAt === "string"
          ? item.createdAt
          : new Date().toISOString(),
    }))
    .slice(0, MAX_TIMER_PRESETS);
}
