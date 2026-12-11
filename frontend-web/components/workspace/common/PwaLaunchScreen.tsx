"use client";

import React, { useEffect, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import { isStandalonePwa } from "@/components/workspace/notifications/pushClient";

export const PWA_LAUNCH_STORAGE_KEY = "spinsense_pwa_launch_seen";

export interface PwaLaunchScreenProps {
  /** Overrides standalone/session checks for deterministic unit rendering. */
  forceShow?: boolean;
}

let dismissedInMemory = false;
const splashListeners = new Set<() => void>();

function notifySplashListeners(): void {
  for (const listener of splashListeners) {
    listener();
  }
}

function subscribeSplash(listener: () => void): () => void {
  splashListeners.add(listener);
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {
      splashListeners.delete(listener);
    };
  }
  const media = window.matchMedia("(display-mode: standalone)");
  const handleChange = () => listener();
  if (typeof media.addEventListener === "function") {
    media.addEventListener("change", handleChange);
    return () => {
      splashListeners.delete(listener);
      media.removeEventListener("change", handleChange);
    };
  }
  return () => {
    splashListeners.delete(listener);
  };
}

function readSessionSeen(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      window.sessionStorage.getItem(PWA_LAUNCH_STORAGE_KEY) === "1"
    );
  } catch {
    return false;
  }
}

function markSessionSeen(): void {
  try {
    if (typeof window !== "undefined") {
      window.sessionStorage.setItem(PWA_LAUNCH_STORAGE_KEY, "1");
    }
  } catch {
    // Ignore storage errors in restricted browsing contexts.
  }
}

/**
 * Determine whether the cold standalone PWA launch overlay should display.
 */
export function shouldShowPwaLaunchSplash({
  standalone,
  seenInSession,
}: {
  standalone: boolean;
  seenInSession: boolean;
}): boolean {
  return standalone && !seenInSession;
}

function getClientSplashSnapshot(): boolean {
  if (dismissedInMemory) return false;
  return shouldShowPwaLaunchSplash({
    standalone: isStandalonePwa(),
    seenInSession: readSessionSeen(),
  });
}

function getServerSplashSnapshot(): boolean {
  return false;
}

/**
 * Standalone-only launch splash displaying the SpinSense logo and "SpinSense Operator" title.
 */
export function PwaLaunchScreen({ forceShow = false }: PwaLaunchScreenProps) {
  const storeVisible = useSyncExternalStore(
    subscribeSplash,
    getClientSplashSnapshot,
    getServerSplashSnapshot,
  );
  const [fading, setFading] = useState(false);
  const visible = forceShow || storeVisible;

  useEffect(() => {
    if (!storeVisible || forceShow || typeof window === "undefined") return;
    const reducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const displayMs = reducedMotion ? 350 : 850;

    const fadeTimer = window.setTimeout(() => {
      setFading(true);
    }, displayMs);

    const hideTimer = window.setTimeout(() => {
      markSessionSeen();
      dismissedInMemory = true;
      notifySplashListeners();
    }, displayMs + 200);

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(hideTimer);
    };
  }, [storeVisible, forceShow]);

  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="SpinSense Operator"
      className={`fixed inset-0 z-50 flex flex-col items-center justify-center bg-canvas px-6 text-center text-ink transition-opacity duration-200 motion-reduce:transition-none ${
        fading ? "pointer-events-none opacity-0" : "opacity-100"
      }`}
    >
      <Image
        src="/branding/spinsense.svg"
        alt=""
        width={96}
        height={96}
        unoptimized
        priority
        aria-hidden="true"
        className="size-20 shrink-0 rounded-full sm:size-24"
      />
      <p className="mt-5 max-w-xs break-words font-display text-xl font-bold leading-snug tracking-wide text-ink sm:max-w-md sm:text-2xl">
        SpinSense Operator
      </p>
    </div>
  );
}
