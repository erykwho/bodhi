import type {
  MeditationSessionItem,
  SaveSessionPayload,
} from "../history/types";
import type { TimerPreferences } from "../timer/types";
import type { TimerPresetItem } from "../timer/presets";
import type {
  FavoriteTrackItem,
  ResolvedExternalPlaylist,
  ResolvedExternalPlaylistTrack,
  ResolvedTrackMetadata,
  TrackPlaylistItem,
  TrackProviderType,
} from "../tracks/types";

export interface BodhiUserSummary {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
}

export interface MobileAuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresInSec: number;
  user: BodhiUserSummary;
}

export interface BootstrapPayload {
  user: BodhiUserSummary;
  tracks: FavoriteTrackItem[];
  playlists: TrackPlaylistItem[];
  sessions: MeditationSessionItem[];
  presets: TimerPresetItem[];
}

export interface CreateTrackPayload {
  url: string;
  title?: string;
  author?: string | null;
  thumbnailUrl?: string | null;
  tags?: string[];
  provider?: TrackProviderType;
}

export interface UpdateTrackPayload {
  title?: string;
  tags?: string[];
  isFavorite?: boolean;
}

export interface CreatePlaylistPayload {
  name: string;
  description?: string | null;
  trackIds?: string[];
}

export interface UpdatePlaylistPayload {
  name?: string;
  description?: string | null;
}

export interface ImportExternalPlaylistPayload {
  mode: "new" | "existing";
  playlistId?: string;
  name?: string;
  description?: string | null;
  tracks: ResolvedExternalPlaylistTrack[];
}

export interface ImportExternalPlaylistResponse {
  playlist: TrackPlaylistItem;
  tracks: FavoriteTrackItem[];
  addedCount: number;
  skippedDuplicateCount: number;
  skippedCapCount: number;
}

export interface BodhiFetchResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type BodhiFetchFn = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  }
) => Promise<BodhiFetchResponse>;

export interface BodhiRequestOptions {
  signal?: AbortSignal;
}

export interface BodhiApiClientConfig {
  /** Base origin (e.g. "https://bodhi.app" on mobile, or "" on web). */
  baseUrl: string;
  /** Optional bearer access token provider for native clients. */
  getAccessToken?: () => Promise<string | null> | string | null;
  /** Optional single-flight refresh callback invoked on 401 responses. */
  refreshAccessToken?: () => Promise<string | null>;
  /** Custom fetch implementation (defaults to global fetch). */
  fetchFn?: BodhiFetchFn;
  /** Optional per-request timeout in milliseconds (aborts hanging sockets on degraded networks). */
  timeoutMs?: number;
}

export class BodhiApiError extends Error {
  public readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "BodhiApiError";
    this.status = status;
  }
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, "");
}

function extractErrorMessage(payload: unknown, fallback: string): string {
  if (
    payload &&
    typeof payload === "object" &&
    "error" in payload &&
    typeof (payload as { error?: unknown }).error === "string"
  ) {
    return (payload as { error: string }).error;
  }
  return fallback;
}

export function createBodhiApiClient(config: BodhiApiClientConfig) {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const timeoutMs =
    typeof config.timeoutMs === "number" && config.timeoutMs > 0
      ? config.timeoutMs
      : null;
  const fetchImpl: BodhiFetchFn =
    config.fetchFn ??
    ((input, init) =>
      globalThis.fetch(input, init) as Promise<BodhiFetchResponse>);

  let inflightRefresh: Promise<string | null> | null = null;

  async function runRefresh(): Promise<string | null> {
    if (!config.refreshAccessToken) return null;
    if (!inflightRefresh) {
      inflightRefresh = Promise.resolve(config.refreshAccessToken()).finally(
        () => {
          inflightRefresh = null;
        }
      );
    }
    return inflightRefresh;
  }

  async function request<T>(
    path: string,
    options: {
      method?: string;
      body?: unknown;
      auth?: boolean;
      signal?: AbortSignal;
    } = {}
  ): Promise<T> {
    const { method = "GET", body, auth = true, signal } = options;
    const url = `${baseUrl}${path}`;

    const execute = async (tokenOverride?: string | null) => {
      const headers: Record<string, string> = {};
      if (body !== undefined) {
        headers["Content-Type"] = "application/json";
      }
      if (auth) {
        const token =
          tokenOverride !== undefined
            ? tokenOverride
            : config.getAccessToken
              ? await config.getAccessToken()
              : null;
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
      }

      const init: {
        method?: string;
        headers?: Record<string, string>;
        body?: string;
        signal?: AbortSignal;
      } = {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      };

      if (timeoutMs !== null && typeof AbortController !== "undefined") {
        const controller = new AbortController();
        let onCallerAbort: (() => void) | null = null;
        if (signal) {
          if (signal.aborted) {
            controller.abort(signal.reason);
          } else {
            onCallerAbort = () => controller.abort(signal.reason);
            signal.addEventListener("abort", onCallerAbort, { once: true });
          }
        }
        init.signal = controller.signal;
        const timerId = setTimeout(() => controller.abort(), timeoutMs);
        try {
          return await fetchImpl(url, init);
        } finally {
          clearTimeout(timerId);
          if (signal && onCallerAbort) {
            signal.removeEventListener("abort", onCallerAbort);
          }
        }
      }

      if (signal) {
        init.signal = signal;
      }

      return fetchImpl(url, init);
    };

    let response = await execute();

    if (
      response.status === 401 &&
      auth &&
      config.refreshAccessToken &&
      !signal?.aborted
    ) {
      const freshToken = await runRefresh();
      if (freshToken && !signal?.aborted) {
        response = await execute(freshToken);
      }
    }

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      throw new BodhiApiError(
        response.status,
        extractErrorMessage(payload, `Request failed with status ${response.status}`)
      );
    }

    return payload as T;
  }

  return {
    getAudioStreamUrl(trackId: string): string {
      return `${baseUrl}/api/tracks/${encodeURIComponent(trackId)}/audio`;
    },

    // Mobile Auth
    signInWithGoogleIdToken(
      idToken: string,
      deviceName?: string,
      options?: BodhiRequestOptions
    ) {
      return request<MobileAuthTokens>("/api/mobile/auth/google", {
        method: "POST",
        body: { idToken, deviceName },
        auth: false,
        signal: options?.signal,
      });
    },

    signInWithAppleIdentityToken(
      params: {
        identityToken: string;
        fullName?: string | null;
        email?: string | null;
        deviceName?: string;
      },
      options?: BodhiRequestOptions
    ) {
      return request<MobileAuthTokens>("/api/mobile/auth/apple", {
        method: "POST",
        body: params,
        auth: false,
        signal: options?.signal,
      });
    },

    refreshSession(refreshToken: string, options?: BodhiRequestOptions) {
      return request<MobileAuthTokens>("/api/mobile/auth/refresh", {
        method: "POST",
        body: { refreshToken },
        auth: false,
        signal: options?.signal,
      });
    },

    logoutMobile(refreshToken: string, options?: BodhiRequestOptions) {
      return request<{ ok: true }>("/api/mobile/auth/logout", {
        method: "POST",
        body: { refreshToken },
        auth: false,
        signal: options?.signal,
      });
    },

    // Bootstrap & Account
    bootstrap(options?: BodhiRequestOptions) {
      return request<BootstrapPayload>("/api/mobile/bootstrap", {
        signal: options?.signal,
      });
    },

    deleteAccount(options?: BodhiRequestOptions) {
      return request<{ deleted: true }>("/api/account", {
        method: "DELETE",
        signal: options?.signal,
      });
    },

    // Sessions
    listSessions(options?: BodhiRequestOptions) {
      return request<{ sessions: MeditationSessionItem[] }>("/api/sessions", {
        signal: options?.signal,
      });
    },

    createSession(
      payload: SaveSessionPayload,
      options?: BodhiRequestOptions
    ) {
      return request<{ session: MeditationSessionItem }>("/api/sessions", {
        method: "POST",
        body: payload,
        signal: options?.signal,
      });
    },

    updateSessionNote(
      sessionId: string,
      note: string | null,
      options?: BodhiRequestOptions
    ) {
      return request<{ session: MeditationSessionItem }>(
        `/api/sessions/${encodeURIComponent(sessionId)}`,
        {
          method: "PATCH",
          body: { note },
          signal: options?.signal,
        }
      );
    },

    deleteSession(sessionId: string, options?: BodhiRequestOptions) {
      return request<{ deleted: true }>(
        `/api/sessions/${encodeURIComponent(sessionId)}`,
        {
          method: "DELETE",
          signal: options?.signal,
        }
      );
    },

    // Tracks
    listTracks(options?: BodhiRequestOptions) {
      return request<{ tracks: FavoriteTrackItem[] }>("/api/tracks", {
        signal: options?.signal,
      });
    },

    resolveTrack(url: string, options?: BodhiRequestOptions) {
      return request<{ track: ResolvedTrackMetadata }>("/api/tracks/resolve", {
        method: "POST",
        body: { url },
        signal: options?.signal,
      });
    },

    createTrack(payload: CreateTrackPayload, options?: BodhiRequestOptions) {
      return request<{ track: FavoriteTrackItem }>("/api/tracks", {
        method: "POST",
        body: payload,
        signal: options?.signal,
      });
    },

    updateTrack(
      trackId: string,
      payload: UpdateTrackPayload,
      options?: BodhiRequestOptions
    ) {
      return request<{ track: FavoriteTrackItem }>(
        `/api/tracks/${encodeURIComponent(trackId)}`,
        {
          method: "PATCH",
          body: payload,
          signal: options?.signal,
        }
      );
    },

    reorderTracks(orderedIds: string[], options?: BodhiRequestOptions) {
      return request<{ orderedIds: string[] }>("/api/tracks/reorder", {
        method: "PATCH",
        body: { orderedIds },
        signal: options?.signal,
      });
    },

    deleteTrack(trackId: string, options?: BodhiRequestOptions) {
      return request<{ deleted: true }>(
        `/api/tracks/${encodeURIComponent(trackId)}`,
        {
          method: "DELETE",
          signal: options?.signal,
        }
      );
    },

    // Playlists
    listPlaylists(options?: BodhiRequestOptions) {
      return request<{ playlists: TrackPlaylistItem[] }>("/api/playlists", {
        signal: options?.signal,
      });
    },

    createPlaylist(
      payload: CreatePlaylistPayload,
      options?: BodhiRequestOptions
    ) {
      return request<{ playlist: TrackPlaylistItem }>("/api/playlists", {
        method: "POST",
        body: payload,
        signal: options?.signal,
      });
    },

    updatePlaylist(
      playlistId: string,
      payload: UpdatePlaylistPayload,
      options?: BodhiRequestOptions
    ) {
      return request<{ playlist: TrackPlaylistItem }>(
        `/api/playlists/${encodeURIComponent(playlistId)}`,
        {
          method: "PATCH",
          body: payload,
          signal: options?.signal,
        }
      );
    },

    deletePlaylist(playlistId: string, options?: BodhiRequestOptions) {
      return request<{ deleted: true }>(
        `/api/playlists/${encodeURIComponent(playlistId)}`,
        {
          method: "DELETE",
          signal: options?.signal,
        }
      );
    },

    addTracksToPlaylist(
      playlistId: string,
      trackIds: string[],
      options?: BodhiRequestOptions
    ) {
      return request<{
        playlist: TrackPlaylistItem;
        addedCount: number;
        skippedDuplicateCount: number;
        skippedCapCount: number;
      }>(`/api/playlists/${encodeURIComponent(playlistId)}/tracks`, {
        method: "POST",
        body: { trackIds },
        signal: options?.signal,
      });
    },

    removeTrackFromPlaylist(
      playlistId: string,
      trackId: string,
      options?: BodhiRequestOptions
    ) {
      return request<{ playlist: TrackPlaylistItem }>(
        `/api/playlists/${encodeURIComponent(playlistId)}/tracks/${encodeURIComponent(trackId)}`,
        {
          method: "DELETE",
          signal: options?.signal,
        }
      );
    },

    reorderPlaylistTracks(
      playlistId: string,
      orderedTrackIds: string[],
      options?: BodhiRequestOptions
    ) {
      return request<{ playlist: TrackPlaylistItem }>(
        `/api/playlists/${encodeURIComponent(playlistId)}/reorder`,
        {
          method: "PATCH",
          body: { orderedTrackIds },
          signal: options?.signal,
        }
      );
    },

    resolveExternalPlaylist(url: string, options?: BodhiRequestOptions) {
      return request<{ playlist: ResolvedExternalPlaylist }>(
        "/api/playlists/resolve",
        {
          method: "POST",
          body: { url },
          signal: options?.signal,
        }
      );
    },

    importExternalPlaylist(
      payload: ImportExternalPlaylistPayload,
      options?: BodhiRequestOptions
    ) {
      return request<ImportExternalPlaylistResponse>("/api/playlists/import", {
        method: "POST",
        body: payload,
        signal: options?.signal,
      });
    },

    // Presets
    listPresets(options?: BodhiRequestOptions) {
      return request<{ presets: TimerPresetItem[] }>("/api/presets", {
        signal: options?.signal,
      });
    },

    createPreset(
      name: string,
      preferences: TimerPreferences,
      options?: BodhiRequestOptions
    ) {
      return request<{ preset: TimerPresetItem }>("/api/presets", {
        method: "POST",
        body: { name, preferences },
        signal: options?.signal,
      });
    },

    deletePreset(presetId: string, options?: BodhiRequestOptions) {
      return request<{ deleted: true }>(
        `/api/presets/${encodeURIComponent(presetId)}`,
        {
          method: "DELETE",
          signal: options?.signal,
        }
      );
    },
  };
}

export type BodhiApiClient = ReturnType<typeof createBodhiApiClient>;
