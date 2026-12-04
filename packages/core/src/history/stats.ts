import type {
  HistoryStats,
  MeditationSessionItem,
} from "./types";

/**
 * Minimum elapsed seconds required to prompt saving an early-stopped session.
 */
export const MIN_SAVEABLE_EARLY_STOP_SECONDS = 10;

export type HistoryPeriod = "7d" | "30d" | "all";

export interface CalendarDayCell {
  dateKey: string;
  dayOfMonth: number;
  sessionCount: number;
  totalSeconds: number;
  /** Heatmap intensity level: 0 = none, 1 = <10m, 2 = 10-24m, 3 = 25m+ */
  intensity: 0 | 1 | 2 | 3;
  isToday: boolean;
  isFuture: boolean;
}

export interface MonthlyCalendarData {
  year: number;
  month: number; // 0-indexed (0 = Jan, 11 = Dec)
  leadingEmptyCells: number;
  days: CalendarDayCell[];
  activeDaysCount: number;
  totalSecondsInMonth: number;
}

/**
 * Converts a Date into a local YYYY-MM-DD calendar key.
 */
export function toLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

const MS_PER_DAY = 86_400_000;

function addDays(date: Date, deltaDays: number): Date {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  copy.setDate(copy.getDate() + deltaDays);
  return copy;
}

/**
 * Converts a local calendar date into a DST-safe integer day number so
 * consecutive local calendar days always differ by exactly 1.
 */
function toLocalDayNumber(date: Date): number {
  return Math.floor(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / MS_PER_DAY
  );
}

function collectUniqueDayNumbers(
  sessions: ReadonlyArray<Pick<MeditationSessionItem, "endedAt">>
): Set<number> {
  const uniqueDays = new Set<number>();
  for (const session of sessions) {
    const parsed = new Date(session.endedAt);
    if (!Number.isNaN(parsed.getTime())) {
      uniqueDays.add(toLocalDayNumber(parsed));
    }
  }
  return uniqueDays;
}

function computeCurrentStreakFromDays(
  uniqueDays: ReadonlySet<number>,
  todayDayNumber: number
): number {
  if (uniqueDays.size === 0) return 0;

  let cursor: number;
  if (uniqueDays.has(todayDayNumber)) {
    cursor = todayDayNumber;
  } else if (uniqueDays.has(todayDayNumber - 1)) {
    cursor = todayDayNumber - 1;
  } else {
    return 0;
  }

  let streak = 0;
  while (uniqueDays.has(cursor)) {
    streak += 1;
    cursor -= 1;
  }
  return streak;
}

function computeLongestStreakFromDays(
  uniqueDays: ReadonlySet<number>
): number {
  if (uniqueDays.size === 0) return 0;

  let longest = 0;
  for (const day of uniqueDays) {
    if (uniqueDays.has(day - 1)) continue;
    let length = 1;
    let nextDay = day + 1;
    while (uniqueDays.has(nextDay)) {
      length += 1;
      nextDay += 1;
    }
    if (length > longest) longest = length;
  }
  return longest;
}

/**
 * Filters sessions by relative period ("7d", "30d", or "all") using local calendar boundaries.
 */
export function filterSessionsByPeriod<T extends Pick<MeditationSessionItem, "endedAt">>(
  sessions: ReadonlyArray<T>,
  period: HistoryPeriod,
  now: Date = new Date()
): T[] {
  if (period === "all") {
    return [...sessions];
  }

  const daysBack = period === "7d" ? 6 : 29;
  const startOfWindow = addDays(
    new Date(now.getFullYear(), now.getMonth(), now.getDate()),
    -daysBack
  );
  const cutoffMs = startOfWindow.getTime();

  return sessions.filter((session) => {
    const ts = new Date(session.endedAt).getTime();
    return !Number.isNaN(ts) && ts >= cutoffMs;
  });
}

/** History list mode filter (`All | Timer | Guided | Breathe`). */
export type HistoryModeFilter = "all" | "TIMER" | "TRACK" | "BREATHING";

export const HISTORY_MODE_FILTERS: readonly HistoryModeFilter[] = [
  "all",
  "TIMER",
  "TRACK",
  "BREATHING",
] as const;

/**
 * Filters sessions by practice mode. `"all"` returns a shallow copy.
 */
export function filterSessionsByMode<T extends Pick<MeditationSessionItem, "mode">>(
  sessions: ReadonlyArray<T>,
  mode: HistoryModeFilter
): T[] {
  if (mode === "all") return [...sessions];
  return sessions.filter((session) => session.mode === mode);
}

/**
 * Returns how many distinct practice modes appear in `sessions`, so UIs can
 * hide the mode filter when it would not narrow anything.
 */
export function countDistinctSessionModes(
  sessions: ReadonlyArray<Pick<MeditationSessionItem, "mode">>
): number {
  const modes = new Set<string>();
  for (const session of sessions) {
    modes.add(session.mode);
    if (modes.size >= 3) break;
  }
  return modes.size;
}

/**
 * Builds a monthly calendar heatmap grid (Sunday-first) for the given local year & month.
 */
export function buildMonthlyCalendar(
  sessions: ReadonlyArray<
    Pick<MeditationSessionItem, "actualDurationSec" | "endedAt">
  >,
  year: number,
  month: number,
  now: Date = new Date()
): MonthlyCalendarData {
  const firstOfMonth = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const leadingEmptyCells = firstOfMonth.getDay();

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayKey = toLocalDateKey(today);
  const todayMs = today.getTime();

  const totalsByDay = new Map<string, { count: number; seconds: number }>();
  for (const session of sessions) {
    const parsed = new Date(session.endedAt);
    if (Number.isNaN(parsed.getTime())) continue;
    if (parsed.getFullYear() !== year || parsed.getMonth() !== month) continue;

    const key = toLocalDateKey(parsed);
    const prev = totalsByDay.get(key) ?? { count: 0, seconds: 0 };
    prev.count += 1;
    prev.seconds += Math.max(0, Math.round(session.actualDurationSec));
    totalsByDay.set(key, prev);
  }

  const days: CalendarDayCell[] = [];
  let activeDaysCount = 0;
  let totalSecondsInMonth = 0;

  for (let day = 1; day <= daysInMonth; day++) {
    const cellDate = new Date(year, month, day);
    const dateKey = toLocalDateKey(cellDate);
    const agg = totalsByDay.get(dateKey);
    const sessionCount = agg?.count ?? 0;
    const totalSeconds = agg?.seconds ?? 0;

    let intensity: 0 | 1 | 2 | 3 = 0;
    if (sessionCount > 0) {
      activeDaysCount += 1;
      totalSecondsInMonth += totalSeconds;
      if (totalSeconds >= 25 * 60) {
        intensity = 3;
      } else if (totalSeconds >= 10 * 60) {
        intensity = 2;
      } else {
        intensity = 1;
      }
    }

    days.push({
      dateKey,
      dayOfMonth: day,
      sessionCount,
      totalSeconds,
      intensity,
      isToday: dateKey === todayKey,
      isFuture: cellDate.getTime() > todayMs,
    });
  }

  return {
    year,
    month,
    leadingEmptyCells,
    days,
    activeDaysCount,
    totalSecondsInMonth,
  };
}

/**
 * Computes the current daily meditation streak (in days).
 * Counts consecutive calendar days ending today — or yesterday if the user has
 * not yet meditated today — so the active streak persists until the day ends.
 */
export function computeCurrentStreak(
  sessions: ReadonlyArray<Pick<MeditationSessionItem, "endedAt">>,
  now: Date = new Date()
): number {
  if (sessions.length === 0) return 0;
  return computeCurrentStreakFromDays(
    collectUniqueDayNumbers(sessions),
    toLocalDayNumber(now)
  );
}

/**
 * Computes the longest consecutive daily streak across all sessions.
 */
export function computeLongestStreak(
  sessions: ReadonlyArray<Pick<MeditationSessionItem, "endedAt">>
): number {
  if (sessions.length === 0) return 0;
  return computeLongestStreakFromDays(collectUniqueDayNumbers(sessions));
}

/**
 * Computes aggregate meditation statistics for the History overview in a single pass.
 */
export function computeHistoryStats(
  sessions: ReadonlyArray<
    Pick<MeditationSessionItem, "actualDurationSec" | "endedAt">
  >,
  now: Date = new Date()
): HistoryStats {
  let totalSeconds = 0;
  const uniqueDays = new Set<number>();

  for (const session of sessions) {
    totalSeconds += Math.max(0, Math.round(session.actualDurationSec));
    const parsed = new Date(session.endedAt);
    if (!Number.isNaN(parsed.getTime())) {
      uniqueDays.add(toLocalDayNumber(parsed));
    }
  }

  return {
    totalSessions: sessions.length,
    totalSeconds,
    currentStreakDays: computeCurrentStreakFromDays(
      uniqueDays,
      toLocalDayNumber(now)
    ),
    longestStreakDays: computeLongestStreakFromDays(uniqueDays),
  };
}

/**
 * Formats cumulative practice time cleanly for KPI summary cards.
 */
export function formatTotalTime(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const totalMinutes = Math.floor(safe / 60);
  if (totalMinutes < 1) {
    return safe > 0 ? "< 1 min" : "0 min";
  }
  if (totalMinutes < 60) {
    return `${totalMinutes} min`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const remMinutes = totalMinutes % 60;
  if (remMinutes === 0) {
    return `${hours} h`;
  }
  return `${hours} h ${remMinutes}m`;
}

/**
 * Formats an individual session duration cleanly (e.g., "10 min", "4m 30s", "1 h 5m").
 */
export function formatSessionDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  if (safe < 60) {
    return `${safe}s`;
  }
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const remSeconds = safe % 60;

  if (hours > 0) {
    return remSeconds === 0 && minutes === 0
      ? `${hours} h`
      : `${hours} h ${minutes}m`;
  }
  if (remSeconds === 0) {
    return `${minutes} min`;
  }
  return `${minutes}m ${remSeconds}s`;
}
