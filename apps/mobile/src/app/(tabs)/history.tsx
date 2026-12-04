import { File, Paths } from "expo-file-system";
import { useRouter } from "expo-router";
import * as Sharing from "expo-sharing";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Flame,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react-native";
import React, { useMemo, useState } from "react";
import {
  Alert,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { sessionsToCsv, sessionsToJson } from "@bodhi/core/history/export";
import {
  buildMonthlyCalendar,
  computeHistoryStats,
  countDistinctSessionModes,
  filterSessionsByMode,
  filterSessionsByPeriod,
  formatSessionDuration,
  formatTotalTime,
  HISTORY_MODE_FILTERS,
  toLocalDateKey,
  type HistoryModeFilter,
  type HistoryPeriod,
} from "@bodhi/core/history/stats";
import type { MeditationSessionItem } from "@bodhi/core/history/types";
import { isPendingSessionId } from "@bodhi/core/offline/queue";
import { BODHI_RADIUS } from "@bodhi/core/theme";
import { AppHeader } from "../../components/common/AppHeader";
import { SwipeableTabView } from "../../components/common/SwipeableTabView";
import {
  triggerSelectionHaptic,
  triggerSuccessHaptic,
} from "../../platform/haptics";
import { useBodhiData } from "../../state/AppDataContext";
import { useBodhiI18n } from "../../state/I18nContext";
import { useBodhiTheme } from "../../state/ThemeContext";

export default function MeditationHistoryScreen() {
  const router = useRouter();
  const { colors } = useBodhiTheme();
  const { intlTag, m } = useBodhiI18n();
  const {
    user,
    isOnline,
    sessions,
    refreshAll,
    saveSession,
    updateSessionNote,
    deleteSession,
  } = useBodhiData();

  const [period, setPeriod] = useState<HistoryPeriod>("all");
  const [modeFilter, setModeFilter] = useState<HistoryModeFilter>("all");
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [savingNoteId, setSavingNoteId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });

  // Manual log modal
  const [logModalOpen, setLogModalOpen] = useState(false);
  const [manualMinutes, setManualMinutes] = useState("15");
  const [manualNote, setManualNote] = useState("");

  const periodSessions = useMemo(
    () => filterSessionsByPeriod(sessions, period),
    [period, sessions]
  );

  const rangeSessions = useMemo(
    () =>
      selectedDateKey
        ? sessions.filter(
            (s) => toLocalDateKey(new Date(s.endedAt)) === selectedDateKey
          )
        : periodSessions,
    [periodSessions, selectedDateKey, sessions]
  );

  const showModeFilter = useMemo(
    () => countDistinctSessionModes(sessions) > 1,
    [sessions]
  );
  const effectiveModeFilter: HistoryModeFilter = showModeFilter
    ? modeFilter
    : "all";

  const visibleSessions = useMemo(
    () => filterSessionsByMode(rangeSessions, effectiveModeFilter),
    [effectiveModeFilter, rangeSessions]
  );

  const allTimeStats = useMemo(() => computeHistoryStats(sessions), [sessions]);

  const stats = useMemo(
    () =>
      period === "all" && !selectedDateKey && effectiveModeFilter === "all"
        ? allTimeStats
        : computeHistoryStats(visibleSessions),
    [allTimeStats, effectiveModeFilter, period, selectedDateKey, visibleSessions]
  );

  const timestampFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(intlTag, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }),
    [intlTag]
  );

  const selectedDayLabel = useMemo(() => {
    if (!selectedDateKey) return null;
    const [y, mo, d] = selectedDateKey.split("-").map(Number);
    const date = new Date(y, (mo ?? 1) - 1, d ?? 1);
    if (Number.isNaN(date.getTime())) return selectedDateKey;
    return new Intl.DateTimeFormat(intlTag, {
      weekday: "short",
      month: "short",
      day: "numeric",
    }).format(date);
  }, [intlTag, selectedDateKey]);

  const isCurrentMonth = (() => {
    const now = new Date();
    return (
      calendarMonth.year === now.getFullYear() &&
      calendarMonth.month === now.getMonth()
    );
  })();

  const getSessionTitle = (session: MeditationSessionItem): string => {
    if (session.mode === "TRACK") {
      return session.trackTitle || m.history.guidedFallback;
    }
    if (session.mode === "BREATHING") {
      return session.breathingPattern
        ? m.history.breathingTitle(session.breathingPattern)
        : m.history.breathingFallback;
    }
    return session.plannedDurationSec === null
      ? m.history.openTimer
      : m.history.silentTimer;
  };

  const isSessionPending = (session: MeditationSessionItem) =>
    Boolean(session.pendingSync || isPendingSessionId(session.id));

  const startEditingNote = (session: MeditationSessionItem) => {
    if (!isOnline && !isSessionPending(session)) {
      Alert.alert(m.history.editNoteAria, m.history.reconnectToEdit);
      return;
    }
    triggerSelectionHaptic();
    setEditingNoteId(session.id);
    setNoteDraft(session.note ?? "");
  };

  const handleSaveNote = async (sessionId: string) => {
    setSavingNoteId(sessionId);
    const trimmed = noteDraft.trim().slice(0, 500);
    const updated = await updateSessionNote(
      sessionId,
      trimmed.length > 0 ? trimmed : null
    );
    setSavingNoteId(null);
    if (updated) {
      setEditingNoteId(null);
      setNoteDraft("");
      triggerSuccessHaptic();
    } else {
      Alert.alert(m.history.editNoteAria, m.history.errUpdateNote);
    }
  };

  const confirmDeleteSession = (session: MeditationSessionItem) => {
    if (!isOnline && !isSessionPending(session)) {
      Alert.alert(m.history.deleteSessionAria, m.history.reconnectToDelete);
      return;
    }
    Alert.alert(m.history.deleteSessionAria, m.history.deleteSessionConfirm, [
      { text: m.common.cancel, style: "cancel" },
      {
        text: m.common.delete,
        style: "destructive",
        onPress: () => {
          void deleteSession(session.id).then((ok) => {
            if (!ok) {
              Alert.alert(m.history.deleteSessionAria, m.history.errDeleteSession);
            }
          });
        },
      },
    ]);
  };

  const calendar = useMemo(
    () =>
      buildMonthlyCalendar(
        sessions,
        calendarMonth.year,
        calendarMonth.month
      ),
    [calendarMonth.month, calendarMonth.year, sessions]
  );

  const monthLabel = useMemo(() => {
    const d = new Date(calendarMonth.year, calendarMonth.month, 1);
    return new Intl.DateTimeFormat(intlTag, {
      month: "long",
      year: "numeric",
    }).format(d);
  }, [calendarMonth.month, calendarMonth.year, intlTag]);

  const shiftMonth = (delta: number) => {
    if (delta > 0 && isCurrentMonth) return;
    triggerSelectionHaptic();
    setCalendarMonth((prev) => {
      const nextDate = new Date(prev.year, prev.month + delta, 1);
      return { year: nextDate.getFullYear(), month: nextDate.getMonth() };
    });
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    await refreshAll();
    setRefreshing(false);
  };

  const handleExport = async (format: "csv" | "json") => {
    try {
      const content =
        format === "csv"
          ? sessionsToCsv(sessions)
          : sessionsToJson(sessions);
      const filename = `bodhi-history-${new Date().toISOString().slice(0, 10)}.${format}`;
      const file = new File(Paths.cache, filename);
      file.write(content);

      const available = await Sharing.isAvailableAsync();
      if (!available) {
        Alert.alert(m.history.exportAria, m.history.errExport);
        return;
      }
      await Sharing.shareAsync(file.uri, {
        mimeType: format === "csv" ? "text/csv" : "application/json",
        dialogTitle: m.history.exportAria,
      });
    } catch {
      Alert.alert(m.history.exportAria, m.history.errExport);
    }
  };

  const handleManualLog = async () => {
    const mins = Number.parseInt(manualMinutes, 10);
    if (!Number.isFinite(mins) || mins < 1 || mins > 360) {
      Alert.alert(m.history.manualTitle, m.history.errInvalidMinutes);
      return;
    }
    const saved = await saveSession({
      mode: "TIMER",
      plannedDurationSec: mins * 60,
      actualDurationSec: mins * 60,
      completed: true,
      note: manualNote.trim() || null,
    });
    if (!saved) {
      Alert.alert(m.history.manualTitle, m.history.errSaveManual);
      return;
    }
    setManualMinutes("15");
    setManualNote("");
    setLogModalOpen(false);
    triggerSuccessHaptic();
  };

  return (
    <SwipeableTabView tab="history" disabled={logModalOpen}>
      <SafeAreaView
        style={[styles.safe, { backgroundColor: colors.background }]}
        edges={["top"]}
      >
        <AppHeader />

      {!user ? (
        <View style={styles.emptyState}>
          <CalendarDays size={34} color={colors.accent} />
          <Text style={[styles.emptyTitle, { color: colors.foreground }]}>
            {m.history.signedOutTitle}
          </Text>
          <Text style={[styles.emptyBody, { color: colors.foregroundMuted }]}>
            {m.history.signedOutBody}
          </Text>
          <Pressable
            onPress={() => router.push("/settings")}
            style={[styles.ctaBtn, { backgroundColor: colors.accent }]}
          >
            <Text style={[styles.ctaBtnText, { color: colors.accentForeground }]}>
              {m.common.signIn}
            </Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void handleRefresh()}
              tintColor={colors.accent}
            />
          }
          showsVerticalScrollIndicator={false}
        >
          {/* Period Filter + Manual Log + Export */}
          <View style={styles.controlsRow}>
            <View
              style={[
                styles.periodBar,
                { backgroundColor: colors.surfaceMuted },
              ]}
            >
              {(["7d", "30d", "all"] as HistoryPeriod[]).map((p) => {
                const active = period === p;
                return (
                  <Pressable
                    key={p}
                    onPress={() => {
                      triggerSelectionHaptic();
                      setSelectedDateKey(null);
                      setPeriod(p);
                    }}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    style={[
                      styles.periodPill,
                      active && { backgroundColor: colors.surface },
                    ]}
                  >
                    <Text
                      style={[
                        styles.periodText,
                        {
                          color: active
                            ? colors.foreground
                            : colors.foregroundMuted,
                        },
                      ]}
                    >
                      {p === "all" ? m.common.all : p}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.rightControls}>
              <Pressable
                onPress={() => setLogModalOpen(true)}
                accessibilityRole="button"
                accessibilityLabel={m.history.manualTitle}
                style={[
                  styles.smallAction,
                  { backgroundColor: colors.accent },
                ]}
              >
                <Plus size={14} color={colors.accentForeground} />
                <Text
                  style={[
                    styles.smallActionTextWhite,
                    { color: colors.accentForeground },
                  ]}
                >
                  {m.history.log}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  Alert.alert(m.history.exportAria, m.history.exportCount(sessions.length), [
                    { text: m.common.cancel, style: "cancel" },
                    { text: "CSV", onPress: () => void handleExport("csv") },
                    { text: "JSON", onPress: () => void handleExport("json") },
                  ]);
                }}
                disabled={sessions.length === 0}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={m.history.exportAria}
                style={[
                  styles.iconAction,
                  { opacity: sessions.length === 0 ? 0.4 : 1 },
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Download size={15} color={colors.foregroundMuted} />
              </Pressable>
            </View>
          </View>

          {/* Practice Mode Filter (All | Timer | Guided | Breathe) */}
          {showModeFilter ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.modeRow}
              accessibilityLabel={m.history.modeFilterAria}
            >
              {HISTORY_MODE_FILTERS.map((modeId) => {
                const active = effectiveModeFilter === modeId;
                const label =
                  modeId === "all"
                    ? m.history.modeAll
                    : modeId === "TIMER"
                      ? m.history.modeTimer
                      : modeId === "TRACK"
                        ? m.history.modeGuided
                        : m.history.modeBreathing;
                return (
                  <Pressable
                    key={modeId}
                    onPress={() => {
                      triggerSelectionHaptic();
                      setModeFilter(modeId);
                    }}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    style={[
                      styles.modeChip,
                      {
                        backgroundColor: active ? colors.accent : colors.surface,
                        borderColor: active ? colors.accent : colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.modeChipText,
                        {
                          color: active
                            ? colors.accentForeground
                            : colors.foregroundMuted,
                        },
                      ]}
                    >
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}

          {/* Summary Stat Cards */}
          <View style={styles.statsRow}>
            <View
              style={[
                styles.statCard,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Clock size={16} color={colors.accent} />
              <Text style={[styles.statValue, { color: colors.foreground }]}>
                {formatTotalTime(stats.totalSeconds)}
              </Text>
              <Text style={[styles.statLabel, { color: colors.foregroundMuted }]}>
                {m.history.total}
              </Text>
            </View>

            <View
              style={[
                styles.statCard,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Flame size={16} color={colors.warmAmber} />
              <Text style={[styles.statValue, { color: colors.foreground }]}>
                {allTimeStats.currentStreakDays}{" "}
                {allTimeStats.currentStreakDays === 1
                  ? m.history.day
                  : m.history.days}
              </Text>
              <Text style={[styles.statLabel, { color: colors.foregroundMuted }]}>
                {allTimeStats.longestStreakDays > 0
                  ? m.history.bestStreak(allTimeStats.longestStreakDays)
                  : m.history.streak}
              </Text>
            </View>

            <View
              style={[
                styles.statCard,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <CalendarDays size={16} color={colors.accent} />
              <Text style={[styles.statValue, { color: colors.foreground }]}>
                {stats.totalSessions}
              </Text>
              <Text style={[styles.statLabel, { color: colors.foregroundMuted }]}>
                {m.history.sessions}
              </Text>
            </View>
          </View>

          {/* Monthly Practice Calendar / Heatmap */}
          <View
            style={[
              styles.calendarCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.calendarHeader}>
              <Pressable
                onPress={() => shiftMonth(-1)}
                hitSlop={10}
                accessibilityLabel={m.history.calendar.prevMonthAria}
              >
                <ChevronLeft size={18} color={colors.foregroundMuted} />
              </Pressable>
              <Text
                style={[styles.calendarTitle, { color: colors.foreground }]}
              >
                {monthLabel}
              </Text>
              <Pressable
                onPress={() => shiftMonth(1)}
                hitSlop={10}
                disabled={isCurrentMonth}
                accessibilityRole="button"
                accessibilityState={{ disabled: isCurrentMonth }}
                accessibilityLabel={m.history.calendar.nextMonthAria}
                style={{ opacity: isCurrentMonth ? 0.3 : 1 }}
              >
                <ChevronRight size={18} color={colors.foregroundMuted} />
              </Pressable>
            </View>

            <View style={styles.calendarGrid}>
              {m.history.calendar.weekdays.map((w, idx) => (
                <Text
                  key={`${w}-${idx}`}
                  style={[styles.weekdayCell, { color: colors.foregroundMuted }]}
                >
                  {w}
                </Text>
              ))}
              {Array.from({ length: calendar.leadingEmptyCells }).map((_, i) => (
                <View key={`empty-${i}`} style={styles.dayCell} />
              ))}
              {calendar.days.map((day) => {
                const selected = selectedDateKey === day.dateKey;
                const intensityBg =
                  day.intensity === 0
                    ? "transparent"
                    : day.intensity === 1
                      ? colors.accentSoft
                      : day.intensity === 2
                        ? "rgba(74, 107, 93, 0.45)"
                        : colors.accent;

                return (
                  <Pressable
                    key={day.dateKey}
                    disabled={day.sessionCount === 0}
                    accessibilityLabel={`${day.dayOfMonth} · ${m.history.calendar.sessionCount(day.sessionCount)}`}
                    accessibilityState={{ selected }}
                    onPress={() => {
                      if (day.sessionCount === 0) return;
                      triggerSelectionHaptic();
                      setSelectedDateKey((prev) =>
                        prev === day.dateKey ? null : day.dateKey
                      );
                    }}
                    style={[
                      styles.dayCell,
                      {
                        backgroundColor: intensityBg,
                        borderColor: selected
                          ? colors.warmAmber
                          : day.isToday
                            ? colors.accent
                            : "transparent",
                        borderWidth: selected || day.isToday ? 1.5 : 0,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.dayNum,
                        {
                          color:
                            day.intensity === 3
                              ? colors.accentForeground
                              : day.isFuture
                                ? colors.foregroundMuted
                                : colors.foreground,
                          opacity: day.isFuture ? 0.4 : 1,
                        },
                      ]}
                    >
                      {day.dayOfMonth}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {/* Session List */}
          <View style={styles.sessionList}>
            {selectedDateKey ? (
              <Pressable
                onPress={() => setSelectedDateKey(null)}
                hitSlop={8}
                accessibilityRole="button"
                style={styles.clearFilter}
              >
                <Text style={{ color: colors.accent, fontSize: 12, fontWeight: "600" }}>
                  {selectedDayLabel} · {m.common.clear}
                </Text>
              </Pressable>
            ) : null}

            {visibleSessions.length === 0 ? (
              <View
                style={[
                  styles.listEmpty,
                  { borderColor: colors.border, backgroundColor: colors.surface },
                ]}
              >
                <CalendarDays size={24} color={colors.foregroundMuted} />
                <Text style={[styles.listEmptyTitle, { color: colors.foreground }]}>
                  {sessions.length === 0
                    ? m.history.noSessionsTitle
                    : m.history.noRangeTitle}
                </Text>
                <Text
                  style={[styles.listEmptyBody, { color: colors.foregroundMuted }]}
                >
                  {sessions.length === 0
                    ? m.history.noSessionsBody
                    : m.history.noRangeBody}
                </Text>
              </View>
            ) : null}

            {visibleSessions.map((session) => {
              const title = getSessionTitle(session);
              const pending = isSessionPending(session);
              const isEditingNote = editingNoteId === session.id;
              const endedAt = new Date(session.endedAt);
              const timestamp = Number.isNaN(endedAt.getTime())
                ? ""
                : timestampFormatter.format(endedAt);

              return (
                <View
                  key={session.id}
                  style={[
                    styles.sessionCard,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <View style={styles.sessionTop}>
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[
                          styles.sessionTitle,
                          { color: colors.foreground },
                        ]}
                        numberOfLines={2}
                      >
                        {title}
                      </Text>
                      <View style={styles.sessionMetaRow}>
                        <Text
                          style={[
                            styles.sessionMeta,
                            { color: colors.foregroundMuted },
                          ]}
                        >
                          {formatSessionDuration(session.actualDurationSec)} ·{" "}
                          {timestamp}
                        </Text>
                        {!session.completed ? (
                          <View
                            style={[
                              styles.badge,
                              { backgroundColor: colors.surfaceMuted },
                            ]}
                          >
                            <Text
                              style={[
                                styles.badgeText,
                                { color: colors.foregroundMuted },
                              ]}
                            >
                              {m.history.partial}
                            </Text>
                          </View>
                        ) : null}
                        {pending ? (
                          <View
                            style={[
                              styles.badge,
                              { backgroundColor: `${colors.warmAmber}22` },
                            ]}
                          >
                            <Text
                              style={[styles.badgeText, { color: colors.warmAmber }]}
                            >
                              {m.history.pendingSync}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    </View>

                    <View style={styles.sessionActions}>
                      <Pressable
                        onPress={() => startEditingNote(session)}
                        hitSlop={10}
                        accessibilityRole="button"
                        accessibilityLabel={
                          session.note
                            ? m.history.editNoteAria
                            : m.history.addNoteAria
                        }
                      >
                        <Pencil size={14} color={colors.foregroundMuted} />
                      </Pressable>
                      <Pressable
                        onPress={() => confirmDeleteSession(session)}
                        hitSlop={10}
                        accessibilityRole="button"
                        accessibilityLabel={m.history.deleteSessionAria}
                      >
                        <Trash2 size={15} color={colors.foregroundMuted} />
                      </Pressable>
                    </View>
                  </View>

                  {isEditingNote ? (
                    <View style={styles.noteEditor}>
                      <TextInput
                        value={noteDraft}
                        onChangeText={setNoteDraft}
                        placeholder={m.history.reflectionPlaceholder}
                        placeholderTextColor={colors.foregroundMuted}
                        multiline
                        maxLength={500}
                        autoFocus
                        style={[
                          styles.input,
                          {
                            minHeight: 60,
                            backgroundColor: colors.background,
                            borderColor: colors.border,
                            color: colors.foreground,
                          },
                        ]}
                      />
                      <View style={styles.noteEditorActions}>
                        <Pressable
                          onPress={() => {
                            setEditingNoteId(null);
                            setNoteDraft("");
                          }}
                          style={[
                            styles.noteEditorBtn,
                            { backgroundColor: colors.surfaceMuted },
                          ]}
                        >
                          <Text
                            style={[
                              styles.noteEditorBtnText,
                              { color: colors.foreground },
                            ]}
                          >
                            {m.common.cancel}
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() => void handleSaveNote(session.id)}
                          disabled={savingNoteId === session.id}
                          style={[
                            styles.noteEditorBtn,
                            {
                              backgroundColor: colors.accent,
                              opacity: savingNoteId === session.id ? 0.6 : 1,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.noteEditorBtnText,
                              { color: colors.accentForeground },
                            ]}
                          >
                            {m.common.save}
                          </Text>
                        </Pressable>
                      </View>
                    </View>
                  ) : session.note ? (
                    <Pressable onPress={() => startEditingNote(session)}>
                      <Text
                        style={[
                          styles.sessionNote,
                          { color: colors.foregroundMuted },
                        ]}
                      >
                        {session.note}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              );
            })}
          </View>
        </ScrollView>
      )}

      {/* Manual Log Modal */}
      <Modal
        visible={logModalOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setLogModalOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View
            style={[
              styles.modalCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.modalTitle, { color: colors.foreground }]}>
              {m.history.manualTitle}
            </Text>

            <TextInput
              value={manualMinutes}
              onChangeText={setManualMinutes}
              keyboardType="number-pad"
              placeholder={m.history.minutes}
              accessibilityLabel={m.history.minutes}
              maxLength={3}
              placeholderTextColor={colors.foregroundMuted}
              style={[
                styles.input,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                  color: colors.foreground,
                },
              ]}
            />

            <TextInput
              value={manualNote}
              onChangeText={setManualNote}
              placeholder={m.timer.optionalNotePlaceholder}
              maxLength={500}
              placeholderTextColor={colors.foregroundMuted}
              multiline
              style={[
                styles.input,
                {
                  minHeight: 72,
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                  color: colors.foreground,
                },
              ]}
            />

            <View style={styles.modalActions}>
              <Pressable
                onPress={() => setLogModalOpen(false)}
                style={[
                  styles.modalBtn,
                  { backgroundColor: colors.surfaceMuted },
                ]}
              >
                <Text style={{ color: colors.foreground, fontWeight: "600" }}>
                  {m.common.cancel}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => void handleManualLog()}
                style={[styles.modalBtn, { backgroundColor: colors.accent }]}
              >
                <Text
                  style={{ color: colors.accentForeground, fontWeight: "600" }}
                >
                  {m.history.saveSession}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
      </SafeAreaView>
    </SwipeableTabView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 32,
    gap: 14,
  },
  emptyState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
    gap: 12,
  },
  emptyTitle: { fontSize: 19, fontWeight: "600" },
  emptyBody: { fontSize: 14, textAlign: "center", lineHeight: 20 },
  ctaBtn: {
    marginTop: 6,
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: BODHI_RADIUS.full,
  },
  ctaBtnText: { fontSize: 14, fontWeight: "600" },
  controlsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  periodBar: {
    flexDirection: "row",
    borderRadius: BODHI_RADIUS.full,
    padding: 3,
    gap: 2,
  },
  periodPill: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: BODHI_RADIUS.full,
  },
  periodText: { fontSize: 12, fontWeight: "600" },
  rightControls: { flexDirection: "row", alignItems: "center", gap: 8 },
  smallAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: BODHI_RADIUS.full,
  },
  smallActionTextWhite: { fontSize: 12, fontWeight: "600" },
  iconAction: {
    width: 34,
    height: 34,
    borderRadius: BODHI_RADIUS.full,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  statsRow: { flexDirection: "row", gap: 10 },
  statCard: {
    flex: 1,
    borderRadius: BODHI_RADIUS.lg,
    borderWidth: 1,
    padding: 12,
    alignItems: "center",
    gap: 4,
  },
  statValue: { fontSize: 18, fontWeight: "700", fontVariant: ["tabular-nums"] },
  statLabel: { fontSize: 11, fontWeight: "500" },
  calendarCard: {
    borderRadius: BODHI_RADIUS.lg,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  calendarHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  calendarTitle: {
    fontSize: 14,
    fontWeight: "600",
    textTransform: "capitalize",
  },
  calendarGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
  },
  weekdayCell: {
    width: "14.28%",
    textAlign: "center",
    fontSize: 11,
    fontWeight: "600",
    paddingBottom: 6,
  },
  dayCell: {
    width: "14.28%",
    aspectRatio: 1,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
  },
  dayNum: { fontSize: 12, fontWeight: "600" },
  sessionList: { gap: 10 },
  clearFilter: { alignSelf: "flex-start" },
  sessionCard: {
    borderRadius: BODHI_RADIUS.md,
    borderWidth: 1,
    padding: 14,
    gap: 6,
  },
  sessionTop: { flexDirection: "row", alignItems: "center", gap: 10 },
  sessionTitle: { fontSize: 14, fontWeight: "600" },
  sessionMeta: { fontSize: 12, marginTop: 2 },
  sessionNote: { fontSize: 13, lineHeight: 18 },
  sessionMetaRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
    marginTop: 2,
  },
  badge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: BODHI_RADIUS.full,
  },
  badgeText: { fontSize: 10, fontWeight: "600" },
  sessionActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    paddingLeft: 8,
  },
  noteEditor: { gap: 8 },
  noteEditorActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
  },
  noteEditorBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: BODHI_RADIUS.full,
  },
  noteEditorBtnText: { fontSize: 13, fontWeight: "600" },
  modeRow: { gap: 6, paddingVertical: 2 },
  modeChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: BODHI_RADIUS.full,
    borderWidth: 1,
  },
  modeChipText: { fontSize: 12, fontWeight: "600" },
  listEmpty: {
    alignItems: "center",
    gap: 6,
    paddingVertical: 28,
    paddingHorizontal: 20,
    borderRadius: BODHI_RADIUS.lg,
    borderWidth: 1,
    borderStyle: "dashed",
  },
  listEmptyTitle: { fontSize: 14, fontWeight: "600", textAlign: "center" },
  listEmptyBody: { fontSize: 12, lineHeight: 17, textAlign: "center" },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "center",
    padding: 24,
  },
  modalCard: {
    borderRadius: BODHI_RADIUS.lg,
    borderWidth: 1,
    padding: 20,
    gap: 12,
  },
  modalTitle: { fontSize: 17, fontWeight: "600" },
  input: {
    borderWidth: 1,
    borderRadius: BODHI_RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  modalActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 4,
  },
  modalBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: BODHI_RADIUS.full,
    alignItems: "center",
  },
});
