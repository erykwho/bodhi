import {
  type AppRoute,
  areAppRoutesEqual,
  canonicalizeAppRoute,
  parseAppRouteFromSearch,
} from "@bodhi/core/navigation";

export interface BodhiHistoryState {
  __bodhiNav: 1;
  index: number;
  route: AppRoute;
  overlay: string | null;
  dismissedOverlay?: boolean;
  sessionGuard?: boolean;
}

export function createBodhiHistoryState(
  index: number,
  route: AppRoute,
  options?: {
    overlay?: string | null;
    dismissedOverlay?: boolean;
    sessionGuard?: boolean;
  }
): BodhiHistoryState {
  return {
    __bodhiNav: 1,
    index,
    route: canonicalizeAppRoute(route),
    overlay: options?.overlay ?? null,
    ...(options?.dismissedOverlay ? { dismissedOverlay: true } : {}),
    ...(options?.sessionGuard ? { sessionGuard: true } : {}),
  };
}

export function isBodhiHistoryState(value: unknown): value is BodhiHistoryState {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Record<string, unknown>;
  return (
    candidate.__bodhiNav === 1 &&
    typeof candidate.index === "number" &&
    Number.isInteger(candidate.index) &&
    candidate.index >= 0 &&
    typeof candidate.route === "object" &&
    candidate.route !== null
  );
}

export function parseBodhiHistoryState(
  rawState: unknown,
  fallbackSearch: string,
  fallbackIndex: number
): BodhiHistoryState {
  if (isBodhiHistoryState(rawState)) {
    const rawOverlay =
      typeof rawState.overlay === "string" && rawState.overlay.trim().length > 0
        ? rawState.overlay
        : null;
    return createBodhiHistoryState(rawState.index, rawState.route, {
      overlay: rawOverlay,
      dismissedOverlay: Boolean(rawState.dismissedOverlay),
      sessionGuard: Boolean(rawState.sessionGuard),
    });
  }

  return createBodhiHistoryState(
    fallbackIndex,
    parseAppRouteFromSearch(fallbackSearch)
  );
}

export type PopStateDecision =
  | { type: "run-session-guard" }
  | { type: "close-overlay" }
  | { type: "step-back-again" }
  | { type: "skip-forward" }
  | { type: "revert-forward-to-current" }
  | { type: "apply-route" };

export interface PopStateDecisionInput {
  current: BodhiHistoryState;
  incoming: BodhiHistoryState;
  maxKnownIndex: number;
  hasActiveOverlay: boolean;
  hasActiveSessionGuard: boolean;
}

/**
 * Pure state-machine resolver for `popstate` transitions across real routes,
 * transient bottom-sheet overlays, and active-session back guards.
 */
export function decidePopStateAction(
  input: PopStateDecisionInput
): PopStateDecision {
  const {
    current,
    incoming,
    maxKnownIndex,
    hasActiveOverlay,
    hasActiveSessionGuard,
  } = input;

  const isBack = incoming.index < current.index;
  const isForward = incoming.index > current.index;

  // 1. Protect active practice sessions on Back navigation
  if (isBack && hasActiveSessionGuard) {
    return { type: "run-session-guard" };
  }

  // 2. Close an open bottom sheet / overlay cleanly on Back navigation
  if (
    isBack &&
    hasActiveOverlay &&
    current.overlay !== null &&
    incoming.overlay === null &&
    areAppRoutesEqual(current.route, incoming.route)
  ) {
    return { type: "close-overlay" };
  }

  // 3. Glide seamlessly past collapsed dismissed-overlay / session-guard slots on Back
  if (
    isBack &&
    current.dismissedOverlay &&
    areAppRoutesEqual(current.route, incoming.route) &&
    incoming.index > 0
  ) {
    return { type: "step-back-again" };
  }

  // 4. Never reopen closed bottom sheets or stale session guards on Forward
  const isTransientIncoming =
    incoming.overlay !== null ||
    Boolean(incoming.sessionGuard) ||
    Boolean(incoming.dismissedOverlay);

  if (isForward && isTransientIncoming) {
    if (incoming.index < maxKnownIndex) {
      return { type: "skip-forward" };
    }
    return { type: "revert-forward-to-current" };
  }

  // 5. Standard Back/Forward route transition
  return { type: "apply-route" };
}
