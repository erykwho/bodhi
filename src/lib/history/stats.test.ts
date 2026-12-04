import { describe, expect, it } from "vitest";
import {
  buildMonthlyCalendar,
  computeCurrentStreak,
  computeHistoryStats,
  computeLongestStreak,
  countDistinctSessionModes,
  filterSessionsByMode,
  filterSessionsByPeriod,
  formatSessionDuration,
  formatTotalTime,
} from "./stats";

function localIso(year: number, month: number, day: number, hour = 9): string {
  return new Date(year, month - 1, day, hour, 0, 0).toISOString();
}

describe("meditation history stats", () => {
  describe("computeCurrentStreak", () => {
    it("returns 0 for empty sessions", () => {
      expect(computeCurrentStreak([], new Date(2026, 10, 21, 12))).toBe(0);
    });

    it("counts consecutive days ending today and deduplicates same-day sessions", () => {
      const now = new Date(2026, 10, 21, 14);
      const sessions = [
        { endedAt: localIso(2026, 11, 21, 8) },
        { endedAt: localIso(2026, 11, 21, 13) },
        { endedAt: localIso(2026, 11, 20, 9) },
        { endedAt: localIso(2026, 11, 19, 20) },
        { endedAt: localIso(2026, 11, 17, 9) },
      ];
      expect(computeCurrentStreak(sessions, now)).toBe(3);
    });

    it("preserves streak when the latest session was yesterday", () => {
      const now = new Date(2026, 10, 21, 8);
      const sessions = [
        { endedAt: localIso(2026, 11, 20, 19) },
        { endedAt: localIso(2026, 11, 19, 18) },
      ];
      expect(computeCurrentStreak(sessions, now)).toBe(2);
    });

    it("resets streak to 0 if neither today nor yesterday has a session", () => {
      const now = new Date(2026, 10, 21, 12);
      const sessions = [{ endedAt: localIso(2026, 11, 19, 10) }];
      expect(computeCurrentStreak(sessions, now)).toBe(0);
    });
  });

  describe("computeLongestStreak", () => {
    it("finds the longest consecutive run across history", () => {
      const sessions = [
        { endedAt: localIso(2026, 11, 1) },
        { endedAt: localIso(2026, 11, 2) },
        { endedAt: localIso(2026, 11, 3) },
        { endedAt: localIso(2026, 11, 4) },
        { endedAt: localIso(2026, 11, 10) },
        { endedAt: localIso(2026, 11, 11) },
      ];
      expect(computeLongestStreak(sessions)).toBe(4);
    });
  });

  describe("computeHistoryStats", () => {
    it("aggregates total sessions, total seconds, and streaks", () => {
      const now = new Date(2026, 10, 21, 15);
      const stats = computeHistoryStats(
        [
          { actualDurationSec: 600, endedAt: localIso(2026, 11, 21, 9) },
          { actualDurationSec: 900, endedAt: localIso(2026, 11, 20, 9) },
        ],
        now
      );
      expect(stats).toEqual({
        totalSessions: 2,
        totalSeconds: 1500,
        currentStreakDays: 2,
        longestStreakDays: 2,
      });
    });

    it("computes multi-day streaks accurately across DST transitions, month/year boundaries, and invalid dates", () => {
      // Spans spring-forward (Mar 8) and fall-back (Nov 1) DST boundaries plus year boundary
      const now = new Date(2026, 2, 10, 12); // Mar 10, 2026
      const sessions = [
        // Current 4-day streak across US spring-forward DST weekend (Mar 7, 8, 9, 10)
        { actualDurationSec: 300, endedAt: localIso(2026, 3, 10, 7) },
        { actualDurationSec: 300, endedAt: localIso(2026, 3, 9, 22) },
        { actualDurationSec: 300, endedAt: localIso(2026, 3, 8, 10) },
        { actualDurationSec: 300, endedAt: localIso(2026, 3, 7, 18) },
        // Duplicate on Mar 8 should not inflate streak
        { actualDurationSec: 120, endedAt: localIso(2026, 3, 8, 21) },
        // Older 5-day streak across Dec 29..Jan 2 year boundary
        { actualDurationSec: 600, endedAt: localIso(2026, 1, 2, 8) },
        { actualDurationSec: 600, endedAt: localIso(2026, 1, 1, 8) },
        { actualDurationSec: 600, endedAt: localIso(2025, 12, 31, 23) },
        { actualDurationSec: 600, endedAt: localIso(2025, 12, 30, 9) },
        { actualDurationSec: 600, endedAt: localIso(2025, 12, 29, 9) },
        // Fall-back DST transition in Nov 2025 (3-day run: Oct 31, Nov 1, Nov 2)
        { actualDurationSec: 180, endedAt: localIso(2025, 11, 2, 8) },
        { actualDurationSec: 180, endedAt: localIso(2025, 11, 1, 8) },
        { actualDurationSec: 180, endedAt: localIso(2025, 10, 31, 8) },
        // Invalid timestamp should not crash or count toward streaks
        { actualDurationSec: 60, endedAt: "invalid-date" },
      ];

      const stats = computeHistoryStats(sessions, now);
      expect(stats).toEqual({
        totalSessions: sessions.length,
        totalSeconds: 4920,
        currentStreakDays: 4,
        longestStreakDays: 5,
      });
      expect(computeCurrentStreak(sessions, now)).toBe(4);
      expect(computeLongestStreak(sessions)).toBe(5);
    });
  });

  describe("filterSessionsByPeriod", () => {
    it("filters sessions accurately for 7d, 30d, and all", () => {
      const now = new Date(2026, 10, 21, 12);
      const sessions = [
        { id: "today", endedAt: localIso(2026, 11, 21, 9) },
        { id: "day6", endedAt: localIso(2026, 11, 15, 9) },
        { id: "day20", endedAt: localIso(2026, 11, 1, 9) },
        { id: "old", endedAt: localIso(2026, 9, 10, 9) },
      ];

      expect(
        filterSessionsByPeriod(sessions, "7d", now).map((s) => s.id)
      ).toEqual(["today", "day6"]);
      expect(
        filterSessionsByPeriod(sessions, "30d", now).map((s) => s.id)
      ).toEqual(["today", "day6", "day20"]);
      expect(
        filterSessionsByPeriod(sessions, "all", now).map((s) => s.id)
      ).toHaveLength(4);
    });
  });

  describe("buildMonthlyCalendar", () => {
    it("computes daily intensities, active days, and leading offsets", () => {
      const now = new Date(2026, 10, 21, 12);
      const cal = buildMonthlyCalendar(
        [
          { actualDurationSec: 300, endedAt: localIso(2026, 11, 5, 8) },
          { actualDurationSec: 900, endedAt: localIso(2026, 11, 10, 8) },
          { actualDurationSec: 1800, endedAt: localIso(2026, 11, 21, 8) },
          { actualDurationSec: 600, endedAt: localIso(2026, 10, 15, 8) },
        ],
        2026,
        10, // November (0-indexed)
        now
      );

      expect(cal.days).toHaveLength(30);
      expect(cal.activeDaysCount).toBe(3);
      expect(cal.totalSecondsInMonth).toBe(3000);
      expect(cal.days[4].intensity).toBe(1); // Nov 5 (5m)
      expect(cal.days[9].intensity).toBe(2); // Nov 10 (15m)
      expect(cal.days[20].intensity).toBe(3); // Nov 21 (30m)
      expect(cal.days[20].isToday).toBe(true);
      expect(cal.days[25].isFuture).toBe(true);
    });
  });

  describe("duration formatters", () => {
    it("formats total practice time cleanly", () => {
      expect(formatTotalTime(0)).toBe("0 min");
      expect(formatTotalTime(45)).toBe("< 1 min");
      expect(formatTotalTime(900)).toBe("15 min");
      expect(formatTotalTime(3600)).toBe("1 h");
      expect(formatTotalTime(5100)).toBe("1 h 25m");
    });

    it("formats individual session durations cleanly", () => {
      expect(formatSessionDuration(45)).toBe("45s");
      expect(formatSessionDuration(600)).toBe("10 min");
      expect(formatSessionDuration(630)).toBe("10m 30s");
      expect(formatSessionDuration(3600)).toBe("1 h");
      expect(formatSessionDuration(3900)).toBe("1 h 5m");
    });
  });

  describe("filterSessionsByMode", () => {
    const sessions = [
      { id: "a", mode: "TIMER" as const },
      { id: "b", mode: "TRACK" as const },
      { id: "c", mode: "BREATHING" as const },
      { id: "d", mode: "TIMER" as const },
    ];

    it("returns all sessions for 'all' and filters by mode otherwise", () => {
      expect(filterSessionsByMode(sessions, "all")).toHaveLength(4);
      expect(filterSessionsByMode(sessions, "TIMER").map((s) => s.id)).toEqual([
        "a",
        "d",
      ]);
      expect(filterSessionsByMode(sessions, "BREATHING").map((s) => s.id)).toEqual([
        "c",
      ]);
    });

    it("counts distinct modes", () => {
      expect(countDistinctSessionModes([])).toBe(0);
      expect(countDistinctSessionModes(sessions.slice(0, 1))).toBe(1);
      expect(countDistinctSessionModes(sessions)).toBe(3);
    });
  });
});
