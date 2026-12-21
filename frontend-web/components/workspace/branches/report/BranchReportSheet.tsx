"use client";

import React from "react";
import type { BranchReportPayload } from "@/lib/auth/business";
import { HealthScoreMeter } from "@/components/workspace/branches/report/HealthScoreMeter";
import {
  DEFAULT_ENABLED_MODULES,
  ReportModuleGrid,
  type ReportModuleKey,
} from "@/components/workspace/branches/report/ReportModuleGrid";
import {
  getReportSheetPalette,
  type ReportThemeMode,
} from "@/components/workspace/branches/report/reportTheme";

function formatGeneratedTimestamp(isoValue: string): string {
  const parsed = new Date(isoValue);
  if (Number.isNaN(parsed.getTime())) return isoValue;
  try {
    return new Intl.DateTimeFormat("en-MY", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Kuala_Lumpur",
    }).format(parsed);
  } catch {
    return parsed.toISOString();
  }
}

export interface BranchReportSheetProps {
  report: BranchReportPayload;
  theme: ReportThemeMode;
  organizationNameFallback?: string;
  enabledModules?: Record<ReportModuleKey, boolean>;
  loading?: boolean;
}

/** Shared A4 Landscape printable executive report sheet used by BranchReportModal and /reports/print. */
export function BranchReportSheet({
  report,
  theme,
  organizationNameFallback,
  enabledModules = DEFAULT_ENABLED_MODULES,
  loading = false,
}: BranchReportSheetProps) {
  const palette = getReportSheetPalette(theme);
  const viewingAllBranches = report.scope === "all";

  return (
    <>
      <div
        className={`report-card-avoid-break border-b pb-4 ${palette.headerDivider} print:rounded-xl print:border print:p-4 ${
          theme === "dark"
            ? "print:border-line print:bg-surface"
            : "print:border-slate-300 print:bg-white"
        }`}
      >
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between print:flex-row print:items-end print:justify-between">
          <h1 className={`text-xl font-bold tracking-tight sm:text-2xl ${palette.ink}`}>
            {report.organization_name || organizationNameFallback || "SpinSense Organization"}
          </h1>
          <span className={`text-xs font-semibold ${palette.accentText}`}>
            Operational Performance Report
          </span>
        </div>

        <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 print:grid-cols-4">
          <div className="min-w-0">
            <dt className={`text-xs font-medium ${palette.faint}`}>Scope</dt>
            <dd className={`mt-0.5 text-sm font-semibold ${palette.ink}`}>
              {report.scope_label || "All Branches"}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className={`text-xs font-medium ${palette.faint}`}>Timeframe</dt>
            <dd className={`mt-0.5 text-sm font-semibold ${palette.ink}`}>
              {report.period_label}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className={`text-xs font-medium ${palette.faint}`}>Generated (MYT)</dt>
            <dd className={`mt-0.5 text-sm font-semibold tabular-nums ${palette.ink}`}>
              {report.generated_at ? formatGeneratedTimestamp(report.generated_at) : "—"}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className={`text-xs font-medium ${palette.faint}`}>Data basis</dt>
            <dd className={`mt-0.5 text-sm font-semibold ${palette.ink}`}>
              Estimated from recorded cycles
            </dd>
          </div>
        </dl>
      </div>

      <div className="report-card-avoid-break grid grid-cols-1 gap-4 md:grid-cols-12 print:grid-cols-12 print:gap-4">
        <div className="md:col-span-5 lg:col-span-4 xl:col-span-3 print:col-span-4">
          <HealthScoreMeter health={report.health} theme={theme} />
        </div>

        <section
          aria-label="Executive health inference"
          className={`report-card-avoid-break flex flex-col justify-between rounded-xl border p-4 sm:p-5 md:col-span-7 lg:col-span-8 xl:col-span-9 print:col-span-8 ${palette.card}`}
        >
          <div className="flex flex-1 flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className={`text-sm font-semibold ${palette.ink}`}>
                Executive breakdown
              </h3>
              {report.health.score !== null && report.narrative.source === "llm" && (
                <span
                  className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${palette.badgePositive}`}
                >
                  {report.narrative.model || "Open-source LLM"}
                </span>
              )}
            </div>

            {report.health.score === null ? (
              <div className="flex flex-1 items-center justify-center py-6 text-center">
                <p
                  className={`text-sm transition-opacity duration-150 ${
                    loading ? "opacity-60" : ""
                  } ${palette.muted}`}
                >
                  No data available.
                </p>
              </div>
            ) : (
              <p
                className={`mt-3 w-full text-sm leading-relaxed transition-opacity duration-150 sm:text-base ${
                  loading ? "opacity-60" : ""
                } ${palette.ink}`}
              >
                {report.narrative.summary}
              </p>
            )}
          </div>

          <dl className={`mt-4 border-t pt-3 ${palette.borderRule}`}>
            <div className="min-w-0">
              <dt className={`text-xs font-medium ${palette.faint}`}>
                Scoring model
              </dt>
              <dd className={`mt-0.5 text-xs ${palette.muted}`}>
                {report.health.formula_summary}
              </dd>
            </div>
          </dl>
        </section>
      </div>

      <ReportModuleGrid
        analytics={report.analytics}
        viewingAllBranches={viewingAllBranches}
        enabledModules={enabledModules}
        theme={theme}
        printable={true}
      />
    </>
  );
}
