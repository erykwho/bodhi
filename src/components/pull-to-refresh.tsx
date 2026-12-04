"use client";

import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useI18n } from "@/components/i18n-provider";
import {
  PULL_REFRESH_HOLD_DISTANCE,
  PULL_THRESHOLD,
  calculatePullDistance,
  getPullPhase,
  getPullProgress,
} from "@/lib/pull-to-refresh";
import { cn } from "@/lib/utils";

interface PullToRefreshProps {
  children: React.ReactNode;
  disabled?: boolean;
  className?: string;
}

function hasScrollableParentNotAtTop(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  let current: HTMLElement | null = target;
  while (
    current &&
    current !== document.body &&
    current !== document.documentElement
  ) {
    const style = window.getComputedStyle(current);
    const overflowY = style.overflowY;
    const isScrollable = overflowY === "auto" || overflowY === "scroll";
    if (isScrollable && current.scrollTop > 0) {
      return true;
    }
    current = current.parentElement;
  }

  return false;
}

export function PullToRefresh({
  children,
  disabled = false,
  className,
}: PullToRefreshProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLDivElement>(null);
  const iconRef = useRef<SVGSVGElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const [phase, setPhase] = useState<"idle" | "pulling" | "ready" | "refreshing">("idle");
  const [isDragging, setIsDragging] = useState(false);

  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const trackingRef = useRef(false);
  const pullingRef = useRef(false);
  const distanceRef = useRef(0);
  const phaseRef = useRef<"idle" | "pulling" | "ready" | "refreshing">("idle");
  const crossedThresholdRef = useRef(false);
  const refreshingRef = useRef(false);
  const disabledRef = useRef(disabled);

  const applyVisualDistance = (distance: number, refreshing: boolean) => {
    const nextPhase = getPullPhase(distance, refreshing);
    const progress = getPullProgress(distance);
    const showIndicator = nextPhase !== "idle";

    const indicatorEl = indicatorRef.current;
    if (indicatorEl) {
      indicatorEl.style.opacity = String(
        showIndicator ? Math.max(0.25, progress) : 0
      );
      indicatorEl.style.transform = showIndicator
        ? `translate3d(0, ${Math.max(0, distance - 44)}px, 0) scale(${0.92 + progress * 0.08})`
        : "translate3d(0, -16px, 0) scale(0.9)";
    }

    const iconEl = iconRef.current;
    if (iconEl) {
      iconEl.style.transform =
        nextPhase !== "refreshing"
          ? `rotate(${Math.round(progress * 270)}deg)`
          : "";
    }

    const contentEl = contentRef.current;
    if (contentEl) {
      contentEl.style.transform =
        distance > 0 ? `translate3d(0, ${distance}px, 0)` : "";
    }

    if (phaseRef.current !== nextPhase) {
      phaseRef.current = nextPhase;
      setPhase(nextPhase);
    }
  };

  useEffect(() => {
    disabledRef.current = disabled;
    if (disabled && !refreshingRef.current) {
      trackingRef.current = false;
      pullingRef.current = false;
      distanceRef.current = 0;
      const indicatorEl = indicatorRef.current;
      if (indicatorEl) {
        indicatorEl.style.opacity = "0";
        indicatorEl.style.transform = "translate3d(0, -16px, 0) scale(0.9)";
      }
      const contentEl = contentRef.current;
      if (contentEl) {
        contentEl.style.transform = "";
      }
    }
  }, [disabled]);

  useEffect(() => {
    const element = containerRef.current;
    if (!element) {
      return;
    }

    let reloadTimeout: number | undefined;

    function resetDrag() {
      trackingRef.current = false;
      pullingRef.current = false;
      crossedThresholdRef.current = false;
      distanceRef.current = 0;
      setIsDragging(false);
      applyVisualDistance(0, false);
    }

    function handleTouchStart(event: TouchEvent) {
      if (
        disabledRef.current ||
        refreshingRef.current ||
        event.touches.length !== 1
      ) {
        return;
      }

      if (window.scrollY > 0) {
        return;
      }

      if (document.body.style.overflow === "hidden") {
        return;
      }

      if (hasScrollableParentNotAtTop(event.target)) {
        return;
      }

      const touch = event.touches[0];
      startXRef.current = touch.clientX;
      startYRef.current = touch.clientY;
      trackingRef.current = true;
      pullingRef.current = false;
      crossedThresholdRef.current = false;
      distanceRef.current = 0;
    }

    function handleTouchMove(event: TouchEvent) {
      if (
        !trackingRef.current ||
        disabledRef.current ||
        refreshingRef.current
      ) {
        return;
      }

      if (event.touches.length !== 1) {
        resetDrag();
        return;
      }

      const touch = event.touches[0];
      const deltaX = touch.clientX - startXRef.current;
      const deltaY = touch.clientY - startYRef.current;

      if (!pullingRef.current) {
        if (deltaY <= 0 || window.scrollY > 0) {
          trackingRef.current = false;
          return;
        }
        if (Math.abs(deltaX) > Math.abs(deltaY)) {
          trackingRef.current = false;
          return;
        }
      }

      const nextDistance = calculatePullDistance(deltaY);
      if (nextDistance <= 0) {
        if (pullingRef.current) {
          distanceRef.current = 0;
          applyVisualDistance(0, false);
        }
        return;
      }

      if (event.cancelable) {
        event.preventDefault();
      }

      if (!pullingRef.current) {
        pullingRef.current = true;
        setIsDragging(true);
      }

      if (nextDistance >= PULL_THRESHOLD && !crossedThresholdRef.current) {
        crossedThresholdRef.current = true;
        if (typeof navigator !== "undefined" && "vibrate" in navigator) {
          navigator.vibrate(10);
        }
      } else if (nextDistance < PULL_THRESHOLD) {
        crossedThresholdRef.current = false;
      }

      distanceRef.current = nextDistance;
      applyVisualDistance(nextDistance, false);
    }

    function handleTouchEnd() {
      if (!trackingRef.current && !pullingRef.current) {
        return;
      }

      const shouldRefresh =
        pullingRef.current &&
        distanceRef.current >= PULL_THRESHOLD &&
        !disabledRef.current &&
        !refreshingRef.current;

      if (shouldRefresh) {
        trackingRef.current = false;
        pullingRef.current = false;
        refreshingRef.current = true;
        distanceRef.current = PULL_REFRESH_HOLD_DISTANCE;
        setIsDragging(false);
        applyVisualDistance(PULL_REFRESH_HOLD_DISTANCE, true);

        reloadTimeout = window.setTimeout(() => {
          window.location.reload();
        }, 150);
      } else {
        resetDrag();
      }
    }

    element.addEventListener("touchstart", handleTouchStart, { passive: true });
    element.addEventListener("touchmove", handleTouchMove, { passive: false });
    element.addEventListener("touchend", handleTouchEnd, { passive: true });
    element.addEventListener("touchcancel", handleTouchEnd, { passive: true });

    return () => {
      if (reloadTimeout !== undefined) {
        window.clearTimeout(reloadTimeout);
      }
      element.removeEventListener("touchstart", handleTouchStart);
      element.removeEventListener("touchmove", handleTouchMove);
      element.removeEventListener("touchend", handleTouchEnd);
      element.removeEventListener("touchcancel", handleTouchEnd);
    };
  }, []);

  const { m } = useI18n();
  const effectivePhase = disabled && phase !== "refreshing" ? "idle" : phase;

  const label =
    effectivePhase === "refreshing"
      ? m.pullToRefresh.refreshing
      : effectivePhase === "ready"
        ? m.pullToRefresh.release
        : m.pullToRefresh.pull;

  return (
    <div ref={containerRef} className={cn("relative", className)}>
      {/* Floating Pull-to-Refresh indicator */}
      <div
        ref={indicatorRef}
        aria-live="polite"
        className={cn(
          "pointer-events-none fixed inset-x-0 top-14 z-30 flex justify-center lg:hidden",
          !isDragging && "transition-[transform,opacity] duration-200 ease-out"
        )}
        style={{
          opacity: 0,
          transform: "translate3d(0, -16px, 0) scale(0.9)",
        }}
      >
        <div
          className={cn(
            "flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-semibold shadow-md transition-colors",
            effectivePhase === "ready" || effectivePhase === "refreshing"
              ? "border-[var(--accent)]/35 bg-[var(--accent-soft)] text-[var(--accent)]"
              : "border-black/8 bg-[var(--surface)] text-[var(--foreground-muted)] dark:border-white/12"
          )}
        >
          <RefreshCw
            ref={iconRef}
            className={cn(
              "h-3.5 w-3.5 shrink-0",
              effectivePhase === "refreshing" && "animate-spin"
            )}
          />
          <span>{label}</span>
        </div>
      </div>

      {/* Smoothly translated content container */}
      <div
        ref={contentRef}
        className={cn(
          !isDragging && "transition-transform duration-200 ease-out"
        )}
      >
        {children}
      </div>
    </div>
  );
}
