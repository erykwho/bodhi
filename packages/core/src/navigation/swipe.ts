/** Keep outer viewport edges free so iOS Safari and Android native back/forward edge-swipes work uninterrupted. */
export const SWIPE_EDGE_GUARD_PX = 28;

/** Minimum pointer displacement before committing to horizontal swipe vs vertical scroll. */
export const SWIPE_AXIS_LOCK_THRESHOLD_PX = 12;

/** Horizontal movement must exceed vertical movement by this factor to lock horizontally. */
export const SWIPE_AXIS_RATIO = 1.25;

/** Default drag distance threshold to commit a tab change or swipe-back gesture. */
export const SWIPE_COMMIT_DISTANCE_PX = 56;

/** Proportional commit threshold relative to container width (whichever is smaller with SWIPE_COMMIT_DISTANCE_PX). */
export const SWIPE_COMMIT_DISTANCE_RATIO = 0.22;

/** Minimum commit threshold even on very narrow screens. */
export const SWIPE_MIN_COMMIT_DISTANCE_PX = 40;

/** Fast flick velocity threshold (px/ms) for quick horizontal swipes. */
export const SWIPE_FLICK_VELOCITY_PX_PER_MS = 0.38;

/** Minimum horizontal distance required for a fast flick to commit. */
export const SWIPE_FLICK_MIN_DISTANCE_PX = 24;

/** Rubber-band damping factor when dragging toward a side with no adjacent target. */
export const SWIPE_EDGE_RESISTANCE = 0.22;

/** Maximum rubber-band visual offset when dragging toward a blocked edge. */
export const SWIPE_MAX_RESISTANCE_PX = 32;

/** Maximum visual drag offset during an active horizontal swipe. */
export const SWIPE_MAX_DRAG_OFFSET_PX = 180;

export type SwipeAxis = "pending" | "horizontal" | "vertical";
export type SwipeDirection = "left" | "right";

/**
 * Returns true when a touch starts inside the OS edge gesture zone
 * (left or right border of the viewport).
 */
export function isWithinOsEdgeZone(
  startX: number,
  viewportWidth: number,
  edgeGuardPx = SWIPE_EDGE_GUARD_PX
): boolean {
  if (!Number.isFinite(startX) || !Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return false;
  }
  const guard = Math.max(0, edgeGuardPx);
  return startX <= guard || startX >= viewportWidth - guard;
}

/**
 * Classifies a touch displacement as pending, horizontal, or vertical.
 */
export function resolveSwipeAxis(deltaX: number, deltaY: number): SwipeAxis {
  const absX = Math.abs(deltaX);
  const absY = Math.abs(deltaY);
  const distance = Math.hypot(absX, absY);

  if (distance < SWIPE_AXIS_LOCK_THRESHOLD_PX) {
    return "pending";
  }

  if (absX >= absY * SWIPE_AXIS_RATIO) {
    return "horizontal";
  }

  return "vertical";
}

/**
 * Computes damped visual horizontal offset during finger tracking.
 * Positive deltaX = dragging finger right (previous tab / back);
 * Negative deltaX = dragging finger left (next tab).
 */
export function computeSwipeVisualOffset(
  deltaX: number,
  canSwipeRight: boolean,
  canSwipeLeft: boolean,
  containerWidth: number
): number {
  if (!Number.isFinite(deltaX) || deltaX === 0) {
    return 0;
  }

  const isDraggingRight = deltaX > 0;
  const allowed = isDraggingRight ? canSwipeRight : canSwipeLeft;

  if (!allowed) {
    const resisted = deltaX * SWIPE_EDGE_RESISTANCE;
    return Math.max(
      -SWIPE_MAX_RESISTANCE_PX,
      Math.min(SWIPE_MAX_RESISTANCE_PX, resisted)
    );
  }

  const safeWidth =
    Number.isFinite(containerWidth) && containerWidth > 0 ? containerWidth : 390;
  const maxOffset = Math.min(SWIPE_MAX_DRAG_OFFSET_PX, safeWidth * 0.48);

  // Follow the finger 1:1 initially, then ease gently near the cap
  const absX = Math.abs(deltaX);
  const eased =
    absX <= maxOffset * 0.65
      ? absX
      : maxOffset * 0.65 + (absX - maxOffset * 0.65) * 0.35;
  const clamped = Math.min(maxOffset, eased);
  return isDraggingRight ? clamped : -clamped;
}

export interface SwipeCommitInput {
  deltaX: number;
  durationMs: number;
  containerWidth: number;
  canSwipeRight: boolean;
  canSwipeLeft: boolean;
}

/**
 * Decides whether a released horizontal swipe should commit a navigation transition.
 */
export function shouldCommitHorizontalSwipe(
  input: SwipeCommitInput
): SwipeDirection | null {
  const { deltaX, durationMs, containerWidth, canSwipeRight, canSwipeLeft } =
    input;

  if (!Number.isFinite(deltaX) || deltaX === 0) {
    return null;
  }

  const direction: SwipeDirection = deltaX > 0 ? "right" : "left";
  if (direction === "right" && !canSwipeRight) return null;
  if (direction === "left" && !canSwipeLeft) return null;

  const absX = Math.abs(deltaX);
  const safeWidth =
    Number.isFinite(containerWidth) && containerWidth > 0 ? containerWidth : 390;
  const distanceThreshold = Math.max(
    SWIPE_MIN_COMMIT_DISTANCE_PX,
    Math.min(SWIPE_COMMIT_DISTANCE_PX, safeWidth * SWIPE_COMMIT_DISTANCE_RATIO)
  );

  if (absX >= distanceThreshold) {
    return direction;
  }

  const safeDuration =
    Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 1;
  const velocity = absX / safeDuration;

  if (
    absX >= SWIPE_FLICK_MIN_DISTANCE_PX &&
    velocity >= SWIPE_FLICK_VELOCITY_PX_PER_MS
  ) {
    return direction;
  }

  return null;
}
