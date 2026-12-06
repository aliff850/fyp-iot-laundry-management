"use client";

import React, { useMemo, useState } from "react";
import type { ChartConfiguration } from "chart.js/auto";
import type {
  BranchOverviewAnalytics,
  OverviewBranchBreakdown,
  OverviewBranchReliabilityRow,
  OverviewProgramBreakdown,
} from "@/lib/auth/business";
import { ChartCanvas, type ResolvedTheme } from "@/components/workspace/branches/ChartCanvas";
import { Button } from "@/components/ui";

export type BranchComparisonView = "revenue" | "cycles";

const BRANCH_METRIC_OPTIONS: { key: BranchComparisonView; label: string }[] = [
  { key: "revenue", label: "Revenue" },
  { key: "cycles", label: "Cycles" },
];

export interface BusinessInsightsSectionsProps {
  analytics: BranchOverviewAnalytics;
  viewingAllBranches: boolean;
  hasLoadedData: boolean;
}

function getInsightPalette(theme: ResolvedTheme): string[] {
  return [
    theme.accent,
    theme.positive,
    theme.warning,
    theme.idle,
    theme.control,
    theme.negative,
  ];
}

export function buildBranchComparisonDonutConfig(
  branchBreakdown: OverviewBranchBreakdown[],
  branchMetric: BranchComparisonView,
  theme: ResolvedTheme,
): ChartConfiguration<"doughnut"> {
  const palette = getInsightPalette(theme);
  const isRevenue = branchMetric === "revenue";
  const values = branchBreakdown.map((item) =>
    isRevenue ? Number(item.estimated_revenue_myr || 0) : item.completed_cycles,
  );
  const total = values.reduce((acc, v) => acc + v, 0);

  return {
    type: "doughnut",
    data: {
      labels: branchBreakdown.map((item) => item.branch_name),
      datasets: [
        {
          label: isRevenue ? "Estimated revenue (RM)" : "Completed cycles",
          data: values,
          backgroundColor: branchBreakdown.map((_, idx) => palette[idx % palette.length]),
          borderColor: theme.surface,
          borderWidth: 2,
          hoverOffset: 4,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "62%",
      animation: theme.reducedMotion ? false : undefined,
      plugins: {
        legend: {
          display: true,
          position: "bottom",
          labels: {
            color: theme.ink,
            boxWidth: 12,
            boxHeight: 12,
            padding: 14,
          },
        },
        tooltip: {
          backgroundColor: theme.surface,
          borderColor: theme.line,
          borderWidth: 1,
          titleColor: theme.ink,
          bodyColor: theme.muted,
          padding: 10,
          callbacks: {
            label: (ctx) => {
              const raw = Number(ctx.parsed ?? 0);
              const pct = total > 0 ? ((raw / total) * 100).toFixed(1) : "0.0";
              if (isRevenue) {
                return `${ctx.label}: RM ${raw.toFixed(2)} (${pct}%)`;
              }
              return `${ctx.label}: ${raw} cycles (${pct}%)`;
            },
          },
        },
      },
    },
  };
}

export type ProgramMixMetric = "cycles" | "revenue";

export function buildProgramMixDonutConfig(
  programBreakdown: OverviewProgramBreakdown[],
  theme: ResolvedTheme,
  metric: ProgramMixMetric = "cycles",
): ChartConfiguration<"doughnut"> {
  const palette = getInsightPalette(theme);
  const useCycles = metric === "cycles";
  const values = programBreakdown.map((item) =>
    useCycles ? item.completed_cycles : Number(item.estimated_revenue_myr || 0),
  );
  const total = values.reduce((sum, val) => sum + val, 0);

  return {
    type: "doughnut",
    data: {
      labels: programBreakdown.map((item) => item.label),
      datasets: [
        {
          label: useCycles ? "Completed cycles" : "Estimated revenue (RM)",
          data: values,
          backgroundColor: programBreakdown.map((_, idx) => palette[idx % palette.length]),
          borderColor: theme.surface,
          borderWidth: 2,
          hoverOffset: 4,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "62%",
      animation: theme.reducedMotion ? false : undefined,
      plugins: {
        legend: {
          display: true,
          position: "bottom",
          labels: {
            color: theme.ink,
            boxWidth: 12,
            boxHeight: 12,
            padding: 14,
          },
        },
        tooltip: {
          backgroundColor: theme.surface,
          borderColor: theme.line,
          borderWidth: 1,
          titleColor: theme.ink,
          bodyColor: theme.muted,
          padding: 10,
          callbacks: {
            label: (ctx) => {
              const item = programBreakdown[ctx.dataIndex];
              const raw = Number(ctx.parsed ?? 0);
              const pct = total > 0 ? ((raw / total) * 100).toFixed(1) : "0.0";
              if (!item) return "";
              if (useCycles) {
                return `${item.label}: ${item.completed_cycles} cycles (${pct}%)`;
              }
              return `${item.label}: RM ${raw.toFixed(2)} · ${item.completed_cycles} cycles (${pct}%)`;
            },
          },
        },
      },
    },
  };
}

export function ProgramMixSection({
  programBreakdown,
  showRevenue = true,
}: {
  programBreakdown: OverviewProgramBreakdown[];
  showRevenue?: boolean;
}) {
  const [programMetric, setProgramMetric] = useState<ProgramMixMetric>("cycles");
  const effectiveMetric: ProgramMixMetric = showRevenue ? programMetric : "cycles";

  const hasProgramChartActivity = useMemo(
    () =>
      programBreakdown.some((item) =>
        effectiveMetric === "cycles"
          ? item.completed_cycles > 0
          : Number(item.estimated_revenue_myr || 0) > 0,
      ),
    [effectiveMetric, programBreakdown],
  );

  const programChartConfig = useMemo(
    () => (theme: ResolvedTheme) =>
      buildProgramMixDonutConfig(programBreakdown, theme, effectiveMetric) as ChartConfiguration,
    [effectiveMetric, programBreakdown],
  );

  return (
    <div className="rounded-lg border border-rule bg-raised p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h3 className="text-base font-bold text-ink">Program mix</h3>

        {showRevenue ? (
          <div
            role="group"
            aria-label="Program mix metric"
            className="flex flex-wrap gap-2"
          >
            {(
              [
                ["cycles", "Most selected (Cycles)"],
                ["revenue", "Revenue"],
              ] as const
            ).map(([key, label]) => {
              const active = effectiveMetric === key;
              return (
                <Button
                  key={key}
                  variant={active ? "primary" : "subtle"}
                  size="sm"
                  aria-pressed={active}
                  onClick={() => setProgramMetric(key)}
                >
                  {label}
                </Button>
              );
            })}
          </div>
        ) : (
          <span className="text-xs font-medium text-faint">Completed cycles</span>
        )}
      </div>

      <div className="mt-4 h-64 w-full min-w-0 sm:h-72">
        {!hasProgramChartActivity ? (
          <div className="flex h-full items-center justify-center rounded-lg border border-rule bg-canvas/50 p-4 text-center text-sm text-muted">
            No completed program cycles in this timeframe.
          </div>
        ) : (
          <ChartCanvas
            ariaLabel={`Program mix donut chart showing ${effectiveMetric}`}
            buildConfig={programChartConfig}
          />
        )}
      </div>

      <div className="mt-4 overflow-x-auto rounded-xl border border-rule">
        <table className="min-w-full divide-y divide-rule text-left text-sm">
          <thead className="bg-surface/80">
            <tr>
              <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-xs font-semibold text-muted">
                Program
              </th>
              <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-right text-xs font-semibold text-muted">
                Cycles
              </th>
              <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-right text-xs font-semibold text-muted">
                Share
              </th>
              {showRevenue && (
                <>
                  <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-right text-xs font-semibold text-muted">
                    Revenue (RM)
                  </th>
                  <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-right text-xs font-semibold text-muted">
                    Avg per cycle (RM)
                  </th>
                </>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-rule bg-surface">
            {programBreakdown.length === 0 ? (
              <tr>
                <td colSpan={showRevenue ? 5 : 3} className="px-3.5 py-3 text-sm text-muted">
                  No completed cycles recorded for this timeframe.
                </td>
              </tr>
            ) : (
              programBreakdown.map((prog) => (
                <tr key={prog.program_id} className="hover:bg-raised/30">
                  <td className="whitespace-nowrap px-3.5 py-2.5 font-medium text-ink">
                    {prog.label}
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-2.5 text-right tabular-nums text-ink">
                    {prog.completed_cycles}
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-2.5 text-right tabular-nums text-muted">
                    {prog.share_pct !== null ? `${prog.share_pct.toFixed(1)}%` : "—"}
                  </td>
                  {showRevenue && (
                    <>
                      <td className="whitespace-nowrap px-3.5 py-2.5 text-right tabular-nums text-ink">
                        {Number(prog.estimated_revenue_myr || 0).toFixed(2)}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-2.5 text-right tabular-nums text-muted">
                        {prog.avg_revenue_myr !== null
                          ? Number(prog.avg_revenue_myr).toFixed(2)
                          : "—"}
                      </td>
                    </>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function buildBranchReliabilityComboConfig(
  branchReliability: OverviewBranchReliabilityRow[],
  theme: ResolvedTheme,
): ChartConfiguration {
  return {
    type: "bar",
    data: {
      labels: branchReliability.map((item) => item.branch_name),
      datasets: [
        {
          type: "bar",
          label: "Machine incidents",
          data: branchReliability.map((item) => item.machine_incidents),
          backgroundColor: theme.warning,
          borderRadius: 3,
          stack: "branch-incidents",
          order: 2,
        },
        {
          type: "bar",
          label: "LPG incidents",
          data: branchReliability.map((item) => item.lpg_incidents),
          backgroundColor: theme.negative,
          borderRadius: 3,
          stack: "branch-incidents",
          order: 2,
        },
        {
          type: "line",
          label: "Total incidents",
          data: branchReliability.map((item) => item.total_incidents),
          borderColor: theme.ink,
          backgroundColor: theme.ink,
          borderWidth: 2,
          fill: false,
          tension: 0.2,
          pointRadius: 3,
          pointHoverRadius: 5,
          order: 1,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: theme.reducedMotion ? false : undefined,
      plugins: {
        legend: {
          display: true,
          position: "bottom",
          labels: {
            color: theme.ink,
            boxWidth: 12,
            boxHeight: 12,
            padding: 14,
          },
        },
        tooltip: {
          backgroundColor: theme.surface,
          borderColor: theme.line,
          borderWidth: 1,
          titleColor: theme.ink,
          bodyColor: theme.muted,
          padding: 10,
        },
      },
      scales: {
        x: {
          stacked: true,
          ticks: { color: theme.muted },
          grid: { color: theme.rule },
        },
        y: {
          stacked: true,
          beginAtZero: true,
          suggestedMax: 3,
          title: { display: true, text: "Incidents", color: theme.muted },
          ticks: { color: theme.muted, precision: 0 },
          grid: { color: theme.rule },
        },
      },
    },
  };
}

/** Business-level branch comparison, branch reliability, program mix, peak hours, and cycle reliability views. */
export function BusinessInsightsSections({
  analytics,
  viewingAllBranches,
  hasLoadedData,
}: BusinessInsightsSectionsProps) {
  const [branchMetric, setBranchMetric] = useState<BranchComparisonView>("revenue");

  const branchBreakdown = useMemo(
    () => analytics.branch_breakdown ?? [],
    [analytics.branch_breakdown],
  );
  const branchReliability = useMemo(
    () => analytics.branch_reliability ?? [],
    [analytics.branch_reliability],
  );
  const programBreakdown = useMemo(
    () => analytics.program_breakdown ?? [],
    [analytics.program_breakdown],
  );
  const hourlyDemand = useMemo(
    () => analytics.hourly_demand ?? [],
    [analytics.hourly_demand],
  );
  const cycleOutcomes = analytics.cycle_outcomes ?? {
    completed: 0,
    stopped: 0,
    faulted: 0,
    interrupted: 0,
    total: 0,
    completion_rate_pct: null,
  };

  const hasBranchChartActivity = useMemo(
    () =>
      branchBreakdown.some((item) =>
        branchMetric === "revenue"
          ? Number(item.estimated_revenue_myr || 0) > 0
          : item.completed_cycles > 0,
      ),
    [branchBreakdown, branchMetric],
  );

  const totalReliabilityIncidents = useMemo(
    () => branchReliability.reduce((sum, item) => sum + item.total_incidents, 0),
    [branchReliability],
  );

  const hasHourlyActivity = useMemo(
    () => hourlyDemand.some((pt) => pt.completed_cycles > 0),
    [hourlyDemand],
  );

  const peakHourLabel = useMemo(() => {
    if (!hasHourlyActivity || hourlyDemand.length === 0) return null;
    let best = hourlyDemand[0];
    for (const point of hourlyDemand) {
      if (point.completed_cycles > best.completed_cycles) {
        best = point;
      }
    }
    return best.completed_cycles > 0 ? best.hour_label : null;
  }, [hasHourlyActivity, hourlyDemand]);

  const branchChartConfig = useMemo(
    () => (theme: ResolvedTheme) =>
      buildBranchComparisonDonutConfig(branchBreakdown, branchMetric, theme) as ChartConfiguration,
    [branchBreakdown, branchMetric],
  );

  const reliabilityChartConfig = useMemo(
    () => (theme: ResolvedTheme) =>
      buildBranchReliabilityComboConfig(branchReliability, theme),
    [branchReliability],
  );

  const hourlyChartConfig = useMemo(() => {
    return (theme: ResolvedTheme): ChartConfiguration => ({
      type: "bar",
      data: {
        labels: hourlyDemand.map((item) => item.hour_label),
        datasets: [
          {
            label: "Completed cycles",
            data: hourlyDemand.map((item) => item.completed_cycles),
            backgroundColor: theme.accent,
            borderRadius: 3,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: theme.reducedMotion ? false : undefined,
        plugins: { legend: { display: false } },
        scales: {
          x: {
            ticks: { color: theme.muted, maxRotation: 0, autoSkip: true },
            grid: { color: theme.rule },
          },
          y: {
            beginAtZero: true,
            title: { display: true, text: "Cycles", color: theme.muted },
            ticks: { color: theme.muted, precision: 0 },
            grid: { color: theme.rule },
          },
        },
      },
    });
  }, [hourlyDemand]);

  const completionText = !hasLoadedData
    ? "—"
    : cycleOutcomes.completion_rate_pct !== null
      ? `${cycleOutcomes.completion_rate_pct.toFixed(1)}% completion`
      : "No recorded cycles";

  return (
    <>
      {viewingAllBranches && (
        <>
          {/* Branch Activity Comparison Donut */}
          <div className="rounded-lg border border-rule bg-raised p-4 sm:p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h3 className="text-base font-bold text-ink">
                Branch Activity Comparison
              </h3>

              <div
                role="group"
                aria-label="Branch activity comparison metric"
                className="flex flex-wrap gap-2"
              >
                {BRANCH_METRIC_OPTIONS.map((opt) => {
                  const active = branchMetric === opt.key;
                  return (
                    <Button
                      key={opt.key}
                      variant={active ? "primary" : "subtle"}
                      size="sm"
                      aria-pressed={active}
                      onClick={() => setBranchMetric(opt.key)}
                    >
                      {opt.label}
                    </Button>
                  );
                })}
              </div>
            </div>

            <div className="mt-4 h-64 w-full min-w-0 sm:h-72">
              {!hasBranchChartActivity ? (
                <div className="flex h-full items-center justify-center rounded-lg border border-rule bg-canvas/50 p-4 text-center text-sm text-muted">
                  No branch activity recorded for this timeframe.
                </div>
              ) : (
                <ChartCanvas
                  ariaLabel={`Branch Activity Comparison donut chart showing ${branchMetric}`}
                  buildConfig={branchChartConfig}
                />
              )}
            </div>

            <div className="mt-4 overflow-x-auto rounded-xl border border-rule">
              <table className="min-w-full divide-y divide-rule text-left text-sm">
                <thead className="bg-surface/80">
                  <tr>
                    <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-xs font-semibold text-muted">
                      Branch
                    </th>
                    <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-right text-xs font-semibold text-muted">
                      Cycles
                    </th>
                    <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-right text-xs font-semibold text-muted">
                      Runtime (min)
                    </th>
                    <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-right text-xs font-semibold text-muted">
                      Revenue (RM)
                    </th>
                    <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-right text-xs font-semibold text-muted">
                      Share
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rule bg-surface">
                  {branchBreakdown.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3.5 py-3 text-sm text-muted">
                        No branch activity recorded for this timeframe.
                      </td>
                    </tr>
                  ) : (
                    branchBreakdown.map((branch) => (
                      <tr key={branch.branch_id} className="hover:bg-raised/30">
                        <td className="whitespace-nowrap px-3.5 py-2.5 font-medium text-ink">
                          {branch.branch_name}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-2.5 text-right tabular-nums text-ink">
                          {branch.completed_cycles}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-2.5 text-right tabular-nums text-ink">
                          {branch.running_minutes.toFixed(1)}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-2.5 text-right tabular-nums text-ink">
                          {Number(branch.estimated_revenue_myr || 0).toFixed(2)}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-2.5 text-right tabular-nums text-muted">
                          {branch.revenue_share_pct !== null
                            ? `${branch.revenue_share_pct.toFixed(1)}%`
                            : "—"}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Branch Reliability Combi Bar Chart */}
          <div className="rounded-lg border border-rule bg-raised p-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-bold text-ink">Branch Reliability</h3>
              <span className="text-xs font-medium text-muted">
                {!hasLoadedData
                  ? "—"
                  : totalReliabilityIncidents > 0
                    ? `${totalReliabilityIncidents} total ${totalReliabilityIncidents === 1 ? "incident" : "incidents"}`
                    : "No incidents recorded"}
              </span>
            </div>

            <div className="mt-4 h-64 w-full min-w-0">
              {branchReliability.length === 0 || totalReliabilityIncidents === 0 ? (
                <div className="flex h-full items-center justify-center rounded-lg border border-rule bg-canvas/50 p-4 text-center text-sm text-muted">
                  No incidents recorded across branches for this timeframe.
                </div>
              ) : (
                <ChartCanvas
                  ariaLabel="Branch Reliability combi bar chart comparing machine and LPG incidents per branch"
                  buildConfig={reliabilityChartConfig}
                />
              )}
            </div>

            <div className="mt-4 overflow-x-auto rounded-xl border border-rule">
              <table className="min-w-full divide-y divide-rule text-left text-sm">
                <thead className="bg-surface/80">
                  <tr>
                    <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-xs font-semibold text-muted">
                      Branch
                    </th>
                    <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-right text-xs font-semibold text-muted">
                      Machine incidents
                    </th>
                    <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-right text-xs font-semibold text-muted">
                      LPG incidents
                    </th>
                    <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-right text-xs font-semibold text-muted">
                      Total incidents
                    </th>
                    <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-right text-xs font-semibold text-muted">
                      Unresolved
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-rule bg-surface">
                  {branchReliability.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-3.5 py-3 text-sm text-muted">
                        No branches recorded yet.
                      </td>
                    </tr>
                  ) : (
                    branchReliability.map((row) => (
                      <tr key={row.branch_id} className="hover:bg-raised/30">
                        <td className="whitespace-nowrap px-3.5 py-2.5 font-medium text-ink">
                          {row.branch_name}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-2.5 text-right tabular-nums text-ink">
                          {row.machine_incidents}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-2.5 text-right tabular-nums text-ink">
                          {row.lpg_incidents}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-2.5 text-right font-semibold tabular-nums text-ink">
                          {row.total_incidents}
                        </td>
                        <td className="whitespace-nowrap px-3.5 py-2.5 text-right tabular-nums text-muted">
                          {row.unresolved_incidents ?? 0}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Program Mix Donut */}
      <ProgramMixSection programBreakdown={programBreakdown} />

      {/* Peak Demand Hours */}
      <div className="rounded-lg border border-rule bg-raised p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-ink">Peak demand hours</h3>
          <span className="text-xs font-medium text-muted">
            {peakHourLabel ? `Peak ${peakHourLabel} MYT` : "Hourly MYT"}
          </span>
        </div>

        <div className="mt-4 h-56 w-full min-w-0">
          {!hasHourlyActivity ? (
            <div className="flex h-full items-center justify-center rounded-lg border border-rule bg-canvas/50 p-4 text-center text-sm text-muted">
              No completed cycles recorded for this timeframe.
            </div>
          ) : (
            <ChartCanvas
              ariaLabel="Peak demand hours bar chart"
              buildConfig={hourlyChartConfig}
            />
          )}
        </div>
      </div>

      {/* Cycle Reliability */}
      <div className="rounded-lg border border-rule bg-raised p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-ink">Cycle reliability</h3>
          <span className="text-xs font-medium text-muted">{completionText}</span>
        </div>

        <dl
          aria-label="Cycle outcomes breakdown"
          className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4"
        >
          <div className="min-w-0 rounded-lg border border-rule bg-canvas p-3.5">
            <dt className="text-xs font-medium text-muted">Completed</dt>
            <dd className="mt-1 text-lg font-extrabold tabular-nums text-ink sm:text-xl">
              {hasLoadedData ? cycleOutcomes.completed : "—"}
            </dd>
          </div>
          <div className="min-w-0 rounded-lg border border-rule bg-canvas p-3.5">
            <dt className="text-xs font-medium text-muted">Stopped</dt>
            <dd className="mt-1 text-lg font-extrabold tabular-nums text-ink sm:text-xl">
              {hasLoadedData ? cycleOutcomes.stopped : "—"}
            </dd>
          </div>
          <div className="min-w-0 rounded-lg border border-rule bg-canvas p-3.5">
            <dt className="text-xs font-medium text-muted">Faulted</dt>
            <dd className="mt-1 text-lg font-extrabold tabular-nums text-ink sm:text-xl">
              {hasLoadedData ? cycleOutcomes.faulted : "—"}
            </dd>
          </div>
          <div className="min-w-0 rounded-lg border border-rule bg-canvas p-3.5">
            <dt className="text-xs font-medium text-muted">Interrupted</dt>
            <dd className="mt-1 text-lg font-extrabold tabular-nums text-ink sm:text-xl">
              {hasLoadedData ? cycleOutcomes.interrupted : "—"}
            </dd>
          </div>
        </dl>
      </div>
    </>
  );
}
