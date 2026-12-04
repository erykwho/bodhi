import { useKeepAwake } from "expo-keep-awake";
import { useFocusEffect } from "expo-router";
import {
  BookmarkPlus,
  EyeOff,
  Minus,
  Pause,
  Play,
  Plus,
  SlidersHorizontal,
  Square,
  Trash2,
} from "lucide-react-native";
import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Alert,
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { MeditationSessionItem } from "@bodhi/core/history/types";
import { MIN_SAVEABLE_EARLY_STOP_SECONDS } from "@bodhi/core/history/stats";
import { BODHI_RADIUS } from "@bodhi/core/theme";
import {
  clampDurationMinutes,
  computeIntervalBellIndex,
  computeOpenEndedIntervalBellIndex,
  formatElapsedDisplay,
  formatTimerDisplay,
  parseDurationMinutesInput,
  sanitizeDurationMinutesInput,
} from "@bodhi/core/timer/engine";
import {
  doesPresetMatchPreferences,
  formatPresetSummary,
  sanitizePresetName,
} from "@bodhi/core/timer/presets";
import {
  DURATION_PRESETS_MINUTES,
  type TimerPhase,
  type TimerPreferences,
} from "@bodhi/core/timer/types";
import { BreathingView } from "../../components/breathing/BreathingView";
import { AppHeader } from "../../components/common/AppHeader";
import { EarlyFinishCard } from "../../components/common/EarlyFinishCard";
import { SessionCompleteCard } from "../../components/common/SessionCompleteCard";
import { SwipeableTabView } from "../../components/common/SwipeableTabView";
import { ZenDimOverlay } from "../../components/common/ZenDimOverlay";
import { PracticeDial } from "../../components/timer/PracticeDial";
import { SoundPickerModal } from "../../components/timer/SoundPickerModal";
import { nativeAudioEngine } from "../../platform/audio/native-engine";
import {
  triggerBellHaptic,
  triggerSelectionHaptic,
  triggerSuccessHaptic,
} from "../../platform/haptics";
import { timerPreferencesStore } from "../../platform/storage";
import { useBodhiData } from "../../state/AppDataContext";
import { useBodhiI18n } from "../../state/I18nContext";
import { useBodhiTheme } from "../../state/ThemeContext";

type SubMode = "timer" | "open" | "breathe";

export default function TimerTabScreen() {
  const { colors } = useBodhiTheme();
  const { m } = useBodhiI18n();
  const { user, presets, saveSession, createPreset, deletePreset } =
    useBodhiData();

  const prefs = useSyncExternalStore(
    timerPreferencesStore.subscribe,
    timerPreferencesStore.getSnapshot,
    timerPreferencesStore.getDefaultSnapshot
  );

  const [subMode, setSubMode] = useState<SubMode>(() =>
    prefs.openEnded ? "open" : "timer"
  );
  const [isBreathingActive, setIsBreathingActive] = useState(false);
  const [phase, setPhase] = useState<TimerPhase>("idle");
  const [remainingMs, setRemainingMs] = useState(
    prefs.durationMinutes * 60 * 1000
  );
  const [elapsedMs, setElapsedMs] = useState(0);
  const [warmupLeftSec, setWarmupLeftSec] = useState(0);
  const [soundSheetOpen, setSoundSheetOpen] = useState(false);
  const [zenDim, setZenDim] = useState(false);
  const [showEarlyFinish, setShowEarlyFinish] = useState(false);
  const [savingPreset, setSavingPreset] = useState(false);
  const [presetNameInput, setPresetNameInput] = useState("");
  const [isEditingDuration, setIsEditingDuration] = useState(false);
  const [durationDraft, setDurationDraft] = useState("");
  const [completedSession, setCompletedSession] =
    useState<MeditationSessionItem | null>(null);

  const startEpochRef = useRef<number>(0);
  const warmupEndEpochRef = useRef<number>(0);
  const sessionStartedIsoRef = useRef<string>("");
  const lastIntervalIndexRef = useRef<number>(0);
  const skipDurationBlurCommitRef = useRef<boolean>(false);

  const isRunning = phase === "warmup" || phase === "running";
  useKeepAwake(isRunning ? "bodhi-timer" : undefined);

  const totalPlannedMs = prefs.durationMinutes * 60 * 1000;

  const updatePrefs = useCallback((patch: Partial<TimerPreferences>) => {
    timerPreferencesStore.update(patch);
  }, []);

  const stopPracticeAudio = useCallback(() => {
    nativeAudioEngine.cancelBellStrikes();
    nativeAudioEngine.stopAmbient(0.7);
    nativeAudioEngine.stopBackgroundKeepAlive();
    nativeAudioEngine.clearLockScreen();
  }, []);

  const completeSession = useCallback(
    async (completed: boolean, actualSec: number, note: string | null = null) => {
      stopPracticeAudio();
      setZenDim(false);
      setCompletedSession(null);
      setPhase("completed");
      triggerSuccessHaptic();
      nativeAudioEngine.playBellStrikes(
        prefs.endBell,
        prefs.endBellStrikes,
        prefs.bellVolume
      );

      const saved = await saveSession({
        mode: "TIMER",
        plannedDurationSec: prefs.openEnded ? null : prefs.durationMinutes * 60,
        actualDurationSec: Math.max(1, actualSec),
        completed,
        note,
        startedAt: sessionStartedIsoRef.current || undefined,
      });
      setCompletedSession(saved);
    },
    [
      prefs.bellVolume,
      prefs.durationMinutes,
      prefs.endBell,
      prefs.endBellStrikes,
      prefs.openEnded,
      saveSession,
      stopPracticeAudio,
    ]
  );

  const startActiveRunning = useCallback(
    (now: number, overrideDurationMinutes?: number) => {
      const effectiveDurationMinutes =
        overrideDurationMinutes ?? prefs.durationMinutes;
      const effectivePlannedMs = effectiveDurationMinutes * 60 * 1000;
      startEpochRef.current = now;
      sessionStartedIsoRef.current = new Date(now).toISOString();
      lastIntervalIndexRef.current = 0;
      setPhase("running");
      setElapsedMs(0);
      setRemainingMs(effectivePlannedMs);

      triggerBellHaptic();
      nativeAudioEngine.playBellSound(prefs.startBell, prefs.bellVolume);
      if (prefs.ambientSound !== "silence") {
        nativeAudioEngine.startAmbient(prefs.ambientSound, prefs.ambientVolume);
      } else {
        nativeAudioEngine.startBackgroundKeepAlive();
      }
      nativeAudioEngine.updateLockScreen({
        title: prefs.openEnded
          ? m.timer.openDuration
          : `${m.nav.timer} · ${effectiveDurationMinutes}m`,
        durationSec: prefs.openEnded
          ? undefined
          : effectiveDurationMinutes * 60,
        elapsedSec: 0,
        state: "playing",
      });
    },
    [
      m.nav.timer,
      m.timer.openDuration,
      prefs.ambientSound,
      prefs.ambientVolume,
      prefs.bellVolume,
      prefs.durationMinutes,
      prefs.openEnded,
      prefs.startBell,
    ]
  );

  const handleStartEditingDuration = () => {
    if (phase !== "idle" || prefs.openEnded) return;
    triggerSelectionHaptic();
    skipDurationBlurCommitRef.current = false;
    setDurationDraft(String(prefs.durationMinutes));
    setIsEditingDuration(true);
  };

  const handleCommitDurationEdit = (): number => {
    const nextMinutes = parseDurationMinutesInput(
      durationDraft,
      prefs.durationMinutes
    );
    setIsEditingDuration(false);
    updatePrefs({ durationMinutes: nextMinutes, openEnded: false });
    setRemainingMs(nextMinutes * 60 * 1000);
    return nextMinutes;
  };

  const handleBegin = () => {
    let committedDurationMinutes = prefs.durationMinutes;
    if (isEditingDuration && !prefs.openEnded) {
      skipDurationBlurCommitRef.current = true;
      committedDurationMinutes = handleCommitDurationEdit();
    }

    nativeAudioEngine.unlock({
      bells: [prefs.startBell, prefs.endBell, prefs.intervalBell],
      ambientSound: prefs.ambientSound,
    });

    const now = Date.now();
    if (prefs.warmupSeconds > 0) {
      warmupEndEpochRef.current = now + prefs.warmupSeconds * 1000;
      setWarmupLeftSec(prefs.warmupSeconds);
      setPhase("warmup");
      nativeAudioEngine.startBackgroundKeepAlive();
    } else {
      startActiveRunning(now, committedDurationMinutes);
    }
  };

  const handlePause = () => {
    setPhase("paused");
    nativeAudioEngine.stopAmbient(0.3);
    nativeAudioEngine.stopBackgroundKeepAlive();
    nativeAudioEngine.updateLockScreen({
      title: prefs.openEnded
        ? m.timer.openDuration
        : `${m.nav.timer} · ${prefs.durationMinutes}m`,
      elapsedSec: Math.floor(elapsedMs / 1000),
      state: "paused",
    });
  };

  const handleResume = () => {
    startEpochRef.current = Date.now() - elapsedMs;
    setPhase("running");
    if (prefs.ambientSound !== "silence") {
      nativeAudioEngine.startAmbient(prefs.ambientSound, prefs.ambientVolume);
    } else {
      nativeAudioEngine.startBackgroundKeepAlive();
    }
    nativeAudioEngine.updateLockScreen({
      title: prefs.openEnded
        ? m.timer.openDuration
        : `${m.nav.timer} · ${prefs.durationMinutes}m`,
      durationSec: prefs.openEnded ? undefined : prefs.durationMinutes * 60,
      elapsedSec: Math.floor(elapsedMs / 1000),
      state: "playing",
    });
  };

  const handleFinishTap = () => {
    const practicedSec = Math.floor(elapsedMs / 1000);
    if (prefs.openEnded && practicedSec >= MIN_SAVEABLE_EARLY_STOP_SECONDS) {
      void completeSession(true, practicedSec);
      return;
    }
    if (practicedSec >= MIN_SAVEABLE_EARLY_STOP_SECONDS) {
      handlePause();
      setShowEarlyFinish(true);
    } else {
      stopPracticeAudio();
      setPhase("idle");
      setElapsedMs(0);
      setRemainingMs(totalPlannedMs);
    }
  };

  // Drift-free timestamp loop (works seamlessly across screen lock & background audio)
  useEffect(() => {
    if (phase !== "warmup" && phase !== "running") return;

    const timer = setInterval(() => {
      const now = Date.now();

      if (phase === "warmup") {
        const leftMs = warmupEndEpochRef.current - now;
        if (leftMs <= 0) {
          startActiveRunning(now);
        } else {
          setWarmupLeftSec(Math.ceil(leftMs / 1000));
        }
        return;
      }

      const elapsed = Math.max(0, now - startEpochRef.current);
      // Quantize UI state to whole seconds so React re-renders ~1 Hz while the
      // 150ms loop keeps bells and completion timing precise.
      setElapsedMs(Math.floor(elapsed / 1000) * 1000);

      if (prefs.openEnded) {
        if (prefs.intervalEnabled) {
          const idx = computeOpenEndedIntervalBellIndex(
            elapsed,
            prefs.intervalMinutes * 60 * 1000
          );
          if (idx > lastIntervalIndexRef.current) {
            lastIntervalIndexRef.current = idx;
            nativeAudioEngine.playBellSound(
              prefs.intervalBell,
              prefs.bellVolume
            );
          }
        }
      } else {
        const rem = Math.max(0, totalPlannedMs - elapsed);
        setRemainingMs(Math.ceil(rem / 1000) * 1000);

        if (prefs.intervalEnabled && rem > 0) {
          const idx = computeIntervalBellIndex(
            elapsed,
            totalPlannedMs,
            prefs.intervalMinutes * 60 * 1000
          );
          if (idx > lastIntervalIndexRef.current) {
            lastIntervalIndexRef.current = idx;
            nativeAudioEngine.playBellSound(
              prefs.intervalBell,
              prefs.bellVolume
            );
          }
        }

        if (rem <= 0) {
          void completeSession(true, prefs.durationMinutes * 60);
        }
      }
    }, 150);

    return () => clearInterval(timer);
  }, [
    completeSession,
    phase,
    prefs.bellVolume,
    prefs.durationMinutes,
    prefs.intervalBell,
    prefs.intervalEnabled,
    prefs.intervalMinutes,
    prefs.openEnded,
    startActiveRunning,
    totalPlannedMs,
  ]);

  useEffect(() => {
    return () => stopPracticeAudio();
  }, [stopPracticeAudio]);

  const handleSavePreset = async () => {
    const clean = sanitizePresetName(presetNameInput);
    if (!clean) return;
    await createPreset(clean, prefs);
    setPresetNameInput("");
    setSavingPreset(false);
    triggerSuccessHaptic();
  };

  const switchSubMode = (next: SubMode) => {
    if (phase !== "idle" && phase !== "completed") return;
    triggerSelectionHaptic();
    skipDurationBlurCommitRef.current = true;
    setIsEditingDuration(false);
    setSubMode(next);
    if (next === "open") {
      updatePrefs({ openEnded: true });
    } else if (next === "timer") {
      updatePrefs({ openEnded: false });
    }
    setPhase("idle");
  };

  const dialPrimary =
    phase === "warmup"
      ? `${warmupLeftSec}s`
      : phase === "completed"
        ? m.timer.sessionComplete
        : prefs.openEnded
          ? formatElapsedDisplay(elapsedMs)
          : formatTimerDisplay(phase === "idle" ? totalPlannedMs : remainingMs);

  const dialProgress =
    phase === "idle"
      ? 0
      : phase === "warmup"
        ? 1 - warmupLeftSec / Math.max(1, prefs.warmupSeconds)
        : phase === "completed"
          ? 1
          : prefs.openEnded
            ? (elapsedMs % 60_000) / 60_000
            : Math.min(1, elapsedMs / totalPlannedMs);

  const dialSecondary =
    phase === "warmup"
      ? m.timer.phasePrepare
      : phase === "idle" && prefs.openEnded
        ? m.timer.openSubtitle
        : prefs.ambientSound !== "silence"
          ? m.sounds.ambient[prefs.ambientSound]
          : m.sounds.bells[prefs.startBell];

  const resetToIdle = useCallback(
    (stopAudio = false) => {
      // Leaving the completion view keeps closing bell strikes ringing;
      // discarding an active session stops all practice audio.
      if (stopAudio) stopPracticeAudio();
      setCompletedSession(null);
      setPhase("idle");
      setElapsedMs(0);
      setRemainingMs(totalPlannedMs);
    },
    [stopPracticeAudio, totalPlannedMs]
  );

  const stepDuration = (delta: number) => {
    if (phase !== "idle" || prefs.openEnded) return;
    const next = clampDurationMinutes(prefs.durationMinutes + delta);
    if (next === prefs.durationMinutes) return;
    triggerSelectionHaptic();
    skipDurationBlurCommitRef.current = true;
    setIsEditingDuration(false);
    updatePrefs({ durationMinutes: next });
    setRemainingMs(next * 60 * 1000);
  };

  // Android Back guard: wake Zen Dim -> EarlyFinishCard -> sub-mode back to timer
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        if (zenDim) {
          setZenDim(false);
          return true;
        }
        if (showEarlyFinish || soundSheetOpen) {
          return false;
        }
        if (subMode === "breathe" && isBreathingActive) {
          // Handled by BreathingView's active-session BackHandler
          return false;
        }
        if (phase === "warmup" || phase === "running" || phase === "paused") {
          handleFinishTap();
          return true;
        }
        if (phase === "completed") {
          resetToIdle();
          return true;
        }
        if (subMode !== "timer") {
          switchSubMode("timer");
          return true;
        }
        return false;
      });
      return () => sub.remove();
    }, [
      handleFinishTap,
      isBreathingActive,
      phase,
      resetToIdle,
      showEarlyFinish,
      soundSheetOpen,
      subMode,
      switchSubMode,
      zenDim,
    ])
  );

  return (
    <SwipeableTabView
      tab="timer"
      disabled={
        phase !== "idle" ||
        isBreathingActive ||
        soundSheetOpen ||
        showEarlyFinish ||
        zenDim ||
        isEditingDuration
      }
    >
      <SafeAreaView
        style={[styles.safe, { backgroundColor: colors.background }]}
        edges={["top"]}
      >
        <AppHeader />

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Subtle Timer · Open · Breathe selector */}
          {phase === "idle" || phase === "completed" ? (
            <View
              style={[
                styles.subModeBar,
                { backgroundColor: colors.surfaceMuted },
              ]}
            >
              {(
                [
                  { id: "timer", label: m.timer.subModeTimer },
                  { id: "open", label: m.timer.subModeOpen },
                  { id: "breathe", label: m.timer.subModeBreathe },
                ] as const
              ).map((item) => {
                const active = subMode === item.id;
                return (
                  <Pressable
                    key={item.id}
                    onPress={() => switchSubMode(item.id)}
                    style={[
                      styles.subModePill,
                      active && { backgroundColor: colors.surface },
                    ]}
                  >
                    <Text
                      style={[
                        styles.subModeText,
                        {
                          color: active
                            ? colors.foreground
                            : colors.foregroundMuted,
                        },
                      ]}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {subMode === "breathe" ? (
            <BreathingView
              onContinueToMeditation={() => switchSubMode("timer")}
              onActiveChange={setIsBreathingActive}
            />
          ) : (
          <View style={styles.timerContainer}>
            {phase === "idle" && !prefs.openEnded ? (
              <>
                <Pressable
                  onPress={() => stepDuration(-1)}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={m.timer.decreaseDurationAria}
                  style={[
                    styles.stepperBtn,
                    styles.stepperLeft,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                  ]}
                >
                  <Minus size={16} color={colors.foreground} />
                </Pressable>
                <Pressable
                  onPress={() => stepDuration(1)}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={m.timer.increaseDurationAria}
                  style={[
                    styles.stepperBtn,
                    styles.stepperRight,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                  ]}
                >
                  <Plus size={16} color={colors.foreground} />
                </Pressable>
              </>
            ) : null}
            <PracticeDial
              progress={dialProgress}
              primaryText={dialPrimary}
              secondaryText={dialSecondary}
              accentTone={phase === "warmup" ? "amber" : "sage"}
              smoothMs={phase === "running" ? 1000 : 0}
              editable={phase === "idle" && !prefs.openEnded}
              isEditing={isEditingDuration && phase === "idle" && !prefs.openEnded}
              editValue={durationDraft}
              editUnit={m.timer.minutesUnit}
              editAccessibilityLabel={m.timer.editDurationAria}
              inputAccessibilityLabel={m.timer.durationMinutesInputAria}
              onPressPrimary={handleStartEditingDuration}
              onChangeEditValue={(text) =>
                setDurationDraft(sanitizeDurationMinutesInput(text))
              }
              onSubmitEdit={() => {
                skipDurationBlurCommitRef.current = true;
                handleCommitDurationEdit();
              }}
              onBlurEdit={() => {
                if (skipDurationBlurCommitRef.current) {
                  skipDurationBlurCommitRef.current = false;
                  return;
                }
                handleCommitDurationEdit();
              }}
            />

            {/* Duration Presets (Timer mode, idle) */}
            {phase === "idle" && !prefs.openEnded ? (
              <View style={styles.presetRow}>
                {DURATION_PRESETS_MINUTES.map((mins) => {
                  const active = prefs.durationMinutes === mins;
                  return (
                    <Pressable
                      key={mins}
                      onPress={() => {
                        triggerSelectionHaptic();
                        skipDurationBlurCommitRef.current = true;
                        setIsEditingDuration(false);
                        updatePrefs({ durationMinutes: mins });
                        setRemainingMs(mins * 60 * 1000);
                      }}
                      style={[
                        styles.durationPill,
                        {
                          backgroundColor: active
                            ? colors.accent
                            : colors.surface,
                          borderColor: active ? colors.accent : colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.durationText,
                          {
                            color: active
                              ? colors.accentForeground
                              : colors.foreground,
                          },
                        ]}
                      >
                        {mins}m
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}

            {/* Primary Controls */}
            {phase === "idle" ? (
              <View style={styles.idleActions}>
                <Pressable
                  onPress={handleBegin}
                  style={[styles.primaryBtn, { backgroundColor: colors.accent }]}
                >
                  <Play
                    size={18}
                    color={colors.accentForeground}
                    fill={colors.accentForeground}
                  />
                  <Text
                    style={[
                      styles.primaryBtnText,
                      { color: colors.accentForeground },
                    ]}
                  >
                    {m.timer.beginSession}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => {
                    triggerSelectionHaptic();
                    setSoundSheetOpen(true);
                  }}
                  style={[
                    styles.soundBtn,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <SlidersHorizontal size={15} color={colors.accent} />
                  <Text
                    style={[styles.soundBtnText, { color: colors.foreground }]}
                  >
                    {m.sounds.bells[prefs.startBell]} ·{" "}
                    {m.sounds.ambient[prefs.ambientSound]}
                    {prefs.endBellStrikes === 3 ? " · 3×" : ""}
                  </Text>
                </Pressable>

                {/* Practice Presets Strip */}
                <View style={styles.presetsSection}>
                  <View style={styles.presetsHeader}>
                    <Text
                      style={[
                        styles.presetsLabel,
                        { color: colors.foregroundMuted },
                      ]}
                    >
                      {m.presets.heading}
                    </Text>
                    <Pressable
                      onPress={() => setSavingPreset((s) => !s)}
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={
                        savingPreset
                          ? m.presets.cancelSavingAria
                          : m.presets.savePreset
                      }
                      style={styles.savePresetTrigger}
                    >
                      <BookmarkPlus size={14} color={colors.accent} />
                      <Text
                        style={[
                          styles.savePresetText,
                          { color: colors.accent },
                        ]}
                      >
                        {savingPreset ? m.common.cancel : m.common.save}
                      </Text>
                    </Pressable>
                  </View>

                  {savingPreset ? (
                    <View style={styles.savePresetRow}>
                      <TextInput
                        value={presetNameInput}
                        onChangeText={setPresetNameInput}
                        placeholder={m.presets.placeholder}
                        maxLength={40}
                        returnKeyType="done"
                        onSubmitEditing={() => void handleSavePreset()}
                        placeholderTextColor={colors.foregroundMuted}
                        style={[
                          styles.presetInput,
                          {
                            backgroundColor: colors.surface,
                            borderColor: colors.border,
                            color: colors.foreground,
                          },
                        ]}
                      />
                      <Pressable
                        onPress={() => void handleSavePreset()}
                        style={[
                          styles.saveConfirmBtn,
                          { backgroundColor: colors.accent },
                        ]}
                      >
                        <Text
                          style={[
                            styles.saveConfirmText,
                            { color: colors.accentForeground },
                          ]}
                        >
                          {m.common.save}
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}

                  {presets.length > 0 ? (
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.presetScroll}
                    >
                      {presets.map((preset) => {
                        const active = doesPresetMatchPreferences(preset, prefs);
                        const confirmDeletePreset = () => {
                          Alert.alert(
                            m.presets.deleteConfirmTitle,
                            m.presets.deleteConfirmBody(preset.name),
                            [
                              { text: m.common.cancel, style: "cancel" },
                              {
                                text: m.common.delete,
                                style: "destructive",
                                onPress: () => void deletePreset(preset.id),
                              },
                            ]
                          );
                        };
                        return (
                          <Pressable
                            key={preset.id}
                            onPress={() => {
                              triggerSelectionHaptic();
                              skipDurationBlurCommitRef.current = true;
                              setIsEditingDuration(false);
                              updatePrefs(preset.preferences);
                              setRemainingMs(
                                preset.preferences.durationMinutes * 60 * 1000
                              );
                              setSubMode(
                                preset.preferences.openEnded ? "open" : "timer"
                              );
                            }}
                            onLongPress={confirmDeletePreset}
                            style={[
                              styles.presetChip,
                              {
                                backgroundColor: active
                                  ? colors.accentSoft
                                  : colors.surface,
                                borderColor: active
                                  ? colors.accent
                                  : colors.border,
                              },
                            ]}
                          >
                            <View>
                              <Text
                                style={[
                                  styles.presetName,
                                  { color: colors.foreground },
                                ]}
                              >
                                {preset.name}
                              </Text>
                              <Text
                                style={[
                                  styles.presetSub,
                                  { color: colors.foregroundMuted },
                                ]}
                              >
                                {formatPresetSummary(preset.preferences, {
                                  openLabel: m.timer.subModeOpen,
                                  ambientLabel:
                                    m.sounds.ambient[preset.preferences.ambientSound],
                                  everyMinutes: m.timer.everyMinutes,
                                })}
                              </Text>
                            </View>
                            <Pressable
                              onPress={confirmDeletePreset}
                              hitSlop={8}
                              accessibilityRole="button"
                              accessibilityLabel={m.presets.deletePresetAria(preset.name)}
                            >
                              <Trash2 size={13} color={colors.foregroundMuted} />
                            </Pressable>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  ) : null}
                </View>
              </View>
            ) : phase === "completed" ? (
              <SessionCompleteCard
                key={completedSession?.id ?? "unsaved"}
                session={completedSession}
                onRepeat={() => {
                  resetToIdle(true);
                  handleBegin();
                }}
                onDone={() => resetToIdle()}
              />
            ) : (
              <View style={styles.activeActions}>
                {phase !== "warmup" ? (
                  <Pressable
                    onPress={phase === "running" ? handlePause : handleResume}
                    style={[
                      styles.primaryBtn,
                      { backgroundColor: colors.accent },
                    ]}
                  >
                    {phase === "running" ? (
                      <Pause size={18} color={colors.accentForeground} />
                    ) : (
                      <Play
                        size={18}
                        color={colors.accentForeground}
                        fill={colors.accentForeground}
                      />
                    )}
                    <Text
                      style={[
                        styles.primaryBtnText,
                        { color: colors.accentForeground },
                      ]}
                    >
                      {phase === "running" ? m.timer.pause : m.timer.resume}
                    </Text>
                  </Pressable>
                ) : null}

                <View style={styles.secondaryRow}>
                  <Pressable
                    onPress={() => setZenDim(true)}
                    style={[
                      styles.pillBtn,
                      {
                        backgroundColor: colors.surface,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <EyeOff size={14} color={colors.foregroundMuted} />
                    <Text
                      style={[
                        styles.pillText,
                        { color: colors.foregroundMuted },
                      ]}
                    >
                      {m.timer.dimScreen}
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={handleFinishTap}
                    style={[
                      styles.pillBtn,
                      {
                        backgroundColor: colors.surface,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Square size={14} color={colors.foregroundMuted} />
                    <Text
                      style={[
                        styles.pillText,
                        { color: colors.foregroundMuted },
                      ]}
                    >
                      {m.timer.finish}
                    </Text>
                  </Pressable>
                </View>
              </View>
            )}
          </View>
        )}
      </ScrollView>

      <SoundPickerModal
        visible={soundSheetOpen}
        preferences={prefs}
        onUpdate={updatePrefs}
        onClose={() => setSoundSheetOpen(false)}
      />

      <ZenDimOverlay
        visible={zenDim}
        timeText={dialPrimary}
        subtitle={dialSecondary}
        onWake={() => setZenDim(false)}
      />

      <EarlyFinishCard
        visible={showEarlyFinish}
        elapsedLabel={formatElapsedDisplay(elapsedMs)}
        canSave={Boolean(user)}
        onSave={(note) => {
          setShowEarlyFinish(false);
          void completeSession(false, Math.floor(elapsedMs / 1000), note);
        }}
        onDiscard={() => {
          setShowEarlyFinish(false);
          resetToIdle(true);
        }}
        onResume={() => {
          setShowEarlyFinish(false);
          handleResume();
        }}
      />
      </SafeAreaView>
    </SwipeableTabView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  scrollContent: {
    alignItems: "center",
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 32,
    gap: 20,
  },
  subModeBar: {
    flexDirection: "row",
    borderRadius: BODHI_RADIUS.full,
    padding: 3,
    gap: 2,
  },
  subModePill: {
    paddingHorizontal: 18,
    paddingVertical: 7,
    borderRadius: BODHI_RADIUS.full,
  },
  subModeText: { fontSize: 13, fontWeight: "600" },
  timerContainer: {
    width: "100%",
    alignItems: "center",
    gap: 18,
  },
  stepperBtn: {
    position: "absolute",
    top: 124 - 18,
    zIndex: 1,
    width: 36,
    height: 36,
    borderRadius: BODHI_RADIUS.full,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  stepperLeft: { left: 0 },
  stepperRight: { right: 0 },
  presetRow: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 8,
  },
  durationPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: BODHI_RADIUS.full,
    borderWidth: 1,
  },
  durationText: { fontSize: 13, fontWeight: "600" },
  idleActions: {
    width: "100%",
    alignItems: "center",
    gap: 12,
  },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    width: "100%",
    maxWidth: 280,
    paddingVertical: 15,
    borderRadius: BODHI_RADIUS.full,
  },
  primaryBtnText: { fontSize: 16, fontWeight: "600" },
  soundBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: BODHI_RADIUS.full,
    borderWidth: 1,
  },
  soundBtnText: { fontSize: 13, fontWeight: "500" },
  presetsSection: {
    width: "100%",
    marginTop: 4,
    gap: 8,
  },
  presetsHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  presetsLabel: {
    fontSize: 12,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.6,
  },
  savePresetTrigger: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  savePresetText: { fontSize: 12, fontWeight: "600" },
  savePresetRow: {
    flexDirection: "row",
    gap: 8,
  },
  presetInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: BODHI_RADIUS.full,
    paddingHorizontal: 14,
    paddingVertical: 9,
    fontSize: 13,
  },
  saveConfirmBtn: {
    paddingHorizontal: 16,
    borderRadius: BODHI_RADIUS.full,
    justifyContent: "center",
  },
  saveConfirmText: { fontSize: 13, fontWeight: "600" },
  presetScroll: { gap: 8, paddingVertical: 2 },
  presetChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderWidth: 1,
    borderRadius: BODHI_RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  presetName: { fontSize: 13, fontWeight: "600" },
  presetSub: { fontSize: 11 },
  activeActions: {
    width: "100%",
    alignItems: "center",
    gap: 12,
  },
  secondaryRow: { flexDirection: "row", gap: 10 },
  pillBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: BODHI_RADIUS.full,
    borderWidth: 1,
  },
  pillText: { fontSize: 13, fontWeight: "500" },
});
