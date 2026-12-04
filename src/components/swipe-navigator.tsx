"use client";

import { useEffect, useRef, type ReactNode } from "react";
import {
  computeSwipeVisualOffset,
  isWithinOsEdgeZone,
  resolveSwipeAxis,
  shouldCommitHorizontalSwipe,
  type SwipeAxis,
} from "@bodhi/core/navigation";
import type { NavigationTransition } from "@/components/navigation-provider";
import { cn } from "@/lib/utils";

interface SwipeNavigatorProps {
  children: ReactNode;
  disabled?: boolean;
  canSwipeRight: boolean;
  canSwipeLeft: boolean;
  transition?: NavigationTransition;
  transitionNonce?: number;
  onSwipeRight: () => void;
  onSwipeLeft: () => void;
  onSwipingChange?: (swiping: boolean) => void;
  className?: string;
}

const INTERACTIVE_EXCLUSION_SELECTOR =
  'input, textarea, select, [contenteditable="true"], [data-no-swipe="true"]';

function isInteractiveSwipeExclusion(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest(INTERACTIVE_EXCLUSION_SELECTOR));
}

function hasOverflowingHorizontalScroller(
  target: EventTarget | null,
  boundary: HTMLElement | null
): boolean {
  if (!(target instanceof Element)) return false;

  let current: Element | null = target;
  while (
    current &&
    current !== boundary &&
    current !== document.body &&
    current !== document.documentElement
  ) {
    if (current instanceof HTMLElement) {
      const style = window.getComputedStyle(current);
      const overflowX = style.overflowX;
      if (
        (overflowX === "auto" || overflowX === "scroll") &&
        current.scrollWidth > current.clientWidth + 2
      ) {
        return true;
      }
    }
    current = current.parentElement;
  }

  return false;
}

export function SwipeNavigator({
  children,
  disabled = false,
  canSwipeRight,
  canSwipeLeft,
  transition = "none",
  transitionNonce = 0,
  onSwipeRight,
  onSwipeLeft,
  onSwipingChange,
  className,
}: SwipeNavigatorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  const disabledRef = useRef(disabled);
  const canSwipeRightRef = useRef(canSwipeRight);
  const canSwipeLeftRef = useRef(canSwipeLeft);
  const onSwipeRightRef = useRef(onSwipeRight);
  const onSwipeLeftRef = useRef(onSwipeLeft);
  const onSwipingChangeRef = useRef(onSwipingChange);

  useEffect(() => {
    disabledRef.current = disabled;
  }, [disabled]);

  useEffect(() => {
    canSwipeRightRef.current = canSwipeRight;
    canSwipeLeftRef.current = canSwipeLeft;
  }, [canSwipeLeft, canSwipeRight]);

  useEffect(() => {
    onSwipeRightRef.current = onSwipeRight;
    onSwipeLeftRef.current = onSwipeLeft;
    onSwipingChangeRef.current = onSwipingChange;
  }, [onSwipeLeft, onSwipeRight, onSwipingChange]);

  // Trigger subtle directional entrance animation after swipe commits without leaving a sticky transform
  useEffect(() => {
    if (transition === "none" || transitionNonce === 0) return;
    const content = contentRef.current;
    if (!content) return;

    const animClass =
      transition === "slide-from-right"
        ? "animate-bodhi-slide-from-right"
        : "animate-bodhi-slide-from-left";

    content.classList.remove(
      "animate-bodhi-slide-from-right",
      "animate-bodhi-slide-from-left"
    );

    let raf1 = 0;
    let raf2 = 0;
    let timer: number | undefined;

    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        content.classList.add(animClass);
        timer = window.setTimeout(() => {
          content.classList.remove(animClass);
        }, 220);
      });
    });

    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      if (timer !== undefined) window.clearTimeout(timer);
      content.classList.remove(animClass);
    };
  }, [transition, transitionNonce]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let tracking = false;
    let axis: SwipeAxis = "pending";
    let startX = 0;
    let startY = 0;
    let lastDeltaX = 0;
    let startTime = 0;
    let startTarget: EventTarget | null = null;
    let settleTimer: number | undefined;

    function clearInlineTransform() {
      if (settleTimer !== undefined) {
        window.clearTimeout(settleTimer);
        settleTimer = undefined;
      }
      const content = contentRef.current;
      if (content) {
        content.style.transition = "";
        content.style.transform = "";
        content.style.willChange = "";
      }
    }

    function springBackTransform() {
      const content = contentRef.current;
      if (!content) return;
      content.style.transition =
        "transform 200ms cubic-bezier(0.22, 1, 0.36, 1)";
      content.style.transform = "translate3d(0, 0, 0)";
      settleTimer = window.setTimeout(() => {
        clearInlineTransform();
      }, 210);
    }

    function resetTracking(shouldSpringBack: boolean) {
      const wasHorizontal = axis === "horizontal";
      tracking = false;
      axis = "pending";
      lastDeltaX = 0;
      startTarget = null;
      if (wasHorizontal) {
        onSwipingChangeRef.current?.(false);
        if (shouldSpringBack) {
          springBackTransform();
        } else {
          clearInlineTransform();
        }
      }
    }

    function handleTouchStart(event: TouchEvent) {
      if (
        disabledRef.current ||
        event.touches.length !== 1 ||
        (!canSwipeLeftRef.current && !canSwipeRightRef.current)
      ) {
        return;
      }

      if (document.body.style.overflow === "hidden") {
        return;
      }

      const touch = event.touches[0];
      // Preserve iOS Safari & Android native OS edge back/forward gestures
      if (isWithinOsEdgeZone(touch.clientX, window.innerWidth)) {
        return;
      }

      if (isInteractiveSwipeExclusion(event.target)) {
        return;
      }

      clearInlineTransform();
      tracking = true;
      axis = "pending";
      startX = touch.clientX;
      startY = touch.clientY;
      lastDeltaX = 0;
      startTime = Date.now();
      startTarget = event.target;
    }

    function handleTouchMove(event: TouchEvent) {
      if (!tracking || disabledRef.current) {
        if (axis === "horizontal") {
          resetTracking(true);
        } else {
          tracking = false;
        }
        return;
      }

      if (event.touches.length !== 1) {
        resetTracking(true);
        return;
      }

      const touch = event.touches[0];
      const deltaX = touch.clientX - startX;
      const deltaY = touch.clientY - startY;

      if (axis === "pending") {
        const resolved = resolveSwipeAxis(deltaX, deltaY);
        if (resolved === "pending") return;

        if (resolved === "vertical") {
          tracking = false;
          startTarget = null;
          return;
        }

        // Respect horizontally scrollable elements (presets strip, tag filters)
        if (hasOverflowingHorizontalScroller(startTarget, container)) {
          tracking = false;
          startTarget = null;
          return;
        }

        axis = "horizontal";
        onSwipingChangeRef.current?.(true);
      }

      if (event.cancelable) {
        event.preventDefault();
      }

      lastDeltaX = deltaX;
      const width = container?.clientWidth || window.innerWidth || 390;
      const visualOffset = computeSwipeVisualOffset(
        deltaX,
        canSwipeRightRef.current,
        canSwipeLeftRef.current,
        width
      );

      const content = contentRef.current;
      if (content) {
        content.style.transition = "none";
        content.style.willChange = "transform";
        content.style.transform = `translate3d(${visualOffset.toFixed(1)}px, 0, 0)`;
      }
    }

    function handleTouchEnd(event: TouchEvent) {
      if (!tracking) return;

      if (axis !== "horizontal") {
        tracking = false;
        axis = "pending";
        startTarget = null;
        return;
      }

      const deltaX = lastDeltaX;
      const durationMs = Math.max(1, Date.now() - startTime);
      const width = container?.clientWidth || window.innerWidth || 390;
      const isCancelled = event.type === "touchcancel";

      const committed = isCancelled
        ? null
        : shouldCommitHorizontalSwipe({
            deltaX,
            durationMs,
            containerWidth: width,
            canSwipeRight: canSwipeRightRef.current,
            canSwipeLeft: canSwipeLeftRef.current,
          });

      if (committed) {
        resetTracking(false);
        try {
          if (typeof navigator !== "undefined" && "vibrate" in navigator) {
            navigator.vibrate(8);
          }
        } catch {
          // Ignore vibration permission or unsupported platform errors
        }
        if (committed === "right") {
          onSwipeRightRef.current();
        } else {
          onSwipeLeftRef.current();
        }
      } else {
        resetTracking(true);
      }
    }

    container.addEventListener("touchstart", handleTouchStart, { passive: true });
    container.addEventListener("touchmove", handleTouchMove, { passive: false });
    container.addEventListener("touchend", handleTouchEnd, { passive: true });
    container.addEventListener("touchcancel", handleTouchEnd, {
      passive: true,
    });

    return () => {
      clearInlineTransform();
      container.removeEventListener("touchstart", handleTouchStart);
      container.removeEventListener("touchmove", handleTouchMove);
      container.removeEventListener("touchend", handleTouchEnd);
      container.removeEventListener("touchcancel", handleTouchEnd);
    };
  }, []);

  return (
    <div ref={containerRef} className={cn("flex flex-1 flex-col", className)}>
      <div ref={contentRef} className="flex flex-1 flex-col">
        {children}
      </div>
    </div>
  );
}
