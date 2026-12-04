import { Platform } from "react-native";
import { writeHealthSyncEnabled } from "./storage";

export interface MindfulSessionRecord {
  startedAt: string;
  endedAt: string;
  actualDurationSec: number;
}

export interface HealthBridgeStatus {
  supported: boolean;
  platformName: "Apple Health" | "Health Connect" | "Health";
  enabled: boolean;
}

/**
 * Reports whether native Mindful Minutes integration is currently active.
 * Native HealthKit / Health Connect bindings are planned for a future release,
 * so this truthfully reports `supported: false` and `enabled: false`.
 */
export function getHealthBridgeStatus(): HealthBridgeStatus {
  const platformName =
    Platform.OS === "ios"
      ? "Apple Health"
      : Platform.OS === "android"
        ? "Health Connect"
        : "Health";

  return {
    supported: false,
    platformName,
    enabled: false,
  };
}

export async function setHealthSyncPreference(
  _enabled: boolean
): Promise<HealthBridgeStatus> {
  writeHealthSyncEnabled(false);
  return getHealthBridgeStatus();
}

/**
 * Mindful Minutes export is not yet active; always returns false without
 * reading from or writing to Apple Health / Health Connect.
 */
export async function recordMindfulSessionIfEnabled(
  _session: MindfulSessionRecord
): Promise<boolean> {
  void _session;
  return false;
}
