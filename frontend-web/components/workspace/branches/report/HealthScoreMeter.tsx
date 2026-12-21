"use client";

import React from "react";
import type { BranchHealthScore, BranchHealthTier } from "@/lib/auth/business";
import {
  getReportSheetPalette,
  type ReportThemeMode,
} from "@/components/workspace/branches/report/reportTheme";

export interface HealthScoreMeterProps {
  health: BranchHealthScore;
  theme?: ReportThemeMode;
}

function tierBadgeClass(tier: BranchHealthTier, theme: ReportThemeMode): string {
  const palette = getReportSheetPalette(theme);
  if (tier === "healthy") return palette.badgePositive;
  if (tier === "fair" || tier === "needs_attention") return palette.badgeWarning;
  if (tier === "critical") return palette.badgeNegative;
  return palette.badgeNeutral;
}

function tierStrokeProps(
  tier: BranchHealthTier,
  theme: ReportThemeMode
): { className?: string; stroke?: string } {
  if (theme === "dark") {
    if (tier === "healthy") return { className: "stroke-positive" };
    if (tier === "fair" || tier === "needs_attention") {
      return { className: "stroke-warning" };
    }
    if (tier === "critical") return { className: "stroke-negative" };
    return { className: "stroke-control" };
  }
  const palette = getReportSheetPalette(theme);
  if (tier === "healthy") return { stroke: palette.meterArcPositive };
  if (tier === "fair" || tier === "needs_attention") {
    return { stroke: palette.meterArcWarning };
  }
  if (tier === "critical") return { stroke: palette.meterArcNegative };
  return { stroke: palette.meterArcNeutral };
}

function factorBarFillProps(
  ratio: number,
  theme: ReportThemeMode
): { className?: string; fill?: string } {
  if (theme === "dark") {
    if (ratio >= 0.75) return { className: "fill-positive" };
    if (ratio >= 0.45) return { className: "fill-warning" };
    return { className: "fill-negative" };
  }
  const palette = getReportSheetPalette(theme);
  if (ratio >= 0.75) return { fill: palette.meterArcPositive };
  if (ratio >= 0.45) return { fill: palette.meterArcWarning };
  return { fill: palette.meterArcNegative };
}

const ARC_RADIUS = 72;
const ARC_LENGTH = Math.PI * ARC_RADIUS;

export function HealthScoreMeter({
  health,
  theme = "dark",
}: HealthScoreMeterProps) {
  const palette = getReportSheetPalette(theme);
  const numericScore =
    health.score !== null && Number.isFinite(health.score)
      ? Math.max(0, Math.min(100, Math.round(health.score)))
      : null;

  const progressRatio = numericScore !== null ? numericScore / 100 : 0;
  const dashOffset = ARC_LENGTH * (1 - progressRatio);
  const arcStroke = tierStrokeProps(health.tier, theme);
  const trackStrokeProps =
    theme === "dark"
      ? { className: "stroke-rule" }
      : { stroke: palette.meterArcTrack };
  const trackFillProps =
    theme === "dark"
      ? { className: "fill-rule" }
      : { fill: palette.meterArcTrack };

  return (
    <div
      className={`report-card-avoid-break flex h-full flex-col justify-between rounded-xl border p-4 print:h-full ${palette.card}`}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className={`text-sm font-semibold ${palette.ink}`}>Overall Health</h3>
        <span
          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${tierBadgeClass(
            health.tier,
            theme
          )}`}
        >
          {health.label}
        </span>
      </div>

      <div
        role="meter"
        aria-label="Overall health score"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={numericScore ?? undefined}
        aria-valuetext={
          numericScore !== null ? `${numericScore}% (${health.label})` : health.label
        }
        className="mt-2 flex flex-col items-center"
      >
        <div className="relative flex w-full max-w-52 items-end justify-center pt-1">
          <svg
            viewBox="0 0 180 104"
            className="block h-auto w-full overflow-visible"
            aria-hidden="true"
          >
            <path
              d="M 18 90 A 72 72 0 0 1 162 90"
              fill="none"
              {...trackStrokeProps}
              strokeWidth="12"
              strokeLinecap="round"
            />
            <path
              d="M 18 90 A 72 72 0 0 1 162 90"
              fill="none"
              {...arcStroke}
              strokeWidth="12"
              strokeLinecap="round"
              strokeDasharray={ARC_LENGTH}
              strokeDashoffset={dashOffset}
            />
          </svg>
          <div className="pointer-events-none absolute inset-x-0 bottom-2 flex flex-col items-center">
            <span
              className={`text-3xl font-bold leading-none tabular-nums ${palette.ink}`}
            >
              {numericScore !== null ? `${numericScore}%` : "—"}
            </span>
          </div>
        </div>
      </div>

      {health.factors.length > 0 && (
        <dl className="mt-3 space-y-2" aria-label="Health score factors">
          {health.factors.map((factor) => {
            const factorScore = factor.score;
            const pct =
              factorScore !== null && factor.max_score > 0
                ? Math.max(0, Math.min(100, (factorScore / factor.max_score) * 100))
                : 0;
            const ratio =
              factorScore !== null && factor.max_score > 0
                ? factorScore / factor.max_score
                : 0;
            return (
              <div key={factor.key} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <dt className={`font-medium ${palette.muted}`}>{factor.label}</dt>
                  <dd className={`font-semibold tabular-nums ${palette.ink}`}>
                    {factorScore !== null ? `${factorScore}/${factor.max_score}` : "—"}
                  </dd>
                </div>
                <svg
                  viewBox="0 0 100 6"
                  preserveAspectRatio="none"
                  className="block h-1.5 w-full overflow-hidden rounded-full"
                  aria-hidden="true"
                >
                  <rect
                    x="0"
                    y="0"
                    width="100"
                    height="6"
                    rx="3"
                    {...trackFillProps}
                  />
                  {factorScore !== null && pct > 0 && (
                    <rect
                      x="0"
                      y="0"
                      width={pct}
                      height="6"
                      rx="3"
                      {...factorBarFillProps(ratio, theme)}
                    />
                  )}
                </svg>
              </div>
            );
          })}
        </dl>
      )}
    </div>
  );
}
