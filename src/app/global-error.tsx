"use client";

import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import { BODHI_COLORS } from "@bodhi/core/theme";
import { THEME_STORAGE_KEY } from "@/components/theme-provider";
import { getMessages, resolveLocale } from "@/lib/i18n/locale";
import { LOCALE_STORAGE_KEY } from "@/lib/i18n/types";

interface GlobalErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

function readStoredLocaleSafe() {
  try {
    if (typeof window === "undefined") return resolveLocale(null);
    return resolveLocale(window.localStorage.getItem(LOCALE_STORAGE_KEY));
  } catch {
    return resolveLocale(null);
  }
}

function readThemeModeSafe(): "light" | "dark" {
  try {
    if (typeof window === "undefined") return "light";
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "dark" || stored === "light") return stored;
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  } catch {
    return "light";
  }
}

export default function GlobalError({ error, reset }: GlobalErrorProps) {
  useEffect(() => {
    Sentry.captureException(error);
    console.error("[bodhi] Unhandled global error:", error);
  }, [error]);

  const locale = readStoredLocaleSafe();
  const themeMode = readThemeModeSafe();
  const palette = BODHI_COLORS[themeMode];
  const m = getMessages(locale);

  return (
    <html lang={locale} className={themeMode === "dark" ? "dark" : undefined}>
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "24px",
          backgroundColor: palette.background,
          color: palette.foreground,
          fontFamily:
            'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        }}
      >
        <div
          style={{
            width: "100%",
            maxWidth: "380px",
            borderRadius: "24px",
            backgroundColor: palette.surface,
            border: `1px solid ${palette.border}`,
            padding: "24px",
            textAlign: "center",
          }}
        >
          <h1 style={{ margin: 0, fontSize: "18px", fontWeight: 600 }}>
            {m.errorBoundary.title}
          </h1>
          <p
            style={{
              marginTop: "8px",
              marginBottom: "20px",
              fontSize: "14px",
              lineHeight: 1.5,
              color: palette.foregroundMuted,
            }}
          >
            {m.errorBoundary.body}
          </p>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: "10px",
            }}
          >
            <button
              type="button"
              onClick={() => window.location.reload()}
              style={{
                height: "44px",
                borderRadius: "14px",
                border: `1px solid ${palette.border}`,
                backgroundColor: palette.background,
                color: palette.foreground,
                fontSize: "13px",
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              {m.errorBoundary.reloadApp}
            </button>
            <button
              type="button"
              onClick={() => reset()}
              style={{
                height: "44px",
                borderRadius: "14px",
                border: "none",
                backgroundColor: palette.accent,
                color: palette.accentForeground,
                fontSize: "13px",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {m.errorBoundary.tryAgain}
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
