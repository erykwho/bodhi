import { useRouter } from "expo-router";
import React, { useCallback, useRef } from "react";
import { Animated, StyleSheet, useWindowDimensions } from "react-native";
import {
  GestureDetector,
  usePanGesture,
} from "react-native-gesture-handler";
import {
  type AppTab,
  computeSwipeVisualOffset,
  getAdjacentAppTab,
  shouldCommitHorizontalSwipe,
} from "@bodhi/core/navigation";
import { triggerSelectionHaptic } from "../../platform/haptics";

const TAB_ROUTES: Record<AppTab, "/" | "/guided" | "/history"> = {
  timer: "/",
  guided: "/guided",
  history: "/history",
};

interface SwipeableTabViewProps {
  /** Current top-level tab (used when no custom swipe override is provided). */
  tab?: AppTab;
  /** Disable horizontal gestures during active practice sessions or open modals. */
  disabled?: boolean;
  /** Optional custom swipe-right handler (e.g. swipe back from Playlist Detail or Player). */
  onSwipeRightOverride?: () => void;
  /** Optional custom swipe-left handler. */
  onSwipeLeftOverride?: () => void;
  /** Explicitly block left swipes (e.g. inside Playlist Detail or Player). */
  disableSwipeLeft?: boolean;
  children: React.ReactNode;
}

export function SwipeableTabView({
  tab,
  disabled = false,
  onSwipeRightOverride,
  onSwipeLeftOverride,
  disableSwipeLeft = false,
  children,
}: SwipeableTabViewProps) {
  const router = useRouter();
  const { width: screenWidth } = useWindowDimensions();
  const translateX = useRef(new Animated.Value(0)).current;

  const prevTab =
    !onSwipeRightOverride && tab ? getAdjacentAppTab(tab, "prev") : null;
  const nextTab =
    !disableSwipeLeft && !onSwipeLeftOverride && tab
      ? getAdjacentAppTab(tab, "next")
      : null;

  const canSwipeRight = Boolean(onSwipeRightOverride || prevTab);
  const canSwipeLeft = Boolean(!disableSwipeLeft && (onSwipeLeftOverride || nextTab));

  const springReset = useCallback(() => {
    Animated.spring(translateX, {
      toValue: 0,
      useNativeDriver: true,
      bounciness: 0,
      speed: 24,
    }).start();
  }, [translateX]);

  const handleCommitRight = useCallback(() => {
    triggerSelectionHaptic();
    if (onSwipeRightOverride) {
      onSwipeRightOverride();
      return;
    }
    if (prevTab) {
      router.navigate(TAB_ROUTES[prevTab]);
    }
  }, [onSwipeRightOverride, prevTab, router]);

  const handleCommitLeft = useCallback(() => {
    triggerSelectionHaptic();
    if (onSwipeLeftOverride) {
      onSwipeLeftOverride();
      return;
    }
    if (nextTab) {
      router.navigate(TAB_ROUTES[nextTab]);
    }
  }, [nextTab, onSwipeLeftOverride, router]);

  const panGesture = usePanGesture({
    enabled: !disabled && (canSwipeRight || canSwipeLeft),
    disableReanimated: true,
    runOnJS: true,
    activeOffsetX: [-16, 16],
    failOffsetY: [-14, 14],
    onUpdate: (event) => {
      const offset = computeSwipeVisualOffset(
        event.translationX,
        canSwipeRight,
        canSwipeLeft,
        screenWidth
      );
      translateX.setValue(offset);
    },
    onDeactivate: (event) => {
      springReset();
      if (event.canceled) return;

      const absVel = Math.abs(event.velocityX);
      const durationMs =
        absVel > 10 ? (Math.abs(event.translationX) / absVel) * 1000 : 300;
      const committed = shouldCommitHorizontalSwipe({
        deltaX: event.translationX,
        durationMs,
        containerWidth: screenWidth,
        canSwipeRight,
        canSwipeLeft,
      });

      if (committed === "right") {
        handleCommitRight();
      } else if (committed === "left") {
        handleCommitLeft();
      }
    },
    onFinalize: () => {
      springReset();
    },
  });

  return (
    <GestureDetector gesture={panGesture}>
      <Animated.View style={[styles.container, { transform: [{ translateX }] }]}>
        {children}
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
