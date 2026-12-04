import React, { useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { BODHI_RADIUS } from "@bodhi/core/theme";
import { useBodhiI18n } from "../../state/I18nContext";
import { useBodhiTheme } from "../../state/ThemeContext";

interface EarlyFinishCardProps {
  visible: boolean;
  elapsedLabel: string;
  canSave?: boolean;
  /** Receives the trimmed optional reflection note (`null` when empty). */
  onSave: (note: string | null) => void;
  onDiscard: () => void;
  onResume: () => void;
}

export function EarlyFinishCard({
  visible,
  elapsedLabel,
  canSave = true,
  onSave,
  onDiscard,
  onResume,
}: EarlyFinishCardProps) {
  const { colors } = useBodhiTheme();
  const { m } = useBodhiI18n();
  const [note, setNote] = useState("");

  const handleSave = () => {
    const trimmed = note.trim().slice(0, 500);
    setNote("");
    onSave(trimmed.length > 0 ? trimmed : null);
  };

  const handleDiscard = () => {
    setNote("");
    onDiscard();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onResume}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.overlay}
      >
        <View
          style={[
            styles.card,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <Text style={[styles.title, { color: colors.foreground }]}>
            {canSave ? m.timer.savePartialTitle : m.timer.endSessionTitle}
          </Text>
          <Text style={[styles.body, { color: colors.foregroundMuted }]}>
            {m.timer.meditatedFor(elapsedLabel)}
          </Text>

          {canSave ? (
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder={m.timer.optionalNotePlaceholder}
              placeholderTextColor={colors.foregroundMuted}
              multiline
              maxLength={500}
              accessibilityLabel={m.timer.optionalNote}
              style={[
                styles.noteInput,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                  color: colors.foreground,
                },
              ]}
            />
          ) : null}

          <View style={styles.actions}>
            {canSave ? (
              <Pressable
                onPress={handleSave}
                style={[styles.primaryBtn, { backgroundColor: colors.accent }]}
              >
                <Text
                  style={[
                    styles.primaryBtnText,
                    { color: colors.accentForeground },
                  ]}
                >
                  {m.timer.saveSession}
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              onPress={handleDiscard}
              style={[
                styles.secondaryBtn,
                { backgroundColor: colors.surfaceMuted },
              ]}
            >
              <Text
                style={[styles.secondaryBtnText, { color: colors.foreground }]}
              >
                {m.timer.discard}
              </Text>
            </Pressable>

            <Pressable
              onPress={onResume}
              style={
                canSave
                  ? styles.ghostBtn
                  : [styles.primaryBtn, { backgroundColor: colors.accent }]
              }
            >
              <Text
                style={
                  canSave
                    ? [styles.ghostBtnText, { color: colors.foregroundMuted }]
                    : [
                        styles.primaryBtnText,
                        { color: colors.accentForeground },
                      ]
                }
              >
                {m.timer.keepPracticing}
              </Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.55)",
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  card: {
    width: "100%",
    maxWidth: 360,
    borderRadius: BODHI_RADIUS.lg,
    borderWidth: 1,
    padding: 24,
    gap: 10,
  },
  title: {
    fontSize: 18,
    fontWeight: "600",
    textAlign: "center",
  },
  body: {
    fontSize: 14,
    textAlign: "center",
    lineHeight: 20,
  },
  noteInput: {
    marginTop: 6,
    minHeight: 64,
    maxHeight: 120,
    borderWidth: 1,
    borderRadius: BODHI_RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    textAlignVertical: "top",
  },
  actions: {
    marginTop: 12,
    gap: 10,
  },
  primaryBtn: {
    borderRadius: BODHI_RADIUS.full,
    paddingVertical: 14,
    alignItems: "center",
  },
  primaryBtnText: {
    fontSize: 15,
    fontWeight: "600",
  },
  secondaryBtn: {
    borderRadius: BODHI_RADIUS.full,
    paddingVertical: 13,
    alignItems: "center",
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: "500",
  },
  ghostBtn: {
    paddingVertical: 10,
    alignItems: "center",
  },
  ghostBtnText: {
    fontSize: 14,
    fontWeight: "500",
  },
});
