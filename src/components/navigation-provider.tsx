"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  DEFAULT_APP_ROUTE,
  type AppRoute,
  areAppRoutesEqual,
  buildAppRouteUrl,
  canonicalizeAppRoute,
  getParentAppRoute,
  parseAppRouteFromSearchDetailed,
} from "@bodhi/core/navigation";
import {
  type BodhiHistoryState,
  createBodhiHistoryState,
  decidePopStateAction,
  isBodhiHistoryState,
  parseBodhiHistoryState,
} from "@/lib/navigation/browser-history";
import { getTimerPreferencesSnapshot } from "@/lib/timer/preferences";

export type NavigationTransition =
  | "none"
  | "slide-from-left"
  | "slide-from-right";

export type SessionBackGuardResult = "intercepted" | "allow";

interface RegisteredOverlay {
  id: string;
  onClose: () => void;
}

interface RegisteredSessionGuard {
  id: number;
  needsSentinel: boolean;
  onBack: () => SessionBackGuardResult;
}

interface NavigateOptions {
  replace?: boolean;
  transition?: NavigationTransition;
}

export interface NavigationStateContextValue {
  route: AppRoute;
  canGoBackInApp: boolean;
  hasOpenOverlay: boolean;
  transition: NavigationTransition;
  transitionNonce: number;
}

export interface NavigationActionsContextValue {
  navigate: (nextRoute: AppRoute, options?: NavigateOptions) => void;
  goBack: (
    fallbackRoute?: AppRoute | null,
    options?: { transition?: NavigationTransition }
  ) => void;
  pushOverlay: (id: string, onClose: () => void) => void;
  dismissOverlay: (id: string) => void;
  registerSessionGuard: (
    needsSentinel: boolean,
    onBack: () => SessionBackGuardResult
  ) => () => void;
}

export type NavigationContextValue = NavigationStateContextValue &
  NavigationActionsContextValue;

function writeBrowserHistory(
  method: "pushState" | "replaceState",
  state: BodhiHistoryState,
  url: string
): void {
  if (typeof window === "undefined") return;
  try {
    // Pass a fresh clone without Next.js __NA/_N flags so Next.js 16's patched
    // history wrapper copies __NA + __PRIVATE_NEXTJS_INTERNALS_TREE cleanly
    // without mutating our in-memory BodhiHistoryState ref.
    window.history[method]({ ...state }, "", url);
  } catch {
    // Ignore History API errors in restricted webviews
  }
}

const NavigationStateContext =
  createContext<NavigationStateContextValue | null>(null);
const NavigationActionsContext =
  createContext<NavigationActionsContextValue | null>(null);

interface NavigationProviderProps {
  initialRoute?: AppRoute;
  children: ReactNode;
}

export function NavigationProvider({
  initialRoute = DEFAULT_APP_ROUTE,
  children,
}: NavigationProviderProps) {
  const canonicalInitial = useMemo(
    () => canonicalizeAppRoute(initialRoute),
    [initialRoute]
  );

  const [route, setRoute] = useState<AppRoute>(canonicalInitial);
  const [canGoBackInApp, setCanGoBackInApp] = useState<boolean>(false);
  const [hasOpenOverlay, setHasOpenOverlay] = useState<boolean>(false);
  const [transitionState, setTransitionState] = useState<{
    transition: NavigationTransition;
    nonce: number;
  }>({ transition: "none", nonce: 0 });

  const currentStateRef = useRef<BodhiHistoryState>(
    createBodhiHistoryState(0, canonicalInitial)
  );
  const maxKnownIndexRef = useRef<number>(0);
  const activeOverlayRef = useRef<RegisteredOverlay | null>(null);
  const activeSessionGuardRef = useRef<RegisteredSessionGuard | null>(null);
  const guardIdCounterRef = useRef<number>(0);
  const bypassSessionGuardOnceRef = useRef<boolean>(false);
  const pendingTransitionRef = useRef<NavigationTransition>("none");

  const applyTransition = useCallback((transition: NavigationTransition) => {
    setTransitionState((prev) => ({
      transition,
      nonce: transition === "none" ? prev.nonce : prev.nonce + 1,
    }));
  }, []);

  const syncCanGoBack = useCallback((index: number) => {
    setCanGoBackInApp(index > 0);
  }, []);

  // Hydrate browser history state on client mount (supports offline cached shell & reload)
  useEffect(() => {
    if (typeof window === "undefined") return;

    const rawState = window.history.state;
    const { route: parsedFromUrl, hasExplicitNavigationParams } =
      parseAppRouteFromSearchDetailed(window.location.search);

    let hydratedState: BodhiHistoryState;
    if (isBodhiHistoryState(rawState)) {
      const parsedExisting = parseBodhiHistoryState(
        rawState,
        window.location.search,
        rawState.index
      );
      // Never restore stale overlays or session guards across full page reloads
      hydratedState = createBodhiHistoryState(
        parsedExisting.index,
        parsedFromUrl
      );
    } else {
      let resolvedInitial = parsedFromUrl;
      if (
        !hasExplicitNavigationParams &&
        resolvedInitial.tab === "timer" &&
        getTimerPreferencesSnapshot().openEnded
      ) {
        resolvedInitial = canonicalizeAppRoute({
          tab: "timer",
          timerMode: "open",
        });
      }
      hydratedState = createBodhiHistoryState(0, resolvedInitial);
    }

    currentStateRef.current = hydratedState;
    maxKnownIndexRef.current = Math.max(
      maxKnownIndexRef.current,
      hydratedState.index
    );

    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;

      // Run after Next.js AppRouter's parent useEffect has patched history.replaceState
      // so __NA and __PRIVATE_NEXTJS_INTERNALS_TREE are preserved on entry 0 (preventing MPA reload on Back).
      const currentUrl = new URL(window.location.href);
      const hasErrorParam = currentUrl.searchParams.has("error");
      const targetUrl = hasErrorParam
        ? `${currentUrl.pathname}${currentUrl.search}`
        : buildAppRouteUrl(hydratedState.route, currentUrl.pathname);

      writeBrowserHistory("replaceState", hydratedState, targetUrl);

      syncCanGoBack(hydratedState.index);
      setRoute((prev) =>
        areAppRoutesEqual(prev, hydratedState.route)
          ? prev
          : hydratedState.route
      );
    });

    return () => {
      cancelled = true;
    };
  }, [syncCanGoBack]);

  const navigate = useCallback(
    (nextRouteInput: AppRoute, options?: NavigateOptions) => {
      const nextRoute = canonicalizeAppRoute(nextRouteInput);
      const current = currentStateRef.current;

      // Close any active overlay before changing routes
      if (activeOverlayRef.current) {
        activeOverlayRef.current = null;
        setHasOpenOverlay(false);
      }

      const transition = options?.transition ?? "none";

      if (
        areAppRoutesEqual(current.route, nextRoute) &&
        current.overlay === null &&
        !current.sessionGuard
      ) {
        // Still clean up a dismissedOverlay flag if present on same route
        if (current.dismissedOverlay) {
          const cleaned = createBodhiHistoryState(current.index, nextRoute);
          currentStateRef.current = cleaned;
          writeBrowserHistory(
            "replaceState",
            cleaned,
            buildAppRouteUrl(nextRoute)
          );
        }
        return;
      }

      const reuseSlot =
        Boolean(options?.replace) ||
        Boolean(current.dismissedOverlay) ||
        current.overlay !== null ||
        Boolean(current.sessionGuard);

      const targetIndex = reuseSlot ? current.index : current.index + 1;
      const nextState = createBodhiHistoryState(targetIndex, nextRoute);

      currentStateRef.current = nextState;
      if (reuseSlot) {
        maxKnownIndexRef.current = Math.max(
          maxKnownIndexRef.current,
          targetIndex
        );
      } else {
        // Pushing a new entry truncates any previous forward stack
        maxKnownIndexRef.current = targetIndex;
      }

      writeBrowserHistory(
        reuseSlot ? "replaceState" : "pushState",
        nextState,
        buildAppRouteUrl(nextRoute)
      );

      syncCanGoBack(targetIndex);
      applyTransition(transition);
      setRoute(nextRoute);
    },
    [applyTransition, syncCanGoBack]
  );

  const goBack = useCallback(
    (
      fallbackRoute?: AppRoute | null,
      options?: { transition?: NavigationTransition }
    ) => {
      const current = currentStateRef.current;
      const transition = options?.transition ?? "none";

      if (typeof window !== "undefined" && current.index > 0) {
        bypassSessionGuardOnceRef.current = true;
        pendingTransitionRef.current = transition;
        window.history.back();
        return;
      }

      const target =
        fallbackRoute ?? getParentAppRoute(current.route) ?? DEFAULT_APP_ROUTE;
      navigate(target, { replace: true, transition });
    },
    [navigate]
  );

  const pushOverlay = useCallback(
    (id: string, onClose: () => void) => {
      activeOverlayRef.current = { id, onClose };
      setHasOpenOverlay(true);

      if (typeof window === "undefined") return;

      const current = currentStateRef.current;
      if (current.overlay === id) return;

      const reuseSlot =
        Boolean(current.dismissedOverlay) || current.overlay !== null;
      const targetIndex = reuseSlot ? current.index : current.index + 1;
      const nextState = createBodhiHistoryState(targetIndex, current.route, {
        overlay: id,
      });

      currentStateRef.current = nextState;
      maxKnownIndexRef.current = reuseSlot
        ? Math.max(maxKnownIndexRef.current, targetIndex)
        : targetIndex;
      syncCanGoBack(targetIndex);

      writeBrowserHistory(
        reuseSlot ? "replaceState" : "pushState",
        nextState,
        buildAppRouteUrl(current.route)
      );
    },
    [syncCanGoBack]
  );

  const dismissOverlay = useCallback((id: string) => {
    if (activeOverlayRef.current?.id === id) {
      activeOverlayRef.current = null;
      setHasOpenOverlay(false);
    }

    if (typeof window === "undefined") return;

    const current = currentStateRef.current;
    if (current.overlay !== id) return;

    // Synchronously collapse the overlay entry to avoid async history.back() races
    const collapsed = createBodhiHistoryState(current.index, current.route, {
      dismissedOverlay: true,
    });
    currentStateRef.current = collapsed;

    writeBrowserHistory(
      "replaceState",
      collapsed,
      buildAppRouteUrl(current.route)
    );
  }, []);

  const registerSessionGuard = useCallback(
    (needsSentinel: boolean, onBack: () => SessionBackGuardResult) => {
      const id = ++guardIdCounterRef.current;
      activeSessionGuardRef.current = { id, needsSentinel, onBack };

      let pushedSentinel = false;
      if (typeof window !== "undefined") {
        const current = currentStateRef.current;
        const shouldPushSentinel = needsSentinel || current.index === 0;
        if (shouldPushSentinel && !current.sessionGuard) {
          const reuseSlot =
            Boolean(current.dismissedOverlay) || current.overlay !== null;
          const targetIndex = reuseSlot ? current.index : current.index + 1;
          const guardState = createBodhiHistoryState(
            targetIndex,
            current.route,
            { sessionGuard: true }
          );
          currentStateRef.current = guardState;
          maxKnownIndexRef.current = reuseSlot
            ? Math.max(maxKnownIndexRef.current, targetIndex)
            : targetIndex;
          syncCanGoBack(targetIndex);
          pushedSentinel = true;

          writeBrowserHistory(
            reuseSlot ? "replaceState" : "pushState",
            guardState,
            buildAppRouteUrl(current.route)
          );
        }
      }

      return () => {
        if (activeSessionGuardRef.current?.id === id) {
          activeSessionGuardRef.current = null;
        }

        if (pushedSentinel && typeof window !== "undefined") {
          const current = currentStateRef.current;
          if (current.sessionGuard) {
            const collapsed = createBodhiHistoryState(
              current.index,
              current.route,
              { dismissedOverlay: true }
            );
            currentStateRef.current = collapsed;
            writeBrowserHistory(
              "replaceState",
              collapsed,
              buildAppRouteUrl(current.route)
            );
          }
        }
      };
    },
    [syncCanGoBack]
  );

  // Listen to browser Back / Forward (including iOS Safari & Android edge-swipes)
  useEffect(() => {
    if (typeof window === "undefined") return;

    const handlePopState = (event: PopStateEvent) => {
      const current = currentStateRef.current;
      const incoming = parseBodhiHistoryState(
        event.state,
        window.location.search,
        Math.max(0, current.index - 1)
      );

      maxKnownIndexRef.current = Math.max(
        maxKnownIndexRef.current,
        incoming.index
      );

      const bypassGuard = bypassSessionGuardOnceRef.current;
      bypassSessionGuardOnceRef.current = false;

      const queuedTransition = pendingTransitionRef.current;
      pendingTransitionRef.current = "none";

      const decision = decidePopStateAction({
        current,
        incoming,
        maxKnownIndex: maxKnownIndexRef.current,
        hasActiveOverlay: activeOverlayRef.current !== null,
        hasActiveSessionGuard:
          !bypassGuard && activeSessionGuardRef.current !== null,
      });

      if (decision.type === "run-session-guard") {
        const guard = activeSessionGuardRef.current;
        if (guard) {
          const result = guard.onBack();
          if (result === "intercepted") {
            // Restore the guarded history entry so the active session stays protected
            writeBrowserHistory(
              "pushState",
              current,
              buildAppRouteUrl(current.route)
            );
            return;
          }
        }
        // Session guard allowed exit: accept incoming route/state
        currentStateRef.current = incoming;
        syncCanGoBack(incoming.index);
        applyTransition(queuedTransition);
        setRoute((prev) =>
          areAppRoutesEqual(prev, incoming.route) ? prev : incoming.route
        );
        return;
      }

      if (decision.type === "close-overlay") {
        currentStateRef.current = incoming;
        syncCanGoBack(incoming.index);
        const overlay = activeOverlayRef.current;
        activeOverlayRef.current = null;
        setHasOpenOverlay(false);
        overlay?.onClose();
        return;
      }

      if (decision.type === "step-back-again") {
        currentStateRef.current = incoming;
        syncCanGoBack(incoming.index);
        pendingTransitionRef.current = queuedTransition;
        window.history.back();
        return;
      }

      if (decision.type === "skip-forward") {
        currentStateRef.current = incoming;
        syncCanGoBack(incoming.index);
        window.history.forward();
        return;
      }

      if (decision.type === "revert-forward-to-current") {
        currentStateRef.current = incoming;
        syncCanGoBack(incoming.index);
        window.history.back();
        return;
      }

      // Standard route change: close any leftover local overlay cleanly
      if (activeOverlayRef.current) {
        const overlay = activeOverlayRef.current;
        activeOverlayRef.current = null;
        setHasOpenOverlay(false);
        overlay.onClose();
      }

      currentStateRef.current = incoming;
      syncCanGoBack(incoming.index);
      applyTransition(queuedTransition);
      setRoute((prev) =>
        areAppRoutesEqual(prev, incoming.route) ? prev : incoming.route
      );
    };

    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, [applyTransition, syncCanGoBack]);

  const stateValue = useMemo<NavigationStateContextValue>(
    () => ({
      route,
      canGoBackInApp,
      hasOpenOverlay,
      transition: transitionState.transition,
      transitionNonce: transitionState.nonce,
    }),
    [
      canGoBackInApp,
      hasOpenOverlay,
      route,
      transitionState.nonce,
      transitionState.transition,
    ]
  );

  const actionsValue = useMemo<NavigationActionsContextValue>(
    () => ({
      navigate,
      goBack,
      pushOverlay,
      dismissOverlay,
      registerSessionGuard,
    }),
    [dismissOverlay, goBack, navigate, pushOverlay, registerSessionGuard]
  );

  return (
    <NavigationActionsContext.Provider value={actionsValue}>
      <NavigationStateContext.Provider value={stateValue}>
        {children}
      </NavigationStateContext.Provider>
    </NavigationActionsContext.Provider>
  );
}

export function useNavigationActions(): NavigationActionsContextValue {
  const actions = useContext(NavigationActionsContext);
  if (!actions) {
    throw new Error(
      "useNavigationActions must be used within NavigationProvider"
    );
  }
  return actions;
}

export function useAppNavigation(): NavigationContextValue {
  const state = useContext(NavigationStateContext);
  const actions = useContext(NavigationActionsContext);
  const combined = useMemo<NavigationContextValue | null>(
    () => (state && actions ? { ...state, ...actions } : null),
    [actions, state]
  );
  if (!combined) {
    throw new Error("useAppNavigation must be used within NavigationProvider");
  }
  return combined;
}

/**
 * Registers a transient modal/bottom-sheet overlay with browser Back navigation.
 * Pressing Back closes the overlay; pressing Forward never reopens closed overlays.
 */
export function useOverlayHistory(
  overlayId: string | null,
  onClose: () => void
): void {
  const actions = useContext(NavigationActionsContext);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!actions || !overlayId) return;
    actions.pushOverlay(overlayId, () => onCloseRef.current());
    return () => {
      actions.dismissOverlay(overlayId);
    };
  }, [actions, overlayId]);
}

/**
 * Registers an active practice session Back guard (Zen Dim wake -> EarlyFinishCard -> allow).
 */
export function useSessionBackGuard(
  active: boolean,
  needsSentinel: boolean,
  onBack: () => SessionBackGuardResult
): void {
  const actions = useContext(NavigationActionsContext);
  const onBackRef = useRef(onBack);

  useEffect(() => {
    onBackRef.current = onBack;
  }, [onBack]);

  useEffect(() => {
    if (!actions || !active) return;
    return actions.registerSessionGuard(needsSentinel, () =>
      onBackRef.current()
    );
  }, [actions, active, needsSentinel]);
}
