"use client";

import React, { useEffect, useRef } from "react";
import Chart, { type ChartConfiguration } from "chart.js/auto";

Chart.defaults.font.family = '"Manrope", sans-serif';

export interface ResolvedTheme {
  surface: string;
  ink: string;
  muted: string;
  faint: string;
  line: string;
  rule: string;
  accent: string;
  positive: string;
  idle: string;
  warning: string;
  negative: string;
  control: string;
  navySelected: string;
  reducedMotion: boolean;
}

const DEFAULT_THEME: ResolvedTheme = {
  surface: "#181a20",
  ink: "#ffffff",
  muted: "#ffffff",
  faint: "#ffffff",
  line: "#2a2e39",
  rule: "#222630",
  accent: "#d62d4c",
  positive: "#68c9a3",
  idle: "#9ea7b8",
  warning: "#e2b763",
  negative: "#ff8a80",
  control: "#8b90a0",
  navySelected: "#8c2038",
  reducedMotion: false,
};

export function readCssToken(name: string, fallback: string): string {
  if (typeof window === "undefined") return fallback;
  const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return val || fallback;
}

export function withHexAlpha(hex: string, alphaHex: string): string {
  if (/^#[0-9a-fA-F]{6}$/.test(hex)) {
    return `${hex}${alphaHex}`;
  }
  return hex;
}

export function buildTheme(): ResolvedTheme {
  if (typeof window === "undefined") return DEFAULT_THEME;
  return {
    surface: readCssToken("--color-surface", DEFAULT_THEME.surface),
    ink: readCssToken("--color-ink", DEFAULT_THEME.ink),
    muted: readCssToken("--color-muted", DEFAULT_THEME.muted),
    faint: readCssToken("--color-faint", DEFAULT_THEME.faint),
    line: readCssToken("--color-line", DEFAULT_THEME.line),
    rule: readCssToken("--color-rule", DEFAULT_THEME.rule),
    accent: readCssToken("--color-accent", DEFAULT_THEME.accent),
    positive: readCssToken("--color-positive", DEFAULT_THEME.positive),
    idle: readCssToken("--color-idle", DEFAULT_THEME.idle),
    warning: readCssToken("--color-warning", DEFAULT_THEME.warning),
    negative: readCssToken("--color-negative", DEFAULT_THEME.negative),
    control: readCssToken("--color-control", DEFAULT_THEME.control),
    navySelected: readCssToken("--color-navy-selected", DEFAULT_THEME.navySelected),
    reducedMotion:
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false,
  };
}

/** Shared Chart.js canvas wrapper with CSS token theming and lifecycle cleanup. */
export function ChartCanvas({
  ariaLabel,
  buildConfig,
}: {
  ariaLabel: string;
  buildConfig: (theme: ResolvedTheme) => ChartConfiguration;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }
    const theme = buildTheme();
    const config = buildConfig(theme);
    const chart = new Chart(canvas, config);
    chartRef.current = chart;

    return () => {
      chart.destroy();
      if (chartRef.current === chart) {
        chartRef.current = null;
      }
    };
  }, [buildConfig]);

  return <canvas ref={canvasRef} role="img" aria-label={ariaLabel} className="size-full" />;
}
