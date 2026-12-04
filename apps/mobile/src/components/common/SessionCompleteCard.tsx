import { Check, CloudOff, Home, RotateCcw } from "lucide-react-native";
import React, { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import type { MeditationSessionItem } from "@bodhi/core/history/types";
import { isPendingSessionId } from "@bodhi/core/offline/queue";
import { BODHI_RADIUS } from "@bodhi/core/theme";
import { triggerSuccessHaptic } from "../../platform/haptics";
import { useBodhiData } from "../../state/AppDataContext";
import { useBodhiI18n } from "../../state/I18nContext";
import { useBodhiTheme } from "../../state/ThemeContext";

interface SessionCompleteCardProps {
  /** Session returned by `saveSession` (null when signed out or not saved). */
  session: MeditationSessionItem | null;
  /** Repeats the same practice configuration. */
  onRepeat?: () => void;
  /** Returns to the idle screen. */
  onDone: () => void;
}

/**
 * Post-session completion card mirroring the Web completion view:
 * saved/offline status, optional reflection note, and Repeat / Back actions.
 */
export function SessionCompleteCard({
  session,
  onRepeat,
  onDone,
}: SessionCompleteCardProps) {
  const { colors } = useBodhiTheme();
  const { m } = useBodhiI18n();
  const { updateSessionNote } = useBodhiData();
  const [noteDraft, setNoteDraft] = useState(session?.note ?? "");
  const [savingNote, setSavingNote] = useState(false);
  const [noteSaved, setNoteSaved] = useState(false);

  const isOffline = Boolean(
    session && (session.pendingSync || isPendingSessionId(session.id))
  );

  const handleSaveNote = async () => {
    if (!session || savingNote) return;
    const trimmed = noteDraft.trim().slice(0, 500);
    setSavingNote(true);
    const updated = await updateSessionNote(
      session.id,
      trimmed.length > 0 ? trimmed : null
    );
    setSavingNote(false);
    if (updated) {
      setNoteSaved(true);
      triggerSuccessHaptic();
    }
  };

  return (
    <View style={styles.container}>
      {session ? (
        <View
          style={[
            styles.statusPill,
            {
              backgroundColor: isOffline ? colors.surfaceMuted : colors.accentSoft,
            },
          ]}
        >
          {isOffline ? (
            <CloudOff size={13} color={colors.foregroundMuted} />
          ) : (
            <Check size={13} color={colors.accent} />
          )}
          <Text
            style={[
              styles.statusText,
              { color: isOffline ? colors.foregroundMuted : colors.accent },
            ]}
          >
            {isOffline ? m.timer.savedOffline : m.timer.savedToHistory}
          </Text>
        </View>
      ) : null}

      {session ? (
        <View
          style={[
            styles.noteCard,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <TextInput
            value={noteDraft}
            onChangeText={(text) => {
              setNoteDraft(text);
              setNoteSaved(false);
            }}
            placeholder={m.timer.addReflectionPlaceholder}
            placeholderTextColor={colors.foregroundMuted}
            multiline
            maxLength={500}
            accessibilityLabel={m.timer.optionalNote}
            style={[styles.noteInput, { color: colors.foreground }]}
          />
          <Pressable
            onPress={() => void handleSaveNote()}
            disabled={savingNote || noteSaved}
            accessibilityRole="button"
            style={[
              styles.noteBtn,
              {
                backgroundColor: noteSaved ? colors.accentSoft : colors.surfaceMuted,
                opacity: savingNote ? 0.6 : 1,
              },
            ]}
          >
            {savingNote ? (
              <ActivityIndicator size="small" color={colors.accent} />
            ) : noteSaved ? (
              <Check size={13} color={colors.accent} />
            ) : null}
            <Text
              style={[
                styles.noteBtnText,
                { color: noteSaved ? colors.accent : colors.foreground },
              ]}
            >
              {noteSaved ? m.timer.noteSaved : m.timer.saveNote}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.actions}>
        {onRepeat ? (
          <Pressable
            onPress={onRepeat}
            accessibilityRole="button"
            style={[styles.primaryBtn, { backgroundColor: colors.accent }]}
          >
            <RotateCcw size={17} color={colors.accentForeground} />
            <Text style={[styles.primaryBtnText, { color: colors.accentForeground }]}>
              {m.timer.repeat}
            </Text>
          </Pressable>
        ) : null}
        <Pressable
          onPress={onDone}
          accessibilityRole="button"
          style={
            onRepeat
              ? [
                  styles.secondaryBtn,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ]
              : [styles.primaryBtn, { backgroundColor: colors.accent }]
          }
        >
          <Home
            size={16}
            color={onRepeat ? colors.foreground : colors.accentForeground}
          />
          <Text
            style={
              onRepeat
                ? [styles.secondaryBtnText, { color: colors.foreground }]
                : [styles.primaryBtnText, { color: colors.accentForeground }]
            }
          >
            {m.timer.backToHome}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: "100%",
    alignItems: "center",
    gap: 12,
  },
  statusPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: BODHI_RADIUS.full,
  },
  statusText: { fontSize: 12, fontWeight: "600" },
  noteCard: {
    width: "100%",
    maxWidth: 360,
    borderWidth: 1,
    borderRadius: BODHI_RADIUS.lg,
    padding: 12,
    gap: 8,
  },
  noteInput: {
    minHeight: 56,
    maxHeight: 120,
    fontSize: 14,
    textAlignVertical: "top",
    padding: 0,
  },
  noteBtn: {
    alignSelf: "flex-end",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: BODHI_RADIUS.full,
  },
  noteBtnText: { fontSize: 12, fontWeight: "600" },
  actions: {
    width: "100%",
    alignItems: "center",
    gap: 10,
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
  secondaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    width: "100%",
    maxWidth: 280,
    paddingVertical: 13,
    borderRadius: BODHI_RADIUS.full,
    borderWidth: 1,
  },
  secondaryBtnText: { fontSize: 15, fontWeight: "500" },
});
