"use client";

import React from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/components/workspace/common/ThemeProvider";
import { Button } from "@/components/ui";

export interface ThemeToggleProps {
  variant?: "header" | "card";
}

export function ThemeToggle({ variant = "header" }: ThemeToggleProps) {
  const { theme, setTheme, toggleTheme } = useTheme();
  const isDark = theme === "dark";

  if (variant === "card") {
    return (
      <section
        aria-labelledby="appearance-heading"
        className="rounded-xl border border-line bg-surface p-5 md:p-6"
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2
            id="appearance-heading"
            className="text-base font-semibold text-ink"
          >
            Appearance
          </h2>

          <div
            role="group"
            aria-label="Color theme"
            className="grid grid-cols-2 items-center gap-1 rounded-full border border-line bg-canvas p-0.5 sm:inline-flex"
          >
            <Button
              variant={!isDark ? "primary" : "ghost"}
              size="sm"
              aria-pressed={!isDark}
              onClick={() => setTheme("light")}
            >
              <Sun className="size-3.5 shrink-0" aria-hidden="true" />
              <span>Light</span>
            </Button>
            <Button
              variant={isDark ? "primary" : "ghost"}
              size="sm"
              aria-pressed={isDark}
              onClick={() => setTheme("dark")}
            >
              <Moon className="size-3.5 shrink-0" aria-hidden="true" />
              <span>Dark</span>
            </Button>
          </div>
        </div>
      </section>
    );
  }

  const label = isDark ? "Switch to light theme" : "Switch to dark theme";
  return (
    <button
      type="button"
      id="theme-toggle-button"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border border-on-navy/35 bg-on-navy/10 text-on-navy transition-colors duration-150 hover:border-on-navy/70 hover:bg-navy-hover focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-on-navy motion-reduce:transition-none"
    >
      {isDark ? (
        <Sun className="size-5 shrink-0" aria-hidden="true" />
      ) : (
        <Moon className="size-5 shrink-0" aria-hidden="true" />
      )}
    </button>
  );
}
