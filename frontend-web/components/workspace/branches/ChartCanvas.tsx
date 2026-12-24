"use client";

import React, { useEffect, useRef, useState } from "react";
import Chart, { type ChartConfiguration, type Plugin } from "chart.js/auto";

Chart.defaults.font.family = '"Manrope", sans-serif';

export interface ResolvedTheme {
  surface: string;
  canvasBg?: string;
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
  themeOverride,
  printLayout,
  className = "",
}: {
  ariaLabel: string;
  buildConfig: (theme: ResolvedTheme) => ChartConfiguration;
  themeOverride?: Partial<ResolvedTheme>;
  printLayout?: "half" | "full";
  className?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartRef = useRef<Chart | null>(null);
  const [themeRevision, setThemeRevision] = useState(0);

  useEffect(() => {
    if (themeOverride || typeof document === "undefined" || typeof MutationObserver === "undefined") {
      return;
    }
    const observer = new MutationObserver(() => {
      setThemeRevision((prev) => prev + 1);
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, [themeOverride]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (chartRef.current) {
      chartRef.current.destroy();
      chartRef.current = null;
    }
    const baseTheme = buildTheme();
    const theme = themeOverride ? { ...baseTheme, ...themeOverride } : baseTheme;
    const config = buildConfig(theme);
    const plugins: Plugin[] = [...(config.plugins ?? [])];
    if (theme.canvasBg) {
      const fillColor = theme.canvasBg;
      plugins.push({
        id: "spinsenseCanvasBackground",
        beforeDraw(chartInstance) {
          const { ctx, canvas: targetCanvas } = chartInstance;
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.fillStyle = fillColor;
          ctx.fillRect(0, 0, targetCanvas.width, targetCanvas.height);
          ctx.restore();
        },
      });
    }
    const mergedConfig: ChartConfiguration = {
      ...config,
      plugins,
      options: {
        ...config.options,
        animation: theme.reducedMotion ? false : config.options?.animation,
        plugins: {
          ...config.options?.plugins,
          tooltip: {
            backgroundColor: theme.surface,
            borderColor: theme.line,
            borderWidth: 1,
            titleColor: theme.ink,
            bodyColor: theme.muted,
            padding: 10,
            cornerRadius: 8,
            ...config.options?.plugins?.tooltip,
          },
        },
      },
    };
    const chart = new Chart(canvas, mergedConfig);
    chartRef.current = chart;

    const initialResponsive = config.options?.responsive ?? true;
    const enablePrintListeners = printLayout !== undefined;
    const prepareForPrint = () => {
      if (chartRef.current !== chart) return;
      chart.options.responsive = false;
      if (printLayout === "full") {
        chart.resize(1000, 240);
      } else if (printLayout === "half") {
        chart.resize(484, 240);
      } else {
        chart.resize();
      }
      chart.update("none");
    };
    const restoreAfterPrint = () => {
      if (chartRef.current !== chart) return;
      chart.options.responsive = initialResponsive;
      chart.resize();
      chart.update("none");
    };
    const handlePrintMediaChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        prepareForPrint();
      } else {
        restoreAfterPrint();
      }
    };
    const printMediaQuery = enablePrintListeners ? window.matchMedia?.("print") : undefined;
    if (enablePrintListeners) {
      window.addEventListener("spinsense:prepare-print", prepareForPrint);
      window.addEventListener("beforeprint", prepareForPrint);
      window.addEventListener("afterprint", restoreAfterPrint);
      printMediaQuery?.addEventListener?.("change", handlePrintMediaChange);
    }

    return () => {
      if (enablePrintListeners) {
        window.removeEventListener("spinsense:prepare-print", prepareForPrint);
        window.removeEventListener("beforeprint", prepareForPrint);
        window.removeEventListener("afterprint", restoreAfterPrint);
        printMediaQuery?.removeEventListener?.("change", handlePrintMediaChange);
      }
      chart.destroy();
      if (chartRef.current === chart) {
        chartRef.current = null;
      }
    };
  }, [buildConfig, printLayout, themeOverride, themeRevision]);

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={ariaLabel}
      className={`block size-full ${className}`.trim()}
    />
  );
}
