"use client";

import React, { useMemo, useState } from "react";
import type { ChartConfiguration } from "chart.js/auto";
import type { BranchOverviewAnalytics } from "@/lib/auth/business";
import {
  ChartCanvas,
  type ResolvedTheme,
} from "@/components/workspace/branches/ChartCanvas";
import {
  buildComplaintsChartConfig,
  buildHourlyDemandChartConfig,
  buildIncidentSeverityChartConfig,
  buildMachineMetricsChartConfig,
  buildRevenueLineChartConfig,
  selectRevenueSeriesValues,
} from "@/components/workspace/branches/PerformanceChart";
import { Button } from "@/components/ui";
import {
  buildBranchComparisonDonutConfig,
  buildBranchReliabilityComboConfig,
  buildProgramMixDonutConfig,
  type BranchComparisonView,
} from "@/components/workspace/branches/BusinessInsightsSections";
import {
  getReportSheetPalette,
  REPORT_LIGHT_CHART_THEME,
  type ReportThemeMode,
} from "@/components/workspace/branches/report/reportTheme";

export type ReportModuleKey =
  | "kpi_summary"
  | "revenue_trend"
  | "branch_comparison"
  | "branch_reliability"
  | "machine_performance"
  | "program_mix"
  | "peak_hours"
  | "cycle_reliability"
  | "incident_metrics"
  | "customer_complaints";

export interface ReportModuleDefinition {
  key: ReportModuleKey;
  label: string;
  scope: "both" | "all_only" | "single_only";
  layout: "full" | "half";
}

export const REPORT_MODULE_DEFINITIONS: ReadonlyArray<ReportModuleDefinition> = [
  { key: "kpi_summary", label: "KPI Summary", scope: "both", layout: "full" },
  { key: "revenue_trend", label: "Estimated Revenue", scope: "both", layout: "half" },
  {
    key: "branch_comparison",
    label: "Branch Comparison",
    scope: "all_only",
    layout: "half",
  },
  {
    key: "branch_reliability",
    label: "Branch Reliability",
    scope: "all_only",
    layout: "half",
  },
  {
    key: "machine_performance",
    label: "Machine Performance",
    scope: "single_only",
    layout: "half",
  },
  { key: "program_mix", label: "Program Mix", scope: "both", layout: "half" },
  { key: "peak_hours", label: "Peak Hours", scope: "both", layout: "half" },
  {
    key: "cycle_reliability",
    label: "Cycle Reliability",
    scope: "both",
    layout: "half",
  },
  {
    key: "incident_metrics",
    label: "Incident Metrics",
    scope: "both",
    layout: "half",
  },
  {
    key: "customer_complaints",
    label: "Customer Reports",
    scope: "both",
    layout: "half",
  },
];

export const DEFAULT_ENABLED_MODULES: Record<ReportModuleKey, boolean> = {
  kpi_summary: true,
  revenue_trend: true,
  branch_comparison: true,
  branch_reliability: true,
  machine_performance: true,
  program_mix: true,
  peak_hours: true,
  cycle_reliability: true,
  incident_metrics: true,
  customer_complaints: true,
};

export function getVisibleModuleDefinitions(
  viewingAllBranches: boolean
): ReportModuleDefinition[] {
  return REPORT_MODULE_DEFINITIONS.filter((def) => {
    if (def.scope === "both") return true;
    return viewingAllBranches
      ? def.scope === "all_only"
      : def.scope === "single_only";
  });
}

export interface ReportLayoutSlot {
  key: ReportModuleKey;
  label: string;
  colSpanClass: "lg:col-span-12" | "lg:col-span-6";
}

/**
 * Arrange enabled statistic cards across a 12-track landscape grid so
 * half-width modules pair cleanly and any odd trailing module spans full width.
 */
export function computeReportModuleLayout(
  enabledModules: Record<ReportModuleKey, boolean>,
  viewingAllBranches: boolean
): ReportLayoutSlot[] {
  const active = getVisibleModuleDefinitions(viewingAllBranches).filter(
    (def) => enabledModules[def.key] !== false
  );
  const halfKeys = active.filter((def) => def.layout === "half").map((d) => d.key);
  const trailingOddHalfKey =
    halfKeys.length % 2 === 1 ? halfKeys[halfKeys.length - 1] : null;

  return active.map((def) => ({
    key: def.key,
    label: def.label,
    colSpanClass:
      def.layout === "full" || def.key === trailingOddHalfKey
        ? "lg:col-span-12"
        : "lg:col-span-6",
  }));
}

export interface ReportModuleGridProps {
  analytics: BranchOverviewAnalytics;
  viewingAllBranches: boolean;
  enabledModules: Record<ReportModuleKey, boolean>;
  theme: ReportThemeMode;
}

type MachineReportMetric = "cycles" | "breakdowns" | "revenue";

export function ReportModuleGrid({
  analytics,
  viewingAllBranches,
  enabledModules,
  theme,
}: ReportModuleGridProps) {
  const palette = getReportSheetPalette(theme);
  const chartThemeOverride =
    theme === "light" ? REPORT_LIGHT_CHART_THEME : undefined;

  const [branchMetric, setBranchMetric] =
    useState<BranchComparisonView>("revenue");
  const [machineMetric, setMachineMetric] =
    useState<MachineReportMetric>("cycles");

  const slots = useMemo(
    () => computeReportModuleLayout(enabledModules, viewingAllBranches),
    [enabledModules, viewingAllBranches]
  );

  const summary = analytics.summary;
  const incidentMetrics = analytics.incident_metrics;
  const unresolvedIncidents =
    (incidentMetrics?.open_count ?? 0) +
    (incidentMetrics?.acknowledged_count ?? 0);
  const totalComplaints = analytics.complaints.total ?? 0;
  const activeComplaints = analytics.complaints.active_count ?? 0;
  const resolvedComplaints = analytics.complaints.resolved_count ?? 0;

  const revenueView = useMemo(
    () => selectRevenueSeriesValues(analytics),
    [analytics]
  );

  const revenueChartConfig = useMemo(() => {
    return (resolved: ResolvedTheme): ChartConfiguration =>
      buildRevenueLineChartConfig(
        analytics.revenue_series,
        revenueView,
        analytics.granularity,
        resolved,
        { showXAxisTitle: false }
      );
  }, [analytics.granularity, analytics.revenue_series, revenueView]);

  const branchBreakdown = useMemo(
    () => analytics.branch_breakdown ?? [],
    [analytics.branch_breakdown]
  );
  const branchComparisonConfig = useMemo(
    () => (resolved: ResolvedTheme) =>
      buildBranchComparisonDonutConfig(
        branchBreakdown,
        branchMetric,
        resolved
      ) as ChartConfiguration,
    [branchBreakdown, branchMetric]
  );

  const branchReliability = useMemo(
    () => analytics.branch_reliability ?? [],
    [analytics.branch_reliability]
  );
  const reliabilityConfig = useMemo(
    () => (resolved: ResolvedTheme) =>
      buildBranchReliabilityComboConfig(branchReliability, resolved),
    [branchReliability]
  );
  const totalReliabilityIncidents = useMemo(
    () => branchReliability.reduce((sum, item) => sum + item.total_incidents, 0),
    [branchReliability]
  );

  const programBreakdown = useMemo(
    () => analytics.program_breakdown ?? [],
    [analytics.program_breakdown]
  );
  const programMixConfig = useMemo(
    () => (resolved: ResolvedTheme) =>
      buildProgramMixDonutConfig(
        programBreakdown,
        resolved,
        "cycles"
      ) as ChartConfiguration,
    [programBreakdown]
  );

  const hourlyDemand = useMemo(
    () => analytics.hourly_demand ?? [],
    [analytics.hourly_demand]
  );
  const peakHourLabel = useMemo(() => {
    let best: { hour_label: string; completed_cycles: number } | null = null;
    for (const pt of hourlyDemand) {
      if (!best || pt.completed_cycles > best.completed_cycles) {
        best = pt;
      }
    }
    return best && best.completed_cycles > 0 ? best.hour_label : null;
  }, [hourlyDemand]);
  const hourlyConfig = useMemo(() => {
    return (resolved: ResolvedTheme): ChartConfiguration =>
      buildHourlyDemandChartConfig(hourlyDemand, resolved);
  }, [hourlyDemand]);

  const orderedMachines = useMemo(() => {
    if (machineMetric !== "breakdowns") return analytics.machines;
    return [...analytics.machines].sort((a, b) => {
      const diff = (b.breakdown_count ?? 0) - (a.breakdown_count ?? 0);
      if (diff !== 0) return diff;
      return (a.label || a.source_id).localeCompare(b.label || b.source_id);
    });
  }, [analytics.machines, machineMetric]);

  const machineConfig = useMemo(() => {
    return (resolved: ResolvedTheme): ChartConfiguration =>
      buildMachineMetricsChartConfig(
        orderedMachines,
        analytics.programs,
        machineMetric,
        resolved,
        { stackProgramCycles: false }
      );
  }, [analytics.programs, machineMetric, orderedMachines]);

  const incidentSeries = useMemo(
    () => incidentMetrics?.series ?? [],
    [incidentMetrics?.series]
  );
  const incidentChartConfig = useMemo(() => {
    return (resolved: ResolvedTheme): ChartConfiguration =>
      buildIncidentSeverityChartConfig(incidentSeries, resolved);
  }, [incidentSeries]);

  const complaintsChartConfig = useMemo(
    () => (resolved: ResolvedTheme) =>
      buildComplaintsChartConfig(
        analytics.complaints,
        analytics.granularity,
        resolved
      ),
    [analytics.complaints, analytics.granularity]
  );

  if (slots.length === 0) {
    return (
      <div
        className={`rounded-xl border p-6 text-center text-sm ${palette.card} ${palette.muted}`}
      >
        All statistic modules are hidden. Enable one or more sections above to display charts in the report.
      </div>
    );
  }

  const cycleOutcomes = analytics.cycle_outcomes ?? {
    completed: 0,
    stopped: 0,
    faulted: 0,
    interrupted: 0,
    total: 0,
    completion_rate_pct: null,
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {slots.map((slot) => {
        if (slot.key === "kpi_summary") {
          return (
            <div key={slot.key} className={slot.colSpanClass}>
              <dl
                aria-label="Report KPI summary"
                className="report-card-avoid-break grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
              >
                <div className={`min-w-0 rounded-xl border p-3.5 ${palette.card}`}>
                  <dt className={`text-xs font-medium ${palette.muted}`}>
                    Est. revenue
                  </dt>
                  <dd
                    className={`mt-1 text-lg font-bold tabular-nums sm:text-xl ${palette.ink}`}
                  >
                    RM {Number(summary.estimated_revenue_myr || 0).toFixed(2)}
                  </dd>
                </div>
                <div className={`min-w-0 rounded-xl border p-3.5 ${palette.card}`}>
                  <dt className={`text-xs font-medium ${palette.muted}`}>
                    Completed cycles
                  </dt>
                  <dd
                    className={`mt-1 text-lg font-bold tabular-nums sm:text-xl ${palette.ink}`}
                  >
                    {summary.completed_cycles}
                  </dd>
                </div>
                <div className={`min-w-0 rounded-xl border p-3.5 ${palette.card}`}>
                  <dt className={`text-xs font-medium ${palette.muted}`}>
                    Total runtime
                  </dt>
                  <dd
                    className={`mt-1 text-lg font-bold tabular-nums sm:text-xl ${palette.ink}`}
                  >
                    {Number(summary.running_minutes || 0).toFixed(1)} min
                  </dd>
                </div>
                <div className={`min-w-0 rounded-xl border p-3.5 ${palette.card}`}>
                  <dt className={`text-xs font-medium ${palette.muted}`}>
                    Incidents
                  </dt>
                  <dd
                    className={`mt-1 text-lg font-bold tabular-nums sm:text-xl ${
                      (incidentMetrics?.total_incidents ?? 0) > 0
                        ? palette.warningText
                        : palette.ink
                    }`}
                  >
                    {incidentMetrics?.total_incidents ?? summary.incidents_total ?? 0}
                  </dd>
                </div>
                <div className={`col-span-2 min-w-0 rounded-xl border p-3.5 sm:col-span-1 ${palette.card}`}>
                  <dt className={`text-xs font-medium ${palette.muted}`}>
                    Customer reports
                  </dt>
                  <dd
                    className={`mt-1 text-lg font-bold tabular-nums sm:text-xl ${
                      activeComplaints > 0 ? palette.warningText : palette.ink
                    }`}
                  >
                    {totalComplaints}
                  </dd>
                </div>
              </dl>
            </div>
          );
        }

        if (slot.key === "revenue_trend") {
          return (
            <section
              key={slot.key}
              className={`report-card-avoid-break rounded-xl border p-4 ${palette.card} ${slot.colSpanClass}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className={`text-sm font-semibold ${palette.ink}`}>
                  {revenueView.heading}
                </h3>
                <span className={`text-xs font-medium tabular-nums ${palette.muted}`}>
                  RM {Number(summary.estimated_revenue_myr || 0).toFixed(2)}
                </span>
              </div>
              <div className="mt-3 h-52 w-full min-w-0">
                {analytics.revenue_series.length === 0 ? (
                  <div
                    className={`flex h-full items-center justify-center rounded-lg border p-4 text-center text-sm ${palette.emptyBox}`}
                  >
                    No revenue intervals recorded yet.
                  </div>
                ) : (
                  <ChartCanvas
                    ariaLabel="Estimated revenue trend chart"
                    buildConfig={revenueChartConfig}
                    themeOverride={chartThemeOverride}
                  />
                )}
              </div>
            </section>
          );
        }

        if (slot.key === "branch_comparison") {
          const hasBranchActivity = branchBreakdown.some((item) =>
            branchMetric === "revenue"
              ? Number(item.estimated_revenue_myr || 0) > 0
              : item.completed_cycles > 0
          );
          return (
            <section
              key={slot.key}
              className={`report-card-avoid-break rounded-xl border p-4 ${palette.card} ${slot.colSpanClass}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className={`text-sm font-semibold ${palette.ink}`}>
                  Branch Activity Comparison
                </h3>
                <div
                  role="group"
                  aria-label="Report branch comparison metric"
                  className="report-no-print flex flex-wrap gap-1.5"
                >
                  {(
                    [
                      ["revenue", "Revenue"],
                      ["cycles", "Cycles"],
                    ] as const
                  ).map(([key, label]) => (
                    <Button
                      key={key}
                      variant={branchMetric === key ? "primary" : "subtle"}
                      size="sm"
                      aria-pressed={branchMetric === key}
                      onClick={() => setBranchMetric(key)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              </div>
              <div className="mt-3 h-52 w-full min-w-0">
                {!hasBranchActivity ? (
                  <div
                    className={`flex h-full items-center justify-center rounded-lg border p-4 text-center text-sm ${palette.emptyBox}`}
                  >
                    No branch activity recorded for this timeframe.
                  </div>
                ) : (
                  <ChartCanvas
                    ariaLabel={`Branch Activity Comparison donut chart showing ${branchMetric}`}
                    buildConfig={branchComparisonConfig}
                    themeOverride={chartThemeOverride}
                  />
                )}
              </div>
            </section>
          );
        }

        if (slot.key === "branch_reliability") {
          return (
            <section
              key={slot.key}
              className={`report-card-avoid-break rounded-xl border p-4 ${palette.card} ${slot.colSpanClass}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className={`text-sm font-semibold ${palette.ink}`}>
                  Branch Reliability
                </h3>
                <span className={`text-xs font-medium tabular-nums ${palette.muted}`}>
                  {totalReliabilityIncidents > 0
                    ? `${totalReliabilityIncidents} incidents`
                    : "No incidents recorded"}
                </span>
              </div>
              <div className="mt-3 h-52 w-full min-w-0">
                {branchReliability.length === 0 ||
                totalReliabilityIncidents === 0 ? (
                  <div
                    className={`flex h-full items-center justify-center rounded-lg border p-4 text-center text-sm ${palette.emptyBox}`}
                  >
                    No incidents recorded across branches for this timeframe.
                  </div>
                ) : (
                  <ChartCanvas
                    ariaLabel="Branch Reliability combi chart"
                    buildConfig={reliabilityConfig}
                    themeOverride={chartThemeOverride}
                  />
                )}
              </div>
            </section>
          );
        }

        if (slot.key === "machine_performance") {
          const totalBreakdowns = orderedMachines.reduce(
            (sum, m) => sum + (m.breakdown_count ?? 0),
            0
          );
          return (
            <section
              key={slot.key}
              className={`report-card-avoid-break rounded-xl border p-4 ${palette.card} ${slot.colSpanClass}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className={`text-sm font-semibold ${palette.ink}`}>
                  Machine Performance
                </h3>
                <div
                  role="group"
                  aria-label="Report machine metric"
                  className="report-no-print flex flex-wrap gap-1.5"
                >
                  {(
                    [
                      ["cycles", "Cycles"],
                      ["breakdowns", "Breakdowns"],
                      ["revenue", "Revenue"],
                    ] as const
                  ).map(([key, label]) => (
                    <Button
                      key={key}
                      variant={machineMetric === key ? "primary" : "subtle"}
                      size="sm"
                      aria-pressed={machineMetric === key}
                      onClick={() => setMachineMetric(key)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              </div>
              <div className="mt-3 h-52 w-full min-w-0">
                {orderedMachines.length === 0 ? (
                  <div
                    className={`flex h-full items-center justify-center rounded-lg border p-4 text-center text-sm ${palette.emptyBox}`}
                  >
                    No approved machines in this branch.
                  </div>
                ) : machineMetric === "breakdowns" && totalBreakdowns === 0 ? (
                  <div
                    className={`flex h-full items-center justify-center rounded-lg border p-4 text-center text-sm ${palette.emptyBox}`}
                  >
                    No machine errors recorded in this timeframe.
                  </div>
                ) : (
                  <ChartCanvas
                    ariaLabel={`Machine performance chart showing ${machineMetric}`}
                    buildConfig={machineConfig}
                    themeOverride={chartThemeOverride}
                  />
                )}
              </div>
            </section>
          );
        }

        if (slot.key === "program_mix") {
          const hasProgramActivity = programBreakdown.some(
            (item) => item.completed_cycles > 0
          );
          return (
            <section
              key={slot.key}
              className={`report-card-avoid-break rounded-xl border p-4 ${palette.card} ${slot.colSpanClass}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className={`text-sm font-semibold ${palette.ink}`}>Program Mix</h3>
                <span className={`text-xs font-medium ${palette.muted}`}>
                  {programBreakdown[0]?.label
                    ? `Top: ${programBreakdown[0].label}`
                    : "Completed cycles"}
                </span>
              </div>
              <div className="mt-3 h-52 w-full min-w-0">
                {!hasProgramActivity ? (
                  <div
                    className={`flex h-full items-center justify-center rounded-lg border p-4 text-center text-sm ${palette.emptyBox}`}
                  >
                    No completed program cycles in this timeframe.
                  </div>
                ) : (
                  <ChartCanvas
                    ariaLabel="Program Mix donut chart"
                    buildConfig={programMixConfig}
                    themeOverride={chartThemeOverride}
                  />
                )}
              </div>
            </section>
          );
        }

        if (slot.key === "peak_hours") {
          const hasHourly = hourlyDemand.some((pt) => pt.completed_cycles > 0);
          return (
            <section
              key={slot.key}
              className={`report-card-avoid-break rounded-xl border p-4 ${palette.card} ${slot.colSpanClass}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className={`text-sm font-semibold ${palette.ink}`}>
                  Peak Demand Hours
                </h3>
                <span className={`text-xs font-medium tabular-nums ${palette.muted}`}>
                  {peakHourLabel ? `Peak ${peakHourLabel} MYT` : "Hourly MYT"}
                </span>
              </div>
              <div className="mt-3 h-52 w-full min-w-0">
                {!hasHourly ? (
                  <div
                    className={`flex h-full items-center justify-center rounded-lg border p-4 text-center text-sm ${palette.emptyBox}`}
                  >
                    No completed cycles recorded for this timeframe.
                  </div>
                ) : (
                  <ChartCanvas
                    ariaLabel="Peak demand hours bar chart"
                    buildConfig={hourlyConfig}
                    themeOverride={chartThemeOverride}
                  />
                )}
              </div>
            </section>
          );
        }

        if (slot.key === "cycle_reliability") {
          const completionText =
            cycleOutcomes.completion_rate_pct !== null
              ? `${cycleOutcomes.completion_rate_pct.toFixed(1)}% completion`
              : "No recorded cycles";
          return (
            <section
              key={slot.key}
              className={`report-card-avoid-break flex flex-col justify-between rounded-xl border p-4 ${palette.card} ${slot.colSpanClass}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className={`text-sm font-semibold ${palette.ink}`}>
                  Cycle Reliability
                </h3>
                <span className={`text-xs font-semibold tabular-nums ${palette.muted}`}>
                  {completionText}
                </span>
              </div>
              <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className={`min-w-0 rounded-lg border p-3 ${palette.well}`}>
                  <dt className={`text-xs font-medium ${palette.muted}`}>
                    Completed
                  </dt>
                  <dd
                    className={`mt-1 text-xl font-bold tabular-nums ${palette.positiveText}`}
                  >
                    {cycleOutcomes.completed}
                  </dd>
                </div>
                <div className={`min-w-0 rounded-lg border p-3 ${palette.well}`}>
                  <dt className={`text-xs font-medium ${palette.muted}`}>
                    Stopped
                  </dt>
                  <dd
                    className={`mt-1 text-xl font-bold tabular-nums ${palette.ink}`}
                  >
                    {cycleOutcomes.stopped}
                  </dd>
                </div>
                <div className={`min-w-0 rounded-lg border p-3 ${palette.well}`}>
                  <dt className={`text-xs font-medium ${palette.muted}`}>
                    Faulted
                  </dt>
                  <dd
                    className={`mt-1 text-xl font-bold tabular-nums ${
                      cycleOutcomes.faulted > 0 ? palette.negativeText : palette.ink
                    }`}
                  >
                    {cycleOutcomes.faulted}
                  </dd>
                </div>
                <div className={`min-w-0 rounded-lg border p-3 ${palette.well}`}>
                  <dt className={`text-xs font-medium ${palette.muted}`}>
                    Interrupted
                  </dt>
                  <dd
                    className={`mt-1 text-xl font-bold tabular-nums ${palette.ink}`}
                  >
                    {cycleOutcomes.interrupted}
                  </dd>
                </div>
              </dl>
              <div className={`mt-4 border-t pt-3 text-xs ${palette.borderRule} ${palette.muted}`}>
                Total recorded outcomes:{" "}
                <span className={`font-semibold tabular-nums ${palette.ink}`}>
                  {cycleOutcomes.total}
                </span>
              </div>
            </section>
          );
        }

        if (slot.key === "incident_metrics") {
          const hasIncidents =
            (incidentMetrics?.total_incidents ?? 0) > 0 &&
            incidentSeries.length > 0;
          return (
            <section
              key={slot.key}
              className={`report-card-avoid-break rounded-xl border p-4 ${palette.card} ${slot.colSpanClass}`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className={`text-sm font-semibold ${palette.ink}`}>
                  Incident Metrics
                </h3>
                <dl className="flex flex-wrap items-center gap-4 text-xs">
                  <div className="flex items-baseline gap-1.5">
                    <dt className={palette.faint}>Critical</dt>
                    <dd className={`font-semibold tabular-nums ${palette.ink}`}>
                      {incidentMetrics?.critical_count ?? 0}
                    </dd>
                  </div>
                  <div className="flex items-baseline gap-1.5">
                    <dt className={palette.faint}>Unresolved</dt>
                    <dd className={`font-semibold tabular-nums ${palette.ink}`}>
                      {unresolvedIncidents}
                    </dd>
                  </div>
                </dl>
              </div>
              <div className="mt-3 h-52 w-full min-w-0">
                {!hasIncidents ? (
                  <div
                    className={`flex h-full items-center justify-center rounded-lg border p-4 text-center text-sm ${palette.emptyBox}`}
                  >
                    No incidents recorded in this timeframe.
                  </div>
                ) : (
                  <ChartCanvas
                    ariaLabel="Incident severity trend chart"
                    buildConfig={incidentChartConfig}
                    themeOverride={chartThemeOverride}
                  />
                )}
              </div>
            </section>
          );
        }

        const hasComplaints =
          totalComplaints > 0 && analytics.complaints.series.length > 0;
        return (
          <section
            key={slot.key}
            className={`report-card-avoid-break rounded-xl border p-4 ${palette.card} ${slot.colSpanClass}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className={`text-sm font-semibold ${palette.ink}`}>
                Customer Reports
              </h3>
              <dl className="flex flex-wrap items-center gap-4 text-xs">
                <div className="flex items-baseline gap-1.5">
                  <dt className={palette.faint}>Active</dt>
                  <dd className={`font-semibold tabular-nums ${palette.ink}`}>
                    {activeComplaints}
                  </dd>
                </div>
                <div className="flex items-baseline gap-1.5">
                  <dt className={palette.faint}>Resolved</dt>
                  <dd className={`font-semibold tabular-nums ${palette.ink}`}>
                    {resolvedComplaints}
                  </dd>
                </div>
              </dl>
            </div>
            <div className="mt-3 h-52 w-full min-w-0">
              {!hasComplaints ? (
                <div
                  className={`flex h-full items-center justify-center rounded-lg border p-4 text-center text-sm ${palette.emptyBox}`}
                >
                  No customer complaints recorded in this timeframe.
                </div>
              ) : (
                <ChartCanvas
                  ariaLabel="Customer complaints breakdown chart"
                  buildConfig={complaintsChartConfig}
                  themeOverride={chartThemeOverride}
                />
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
