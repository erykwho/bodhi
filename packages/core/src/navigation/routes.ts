export type AppTab = "timer" | "guided" | "history";

export const APP_TABS: readonly AppTab[] = [
  "timer",
  "guided",
  "history",
] as const;

export type TimerSubMode = "timed" | "open" | "breathe";
export type BreathingSubMode = "rhythmic" | "retention";
export type GuidedSubMode = "tracks" | "playlists";

export interface AppRoute {
  tab: AppTab;
  timerMode: TimerSubMode;
  breathingMode: BreathingSubMode;
  guidedView: GuidedSubMode;
  playlistId: string | null;
  trackId: string | null;
}

export const DEFAULT_APP_ROUTE: AppRoute = {
  tab: "timer",
  timerMode: "timed",
  breathingMode: "rhythmic",
  guidedView: "tracks",
  playlistId: null,
  trackId: null,
};

function sanitizeOptionalId(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isAppTab(value: unknown): value is AppTab {
  return value === "timer" || value === "guided" || value === "history";
}

function isTimerSubMode(value: unknown): value is TimerSubMode {
  return value === "timed" || value === "open" || value === "breathe";
}

function isBreathingSubMode(value: unknown): value is BreathingSubMode {
  return value === "rhythmic" || value === "retention";
}

function isGuidedSubMode(value: unknown): value is GuidedSubMode {
  return value === "tracks" || value === "playlists";
}

/**
 * Normalizes any partial navigation state into a canonical AppRoute so
 * irrelevant cross-tab fields never produce duplicate URLs or history entries.
 */
export function canonicalizeAppRoute(input: Partial<AppRoute>): AppRoute {
  const tab: AppTab = isAppTab(input.tab) ? input.tab : "timer";

  if (tab === "timer") {
    const timerMode: TimerSubMode = isTimerSubMode(input.timerMode)
      ? input.timerMode
      : "timed";
    const breathingMode: BreathingSubMode =
      timerMode === "breathe" && isBreathingSubMode(input.breathingMode)
        ? input.breathingMode
        : "rhythmic";
    return {
      tab: "timer",
      timerMode,
      breathingMode,
      guidedView: "tracks",
      playlistId: null,
      trackId: null,
    };
  }

  if (tab === "guided") {
    const playlistId = sanitizeOptionalId(input.playlistId);
    const trackId = sanitizeOptionalId(input.trackId);
    const guidedView: GuidedSubMode = playlistId
      ? "playlists"
      : isGuidedSubMode(input.guidedView)
        ? input.guidedView
        : "tracks";
    return {
      tab: "guided",
      timerMode: "timed",
      breathingMode: "rhythmic",
      guidedView,
      playlistId,
      trackId,
    };
  }

  return {
    tab: "history",
    timerMode: "timed",
    breathingMode: "rhythmic",
    guidedView: "tracks",
    playlistId: null,
    trackId: null,
  };
}

export function areAppRoutesEqual(a: AppRoute, b: AppRoute): boolean {
  return (
    a.tab === b.tab &&
    a.timerMode === b.timerMode &&
    a.breathingMode === b.breathingMode &&
    a.guidedView === b.guidedView &&
    a.playlistId === b.playlistId &&
    a.trackId === b.trackId
  );
}

export interface ParsedSearchRoute {
  route: AppRoute;
  /** True when the query string explicitly chose a tab or timer sub-mode. */
  hasExplicitNavigationParams: boolean;
}

/**
 * Parses URL search parameters (e.g. `"?tab=guided&view=playlists&playlist=abc"`)
 * into a canonical AppRoute. Unknown or invalid values degrade safely to defaults.
 */
export function parseAppRouteFromSearchDetailed(
  search: string
): ParsedSearchRoute {
  const raw = search.startsWith("?") ? search.slice(1) : search;
  const params = new URLSearchParams(raw);

  const rawTab = params.get("tab");
  const rawMode = params.get("mode");
  const rawBreath = params.get("breath");
  const rawView = params.get("view");
  const rawPlaylist = params.get("playlist");
  const rawTrack = params.get("track");

  const hasExplicitNavigationParams =
    isAppTab(rawTab) ||
    isTimerSubMode(rawMode) ||
    isBreathingSubMode(rawBreath) ||
    isGuidedSubMode(rawView) ||
    Boolean(sanitizeOptionalId(rawPlaylist)) ||
    Boolean(sanitizeOptionalId(rawTrack));

  let tab: AppTab = "timer";
  if (isAppTab(rawTab)) {
    tab = rawTab;
  } else if (
    isGuidedSubMode(rawView) ||
    sanitizeOptionalId(rawPlaylist) ||
    sanitizeOptionalId(rawTrack)
  ) {
    tab = "guided";
  }

  const timerMode: TimerSubMode = isTimerSubMode(rawMode)
    ? rawMode
    : isBreathingSubMode(rawBreath)
      ? "breathe"
      : "timed";

  const breathingMode: BreathingSubMode = isBreathingSubMode(rawBreath)
    ? rawBreath
    : "rhythmic";

  const guidedView: GuidedSubMode = isGuidedSubMode(rawView)
    ? rawView
    : "tracks";

  return {
    route: canonicalizeAppRoute({
      tab,
      timerMode,
      breathingMode,
      guidedView,
      playlistId: rawPlaylist,
      trackId: rawTrack,
    }),
    hasExplicitNavigationParams,
  };
}

export function parseAppRouteFromSearch(search: string): AppRoute {
  return parseAppRouteFromSearchDetailed(search).route;
}

/**
 * Serializes a canonical AppRoute to a compact query string (empty string for
 * default Timer so the home URL remains cleanly `/`).
 */
export function serializeAppRouteToSearch(route: AppRoute): string {
  const canonical = canonicalizeAppRoute(route);
  const params = new URLSearchParams();

  if (canonical.tab === "timer") {
    if (canonical.timerMode === "open") {
      params.set("mode", "open");
    } else if (canonical.timerMode === "breathe") {
      params.set("mode", "breathe");
      if (canonical.breathingMode === "retention") {
        params.set("breath", "retention");
      }
    }
  } else if (canonical.tab === "guided") {
    params.set("tab", "guided");
    if (canonical.guidedView === "playlists") {
      params.set("view", "playlists");
    }
    if (canonical.playlistId) {
      params.set("playlist", canonical.playlistId);
    }
    if (canonical.trackId) {
      params.set("track", canonical.trackId);
    }
  } else if (canonical.tab === "history") {
    params.set("tab", "history");
  }

  const encoded = params.toString();
  return encoded ? `?${encoded}` : "";
}

export function buildAppRouteUrl(route: AppRoute, pathname = "/"): string {
  const normalizedPath = pathname.startsWith("/") ? pathname : `/${pathname}`;
  return `${normalizedPath}${serializeAppRouteToSearch(route)}`;
}

/**
 * Returns the adjacent top-level tab when swiping left (`next`) or right (`prev`).
 */
export function getAdjacentAppTab(
  current: AppTab,
  direction: "prev" | "next"
): AppTab | null {
  const index = APP_TABS.indexOf(current);
  if (index === -1) return null;
  const targetIndex = direction === "next" ? index + 1 : index - 1;
  return APP_TABS[targetIndex] ?? null;
}

/**
 * Resolves the logical parent route for in-app back actions (especially when
 * a user deep-links directly into a drill-down route with no prior history).
 */
export function getParentAppRoute(route: AppRoute): AppRoute | null {
  const canonical = canonicalizeAppRoute(route);

  if (canonical.tab === "guided") {
    if (canonical.trackId) {
      return canonicalizeAppRoute({
        tab: "guided",
        guidedView: canonical.guidedView,
        playlistId: canonical.playlistId,
        trackId: null,
      });
    }
    if (canonical.playlistId) {
      return canonicalizeAppRoute({
        tab: "guided",
        guidedView: "playlists",
        playlistId: null,
        trackId: null,
      });
    }
    if (canonical.guidedView === "playlists") {
      return canonicalizeAppRoute({
        tab: "guided",
        guidedView: "tracks",
        playlistId: null,
        trackId: null,
      });
    }
    return null;
  }

  if (canonical.tab === "timer") {
    if (canonical.timerMode === "breathe" && canonical.breathingMode === "retention") {
      return canonicalizeAppRoute({
        tab: "timer",
        timerMode: "breathe",
        breathingMode: "rhythmic",
      });
    }
    if (canonical.timerMode !== "timed") {
      return DEFAULT_APP_ROUTE;
    }
  }

  return null;
}
