"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import {
  buildMonthlyCalendar,
  formatTotalTime,
  type CalendarDayCell,
} from "@/lib/history/stats";
import type { MeditationSessionItem } from "@/lib/history/types";

interface HistoryCalendarProps {
  sessions: ReadonlyArray<MeditationSessionItem>;
  selectedDateKey: string | null;
  onSelectDateKey: (dateKey: string | null) => void;
}

function getIntensityClasses(
  cell: CalendarDayCell,
  isSelected: boolean
): string {
  const base =
    "relative flex h-8 w-full items-center justify-center rounded-lg text-xs font-medium tabular-nums transition-colors";

  const ring = isSelected
    ? " ring-2 ring-[var(--foreground)] ring-offset-1 ring-offset-[var(--surface)]"
    : cell.isToday
      ? " ring-1 ring-[var(--accent)]"
      : "";

  if (cell.isFuture) {
    return `${base} text-[var(--foreground-muted)]/30`;
  }

  switch (cell.intensity) {
    case 3:
      return `${base} bg-[var(--accent)] text-[#fcfaf6] dark:text-[#151917]${ring}`;
    case 2:
      return `${base} bg-[var(--accent)]/60 text-[#fcfaf6] dark:text-[#151917]${ring}`;
    case 1:
      return `${base} bg-[var(--accent)]/25 text-[var(--foreground)]${ring}`;
    default:
      return `${base} bg-[var(--background)]/75 text-[var(--foreground-muted)]${ring}`;
  }
}

export function HistoryCalendar({
  sessions,
  selectedDateKey,
  onSelectDateKey,
}: HistoryCalendarProps) {
  const { intlTag, m } = useI18n();
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();

  const [viewYear, setViewYear] = useState<number>(currentYear);
  const [viewMonth, setViewMonth] = useState<number>(currentMonth);

  const calendar = useMemo(
    () => buildMonthlyCalendar(sessions, viewYear, viewMonth),
    [sessions, viewMonth, viewYear]
  );

  const isCurrentMonth =
    viewYear === currentYear && viewMonth === currentMonth;

  const monthLabel = useMemo(() => {
    const raw = new Intl.DateTimeFormat(intlTag, {
      month: "long",
      year: "numeric",
    }).format(new Date(viewYear, viewMonth, 1));
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  }, [intlTag, viewMonth, viewYear]);

  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(intlTag, { dateStyle: "medium" }),
    [intlTag]
  );

  const handlePrevMonth = () => {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextMonth = () => {
    if (isCurrentMonth) return;
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  const selectedCell = selectedDateKey
    ? calendar.days.find((d) => d.dateKey === selectedDateKey) ?? null
    : null;

  return (
    <div className="rounded-2xl border border-black/6 bg-[var(--surface)] p-3.5 shadow-xs dark:border-white/10">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={handlePrevMonth}
            aria-label={m.history.calendar.prevMonthAria}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--foreground-muted)] transition-colors hover:bg-[var(--surface-muted)] hover:text-[var(--foreground)]"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[8rem] text-center text-xs font-semibold text-[var(--foreground)]">
            {monthLabel}
          </span>
          <button
            type="button"
            onClick={handleNextMonth}
            disabled={isCurrentMonth}
            aria-label={m.history.calendar.nextMonthAria}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--foreground-muted)] transition-colors hover:bg-[var(--surface-muted)] hover:text-[var(--foreground)] disabled:opacity-30"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>

        <span className="text-[11px] font-medium text-[var(--foreground-muted)] tabular-nums">
          {calendar.activeDaysCount}{" "}
          {calendar.activeDaysCount === 1 ? m.history.day : m.history.days}
          {calendar.totalSecondsInMonth > 0
            ? ` · ${formatTotalTime(calendar.totalSecondsInMonth)}`
            : ""}
        </span>
      </div>

      {/* Weekday Labels */}
      <div className="mt-2.5 grid grid-cols-7 gap-1 text-center">
        {m.history.calendar.weekdays.map((label, idx) => (
          <span
            key={`${label}-${idx}`}
            className="text-[10px] font-medium text-[var(--foreground-muted)]/75"
          >
            {label}
          </span>
        ))}
      </div>

      {/* Days Grid */}
      <div className="mt-1.5 grid grid-cols-7 gap-1">
        {Array.from({ length: calendar.leadingEmptyCells }).map((_, idx) => (
          <div key={`empty-${idx}`} className="h-8" />
        ))}

        {calendar.days.map((cell) => {
          const isSelected = selectedDateKey === cell.dateKey;
          const canSelect = cell.sessionCount > 0;
          const formattedDate = dateFormatter.format(
            new Date(viewYear, viewMonth, cell.dayOfMonth)
          );
          const dayDescription =
            cell.sessionCount > 0
              ? `${formattedDate}: ${formatTotalTime(cell.totalSeconds)} (${m.history.calendar.sessionCount(cell.sessionCount)})`
              : formattedDate;
          return (
            <button
              key={cell.dateKey}
              type="button"
              disabled={!canSelect}
              aria-label={dayDescription}
              aria-pressed={isSelected}
              onClick={() =>
                onSelectDateKey(isSelected ? null : cell.dateKey)
              }
              title={dayDescription}
              className={getIntensityClasses(cell, isSelected)}
            >
              {cell.dayOfMonth}
            </button>
          );
        })}
      </div>

      {/* Selected Day Summary Bar */}
      {selectedCell && (
        <div className="mt-2.5 flex items-center justify-between rounded-xl bg-[var(--background)] px-3 py-1.5 text-[11px] text-[var(--foreground-muted)]">
          <span>
            <strong className="font-semibold text-[var(--foreground)]">
              {dateFormatter.format(
                new Date(viewYear, viewMonth, selectedCell.dayOfMonth)
              )}
            </strong>{" "}
            · {formatTotalTime(selectedCell.totalSeconds)} (
            {m.history.calendar.sessionCount(selectedCell.sessionCount)})
          </span>
          <button
            type="button"
            onClick={() => onSelectDateKey(null)}
            className="inline-flex items-center gap-0.5 font-medium text-[var(--accent)] hover:underline"
          >
            <X className="h-3 w-3" />
            {m.common.clear}
          </button>
        </div>
      )}
    </div>
  );
}
