import { Minus, Plus, Volume2, X } from "lucide-react-native";
import React from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AMBIENT_SOUNDS, type AmbientSoundId } from "@bodhi/core/audio/sounds";
import { clampBreathingRhythm } from "@bodhi/core/breathing/engine";
import { clampRecoveryHoldSec } from "@bodhi/core/breathing/retention-engine";
import {
  BREATHING_CUE_MODES,
  MAX_EXHALE_PHASE_SEC,
  MAX_HOLD_PHASE_SEC,
  MAX_INHALE_PHASE_SEC,
  MAX_RECOVERY_HOLD_SEC,
  MIN_ACTIVE_PHASE_SEC,
  MIN_RECOVERY_HOLD_SEC,
  RETENTION_BREATH_PRESETS,
  type BreathingCueMode,
  type BreathingPreferences,
  type BreathingRhythm,
} from "@bodhi/core/breathing/types";
import { BODHI_RADIUS } from "@bodhi/core/theme";
import { nativeAudioEngine } from "../../platform/audio/native-engine";
import { triggerSelectionHaptic } from "../../platform/haptics";
import { useBodhiI18n } from "../../state/I18nContext";
import { useBodhiTheme } from "../../state/ThemeContext";

interface BreathingConfigModalProps {
  visible: boolean;
  preferences: BreathingPreferences;
  isRetention: boolean;
  onUpdate: (patch: Partial<BreathingPreferences>) => void;
  onClose: () => void;
}

const VOLUME_STEPS = [0.25, 0.5, 0.75, 1.0] as const;

export function BreathingConfigModal({
  visible,
  preferences,
  isRetention,
  onUpdate,
  onClose,
}: BreathingConfigModalProps) {
  const { colors } = useBodhiTheme();
  const { m } = useBodhiI18n();

  const updateCustomPhase = (field: keyof BreathingRhythm, delta: number) => {
    const next = clampBreathingRhythm({
      ...preferences.customRhythm,
      [field]: preferences.customRhythm[field] + delta,
    });
    if (next[field] === preferences.customRhythm[field]) return;
    triggerSelectionHaptic();
    onUpdate({ patternId: "custom", customRhythm: next });
  };

  const stepRecoveryHold = (delta: number) => {
    const next = clampRecoveryHoldSec(
      preferences.retention.recoveryHoldSec + delta
    );
    if (next === preferences.retention.recoveryHoldSec) return;
    triggerSelectionHaptic();
    onUpdate({
      retention: { ...preferences.retention, recoveryHoldSec: next },
    });
  };

  const selectAmbient = (id: AmbientSoundId) => {
    triggerSelectionHaptic();
    onUpdate({ ambientSound: id });
    if (id === "silence") {
      nativeAudioEngine.stopPreview();
    } else {
      nativeAudioEngine.unlock({ ambientSound: id });
      nativeAudioEngine.startPreview(id, preferences.ambientVolume, undefined, 2500);
    }
  };

  const customPhaseRows: Array<{
    key: keyof BreathingRhythm;
    label: string;
    min: number;
    max: number;
  }> = [
    {
      key: "inhaleSec",
      label: m.breathing.phaseInhaleSec,
      min: MIN_ACTIVE_PHASE_SEC,
      max: MAX_INHALE_PHASE_SEC,
    },
    {
      key: "holdInSec",
      label: m.breathing.phaseHoldInSec,
      min: 0,
      max: MAX_HOLD_PHASE_SEC,
    },
    {
      key: "exhaleSec",
      label: m.breathing.phaseExhaleSec,
      min: MIN_ACTIVE_PHASE_SEC,
      max: MAX_EXHALE_PHASE_SEC,
    },
    {
      key: "holdOutSec",
      label: m.breathing.phaseHoldOutSec,
      min: 0,
      max: MAX_HOLD_PHASE_SEC,
    },
  ];

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={() => {
        nativeAudioEngine.stopPreview();
        onClose();
      }}
    >
      <SafeAreaView
        style={[styles.safe, { backgroundColor: colors.background }]}
      >
        <View style={[styles.header, { borderBottomColor: colors.border }]}>
          <Text style={[styles.title, { color: colors.foreground }]}>
            {isRetention
              ? m.breathing.retentionSheetTitle
              : m.breathing.cuesSheetTitle}
          </Text>
          <Pressable
            onPress={() => {
              nativeAudioEngine.stopPreview();
              onClose();
            }}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={m.common.close}
          >
            <X size={22} color={colors.foregroundMuted} />
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
        >
          {/* Custom Rhythm (Rhythmic mode) */}
          {!isRetention ? (
            <View
              style={[
                styles.card,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
                {m.breathing.customSheetTitle}
              </Text>
              <Text
                style={[styles.sectionSub, { color: colors.foregroundMuted }]}
              >
                {m.breathing.customSheetSubtitle}
              </Text>
              <View style={styles.stepperList}>
                {customPhaseRows.map((row) => {
                  const val = preferences.customRhythm[row.key];
                  return (
                    <View key={row.key} style={styles.rowBetween}>
                      <Text
                        style={[styles.rowLabel, { color: colors.foreground }]}
                      >
                        {row.label}
                      </Text>
                      <View style={styles.stepperRow}>
                        <Pressable
                          onPress={() => updateCustomPhase(row.key, -1)}
                          disabled={val <= row.min}
                          hitSlop={8}
                          style={[
                            styles.stepperMini,
                            {
                              backgroundColor: colors.surfaceMuted,
                              opacity: val <= row.min ? 0.35 : 1,
                            },
                          ]}
                        >
                          <Minus size={14} color={colors.foreground} />
                        </Pressable>
                        <Text
                          style={[
                            styles.stepperValue,
                            { color: colors.foreground },
                          ]}
                        >
                          {m.breathing.secondsShort(val)}
                        </Text>
                        <Pressable
                          onPress={() => updateCustomPhase(row.key, 1)}
                          disabled={val >= row.max}
                          hitSlop={8}
                          style={[
                            styles.stepperMini,
                            {
                              backgroundColor: colors.surfaceMuted,
                              opacity: val >= row.max ? 0.35 : 1,
                            },
                          ]}
                        >
                          <Plus size={14} color={colors.foreground} />
                        </Pressable>
                      </View>
                    </View>
                  );
                })}
              </View>
            </View>
          ) : (
            <View
              style={[
                styles.card,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
                {m.breathing.retentionSheetTitle}
              </Text>
              <Text
                style={[styles.sectionSub, { color: colors.foregroundMuted }]}
              >
                {m.breathing.retentionSheetSubtitle}
              </Text>

              <Text style={[styles.subLabel, { color: colors.foregroundMuted }]}>
                {m.breathing.breathsPerRoundLabel}
              </Text>
              <View style={styles.chipRow}>
                {RETENTION_BREATH_PRESETS.map((b) => {
                  const active = preferences.retention.breathsPerRound === b;
                  return (
                    <Pressable
                      key={b}
                      onPress={() => {
                        triggerSelectionHaptic();
                        onUpdate({
                          retention: {
                            ...preferences.retention,
                            breathsPerRound: b,
                          },
                        });
                      }}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: active
                            ? colors.accent
                            : colors.surfaceMuted,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          {
                            color: active
                              ? colors.accentForeground
                              : colors.foreground,
                          },
                        ]}
                      >
                        {b}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={[styles.rowBetween, { marginTop: 4 }]}>
                <Text style={[styles.rowLabel, { color: colors.foreground }]}>
                  {m.breathing.recoveryHoldLabel}
                </Text>
                <View style={styles.stepperRow}>
                  <Pressable
                    onPress={() => stepRecoveryHold(-1)}
                    disabled={
                      preferences.retention.recoveryHoldSec <=
                      MIN_RECOVERY_HOLD_SEC
                    }
                    hitSlop={8}
                    style={[
                      styles.stepperMini,
                      {
                        backgroundColor: colors.surfaceMuted,
                        opacity:
                          preferences.retention.recoveryHoldSec <=
                          MIN_RECOVERY_HOLD_SEC
                            ? 0.35
                            : 1,
                      },
                    ]}
                  >
                    <Minus size={14} color={colors.foreground} />
                  </Pressable>
                  <Text
                    style={[styles.stepperValue, { color: colors.foreground }]}
                  >
                    {m.breathing.secondsShort(
                      preferences.retention.recoveryHoldSec
                    )}
                  </Text>
                  <Pressable
                    onPress={() => stepRecoveryHold(1)}
                    disabled={
                      preferences.retention.recoveryHoldSec >=
                      MAX_RECOVERY_HOLD_SEC
                    }
                    hitSlop={8}
                    style={[
                      styles.stepperMini,
                      {
                        backgroundColor: colors.surfaceMuted,
                        opacity:
                          preferences.retention.recoveryHoldSec >=
                          MAX_RECOVERY_HOLD_SEC
                            ? 0.35
                            : 1,
                      },
                    ]}
                  >
                    <Plus size={14} color={colors.foreground} />
                  </Pressable>
                </View>
              </View>
            </View>
          )}

          {/* Phase Cues & Haptics */}
          <View
            style={[
              styles.card,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
              {m.breathing.slotCues}
            </Text>
            <Text style={[styles.sectionSub, { color: colors.foregroundMuted }]}>
              {m.breathing.cuesSheetSubtitle}
            </Text>
            <View style={styles.chipRow}>
              {BREATHING_CUE_MODES.map((cue: BreathingCueMode) => {
                const active = preferences.cueMode === cue;
                return (
                  <Pressable
                    key={cue}
                    onPress={() => {
                      triggerSelectionHaptic();
                      onUpdate({ cueMode: cue });
                    }}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active
                          ? colors.accent
                          : colors.surfaceMuted,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        {
                          color: active
                            ? colors.accentForeground
                            : colors.foreground,
                        },
                      ]}
                    >
                      {m.breathing.cueModes[cue]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <View style={[styles.rowBetween, { marginTop: 6 }]}>
              <View style={{ flex: 1, paddingRight: 12 }}>
                <Text style={[styles.rowLabel, { color: colors.foreground }]}>
                  {m.breathing.hapticsLabel}
                </Text>
                <Text
                  style={[styles.sectionSub, { color: colors.foregroundMuted }]}
                >
                  {m.breathing.hapticsSubtitle}
                </Text>
              </View>
              <Switch
                value={preferences.hapticsEnabled}
                onValueChange={(enabled) => {
                  triggerSelectionHaptic();
                  onUpdate({ hapticsEnabled: enabled });
                }}
                trackColor={{ false: colors.surfaceMuted, true: colors.accent }}
              />
            </View>
          </View>

          {/* Background Soundscape */}
          <View
            style={[
              styles.card,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.sectionTitle, { color: colors.foreground }]}>
              {m.soundPicker.backgroundTitle}
            </Text>
            <View style={styles.chipRow}>
              {AMBIENT_SOUNDS.map((sound) => {
                const active = preferences.ambientSound === sound.id;
                return (
                  <Pressable
                    key={sound.id}
                    onPress={() => selectAmbient(sound.id)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active
                          ? colors.accent
                          : colors.surfaceMuted,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        {
                          color: active
                            ? colors.accentForeground
                            : colors.foreground,
                        },
                      ]}
                    >
                      {m.sounds.ambient[sound.id]}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {preferences.ambientSound !== "silence" ? (
              <View style={styles.volumeRow}>
                <Volume2 size={16} color={colors.foregroundMuted} />
                {VOLUME_STEPS.map((vol) => {
                  const active = Math.abs(preferences.ambientVolume - vol) < 0.08;
                  return (
                    <Pressable
                      key={vol}
                      onPress={() => {
                        triggerSelectionHaptic();
                        onUpdate({ ambientVolume: vol });
                      }}
                      style={[
                        styles.volPill,
                        {
                          backgroundColor: active
                            ? colors.accentSoft
                            : colors.surfaceMuted,
                          borderColor: active ? colors.accent : "transparent",
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.volText,
                          {
                            color: active
                              ? colors.accent
                              : colors.foregroundMuted,
                          },
                        ]}
                      >
                        {Math.round(vol * 100)}%
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
          </View>
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: { fontSize: 18, fontWeight: "600" },
  content: { padding: 16, gap: 14, paddingBottom: 40 },
  card: {
    borderRadius: BODHI_RADIUS.lg,
    borderWidth: 1,
    padding: 16,
    gap: 10,
  },
  sectionTitle: { fontSize: 15, fontWeight: "600" },
  sectionSub: { fontSize: 12, lineHeight: 17 },
  subLabel: { fontSize: 12, fontWeight: "500" },
  rowLabel: { fontSize: 14, fontWeight: "500" },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  stepperList: { gap: 10, marginTop: 2 },
  stepperRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  stepperMini: {
    width: 30,
    height: 30,
    borderRadius: BODHI_RADIUS.full,
    alignItems: "center",
    justifyContent: "center",
  },
  stepperValue: {
    fontSize: 14,
    fontWeight: "600",
    minWidth: 40,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: BODHI_RADIUS.full,
  },
  chipText: { fontSize: 13, fontWeight: "500" },
  volumeRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 4,
  },
  volPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: BODHI_RADIUS.full,
    borderWidth: 1,
  },
  volText: { fontSize: 12, fontWeight: "600" },
});
