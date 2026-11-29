import { describe, expect, it } from "vitest";
import {
  DEFAULT_APP_ROUTE,
  canonicalizeAppRoute,
} from "@bodhi/core/navigation";
import {
  createBodhiHistoryState,
  decidePopStateAction,
  parseBodhiHistoryState,
} from "./browser-history";

describe("browser-history state machine", () => {
  const timerRoute = DEFAULT_APP_ROUTE;
  const guidedRoute = canonicalizeAppRoute({ tab: "guided" });
  const historyRoute = canonicalizeAppRoute({ tab: "history" });

  it("parses valid BodhiHistoryState and degrades safely for external history entries", () => {
    const valid = createBodhiHistoryState(2, guidedRoute, {
      overlay: "add-to-playlist:tr-1",
    });
    expect(parseBodhiHistoryState(valid, "", 0)).toEqual(valid);

    const fallback = parseBodhiHistoryState(null, "?tab=history", 0);
    expect(fallback).toEqual(createBodhiHistoryState(0, historyRoute));
  });

  it("prioritizes active session guard on Back navigation", () => {
    const current = createBodhiHistoryState(1, timerRoute, {
      sessionGuard: true,
    });
    const incoming = createBodhiHistoryState(0, timerRoute);

    expect(
      decidePopStateAction({
        current,
        incoming,
        maxKnownIndex: 1,
        hasActiveOverlay: false,
        hasActiveSessionGuard: true,
      })
    ).toEqual({ type: "run-session-guard" });
  });

  it("closes active overlay cleanly on Back navigation without changing route", () => {
    const current = createBodhiHistoryState(1, timerRoute, {
      overlay: "timer-sound:start",
    });
    const incoming = createBodhiHistoryState(0, timerRoute);

    expect(
      decidePopStateAction({
        current,
        incoming,
        maxKnownIndex: 1,
        hasActiveOverlay: true,
        hasActiveSessionGuard: false,
      })
    ).toEqual({ type: "close-overlay" });
  });

  it("glides past collapsed dismissed-overlay slot on Back when prior history exists", () => {
    const current = createBodhiHistoryState(2, guidedRoute, {
      dismissedOverlay: true,
    });
    const incoming = createBodhiHistoryState(1, guidedRoute);

    expect(
      decidePopStateAction({
        current,
        incoming,
        maxKnownIndex: 2,
        hasActiveOverlay: false,
        hasActiveSessionGuard: false,
      })
    ).toEqual({ type: "step-back-again" });
  });

  it("never reopens closed overlays or stale session guards on Forward navigation", () => {
    const current = createBodhiHistoryState(0, timerRoute);
    const staleOverlayAtTip = createBodhiHistoryState(1, timerRoute, {
      overlay: "timer-sound:end",
    });

    // At stack tip -> revert cleanly to current
    expect(
      decidePopStateAction({
        current,
        incoming: staleOverlayAtTip,
        maxKnownIndex: 1,
        hasActiveOverlay: false,
        hasActiveSessionGuard: false,
      })
    ).toEqual({ type: "revert-forward-to-current" });

    // Real entry exists ahead -> skip forward past stale overlay
    expect(
      decidePopStateAction({
        current,
        incoming: staleOverlayAtTip,
        maxKnownIndex: 2,
        hasActiveOverlay: false,
        hasActiveSessionGuard: false,
      })
    ).toEqual({ type: "skip-forward" });
  });

  it("applies real Back and Forward route transitions normally", () => {
    const current = createBodhiHistoryState(1, guidedRoute);
    const prev = createBodhiHistoryState(0, timerRoute);
    const next = createBodhiHistoryState(2, historyRoute);

    expect(
      decidePopStateAction({
        current,
        incoming: prev,
        maxKnownIndex: 2,
        hasActiveOverlay: false,
        hasActiveSessionGuard: false,
      })
    ).toEqual({ type: "apply-route" });

    expect(
      decidePopStateAction({
        current,
        incoming: next,
        maxKnownIndex: 2,
        hasActiveOverlay: false,
        hasActiveSessionGuard: false,
      })
    ).toEqual({ type: "apply-route" });
  });
});
