import Constants from "expo-constants";
import { BodhiApiError, createBodhiApiClient } from "@bodhi/core/api";
import {
  clearMobileSession,
  getAccessToken,
  getRefreshToken,
  saveMobileSession,
} from "./secure-tokens";

const extra = Constants.expoConfig?.extra as
  | { apiBaseUrl?: string }
  | undefined;

export const API_BASE_URL =
  process.env.EXPO_PUBLIC_API_BASE_URL ||
  extra?.apiBaseUrl ||
  "https://bodhi.vercel.app";

const MOBILE_API_TIMEOUT_MS = 12_000;

type SessionExpiredListener = () => void;
const sessionExpiredListeners = new Set<SessionExpiredListener>();

export function subscribeSessionExpired(
  listener: SessionExpiredListener
): () => void {
  sessionExpiredListeners.add(listener);
  return () => {
    sessionExpiredListeners.delete(listener);
  };
}

function notifySessionExpired(): void {
  for (const listener of sessionExpiredListeners) {
    listener();
  }
}

const rawAuthClient = createBodhiApiClient({
  baseUrl: API_BASE_URL,
  timeoutMs: MOBILE_API_TIMEOUT_MS,
});

let inflightRefresh: Promise<string | null> | null = null;

export async function refreshMobileAccessToken(): Promise<string | null> {
  if (inflightRefresh) return inflightRefresh;

  inflightRefresh = (async () => {
    const refreshToken = await getRefreshToken();
    if (!refreshToken) {
      await clearMobileSession();
      notifySessionExpired();
      return null;
    }

    try {
      const fresh = await rawAuthClient.refreshSession(refreshToken);
      await saveMobileSession(fresh);
      return fresh.accessToken;
    } catch (err) {
      // Only clear the stored session on explicit auth revocation; preserve cached
      // offline state when token refresh fails due to degraded network or 5xx errors.
      if (err instanceof BodhiApiError && (err.status === 401 || err.status === 403)) {
        await clearMobileSession();
        notifySessionExpired();
      }
      return null;
    } finally {
      inflightRefresh = null;
    }
  })();

  return inflightRefresh;
}

export async function getValidAccessToken(forceRefresh = false): Promise<string | null> {
  if (forceRefresh) {
    return refreshMobileAccessToken();
  }
  const token = await getAccessToken();
  if (token) return token;
  return refreshMobileAccessToken();
}

export const bodhiApi = createBodhiApiClient({
  baseUrl: API_BASE_URL,
  timeoutMs: MOBILE_API_TIMEOUT_MS,
  getAccessToken,
  refreshAccessToken: refreshMobileAccessToken,
});
