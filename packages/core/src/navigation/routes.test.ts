import { describe, expect, it } from "vitest";
import {
  DEFAULT_APP_ROUTE,
  areAppRoutesEqual,
  buildAppRouteUrl,
  canonicalizeAppRoute,
  getAdjacentAppTab,
  getParentAppRoute,
  parseAppRouteFromSearch,
  parseAppRouteFromSearchDetailed,
  serializeAppRouteToSearch,
} from "./routes";

describe("@bodhi/core/navigation/routes", () => {
  it("serializes default timer route to clean root '/'", () => {
    expect(serializeAppRouteToSearch(DEFAULT_APP_ROUTE)).toBe("");
    expect(buildAppRouteUrl(DEFAULT_APP_ROUTE)).toBe("/");
  });

  it("canonicalizes and strips irrelevant cross-tab fields", () => {
    expect(
      canonicalizeAppRoute({
        tab: "history",
        timerMode: "breathe",
        breathingMode: "retention",
        guidedView: "playlists",
        playlistId: "pl-1",
        trackId: "tr-1",
      })
    ).toEqual({
      tab: "history",
      timerMode: "timed",
      breathingMode: "rhythmic",
      guidedView: "tracks",
      playlistId: null,
      trackId: null,
    });

    expect(
      canonicalizeAppRoute({
        tab: "timer",
        timerMode: "open",
        breathingMode: "retention",
      })
    ).toEqual({
      tab: "timer",
      timerMode: "open",
      breathingMode: "rhythmic",
      guidedView: "tracks",
      playlistId: null,
      trackId: null,
    });

    // Playlist ID forces guidedView to "playlists"
    expect(
      canonicalizeAppRoute({
        tab: "guided",
        guidedView: "tracks",
        playlistId: "  pl-42  ",
        trackId: " tr-7 ",
      })
    ).toEqual({
      tab: "guided",
      timerMode: "timed",
      breathingMode: "rhythmic",
      guidedView: "playlists",
      playlistId: "pl-42",
      trackId: "tr-7",
    });
  });

  it("round-trips every route shape cleanly through URL search strings", () => {
    const cases = [
      { route: DEFAULT_APP_ROUTE, expected: "" },
      {
        route: canonicalizeAppRoute({ tab: "timer", timerMode: "open" }),
        expected: "?mode=open",
      },
      {
        route: canonicalizeAppRoute({
          tab: "timer",
          timerMode: "breathe",
          breathingMode: "rhythmic",
        }),
        expected: "?mode=breathe",
      },
      {
        route: canonicalizeAppRoute({
          tab: "timer",
          timerMode: "breathe",
          breathingMode: "retention",
        }),
        expected: "?mode=breathe&breath=retention",
      },
      {
        route: canonicalizeAppRoute({ tab: "guided", guidedView: "tracks" }),
        expected: "?tab=guided",
      },
      {
        route: canonicalizeAppRoute({
          tab: "guided",
          guidedView: "tracks",
          trackId: "trk-1",
        }),
        expected: "?tab=guided&track=trk-1",
      },
      {
        route: canonicalizeAppRoute({ tab: "guided", guidedView: "playlists" }),
        expected: "?tab=guided&view=playlists",
      },
      {
        route: canonicalizeAppRoute({
          tab: "guided",
          guidedView: "playlists",
          playlistId: "pl-1",
        }),
        expected: "?tab=guided&view=playlists&playlist=pl-1",
      },
      {
        route: canonicalizeAppRoute({
          tab: "guided",
          guidedView: "playlists",
          playlistId: "pl-1",
          trackId: "trk-2",
        }),
        expected: "?tab=guided&view=playlists&playlist=pl-1&track=trk-2",
      },
      {
        route: canonicalizeAppRoute({ tab: "history" }),
        expected: "?tab=history",
      },
    ];

    for (const item of cases) {
      const search = serializeAppRouteToSearch(item.route);
      expect(search).toBe(item.expected);
      expect(areAppRoutesEqual(parseAppRouteFromSearch(search), item.route)).toBe(
        true
      );
    }
  });

  it("handles unknown or malformed search params safely without throwing", () => {
    const parsed = parseAppRouteFromSearchDetailed(
      "?error=AccessDenied&tab=unknown&mode=nope&playlist=   "
    );
    expect(parsed.route).toEqual(DEFAULT_APP_ROUTE);
    expect(parsed.hasExplicitNavigationParams).toBe(false);

    // Implicit guided tab when playlist or track is present
    const implicitPlaylist = parseAppRouteFromSearchDetailed("?playlist=pl-9");
    expect(implicitPlaylist.hasExplicitNavigationParams).toBe(true);
    expect(implicitPlaylist.route).toEqual(
      canonicalizeAppRoute({
        tab: "guided",
        guidedView: "playlists",
        playlistId: "pl-9",
      })
    );

    // Implicit breathe mode when breath=retention is present
    const implicitRetention = parseAppRouteFromSearchDetailed("?breath=retention");
    expect(implicitRetention.hasExplicitNavigationParams).toBe(true);
    expect(implicitRetention.route).toEqual(
      canonicalizeAppRoute({
        tab: "timer",
        timerMode: "breathe",
        breathingMode: "retention",
      })
    );
  });

  it("computes adjacent tabs accurately across timer <-> guided <-> history", () => {
    expect(getAdjacentAppTab("timer", "prev")).toBeNull();
    expect(getAdjacentAppTab("timer", "next")).toBe("guided");
    expect(getAdjacentAppTab("guided", "prev")).toBe("timer");
    expect(getAdjacentAppTab("guided", "next")).toBe("history");
    expect(getAdjacentAppTab("history", "prev")).toBe("guided");
    expect(getAdjacentAppTab("history", "next")).toBeNull();
  });

  it("resolves parent routes for drill-down fallbacks", () => {
    expect(
      getParentAppRoute(
        canonicalizeAppRoute({
          tab: "guided",
          playlistId: "pl-1",
          trackId: "tr-1",
        })
      )
    ).toEqual(
      canonicalizeAppRoute({
        tab: "guided",
        guidedView: "playlists",
        playlistId: "pl-1",
      })
    );

    expect(
      getParentAppRoute(
        canonicalizeAppRoute({
          tab: "guided",
          guidedView: "playlists",
          playlistId: "pl-1",
        })
      )
    ).toEqual(
      canonicalizeAppRoute({
        tab: "guided",
        guidedView: "playlists",
      })
    );

    expect(
      getParentAppRoute(
        canonicalizeAppRoute({
          tab: "timer",
          timerMode: "breathe",
          breathingMode: "retention",
        })
      )
    ).toEqual(
      canonicalizeAppRoute({
        tab: "timer",
        timerMode: "breathe",
        breathingMode: "rhythmic",
      })
    );

    expect(getParentAppRoute(DEFAULT_APP_ROUTE)).toBeNull();
  });
});
