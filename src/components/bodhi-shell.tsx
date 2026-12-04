"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  ChevronDown,
  Headphones,
  HelpCircle,
  Loader2,
  LogIn,
  LogOut,
  Moon,
  RefreshCw,
  Shield,
  Sun,
  Timer,
  Trash2,
  WifiOff,
  X,
} from "lucide-react";
import {
  DEFAULT_APP_ROUTE,
  type AppRoute,
  type AppTab,
  canonicalizeAppRoute,
  getAdjacentAppTab,
  getParentAppRoute,
} from "@bodhi/core/navigation";
import { signInWithGoogle, signOutUser } from "@/app/actions";
import { BodhiLogo } from "@/components/bodhi-logo";
import { GuidedTracks } from "@/components/guided-tracks";
import { useI18n } from "@/components/i18n-provider";
import { LanguageSwitcher } from "@/components/language-switcher";
import { MeditationHistory } from "@/components/meditation-history";
import { MeditationTimer } from "@/components/meditation-timer";
import {
  NavigationProvider,
  useAppNavigation,
} from "@/components/navigation-provider";
import { PullToRefresh } from "@/components/pull-to-refresh";
import { SwipeNavigator } from "@/components/swipe-navigator";
import { useTheme } from "@/components/theme-provider";
import type { SessionUserSummary } from "@/lib/auth";
import { saveMeditationSession } from "@/lib/history/client";
import type { MeditationSessionItem } from "@/lib/history/types";
import {
  cacheGuidedSnapshot,
  getOfflineGuidedSnapshot,
  OFFLINE_GUIDED_AUDIO_CACHE_NAME,
  OFFLINE_GUIDED_STORAGE_KEY,
} from "@/lib/offline/audio-cache";
import {
  drainPendingSessionQueue,
  HISTORY_CACHE_KEY_PREFIX,
  isPendingSessionId,
  mergeSessionsWithPending,
  PENDING_STORAGE_KEY_PREFIX,
  readCachedHistory,
  readPendingSessions,
  removePendingSession,
  writeCachedHistory,
} from "@/lib/offline/queue";
import { useOnlineStatus } from "@/lib/offline/use-network-status";
import { getTimerPreferencesSnapshot } from "@/lib/timer/preferences";
import {
  LOCAL_PRESETS_STORAGE_KEY,
  readLocalPresets,
  writeLocalPresets,
  type TimerPresetItem,
} from "@/lib/timer/presets";
import { GUIDED_AUTO_ADVANCE_STORAGE_KEY } from "@/lib/tracks/playlists";
import { sortTracksWithFavoritesFirst } from "@/lib/tracks/reorder";
import type { FavoriteTrackItem, TrackPlaylistItem } from "@/lib/tracks/types";

interface BodhiShellProps {
  user: SessionUserSummary | null;
  authConfigured: boolean;
  initialTracks: FavoriteTrackItem[];
  initialPlaylists?: TrackPlaylistItem[];
  initialSessions: MeditationSessionItem[];
  initialPresets?: TimerPresetItem[];
  initialDataLoaded?: {
    tracks: boolean;
    sessions: boolean;
  };
  authError?: string | null;
  initialRoute?: AppRoute;
}

export function BodhiShell({
  initialRoute = DEFAULT_APP_ROUTE,
  ...rest
}: BodhiShellProps) {
  return (
    <NavigationProvider initialRoute={initialRoute}>
      <BodhiShellContent {...rest} />
    </NavigationProvider>
  );
}

function BodhiShellContent({
  user,
  authConfigured,
  initialTracks,
  initialPlaylists = [],
  initialSessions,
  initialPresets = [],
  initialDataLoaded = { tracks: true, sessions: true },
  authError = null,
}: Omit<BodhiShellProps, "initialRoute">) {
  const { theme, toggleTheme } = useTheme();
  const { m } = useI18n();
  const isOnline = useOnlineStatus();
  const {
    route,
    hasOpenOverlay,
    transition,
    transitionNonce,
    navigate,
    goBack,
  } = useAppNavigation();

  const userId = user?.id ?? null;
  const isAuthenticated = Boolean(user);
  const mode = route.tab;
  const [isSessionActive, setIsSessionActive] = useState<boolean>(false);
  const [isReordering, setIsReordering] = useState<boolean>(false);
  const [isHorizontalSwiping, setIsHorizontalSwiping] =
    useState<boolean>(false);
  const [dismissedError, setDismissedError] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [hasLoadedTracksFromServer, setHasLoadedTracksFromServer] =
    useState<boolean>(initialDataLoaded.tracks);
  const [hasLoadedSessionsFromServer, setHasLoadedSessionsFromServer] =
    useState<boolean>(initialDataLoaded.sessions);
  const [tracks, setTracks] = useState<FavoriteTrackItem[]>(() =>
    sortTracksWithFavoritesFirst(initialTracks)
  );
  const [playlists, setPlaylists] =
    useState<TrackPlaylistItem[]>(initialPlaylists);
  const [presets, setPresets] = useState<TimerPresetItem[]>(initialPresets);
  const [sessions, setSessions] =
    useState<MeditationSessionItem[]>(initialSessions);
  const [accountMenuOpen, setAccountMenuOpen] = useState<boolean>(false);
  const [confirmDeleteAccount, setConfirmDeleteAccount] =
    useState<boolean>(false);
  const [deletingAccount, setDeletingAccount] = useState<boolean>(false);
  const [deleteAccountError, setDeleteAccountError] = useState<string | null>(
    null
  );

  const syncingRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(true);
  const activeUserIdRef = useRef<string | null>(userId);
  const isOnlineRef = useRef<boolean>(isOnline);
  const historyHydratedForUserRef = useRef<string | null>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const accountButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    activeUserIdRef.current = userId;
  }, [userId]);

  useEffect(() => {
    isOnlineRef.current = isOnline;
  }, [isOnline]);

  const closeAccountMenu = useCallback(() => {
    setAccountMenuOpen(false);
    setConfirmDeleteAccount(false);
    setDeleteAccountError(null);
  }, []);

  useEffect(() => {
    if (!accountMenuOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (deletingAccount) return;
      if (
        accountMenuRef.current &&
        !accountMenuRef.current.contains(event.target as Node)
      ) {
        closeAccountMenu();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !deletingAccount) {
        closeAccountMenu();
        accountButtonRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [accountMenuOpen, closeAccountMenu, deletingAccount]);

  const handleConfirmDeleteAccount = useCallback(async () => {
    if (!userId || deletingAccount) return;
    setDeletingAccount(true);
    setDeleteAccountError(null);

    let deleted = false;
    try {
      const res = await fetch("/api/account", { method: "DELETE" });
      if (!res.ok) {
        let message = m.account.deleteFailed;
        try {
          const data = (await res.json()) as { error?: unknown };
          if (typeof data.error === "string" && data.error.trim()) {
            message = data.error;
          }
        } catch {
          // Ignore non-JSON error bodies
        }
        setDeleteAccountError(message);
        setDeletingAccount(false);
        return;
      }
      deleted = true;
    } catch {
      setDeleteAccountError(m.account.deleteFailed);
      setDeletingAccount(false);
      return;
    }

    if (!deleted) return;

    try {
      window.localStorage.removeItem(`${HISTORY_CACHE_KEY_PREFIX}${userId}`);
      window.localStorage.removeItem(`${PENDING_STORAGE_KEY_PREFIX}${userId}`);
      window.localStorage.removeItem(OFFLINE_GUIDED_STORAGE_KEY);
      window.localStorage.removeItem(LOCAL_PRESETS_STORAGE_KEY);
      window.localStorage.removeItem(GUIDED_AUTO_ADVANCE_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }

    try {
      if ("caches" in window && typeof window.caches?.delete === "function") {
        await window.caches.delete(OFFLINE_GUIDED_AUDIO_CACHE_NAME);
      }
    } catch {
      // Ignore Cache Storage errors
    }

    await signOutUser();
  }, [deletingAccount, m.account.deleteFailed, userId]);

  const selectTab = useCallback(
    (nextTab: AppTab, swipeTransition?: "slide-from-left" | "slide-from-right") => {
      if (nextTab === "timer") {
        const openEnded = getTimerPreferencesSnapshot().openEnded;
        navigate(
          canonicalizeAppRoute({
            tab: "timer",
            timerMode: openEnded ? "open" : "timed",
          }),
          { transition: swipeTransition ?? "none" }
        );
        return;
      }
      navigate(canonicalizeAppRoute({ tab: nextTab }), {
        transition: swipeTransition ?? "none",
      });
    },
    [navigate]
  );

  // Clean ?error= query parameter after rendering any auth notice while preserving history state
  useEffect(() => {
    if (!authError) return;
    const url = new URL(window.location.href);
    if (url.searchParams.has("error")) {
      url.searchParams.delete("error");
      window.history.replaceState(
        window.history.state,
        "",
        `${url.pathname}${url.search}`
      );
    }
  }, [authError]);

  // Hydrate locally queued pending sessions & offline history cache for the signed-in user
  useEffect(() => {
    if (!userId) {
      historyHydratedForUserRef.current = null;
      return;
    }

    let cancelled = false;
    const pending = readPendingSessions(userId);
    const baseSessions =
      initialSessions.length > 0 ? initialSessions : readCachedHistory(userId);

    if (
      pending.length > 0 ||
      (initialSessions.length === 0 && baseSessions.length > 0)
    ) {
      queueMicrotask(() => {
        if (!cancelled) {
          historyHydratedForUserRef.current = userId;
          setSessions(mergeSessionsWithPending(baseSessions, pending));
        }
      });
    } else {
      historyHydratedForUserRef.current = userId;
    }

    return () => {
      cancelled = true;
    };
  }, [initialSessions, userId]);

  // Hydrate local presets once when signed out or when cloud presets are empty,
  // and mirror cloud presets locally without overwriting edits across tab switches.
  useEffect(() => {
    let cancelled = false;
    if (isAuthenticated && initialPresets.length > 0) {
      writeLocalPresets(initialPresets);
      return;
    }

    const local = readLocalPresets();
    if (local.length > 0 && initialPresets.length === 0) {
      queueMicrotask(() => {
        if (!cancelled) {
          setPresets(local);
        }
      });
    }

    return () => {
      cancelled = true;
    };
  }, [initialPresets, isAuthenticated]);

  // Hydrate cached tracks & playlists immediately when SSR deferred them (Timer landing),
  // so offline launches never show an empty library or overwrite localStorage.
  useEffect(() => {
    if (!isAuthenticated || hasLoadedTracksFromServer) return;
    const cached = getOfflineGuidedSnapshot();
    if (cached.tracks.length === 0 && cached.playlists.length === 0) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (cached.tracks.length > 0) {
        setTracks((prev) =>
          prev.length > 0 ? prev : sortTracksWithFavoritesFirst(cached.tracks)
        );
      }
      if (cached.playlists.length > 0) {
        setPlaylists((prev) => (prev.length > 0 ? prev : cached.playlists));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [hasLoadedTracksFromServer, isAuthenticated]);

  // Background fetch deferred server tracks/playlists/sessions when online (fast Timer SSR TTFB)
  useEffect(() => {
    if (
      !userId ||
      !isOnline ||
      (hasLoadedTracksFromServer && hasLoadedSessionsFromServer)
    ) {
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    const loadDeferred = async () => {
      try {
        if (!hasLoadedTracksFromServer) {
          const [tracksRes, playlistsRes] = await Promise.all([
            fetch("/api/tracks", { signal: controller.signal }),
            fetch("/api/playlists", { signal: controller.signal }),
          ]);
          if (cancelled) return;
          if (tracksRes.ok && playlistsRes.ok) {
            const [tracksJson, playlistsJson] = (await Promise.all([
              tracksRes.json(),
              playlistsRes.json(),
            ])) as [
              { tracks?: FavoriteTrackItem[] },
              { playlists?: TrackPlaylistItem[] },
            ];
            if (!cancelled) {
              setTracks(
                sortTracksWithFavoritesFirst(tracksJson.tracks ?? [])
              );
              setPlaylists(playlistsJson.playlists ?? []);
              setHasLoadedTracksFromServer(true);
            }
          }
        }

        if (!hasLoadedSessionsFromServer && !cancelled) {
          const sessionsRes = await fetch("/api/sessions", {
            signal: controller.signal,
          });
          if (cancelled) return;
          if (sessionsRes.ok) {
            const sessionsJson = (await sessionsRes.json()) as {
              sessions?: MeditationSessionItem[];
            };
            if (!cancelled) {
              const pending = readPendingSessions(userId);
              historyHydratedForUserRef.current = userId;
              setSessions(
                mergeSessionsWithPending(sessionsJson.sessions ?? [], pending)
              );
              setHasLoadedSessionsFromServer(true);
            }
          }
        }
      } catch {
        // Offline or aborted; keep cached local snapshot intact
      }
    };

    const delayMs = mode === "timer" ? 300 : 0;
    const timerId = window.setTimeout(() => {
      void loadDeferred();
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      controller.abort();
    };
  }, [
    hasLoadedSessionsFromServer,
    hasLoadedTracksFromServer,
    isOnline,
    mode,
    userId,
  ]);

  // Cache authoritative guided tracks & playlists locally in one atomic write when online and not dragging
  useEffect(() => {
    if (
      !isOnline ||
      !isAuthenticated ||
      !hasLoadedTracksFromServer ||
      isReordering
    ) {
      return;
    }
    cacheGuidedSnapshot(tracks, playlists);
  }, [
    hasLoadedTracksFromServer,
    isAuthenticated,
    isOnline,
    isReordering,
    playlists,
    tracks,
  ]);

  // Persist synced history to local cache whenever sessions change (after initial hydration)
  useEffect(() => {
    if (!userId || historyHydratedForUserRef.current !== userId) return;
    writeCachedHistory(userId, sessions);
  }, [sessions, userId]);

  const pendingCount = useMemo(
    () =>
      sessions.filter(
        (item) => item.pendingSync || isPendingSessionId(item.id)
      ).length,
    [sessions]
  );

  const hasPending = pendingCount > 0;

  // Automatically flush queued offline sessions when connection returns.
  // Never cancel an in-flight pass when `hasPending` flips true -> false;
  // cancellation is tracked strictly via mountedRef / activeUserIdRef / isOnlineRef.
  useEffect(() => {
    if (!isOnline || !userId || !hasPending || syncingRef.current) {
      return;
    }

    const pendingList = readPendingSessions(userId);
    if (pendingList.length === 0) return;

    syncingRef.current = true;
    const targetUserId = userId;

    const shouldContinue = () =>
      mountedRef.current &&
      activeUserIdRef.current === targetUserId &&
      isOnlineRef.current &&
      navigator.onLine !== false;

    const flushQueue = async () => {
      await Promise.resolve();
      if (!shouldContinue()) {
        syncingRef.current = false;
        return;
      }
      setIsSyncing(true);

      try {
        await drainPendingSessionQueue({
          queue: { readPendingSessions, removePendingSession },
          userId: targetUserId,
          shouldContinue,
          syncSession: (payload) => saveMeditationSession(payload, null),
          onItemSynced: (pendingItem, synced, remainingPending) => {
            setSessions((prev) =>
              mergeSessionsWithPending(
                [
                  synced,
                  ...prev.filter(
                    (item) =>
                      item.id !== pendingItem.id &&
                      item.id !== synced.id &&
                      !item.pendingSync &&
                      !isPendingSessionId(item.id)
                  ),
                ],
                remainingPending
              )
            );
          },
        });
      } finally {
        syncingRef.current = false;
        if (mountedRef.current) {
          setIsSyncing(false);
        }
      }
    };

    void flushQueue();
  }, [hasPending, isOnline, userId]);

  const handleSessionSaved = useCallback((saved: MeditationSessionItem) => {
    setSessions((prev) => [
      saved,
      ...prev.filter((item) => item.id !== saved.id),
    ]);
  }, []);

  const handleSessionUpdated = useCallback((updated: MeditationSessionItem) => {
    setSessions((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item))
    );
  }, []);

  const handleSessionDeleted = useCallback((id: string) => {
    setSessions((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const isInPlaylistDetail =
    route.tab === "guided" &&
    route.playlistId !== null &&
    route.trackId === null;
  const isInGuidedPlayer = route.tab === "guided" && route.trackId !== null;

  const prevTab = isInPlaylistDetail
    ? null
    : getAdjacentAppTab(route.tab, "prev");
  const nextTab = isInPlaylistDetail
    ? null
    : getAdjacentAppTab(route.tab, "next");

  const canSwipeRight = isInPlaylistDetail || prevTab !== null;
  const canSwipeLeft = !isInPlaylistDetail && nextTab !== null;
  const swipeDisabled =
    isSessionActive || isReordering || hasOpenOverlay || isInGuidedPlayer;

  const handleSwipeRight = useCallback(() => {
    if (isInPlaylistDetail) {
      goBack(getParentAppRoute(route), { transition: "slide-from-left" });
      return;
    }
    if (prevTab) {
      selectTab(prevTab, "slide-from-left");
    }
  }, [goBack, isInPlaylistDetail, prevTab, route, selectTab]);

  const handleSwipeLeft = useCallback(() => {
    if (nextTab) {
      selectTab(nextTab, "slide-from-right");
    }
  }, [nextTab, selectTab]);

  const showAuthError = Boolean(authError && !user && !dismissedError);
  const authErrorMessage =
    authError === "AccessDenied" ? m.auth.accessDenied : m.auth.interrupted;

  const showNetworkStatus =
    !isSessionActive && (!isOnline || isSyncing || pendingCount > 0);

  const userInitial = (user?.name ?? user?.email ?? "B")
    .trim()
    .charAt(0)
    .toUpperCase();

  return (
    <PullToRefresh
      disabled={
        isSessionActive || !isOnline || isReordering || isHorizontalSwiping
      }
    >
      <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col overflow-x-clip px-5 pt-4 pb-safe">
        {/* Top Bar */}
        <header className="flex items-center justify-between gap-2 py-1">
          <div className="flex items-center gap-2.5">
            <BodhiLogo className="h-7 w-7" />
            <span className="text-lg font-semibold tracking-tight text-[var(--foreground)]">
              Bodhi
            </span>
          </div>

          <div className="flex items-center gap-2">
            {user ? (
              <div ref={accountMenuRef} className="relative">
                <button
                  ref={accountButtonRef}
                  type="button"
                  onClick={() => {
                    if (accountMenuOpen) {
                      if (!deletingAccount) closeAccountMenu();
                    } else {
                      setAccountMenuOpen(true);
                    }
                  }}
                  aria-label={m.account.menuAria}
                  aria-haspopup="menu"
                  aria-expanded={accountMenuOpen}
                  title={user.name ?? user.email}
                  className="inline-flex h-9 items-center gap-1.5 rounded-full border border-black/6 bg-[var(--surface)] pr-2.5 pl-1.5 text-xs font-medium text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)] dark:border-white/10"
                >
                  {user.image ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={user.image}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="h-6 w-6 rounded-full object-cover"
                    />
                  ) : (
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[11px] font-semibold text-[var(--accent)]">
                      {userInitial}
                    </span>
                  )}
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${
                      accountMenuOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {accountMenuOpen && (
                  <div
                    role="menu"
                    aria-label={m.account.menuAria}
                    className="absolute top-full right-0 z-40 mt-2 w-64 rounded-2xl border border-black/8 bg-[var(--surface)] p-2 shadow-lg dark:border-white/12"
                  >
                    <div className="border-b border-black/6 px-2.5 pt-1 pb-2.5 dark:border-white/10">
                      {user.name && (
                        <p className="truncate text-xs font-semibold text-[var(--foreground)]">
                          {user.name}
                        </p>
                      )}
                      <p className="truncate text-[11px] text-[var(--foreground-muted)]">
                        {user.email}
                      </p>
                    </div>

                    <div className="py-1">
                      <Link
                        href="/privacy"
                        role="menuitem"
                        onClick={closeAccountMenu}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-medium text-[var(--foreground-muted)] transition-colors hover:bg-[var(--surface-muted)]/60 hover:text-[var(--foreground)]"
                      >
                        <Shield className="h-3.5 w-3.5 shrink-0" />
                        <span>{m.account.privacyPolicy}</span>
                      </Link>
                      <Link
                        href="/support"
                        role="menuitem"
                        onClick={closeAccountMenu}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-medium text-[var(--foreground-muted)] transition-colors hover:bg-[var(--surface-muted)]/60 hover:text-[var(--foreground)]"
                      >
                        <HelpCircle className="h-3.5 w-3.5 shrink-0" />
                        <span>{m.account.support}</span>
                      </Link>
                    </div>

                    <div className="border-t border-black/6 pt-1 dark:border-white/10">
                      <form action={signOutUser}>
                        <button
                          type="submit"
                          role="menuitem"
                          disabled={!isOnline || deletingAccount}
                          title={
                            isOnline
                              ? m.common.signOut
                              : m.common.reconnectToSignOut
                          }
                          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-[var(--foreground)] transition-colors hover:bg-[var(--surface-muted)]/60 disabled:opacity-50"
                        >
                          <LogOut className="h-3.5 w-3.5 shrink-0" />
                          <span>{m.common.signOut}</span>
                        </button>
                      </form>

                      {!confirmDeleteAccount ? (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={!isOnline || deletingAccount}
                          title={
                            isOnline
                              ? m.account.deleteAccount
                              : m.account.reconnectToDelete
                          }
                          onClick={() => {
                            setDeleteAccountError(null);
                            setConfirmDeleteAccount(true);
                          }}
                          className="mt-0.5 flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-red-600 transition-colors hover:bg-red-500/10 disabled:opacity-50 dark:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5 shrink-0" />
                          <span>{m.account.deleteAccount}</span>
                        </button>
                      ) : (
                        <div className="mt-1.5 rounded-xl border border-red-500/25 bg-red-500/8 p-2.5">
                          <p className="text-xs font-semibold text-red-700 dark:text-red-300">
                            {m.account.deleteConfirmTitle}
                          </p>
                          <p className="mt-1 text-[11px] leading-relaxed text-[var(--foreground-muted)]">
                            {m.account.deleteConfirmBody}
                          </p>
                          {deleteAccountError && (
                            <p
                              role="alert"
                              className="mt-1.5 text-[11px] font-medium text-red-600 dark:text-red-400"
                            >
                              {deleteAccountError}
                            </p>
                          )}
                          <div className="mt-2.5 flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={deletingAccount}
                              onClick={() => {
                                setConfirmDeleteAccount(false);
                                setDeleteAccountError(null);
                              }}
                              className="flex-1 rounded-lg bg-[var(--surface-muted)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--foreground)] transition-colors hover:opacity-90 disabled:opacity-50"
                            >
                              {m.common.cancel}
                            </button>
                            <button
                              type="button"
                              disabled={deletingAccount || !isOnline}
                              onClick={() => void handleConfirmDeleteAccount()}
                              className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-red-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50"
                            >
                              {deletingAccount && (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              )}
                              <span>
                                {deletingAccount
                                  ? m.account.deleting
                                  : m.account.confirmDelete}
                              </span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              authConfigured &&
              isOnline && (
                <form action={signInWithGoogle}>
                  <button
                    type="submit"
                    className="inline-flex h-9 items-center gap-1.5 rounded-full border border-black/6 bg-[var(--surface)] px-3 text-xs font-medium text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)] dark:border-white/10"
                  >
                    <LogIn className="h-3.5 w-3.5" />
                    {m.common.signIn}
                  </button>
                </form>
              )
            )}

            <LanguageSwitcher />

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={
                theme === "dark"
                  ? m.common.switchToLight
                  : m.common.switchToDark
              }
              className="flex h-9 w-9 items-center justify-center rounded-full border border-black/6 bg-[var(--surface)] text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)] dark:border-white/10"
            >
              {theme === "dark" ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>
          </div>
        </header>

        {/* Subtle Offline / Sync Status Pill (never shown during active sessions) */}
        {showNetworkStatus && (
          <div
            role="status"
            aria-live="polite"
            className="mt-2.5 flex items-center justify-center"
          >
            <span className="inline-flex items-center gap-1.5 rounded-full border border-black/6 bg-[var(--surface)] px-3 py-1 text-[11px] font-medium text-[var(--foreground-muted)] shadow-2xs dark:border-white/10">
              {!isOnline ? (
                <>
                  <WifiOff className="h-3 w-3 text-[var(--warm-amber)]" />
                  {pendingCount > 0
                    ? m.network.offlinePending(pendingCount)
                    : m.network.offlineTimerReady}
                </>
              ) : (
                <>
                  <RefreshCw className="h-3 w-3 animate-spin text-[var(--accent)]" />
                  {m.network.syncing(pendingCount)}
                </>
              )}
            </span>
          </div>
        )}

        {/* Dismissible Auth Error Banner */}
        {showAuthError && (
          <div
            role="alert"
            className="mt-3 flex items-start justify-between gap-2 rounded-2xl border border-amber-500/25 bg-amber-500/10 px-3.5 py-2.5 text-xs text-[var(--foreground)]"
          >
            <p className="leading-relaxed">{authErrorMessage}</p>
            <button
              type="button"
              onClick={() => setDismissedError(true)}
              aria-label={m.common.dismissMessage}
              className="shrink-0 rounded-lg p-0.5 text-[var(--foreground-muted)] transition-colors hover:text-[var(--foreground)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Single-row Mode Switcher (hidden during active sessions) */}
        {!isSessionActive && (
          <nav
            aria-label={m.common.practiceMode}
            className="mt-3 grid grid-cols-3 gap-1 rounded-2xl bg-[var(--surface-muted)] p-1"
          >
            <button
              type="button"
              onClick={() => selectTab("timer")}
              aria-current={mode === "timer" ? "page" : undefined}
              className={`flex h-9 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                mode === "timer"
                  ? "bg-[var(--surface)] text-[var(--foreground)] shadow-xs"
                  : "text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
              }`}
            >
              <Timer className="h-3.5 w-3.5" />
              {m.nav.timer}
            </button>
            <button
              type="button"
              onClick={() => selectTab("guided")}
              aria-current={mode === "guided" ? "page" : undefined}
              className={`flex h-9 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                mode === "guided"
                  ? "bg-[var(--surface)] text-[var(--foreground)] shadow-xs"
                  : "text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
              }`}
            >
              <Headphones className="h-3.5 w-3.5" />
              {m.nav.guided}
            </button>
            <button
              type="button"
              onClick={() => selectTab("history")}
              aria-current={mode === "history" ? "page" : undefined}
              className={`flex h-9 items-center justify-center gap-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                mode === "history"
                  ? "bg-[var(--surface)] text-[var(--foreground)] shadow-xs"
                  : "text-[var(--foreground-muted)] hover:text-[var(--foreground)]"
              }`}
            >
              <CalendarDays className="h-3.5 w-3.5" />
              {m.nav.history}
            </button>
          </nav>
        )}

        {/* Active View */}
        <SwipeNavigator
          disabled={swipeDisabled}
          canSwipeRight={canSwipeRight}
          canSwipeLeft={canSwipeLeft}
          transition={transition}
          transitionNonce={transitionNonce}
          onSwipeRight={handleSwipeRight}
          onSwipeLeft={handleSwipeLeft}
          onSwipingChange={setIsHorizontalSwiping}
        >
          <main className="flex flex-1 flex-col justify-between gap-4 py-4">
            {mode === "timer" && (
              <MeditationTimer
                isAuthenticated={isAuthenticated}
                userId={userId}
                isOnline={isOnline}
                presets={presets}
                onPresetsChange={setPresets}
                onSessionActiveChange={setIsSessionActive}
                onSessionSaved={handleSessionSaved}
                onSessionUpdated={handleSessionUpdated}
              />
            )}
            {mode === "guided" && (
              <GuidedTracks
                user={user}
                authConfigured={authConfigured}
                tracks={tracks}
                playlists={playlists}
                onTracksChange={setTracks}
                onPlaylistsChange={setPlaylists}
                isOnline={isOnline}
                onSwitchToTimer={() => selectTab("timer")}
                onSessionActiveChange={setIsSessionActive}
                onSessionSaved={handleSessionSaved}
                onSessionUpdated={handleSessionUpdated}
                onReorderingChange={setIsReordering}
              />
            )}
            {mode === "history" && (
              <MeditationHistory
                user={user}
                authConfigured={authConfigured}
                isOnline={isOnline}
                sessions={sessions}
                onSessionSaved={handleSessionSaved}
                onSessionUpdated={handleSessionUpdated}
                onSessionDeleted={handleSessionDeleted}
              />
            )}
          </main>
        </SwipeNavigator>
      </div>
    </PullToRefresh>
  );
}
