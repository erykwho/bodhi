import { describe, expect, it } from "vitest";
import {
  SWIPE_EDGE_GUARD_PX,
  SWIPE_MAX_RESISTANCE_PX,
  computeSwipeVisualOffset,
  isWithinOsEdgeZone,
  resolveSwipeAxis,
  shouldCommitHorizontalSwipe,
} from "./swipe";

describe("@bodhi/core/navigation/swipe", () => {
  it("detects left and right OS edge gesture zones accurately", () => {
    expect(isWithinOsEdgeZone(0, 390)).toBe(true);
    expect(isWithinOsEdgeZone(SWIPE_EDGE_GUARD_PX, 390)).toBe(true);
    expect(isWithinOsEdgeZone(390 - SWIPE_EDGE_GUARD_PX, 390)).toBe(true);
    expect(isWithinOsEdgeZone(388, 390)).toBe(true);

    expect(isWithinOsEdgeZone(SWIPE_EDGE_GUARD_PX + 1, 390)).toBe(false);
    expect(isWithinOsEdgeZone(195, 390)).toBe(false);
    expect(isWithinOsEdgeZone(390 - SWIPE_EDGE_GUARD_PX - 1, 390)).toBe(false);
  });

  it("locks axis cleanly between pending, horizontal, and vertical", () => {
    expect(resolveSwipeAxis(5, 4)).toBe("pending");
    expect(resolveSwipeAxis(20, 6)).toBe("horizontal");
    expect(resolveSwipeAxis(-24, 10)).toBe("horizontal");
    expect(resolveSwipeAxis(10, 22)).toBe("vertical");
    expect(resolveSwipeAxis(15, 14)).toBe("vertical");
  });

  it("applies rubber-band damping toward blocked edges and smooth drag toward allowed edges", () => {
    // Blocked right swipe on first tab
    const resisted = computeSwipeVisualOffset(120, false, true, 390);
    expect(resisted).toBeGreaterThan(0);
    expect(resisted).toBeLessThanOrEqual(SWIPE_MAX_RESISTANCE_PX);

    // Allowed left swipe tracks smoothly
    const allowed = computeSwipeVisualOffset(-80, false, true, 390);
    expect(allowed).toBe(-80);

    // Clamps softly on large drag distances
    const clamped = computeSwipeVisualOffset(-600, false, true, 390);
    expect(Math.abs(clamped)).toBeLessThanOrEqual(180);
  });

  it("commits swipes by distance or quick flick velocity only in allowed directions", () => {
    // Enough distance to swipe left
    expect(
      shouldCommitHorizontalSwipe({
        deltaX: -64,
        durationMs: 260,
        containerWidth: 390,
        canSwipeRight: false,
        canSwipeLeft: true,
      })
    ).toBe("left");

    // Fast flick right (32px in 60ms = 0.53 px/ms)
    expect(
      shouldCommitHorizontalSwipe({
        deltaX: 32,
        durationMs: 60,
        containerWidth: 390,
        canSwipeRight: true,
        canSwipeLeft: true,
      })
    ).toBe("right");

    // Slow short drag does not commit
    expect(
      shouldCommitHorizontalSwipe({
        deltaX: 28,
        durationMs: 300,
        containerWidth: 390,
        canSwipeRight: true,
        canSwipeLeft: true,
      })
    ).toBeNull();

    // Blocked direction never commits even with large displacement
    expect(
      shouldCommitHorizontalSwipe({
        deltaX: 150,
        durationMs: 100,
        containerWidth: 390,
        canSwipeRight: false,
        canSwipeLeft: true,
      })
    ).toBeNull();
  });
});
