"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  Check,
  ChevronRight,
  EyeOff,
  Home,
  Loader2,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Square,
  Volume2,
  VolumeX,
  Wind,
} from "lucide-react";
import { canonicalizeAppRoute } from "@bodhi/core/navigation";
import { BodhiLogo } from "@/components/bodhi-logo";
import {
  BreathingSheet,
  type BreathingSheetSlot,
} from "@/components/breathing-sheet";
import { EarlyFinishCard } from "@/components/early-finish-card";
import { useI18n } from "@/components/i18n-provider";
import {
  useAppNavigation,
  useOverlayHistory,
  useSessionBackGuard,
} from "@/components/navigation-provider";
import { RetentionBreathing } from "@/components/retention-breathing";
import { SoundPickerSheet } from "@/components/sound-picker-sheet";
import { ZenDimOverlay } from "@/components/zen-dim-overlay";
import {
  getSharedMeditationAudioEngine,
  type MeditationAudioEngine,
} from "@/lib/audio/engine";
import type { AmbientSoundId } from "@/lib/audio/sounds";
import {
  clampBreathingDurationMinutes,
  computeBreathingSnapshot,
  estimateTotalCycles,
  formatBreathingHistoryLabel,
  formatBreathingRhythm,
  getBreathingRhythmParts,
  resolveBreathingRhythm,
} from "@/lib/breathing/engine";
import {
  getBreathingPreferencesServerSnapshot,
  getBreathingPreferencesSnapshot,
  subscribeBreathingPreferences,
  updateBreathingPreferences,
  updateBreathingPreferencesDebounced,
} from "@/lib/breathing/preferences";
import {
  BREATHING_PATTERN_IDS,
  MAX_BREATHING_DURATION_MINUTES,
  MIN_BREATHING_DURATION_MINUTES,
  type BreathingCueMode,
  type BreathingPatternId,
  type BreathingPhase,
} from "@/lib/breathing/types";
import {
  saveMeditationSession,
  updateMeditationSessionNote,
} from "@/lib/history/client";
import {
  MIN_SAVEABLE_EARLY_STOP_SECONDS,
  formatSessionDuration,
} from "@/lib/history/stats";
import type { MeditationSessionItem } from "@/lib/history/types";
import {
  clearMediaSession,
  setMediaSessionActionHandlers,
  setMediaSessionMetadata,
  setMediaSessionPlaybackState,
  setMediaSessionPositionState,
} from "@/lib/media-session";
import { formatDurationLabel, formatTimerDisplay } from "@/lib/timer/engine";
import { useWakeLock } from "@/lib/wake-lock";

type BreathingSessionPhase = "idle" | "running" | "paused" | "completed";

const ARC_SIZE = 152;
const ARC_STROKE = 3;
const ARC_RADIUS = (ARC_SIZE - ARC_STROKE * 2) / 2;
const ARC_CIRCUMFERENCE = 2 * Math.PI * ARC_RADIUS;

function triggerPhaseHaptic(phase: BreathingPhase): void {
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") {
    return;
  }
  try {
    if (phase === "inhale") {
      navigator.vibrate(24);
    } else if (phase === "exhale") {
      navigator.vibrate([16, 40, 16]);
    } else {
      navigator.vibrate(12);
    }
  } catch {
    // Ignore vibration permission or unsupported platform errors
  }
}

interface BreathingPracticeProps {
  isAuthenticated?: boolean;
  userId?: string | null;
  meditationDurationMinutes: number;
  meditationOpenEnded: boolean;
  bellVolume: number;
  onSessionActiveChange?: (active: boolean) => void;
  onSessionSaved?: (session: MeditationSessionItem) => void;
  onSessionUpdated?: (session: MeditationSessionItem) => void;
  onContinueToMeditation?: () => void;
}

export function BreathingPractice(props: BreathingPracticeProps) {
  const { m } = useI18n();
  const { route, navigate } = useAppNavigation();
  const prefs = useSyncExternalStore(
    subscribeBreathingPreferences,
    getBreathingPreferencesSnapshot,
    getBreathingPreferencesServerSnapshot
  );

  const activeBreathMode =
    route.tab === "timer" && route.timerMode === "breathe"
      ? route.breathingMode
      : prefs.mode;

  useEffect(() => {
    if (
      route.tab === "timer" &&
      route.timerMode === "breathe" &&
      prefs.mode !== route.breathingMode
    ) {
      updateBreathingPreferences({ mode: route.breathingMode });
    }
  }, [prefs.mode, route.breathingMode, route.tab, route.timerMode]);

  const modeToggle = (
    <div
      role="tablist"
      aria-label={m.breathing.modeAria}
      className="inline-flex items-center gap-0.5 rounded-full border border-black/6 bg-[var(--surface-muted)]/85 p-0.5 dark:border-white/10"
    >
      {(
        [
          { id: "rhythmic", label: m.breathing.modeRhythmic },
          { id: "retention", label: m.breathing.modeRetention },
        ] as const
      ).map((option) => {
        const isSelected = activeBreathMode === option.id;
        return (
          <button
            key={option.id}
            type="button"
            role="tab"
            aria-selected={isSelected}
            onClick={() => {
              updateBreathingPreferences({ mode: option.id });
              navigate(
                canonicalizeAppRoute({
                  tab: "timer",
                  timerMode: "breathe",
                  breathingMode: option.id,
                })
              );
            }}
            className={`rounded-full px-3.5 py-1 text-xs font-medium transition-all ${
              isSelected
                ? "bg-[var(--surface)] text-[var(--foreground)] shadow-xs"
                : "text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );

  if (activeBreathMode === "retention") {
    return <RetentionBreathing modeToggle={modeToggle} {...props} />;
  }

  return <RhythmicBreathingPractice modeToggle={modeToggle} {...props} />;
}

interface RhythmicBreathingPracticeProps extends BreathingPracticeProps {
  modeToggle: ReactNode;
}

function RhythmicBreathingPractice({
  modeToggle,
  isAuthenticated = false,
  userId = null,
  meditationDurationMinutes,
  meditationOpenEnded,
  bellVolume,
  onSessionActiveChange,
  onSessionSaved,
  onSessionUpdated,
  onContinueToMeditation,
}: RhythmicBreathingPracticeProps) {
  const { m } = useI18n();
  const prefs = useSyncExternalStore(
    subscribeBreathingPreferences,
    getBreathingPreferencesSnapshot,
    getBreathingPreferencesServerSnapshot
  );

  const {
    patternId,
    customRhythm,
    durationMinutes,
    cueMode,
    hapticsEnabled,
    ambientSound,
    ambientVolume,
  } = prefs;

  const rhythm = useMemo(
    () => resolveBreathingRhythm(patternId, customRhythm),
    [customRhythm, patternId]
  );
  const totalDurationMs = durationMinutes * 60 * 1000;
  const estimatedCycles = useMemo(
    () => estimateTotalCycles(durationMinutes, rhythm),
    [durationMinutes, rhythm]
  );

  const [sessionPhase, setSessionPhase] =
    useState<BreathingSessionPhase>("idle");
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  const [isAmbientMuted, setIsAmbientMuted] = useState<boolean>(false);
  const [isDimmed, setIsDimmed] = useState<boolean>(false);
  const [previewingAmbientId, setPreviewingAmbientId] =
    useState<AmbientSoundId | null>(null);
  const [activeBreathingSheet, setActiveBreathingSheet] =
    useState<BreathingSheetSlot | null>(null);
  const [isSoundSheetOpen, setIsSoundSheetOpen] = useState<boolean>(false);

  // History logging state
  const [savedSessionId, setSavedSessionId] = useState<string | null>(null);
  const [savedSessionPending, setSavedSessionPending] =
    useState<boolean>(false);
  const [completedCycles, setCompletedCycles] = useState<number>(0);
  const [noteInput, setNoteInput] = useState<string>("");
  const [isSavingNote, setIsSavingNote] = useState<boolean>(false);
  const [noteSaved, setNoteSaved] = useState<boolean>(false);
  const [earlyFinishElapsedSec, setEarlyFinishElapsedSec] = useState<
    number | null
  >(null);
  const [isSavingEarlyFinish, setIsSavingEarlyFinish] =
    useState<boolean>(false);

  const segmentStartTimestampRef = useRef<number | null>(null);
  const accumulatedElapsedMsRef = useRef<number>(0);
  const lastPhaseStepRef = useRef<number>(-1);
  const lastDiscreteKeyRef = useRef<string>("");
  const sessionStartedAtRef = useRef<string | null>(null);
  const audioRef = useRef<MeditationAudioEngine | null>(null);
  const outerOrbRef = useRef<HTMLDivElement>(null);
  const midOrbRef = useRef<HTMLDivElement>(null);
  const innerOrbRef = useRef<HTMLDivElement>(null);
  const arcCircleRef = useRef<SVGCircleElement>(null);

  const getAudioEngine = useCallback(() => {
    if (!audioRef.current) {
      audioRef.current = getSharedMeditationAudioEngine();
    }
    return audioRef.current;
  }, []);

  useEffect(() => {
    onSessionActiveChange?.(sessionPhase !== "idle");
  }, [onSessionActiveChange, sessionPhase]);

  useEffect(() => {
    return () => {
      audioRef.current?.stopBreathingCue(0.15);
      audioRef.current?.stopPreview();
      audioRef.current?.stopAmbient(0.25);
      audioRef.current = null;
    };
  }, []);

  const { isActive: isWakeLockActive } = useWakeLock(sessionPhase === "running");

  const getLiveElapsedMs = useCallback(() => {
    if (segmentStartTimestampRef.current === null) {
      return accumulatedElapsedMsRef.current;
    }
    return (
      accumulatedElapsedMsRef.current +
      Math.max(0, Date.now() - segmentStartTimestampRef.current)
    );
  }, []);

  const stopPreview = useCallback(() => {
    audioRef.current?.stopPreview();
    setPreviewingAmbientId(null);
  }, []);

  // Drift-free animation frame loop for smooth breathing orb & phase transitions
  useEffect(() => {
    if (sessionPhase !== "running") return;

    let frameId = 0;

    const tick = () => {
      const liveElapsed = getLiveElapsedMs();

      if (liveElapsed >= totalDurationMs) {
        accumulatedElapsedMsRef.current = totalDurationMs;
        segmentStartTimestampRef.current = null;
        const finalSnap = computeBreathingSnapshot(totalDurationMs, rhythm);
        setElapsedMs(totalDurationMs);
        setCompletedCycles(Math.max(1, finalSnap.completedCycles));
        setIsDimmed(false);
        setSessionPhase("completed");

        const audio = getAudioEngine();
        audio.stopBreathingCue(0.15);
        audio.stopAmbient(1.0);
        audio.playBellSound("soft-chime", bellVolume);

        if (isAuthenticated) {
          const plannedSec = Math.round(totalDurationMs / 1000);
          const patternLabel = formatBreathingHistoryLabel(patternId, rhythm);
          void saveMeditationSession(
            {
              mode: "BREATHING",
              breathingPattern: patternLabel,
              plannedDurationSec: plannedSec,
              actualDurationSec: plannedSec,
              completed: true,
              startedAt: sessionStartedAtRef.current ?? undefined,
              endedAt: new Date().toISOString(),
            },
            userId
          ).then((saved) => {
            if (saved) {
              setSavedSessionId(saved.id);
              setSavedSessionPending(Boolean(saved.pendingSync));
              onSessionSaved?.(saved);
            }
          });
        }
        return;
      }

      const snap = computeBreathingSnapshot(liveElapsed, rhythm);
      if (snap.phaseStepIndex !== lastPhaseStepRef.current) {
        lastPhaseStepRef.current = snap.phaseStepIndex;
        getAudioEngine().playBreathingCue(
          snap.phase,
          cueMode,
          bellVolume,
          snap.phaseDurationMs / 1000
        );
        if (hapticsEnabled) {
          triggerPhaseHaptic(snap.phase);
        }
      }

      // Drive smooth 60-120fps orb scale & progress arc directly on DOM refs
      const nextOuter = 0.72 + snap.orbScale * 0.34;
      const nextMid = 0.78 + snap.orbScale * 0.26;
      const nextInner = 0.86 + snap.orbScale * 0.16;
      const nextOffset = ARC_CIRCUMFERENCE * (1 - snap.phaseProgress);
      if (outerOrbRef.current) {
        outerOrbRef.current.style.transform = `scale(${nextOuter.toFixed(3)})`;
      }
      if (midOrbRef.current) {
        midOrbRef.current.style.transform = `scale(${nextMid.toFixed(3)})`;
      }
      if (innerOrbRef.current) {
        innerOrbRef.current.style.transform = `scale(${nextInner.toFixed(3)})`;
      }
      if (arcCircleRef.current) {
        arcCircleRef.current.style.strokeDashoffset = String(nextOffset);
      }

      // Trigger React re-render only when discrete displayed text/phase changes (~1-2 Hz)
      const remSec = Math.ceil(Math.max(0, totalDurationMs - liveElapsed) / 1000);
      const discreteKey = `${snap.phaseStepIndex}:${snap.phaseCountdownSec}:${remSec}:${snap.completedCycles}`;
      if (discreteKey !== lastDiscreteKeyRef.current) {
        lastDiscreteKeyRef.current = discreteKey;
        setElapsedMs(liveElapsed);
      }

      frameId = window.requestAnimationFrame(tick);
    };

    frameId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frameId);
  }, [
    bellVolume,
    cueMode,
    getAudioEngine,
    getLiveElapsedMs,
    hapticsEnabled,
    isAuthenticated,
    onSessionSaved,
    patternId,
    rhythm,
    sessionPhase,
    totalDurationMs,
    userId,
  ]);

  const handleSelectPattern = useCallback(
    (nextPattern: BreathingPatternId) => {
      updateBreathingPreferences({ patternId: nextPattern });
      if (nextPattern === "custom") {
        setActiveBreathingSheet("custom");
      }
    },
    []
  );

  const handleDurationChange = useCallback((nextMinutes: number) => {
    updateBreathingPreferences({
      durationMinutes: clampBreathingDurationMinutes(nextMinutes),
    });
  }, []);

  const handlePreviewCue = useCallback(
    (mode: BreathingCueMode) => {
      const audio = getAudioEngine();
      audio.unlock({
        inhaleSec: rhythm.inhaleSec,
        exhaleSec: rhythm.exhaleSec,
        bells: mode === "chime" ? ["soft-chime"] : undefined,
      });
      audio.previewBreathingCue(
        mode,
        bellVolume,
        Math.min(4.5, rhythm.inhaleSec),
        Math.min(4.5, rhythm.exhaleSec)
      );
    },
    [bellVolume, getAudioEngine, rhythm.exhaleSec, rhythm.inhaleSec]
  );

  const handleTogglePreviewAmbient = useCallback(
    (soundId: AmbientSoundId) => {
      const audio = getAudioEngine();
      audio.unlock({ ambientSound: soundId });

      if (previewingAmbientId === soundId) {
        audio.stopPreview();
        setPreviewingAmbientId(null);
        return;
      }

      setPreviewingAmbientId(soundId);
      audio.startPreview(soundId, ambientVolume, () => {
        setPreviewingAmbientId(null);
      });
    },
    [ambientVolume, getAudioEngine, previewingAmbientId]
  );

  const handleSelectAmbient = useCallback(
    (soundId: AmbientSoundId) => {
      updateBreathingPreferences({ ambientSound: soundId });
      if (previewingAmbientId && previewingAmbientId !== soundId) {
        stopPreview();
      }
      if (soundId === "silence") {
        stopPreview();
      }
    },
    [previewingAmbientId, stopPreview]
  );

  const handleAmbientVolumeChange = useCallback(
    (nextVolume: number) => {
      updateBreathingPreferencesDebounced({ ambientVolume: nextVolume });
      setIsAmbientMuted(nextVolume === 0);
      if (previewingAmbientId || sessionPhase === "running") {
        audioRef.current?.setAmbientVolume(nextVolume);
      }
    },
    [previewingAmbientId, sessionPhase]
  );

  const handleToggleSessionMute = useCallback(() => {
    const audio = getAudioEngine();
    if (ambientSound === "silence") return;

    if (isAmbientMuted) {
      setIsAmbientMuted(false);
      if (sessionPhase === "running") {
        audio.unlock({ ambientSound });
        audio.startAmbient(ambientSound, ambientVolume, 0.5);
      }
    } else {
      setIsAmbientMuted(true);
      audio.stopAmbient(0.4);
    }
  }, [ambientSound, ambientVolume, getAudioEngine, isAmbientMuted, sessionPhase]);

  const handleStart = useCallback(() => {
    const audio = getAudioEngine();
    audio.unlock({
      inhaleSec: rhythm.inhaleSec,
      exhaleSec: rhythm.exhaleSec,
      bells: ["soft-chime"],
      ambientSound,
    });
    audio.stopBreathingCue(0.1);
    stopPreview();
    setActiveBreathingSheet(null);
    setIsSoundSheetOpen(false);
    setIsAmbientMuted(false);
    setIsDimmed(false);
    setSavedSessionId(null);
    setSavedSessionPending(false);
    setCompletedCycles(0);
    setNoteInput("");
    setNoteSaved(false);
    setEarlyFinishElapsedSec(null);

    accumulatedElapsedMsRef.current = 0;
    segmentStartTimestampRef.current = Date.now();
    lastPhaseStepRef.current = 0;
    sessionStartedAtRef.current = new Date().toISOString();
    setElapsedMs(0);
    setSessionPhase("running");

    // Trigger initial inhale cue immediately on user gesture for its full duration
    audio.playBreathingCue("inhale", cueMode, bellVolume, rhythm.inhaleSec);
    if (hapticsEnabled) {
      triggerPhaseHaptic("inhale");
    }
    if (ambientSound !== "silence") {
      audio.startAmbient(ambientSound, ambientVolume);
    }
  }, [
    ambientSound,
    ambientVolume,
    bellVolume,
    cueMode,
    getAudioEngine,
    hapticsEnabled,
    rhythm.exhaleSec,
    rhythm.inhaleSec,
    stopPreview,
  ]);

  const handlePause = useCallback(() => {
    if (sessionPhase !== "running") return;
    const live = getLiveElapsedMs();
    accumulatedElapsedMsRef.current = live;
    segmentStartTimestampRef.current = null;
    setElapsedMs(live);
    setIsDimmed(false);
    setSessionPhase("paused");
    audioRef.current?.stopBreathingCue(0.2);
    audioRef.current?.stopAmbient(0.4);
  }, [getLiveElapsedMs, sessionPhase]);

  const handleResume = useCallback(() => {
    if (sessionPhase !== "paused") return;
    const audio = getAudioEngine();
    audio.unlock({
      inhaleSec: rhythm.inhaleSec,
      exhaleSec: rhythm.exhaleSec,
      bells: ["soft-chime"],
      ambientSound,
    });
    setEarlyFinishElapsedSec(null);
    segmentStartTimestampRef.current = Date.now();
    setSessionPhase("running");

    const snap = computeBreathingSnapshot(accumulatedElapsedMsRef.current, rhythm);
    if (
      (snap.phase === "inhale" || snap.phase === "exhale") &&
      snap.phaseRemainingMs >= 500
    ) {
      audio.playBreathingCue(
        snap.phase,
        cueMode,
        bellVolume,
        snap.phaseRemainingMs / 1000
      );
    }

    if (ambientSound !== "silence" && !isAmbientMuted) {
      audio.startAmbient(ambientSound, ambientVolume, 0.7);
    }
  }, [
    ambientSound,
    ambientVolume,
    bellVolume,
    cueMode,
    getAudioEngine,
    isAmbientMuted,
    rhythm,
    sessionPhase,
  ]);

  const resetToIdle = useCallback(() => {
    segmentStartTimestampRef.current = null;
    accumulatedElapsedMsRef.current = 0;
    lastPhaseStepRef.current = -1;
    sessionStartedAtRef.current = null;
    audioRef.current?.stopBreathingCue(0.15);
    audioRef.current?.stopAmbient(0.4);
    audioRef.current?.cancelBellStrikes();
    stopPreview();
    setIsAmbientMuted(false);
    setIsDimmed(false);
    setEarlyFinishElapsedSec(null);
    setSavedSessionId(null);
    setSavedSessionPending(false);
    setNoteInput("");
    setNoteSaved(false);
    setElapsedMs(0);
    setSessionPhase("idle");
  }, [stopPreview]);

  const handleFinish = useCallback(() => {
    const live = getLiveElapsedMs();
    const elapsedSec = Math.floor(live / 1000);

    if (isAuthenticated && elapsedSec >= MIN_SAVEABLE_EARLY_STOP_SECONDS) {
      accumulatedElapsedMsRef.current = live;
      segmentStartTimestampRef.current = null;
      setElapsedMs(live);
      setIsDimmed(false);
      setSessionPhase("paused");
      audioRef.current?.stopBreathingCue(0.2);
      audioRef.current?.stopAmbient(0.4);
      setEarlyFinishElapsedSec(elapsedSec);
      return;
    }

    resetToIdle();
  }, [getLiveElapsedMs, isAuthenticated, resetToIdle]);

  const openOverlayId =
    sessionPhase === "idle"
      ? activeBreathingSheet
        ? `breathing-sheet:${activeBreathingSheet}`
        : isSoundSheetOpen
          ? "breathing-sound"
          : null
      : null;

  const handleCloseActiveOverlay = useCallback(() => {
    audioRef.current?.stopBreathingCue(0.15);
    stopPreview();
    setActiveBreathingSheet(null);
    setIsSoundSheetOpen(false);
  }, [stopPreview]);

  useOverlayHistory(openOverlayId, handleCloseActiveOverlay);

  const handleBreathingBackRequest = useCallback((): "intercepted" | "allow" => {
    if (isDimmed) {
      setIsDimmed(false);
      return "intercepted";
    }
    if (earlyFinishElapsedSec !== null) {
      return "intercepted";
    }
    if (sessionPhase === "completed") {
      resetToIdle();
      return "allow";
    }

    const live = getLiveElapsedMs();
    const elapsedSec = Math.floor(live / 1000);
    if (elapsedSec < MIN_SAVEABLE_EARLY_STOP_SECONDS) {
      resetToIdle();
      return "allow";
    }

    accumulatedElapsedMsRef.current = live;
    segmentStartTimestampRef.current = null;
    setElapsedMs(live);
    setSessionPhase("paused");
    audioRef.current?.stopBreathingCue(0.2);
    audioRef.current?.stopAmbient(0.4);
    setEarlyFinishElapsedSec(elapsedSec);
    return "intercepted";
  }, [
    earlyFinishElapsedSec,
    getLiveElapsedMs,
    isDimmed,
    resetToIdle,
    sessionPhase,
  ]);

  useSessionBackGuard(
    sessionPhase !== "idle",
    true,
    handleBreathingBackRequest
  );

  // Unified Media Session API for Guided Breathing sessions
  const isBreathingSessionOpen =
    sessionPhase === "running" || sessionPhase === "paused";
  const breathingPositionSec = isBreathingSessionOpen
    ? Math.floor(elapsedMs / 1000)
    : -1;

  useEffect(() => {
    if (!isBreathingSessionOpen) {
      clearMediaSession();
      return;
    }

    setMediaSessionMetadata({
      title: m.mediaSession.breathingTitle(m.breathing.patterns[patternId]),
      artist:
        ambientSound !== "silence"
          ? m.sounds.ambient[ambientSound]
          : m.mediaSession.artist,
      album: "Bodhi",
    });
    setMediaSessionPlaybackState(
      sessionPhase === "paused" ? "paused" : "playing"
    );
    setMediaSessionActionHandlers({
      onPlay: handleResume,
      onPause: handlePause,
      onStop: handleFinish,
    });

    return () => {
      clearMediaSession();
    };
  }, [
    ambientSound,
    handleFinish,
    handlePause,
    handleResume,
    isBreathingSessionOpen,
    m.breathing.patterns,
    m.mediaSession,
    m.sounds.ambient,
    patternId,
    sessionPhase,
  ]);

  useEffect(() => {
    if (!isBreathingSessionOpen || breathingPositionSec < 0) return;
    setMediaSessionPositionState({
      duration: Math.round(totalDurationMs / 1000),
      position: breathingPositionSec,
      playbackRate: 1,
    });
  }, [breathingPositionSec, isBreathingSessionOpen, totalDurationMs]);

  const handleSaveEarlyFinish = useCallback(async () => {
    if (earlyFinishElapsedSec === null) return;
    setIsSavingEarlyFinish(true);
    const saved = await saveMeditationSession(
      {
        mode: "BREATHING",
        breathingPattern: formatBreathingHistoryLabel(patternId, rhythm),
        plannedDurationSec: Math.round(totalDurationMs / 1000),
        actualDurationSec: earlyFinishElapsedSec,
        completed: false,
        note: noteInput.trim() || null,
        startedAt: sessionStartedAtRef.current ?? undefined,
        endedAt: new Date().toISOString(),
      },
      userId
    );
    setIsSavingEarlyFinish(false);
    if (saved) {
      onSessionSaved?.(saved);
    }
    resetToIdle();
  }, [
    earlyFinishElapsedSec,
    noteInput,
    onSessionSaved,
    patternId,
    resetToIdle,
    rhythm,
    totalDurationMs,
    userId,
  ]);

  const handleSaveCompletedNote = useCallback(async () => {
    if (!savedSessionId) return;
    setIsSavingNote(true);
    const updated = await updateMeditationSessionNote(
      savedSessionId,
      noteInput.trim() || null,
      userId
    );
    setIsSavingNote(false);
    if (updated) {
      setNoteSaved(true);
      onSessionUpdated?.(updated);
    }
  }, [noteInput, onSessionUpdated, savedSessionId, userId]);

  const snapshot = useMemo(
    () => computeBreathingSnapshot(elapsedMs, rhythm),
    [elapsedMs, rhythm]
  );

  const remainingMs = Math.max(0, totalDurationMs - elapsedMs);
  const rhythmDisplay = formatBreathingRhythm(rhythm);
  const rhythmParts = useMemo(() => getBreathingRhythmParts(rhythm), [rhythm]);
  const ambientName = m.sounds.ambient[ambientSound];

  const cuesSummary = hapticsEnabled
    ? `${m.breathing.cueModes[cueMode]} · ${m.breathing.hapticsShort}`
    : m.breathing.cueModes[cueMode];

  const livePhaseAnnouncement =
    sessionPhase === "running"
      ? m.breathing.live[snapshot.phase]
      : sessionPhase === "paused"
        ? m.breathing.live.paused
        : sessionPhase === "completed"
          ? m.breathing.live.completed
          : "";

  const isHoldPhase =
    snapshot.phase === "holdIn" || snapshot.phase === "holdOut";
  const outerScale = 0.72 + snapshot.orbScale * 0.34;
  const midScale = 0.78 + snapshot.orbScale * 0.26;
  const innerScale = 0.86 + snapshot.orbScale * 0.16;
  const arcOffset = ARC_CIRCUMFERENCE * (1 - snapshot.phaseProgress);

  return (
    <>
      {sessionPhase === "idle" && (
        <div className="flex flex-1 flex-col gap-4">
          {/* Organic Rhythm & Duration Dial */}
          <section className="flex flex-col items-center pt-1">
            <div className="relative flex h-44 w-44 flex-col items-center justify-center rounded-full border border-black/6 bg-[var(--surface)] px-3 shadow-xs dark:border-white/10">
              <span className="text-[11px] font-medium tracking-[0.18em] text-[var(--foreground-muted)] uppercase">
                {m.breathing.rhythmLabel}
              </span>
              <span
                aria-label={rhythmDisplay}
                className="mt-1 inline-flex items-center justify-center whitespace-nowrap font-mono text-[22px] leading-tight font-medium tracking-tight text-[var(--foreground)] tabular-nums"
              >
                {rhythmParts.map((part, idx) => (
                  <span key={`${part}-${idx}`} className="inline-flex items-center">
                    {idx > 0 && (
                      <span
                        aria-hidden="true"
                        className="px-1 text-sm text-[var(--foreground-muted)]/60"
                      >
                        ·
                      </span>
                    )}
                    <span>{part}</span>
                  </span>
                ))}
              </span>
              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleDurationChange(durationMinutes - 1)}
                  disabled={durationMinutes <= MIN_BREATHING_DURATION_MINUTES}
                  aria-label={m.breathing.decreaseDurationAria}
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface-muted)] text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)] disabled:opacity-40"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[3rem] text-center text-xs font-medium text-[var(--foreground-muted)] tabular-nums">
                  {formatDurationLabel(durationMinutes)}
                </span>
                <button
                  type="button"
                  onClick={() => handleDurationChange(durationMinutes + 1)}
                  disabled={durationMinutes >= MAX_BREATHING_DURATION_MINUTES}
                  aria-label={m.breathing.increaseDurationAria}
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--surface-muted)] text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)] disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Rhythmic | Retention switcher directly below the dial */}
            <div className="mt-3.5">{modeToggle}</div>

            {/* Single-row 4 Breathing Pattern Chips */}
            <div className="mt-3 grid w-full grid-cols-4 gap-1.5">
              {BREATHING_PATTERN_IDS.map((id) => {
                const isSelected = patternId === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleSelectPattern(id)}
                    className={`h-10 min-w-0 truncate rounded-xl px-1 text-[11px] font-medium whitespace-nowrap transition-colors sm:px-1.5 sm:text-xs ${
                      isSelected
                        ? "bg-[var(--accent)] text-[#fcfaf6] dark:text-[#151917]"
                        : "border border-black/6 bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--surface-muted)] dark:border-white/10"
                    }`}
                  >
                    {m.breathing.patterns[id]}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Compact 2-Row Settings Card */}
          <section className="flex flex-col gap-3">
            <div className="overflow-hidden rounded-2xl border border-black/6 bg-[var(--surface)] dark:border-white/10">
              <div className="divide-y divide-black/5 dark:divide-white/8">
                <button
                  type="button"
                  onClick={() => setActiveBreathingSheet("cues")}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--surface-muted)]/60 active:bg-[var(--surface-muted)]"
                >
                  <span className="flex items-center gap-2.5 text-sm font-medium text-[var(--foreground)]">
                    <Wind className="h-4 w-4 shrink-0 text-[var(--foreground-muted)]" />
                    {m.breathing.slotCues}
                  </span>
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span
                      className={`truncate text-xs font-medium ${
                        cueMode === "silent" && !hapticsEnabled
                          ? "text-[var(--foreground-muted)]"
                          : "text-[var(--accent)]"
                      }`}
                    >
                      {cuesSummary}
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-[var(--foreground-muted)]/70" />
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsSoundSheetOpen(true)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--surface-muted)]/60 active:bg-[var(--surface-muted)]"
                >
                  <span className="flex items-center gap-2.5 text-sm font-medium text-[var(--foreground)]">
                    <Volume2 className="h-4 w-4 shrink-0 text-[var(--foreground-muted)]" />
                    {m.breathing.slotBackground}
                  </span>
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span
                      className={`truncate text-xs font-medium tabular-nums ${
                        ambientSound === "silence"
                          ? "text-[var(--foreground-muted)]"
                          : "text-[var(--accent)]"
                      }`}
                    >
                      {ambientSound === "silence"
                        ? m.sounds.ambient.silence
                        : `${ambientName} · ${Math.round(ambientVolume * 100)}%`}
                    </span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-[var(--foreground-muted)]/70" />
                  </span>
                </button>
              </div>
            </div>
          </section>

          {/* Primary CTA */}
          <div className="mt-auto pt-1">
            <button
              type="button"
              onClick={handleStart}
              className="flex h-13 w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] text-base font-semibold text-[#fcfaf6] shadow-xs transition-colors hover:bg-[var(--accent-strong)] active:scale-[0.99] dark:text-[#151917]"
            >
              <Play className="h-4 w-4 fill-current" />
              {m.breathing.beginBreathing}
            </button>
          </div>
        </div>
      )}

      {(sessionPhase === "running" || sessionPhase === "paused") && (
        <div className="flex flex-1 flex-col items-center justify-between py-4">
          {/* Status Pill */}
          <div className="flex flex-col items-center gap-1.5">
            <span className="inline-flex items-center gap-2 rounded-full bg-[var(--accent-soft)] px-3.5 py-1 text-xs font-medium tracking-wide text-[var(--accent)] uppercase tabular-nums">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  isHoldPhase ? "bg-[var(--warm-amber)]" : "bg-[var(--accent)]"
                } ${sessionPhase === "running" ? "animate-pulse" : "opacity-50"}`}
              />
              {sessionPhase === "paused"
                ? m.timer.phasePaused
                : `${m.breathing.patterns[patternId]} · ${formatTimerDisplay(remainingMs)}`}
            </span>
            {isWakeLockActive && (
              <span className="text-[11px] text-[var(--foreground-muted)]">
                {m.timer.screenAwake}
              </span>
            )}
          </div>

          {/* Layered Organic Breathing Orb */}
          <div className="relative flex h-64 w-64 items-center justify-center">
            <div
              ref={outerOrbRef}
              aria-hidden="true"
              style={{ transform: `scale(${outerScale.toFixed(3)})` }}
              className={`pointer-events-none absolute h-60 w-60 rounded-full transition-colors duration-500 ${
                isHoldPhase
                  ? "bg-[var(--warm-amber)]/12"
                  : "bg-[var(--accent)]/12"
              }`}
            />
            <div
              ref={midOrbRef}
              aria-hidden="true"
              style={{ transform: `scale(${midScale.toFixed(3)})` }}
              className={`pointer-events-none absolute h-48 w-48 rounded-full transition-colors duration-500 ${
                isHoldPhase
                  ? "bg-[var(--warm-amber)]/18"
                  : "bg-[var(--accent)]/18"
              }`}
            />
            <div
              ref={innerOrbRef}
              aria-hidden="true"
              style={{ transform: `scale(${innerScale.toFixed(3)})` }}
              className={`pointer-events-none absolute h-40 w-40 rounded-full border transition-colors duration-500 ${
                isHoldPhase
                  ? "border-[var(--warm-amber)]/35 bg-[var(--surface)] shadow-sm"
                  : "border-[var(--accent)]/25 bg-[var(--surface)] shadow-sm"
              }`}
            />

            {/* Minimal phase progress arc */}
            <svg
              width={ARC_SIZE}
              height={ARC_SIZE}
              viewBox={`0 0 ${ARC_SIZE} ${ARC_SIZE}`}
              className="pointer-events-none relative z-10 -rotate-90"
            >
              <circle
                cx={ARC_SIZE / 2}
                cy={ARC_SIZE / 2}
                r={ARC_RADIUS}
                fill="none"
                stroke="currentColor"
                strokeWidth={ARC_STROKE}
                className="text-black/6 dark:text-white/10"
              />
              <circle
                ref={arcCircleRef}
                cx={ARC_SIZE / 2}
                cy={ARC_SIZE / 2}
                r={ARC_RADIUS}
                fill="none"
                stroke="currentColor"
                strokeWidth={ARC_STROKE}
                strokeLinecap="round"
                strokeDasharray={ARC_CIRCUMFERENCE}
                strokeDashoffset={arcOffset}
                className={
                  isHoldPhase
                    ? "text-[var(--warm-amber)]"
                    : "text-[var(--accent)]"
                }
              />
            </svg>

            <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center text-center">
              <span className="text-base font-medium tracking-tight text-[var(--foreground)]">
                {m.breathing.phases[snapshot.phase]}
              </span>
              <span className="mt-0.5 font-mono text-4xl font-medium tracking-tight text-[var(--foreground)] tabular-nums">
                {snapshot.phaseCountdownSec}
              </span>
              <span className="mt-1 text-[11px] text-[var(--foreground-muted)] tabular-nums">
                {m.breathing.cycleProgress(
                  Math.min(snapshot.cycleNumber, estimatedCycles),
                  estimatedCycles
                )}
              </span>
            </div>
          </div>

          {/* Active Session Controls */}
          <div className="flex w-full flex-col items-center gap-3">
            {earlyFinishElapsedSec === null && (
              <div className="flex flex-wrap items-center justify-center gap-2">
                {ambientSound !== "silence" && (
                  <button
                    type="button"
                    onClick={handleToggleSessionMute}
                    className="inline-flex items-center gap-2 rounded-full border border-black/6 bg-[var(--surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)] dark:border-white/10"
                  >
                    {isAmbientMuted ? (
                      <>
                        <VolumeX className="h-3.5 w-3.5" />
                        {m.timer.soundMuted}
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-3.5 w-3.5" />
                        {m.timer.soundOn(ambientName)}
                      </>
                    )}
                  </button>
                )}

                {sessionPhase === "running" && (
                  <button
                    type="button"
                    onClick={() => setIsDimmed(true)}
                    className="inline-flex items-center gap-1.5 rounded-full border border-black/6 bg-[var(--surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)] dark:border-white/10"
                  >
                    <EyeOff className="h-3.5 w-3.5" />
                    {m.timer.dimScreen}
                  </button>
                )}
              </div>
            )}

            {isDimmed && sessionPhase === "running" && (
              <ZenDimOverlay
                primaryText={m.breathing.phases[snapshot.phase]}
                secondaryText={formatTimerDisplay(remainingMs)}
                breathingScale={snapshot.orbScale}
                monospace={false}
                onWake={() => setIsDimmed(false)}
              />
            )}

            {earlyFinishElapsedSec !== null ? (
              <EarlyFinishCard
                subtitle={m.breathing.breathedFor(
                  formatSessionDuration(earlyFinishElapsedSec)
                )}
                noteValue={noteInput}
                isSaving={isSavingEarlyFinish}
                canSave={isAuthenticated}
                onChangeNote={setNoteInput}
                onDiscard={resetToIdle}
                onSave={() => void handleSaveEarlyFinish()}
                onResume={handleResume}
              />
            ) : (
              <div className="grid w-full grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={handleFinish}
                  className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-black/8 bg-[var(--surface)] text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-muted)] dark:border-white/10"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  {m.timer.finish}
                </button>

                {sessionPhase === "paused" ? (
                  <button
                    type="button"
                    onClick={handleResume}
                    className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] text-sm font-semibold text-[#fcfaf6] transition-colors hover:bg-[var(--accent-strong)] dark:text-[#151917]"
                  >
                    <Play className="h-4 w-4 fill-current" />
                    {m.timer.resume}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handlePause}
                    className="flex h-12 items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] text-sm font-semibold text-[#fcfaf6] transition-colors hover:bg-[var(--accent-strong)] dark:text-[#151917]"
                  >
                    <Pause className="h-4 w-4 fill-current" />
                    {m.timer.pause}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {sessionPhase === "completed" && (
        <div className="flex flex-1 flex-col items-center justify-between gap-4 py-6 text-center">
          <div />

          <div className="flex w-full flex-col items-center gap-4">
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-[var(--accent-soft)]">
              <BodhiLogo className="h-11 w-11" />
            </div>

            <div>
              <h1 className="text-2xl font-semibold tracking-tight text-[var(--foreground)]">
                {m.breathing.sessionComplete}
              </h1>
              <p className="mt-1.5 text-sm text-[var(--foreground-muted)]">
                {m.breathing.completedSummary(
                  formatDurationLabel(durationMinutes),
                  completedCycles,
                  m.breathing.patternNames[patternId]
                )}
              </p>
              {savedSessionId && (
                <p className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                  <Check className="h-3 w-3" />
                  {savedSessionPending
                    ? m.timer.savedOffline
                    : m.timer.savedToHistory}
                </p>
              )}
            </div>

            {savedSessionId && (
              <div className="w-full rounded-2xl border border-black/6 bg-[var(--surface)] p-3.5 text-left dark:border-white/10">
                <textarea
                  rows={2}
                  maxLength={500}
                  placeholder={m.timer.addReflectionPlaceholder}
                  value={noteInput}
                  onChange={(event) => {
                    setNoteInput(event.target.value);
                    setNoteSaved(false);
                  }}
                  className="w-full resize-none rounded-xl border border-black/10 bg-[var(--background)] px-3 py-2 text-base sm:text-xs text-[var(--foreground)] outline-none placeholder:text-[var(--foreground-muted)]/70 focus:border-[var(--accent)] dark:border-white/12"
                />
                <div className="mt-2 flex items-center justify-between">
                  <span className="text-[11px] text-[var(--foreground-muted)]">
                    {noteSaved ? m.timer.noteSaved : m.timer.optionalNote}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleSaveCompletedNote()}
                    disabled={isSavingNote || !noteInput.trim()}
                    className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)] px-3 py-1 text-xs font-semibold text-[#fcfaf6] disabled:opacity-40 dark:text-[#151917]"
                  >
                    {isSavingNote ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Check className="h-3 w-3" />
                    )}
                    {m.timer.saveNote}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="flex w-full flex-col gap-2.5">
            <div className="grid w-full grid-cols-2 gap-3">
              <button
                type="button"
                onClick={handleStart}
                className="flex h-11 items-center justify-center gap-2 rounded-2xl border border-black/8 bg-[var(--surface)] px-3 text-sm font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-muted)] dark:border-white/10"
              >
                <RotateCcw className="h-4 w-4 shrink-0" />
                {m.timer.repeat}
              </button>
              <button
                type="button"
                onClick={resetToIdle}
                className={`flex h-11 items-center justify-center gap-2 rounded-2xl px-3 text-sm transition-colors ${
                  onContinueToMeditation
                    ? "border border-black/8 bg-[var(--surface)] font-medium text-[var(--foreground)] hover:bg-[var(--surface-muted)] dark:border-white/10"
                    : "bg-[var(--accent)] font-semibold text-[#fcfaf6] hover:bg-[var(--accent-strong)] dark:text-[#151917]"
                }`}
              >
                <Home className="h-4 w-4 shrink-0" />
                {m.timer.backToHome}
              </button>
            </div>

            {onContinueToMeditation && (
              <button
                type="button"
                onClick={() => {
                  resetToIdle();
                  onContinueToMeditation();
                }}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-[var(--accent)] text-sm font-semibold text-[#fcfaf6] shadow-xs transition-colors hover:bg-[var(--accent-strong)] dark:text-[#151917]"
              >
                <Play className="h-4 w-4 fill-current" />
                {meditationOpenEnded
                  ? m.breathing.continueToOpenMeditation
                  : m.breathing.continueToMeditation(
                      `${meditationDurationMinutes}m`
                    )}
              </button>
            )}
          </div>
        </div>
      )}

      <BreathingSheet
        slot={sessionPhase === "idle" ? activeBreathingSheet : null}
        cueMode={cueMode}
        hapticsEnabled={hapticsEnabled}
        customRhythm={customRhythm}
        onClose={() => {
          audioRef.current?.stopBreathingCue(0.15);
          setActiveBreathingSheet(null);
        }}
        onSelectCueMode={(mode) => updateBreathingPreferences({ cueMode: mode })}
        onPreviewCueMode={handlePreviewCue}
        onToggleHaptics={(enabled) =>
          updateBreathingPreferences({ hapticsEnabled: enabled })
        }
        onChangeCustomRhythm={(nextRhythm) =>
          updateBreathingPreferences({ customRhythm: nextRhythm })
        }
      />

      <SoundPickerSheet
        slot={sessionPhase === "idle" && isSoundSheetOpen ? "background" : null}
        ambientSound={ambientSound}
        ambientVolume={ambientVolume}
        previewingAmbientId={previewingAmbientId}
        onClose={() => {
          stopPreview();
          setIsSoundSheetOpen(false);
        }}
        onSelectAmbientSound={handleSelectAmbient}
        onChangeAmbientVolume={handleAmbientVolumeChange}
        onTogglePreviewAmbient={handleTogglePreviewAmbient}
      />
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {livePhaseAnnouncement}
      </div>
    </>
  );
}
