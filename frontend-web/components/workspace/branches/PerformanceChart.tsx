"use client";

import React, { useCallback, useMemo, useRef, useState, useTransition } from "react";
import type { ChartConfiguration } from "chart.js/auto";
import { FileDown, Sparkles } from "lucide-react";
import {
  fetchBranchOverviewAnalytics,
  type FetchOverviewAnalyticsResult,
} from "@/app/branches/[branchId]/overview/actions";
import type {
  BranchHealthScore,
  BranchOverviewAnalytics,
  OverviewAnalyticsPeriod,
  ReportNarrative,
  WorkspaceBranch,
} from "@/lib/auth/business";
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
  formatIncidentDuration,
  selectRevenueSeriesValues,
  type MachineMetricView,
} from "@/components/workspace/branches/analyticsChartConfigs";
import {
  STANDARD_TIMEFRAME_OPTIONS,
  TimeframeSelect,
} from "@/components/workspace/common/TimeframeSelect";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import { BranchReportModal } from "@/components/workspace/branches/report/BranchReportModal";
import { ReportEmailMenu } from "@/components/workspace/branches/report/ReportEmailMenu";
import { HealthScoreMeter } from "@/components/workspace/branches/report/HealthScoreMeter";
import {
  DEFAULT_ENABLED_MODULES,
  ReportModuleGrid,
} from "@/components/workspace/branches/report/ReportModuleGrid";
import { Button, Select } from "@/components/ui";

export {
  buildComplaintsChartConfig,
  buildHourlyDemandChartConfig,
  buildIncidentSeverityChartConfig,
  buildMachineMetricsChartConfig,
  buildRevenueLineChartConfig,
  formatIncidentDuration,
  selectRevenueSeriesValues,
  type MachineMetricView,
};

export interface PerformanceChartProps {
  branchId: string;
  initialAnalytics: BranchOverviewAnalytics | null;
  initialError?: string | null;
  branches?: Array<Pick<WorkspaceBranch, "id" | "name">>;
  machineMetricsOnly?: boolean;
  showRevenue?: boolean;
  showReportGenerator?: boolean;
  showAiSummary?: boolean;
  organizationName?: string;
  onFetchPeriod?: (
    branchId: string,
    period: OverviewAnalyticsPeriod,
    useLlm?: boolean
  ) => Promise<FetchOverviewAnalyticsResult>;
}

const METRIC_OPTIONS: { key: MachineMetricView; label: string }[] = [
  { key: "cycles", label: "Completed cycles" },
  { key: "runtime", label: "Running minutes" },
  { key: "revenue", label: "Estimated revenue" },
  { key: "breakdowns", label: "Number of breakdowns" },
];

const DEFAULT_FORMULA_SUMMARY =
  "Weighted linear score: Incident Reliability (40%) + Customer Reports (30%) + Cycle Completion (20%) + Operational Continuity (10%).";

function emptyFallbackAnalytics(
  branchId: string,
  period: OverviewAnalyticsPeriod
): BranchOverviewAnalytics {
  return {
    branch_id: branchId,
    period,
    granularity: period === "day" ? "hour" : "day",
    timezone: "Asia/Kuala_Lumpur",
    coverage: "recorded_cloud_telemetry",
    summary: {
      completed_cycles: 0,
      running_seconds: 0,
      running_minutes: 0,
      estimated_revenue_myr: "0.00",
      avg_gas_ppm: null,
      gas_node_count: 0,
      total_lpg_nodes: 0,
      gas_aggregation_mode: "uncalibrated",
      complaints_total: null,
      incidents_total: 0,
    },
    programs: [],
    machines: [],
    revenue_series: [],
    gas_series: {
      aggregation_mode: "uncalibrated",
      node_count: 0,
      nodes: [],
      series: [],
      node_series: [],
    },
    complaints: {
      implemented: true,
      source: "customer_reports",
      total: 0,
      active_count: 0,
      resolved_count: 0,
      dismissed_count: 0,
      categories: [],
      series: [],
    },
  };
}

function buildFallbackHealth(
  analytics: BranchOverviewAnalytics | null
): BranchHealthScore {
  if (analytics?.health) {
    return analytics.health;
  }
  return {
    score: null,
    tier: "insufficient_data",
    label: "Insufficient Data",
    data_sufficiency: "insufficient_data",
    formula_summary: DEFAULT_FORMULA_SUMMARY,
    factors: [
      {
        key: "incident_reliability",
        label: "Incident reliability",
        score: null,
        max_score: 40,
        detail: "No health score loaded yet",
      },
      {
        key: "customer_experience",
        label: "Customer reports",
        score: null,
        max_score: 30,
        detail: "No health score loaded yet",
      },
      {
        key: "cycle_reliability",
        label: "Cycle reliability",
        score: null,
        max_score: 20,
        detail: "No health score loaded yet",
      },
      {
        key: "operational_continuity",
        label: "Operational continuity",
        score: null,
        max_score: 10,
        detail: "No health score loaded yet",
      },
    ],
  };
}

function buildFallbackNarrative(
  analytics: BranchOverviewAnalytics | null,
  hasData: boolean
): ReportNarrative {
  if (!hasData || !analytics) {
    return {
      summary: "No data available.",
      source: "rule_based",
      model: null,
      fallback_reason: null,
    };
  }
  const revenue = Number(analytics.summary.estimated_revenue_myr || 0).toFixed(2);
  const cycles = analytics.summary.completed_cycles;
  const incidents = analytics.incident_metrics?.total_incidents ?? analytics.summary.incidents_total ?? 0;
  const complaints = analytics.complaints.total ?? 0;
  if (
    analytics.health?.score === null ||
    (analytics.health === undefined && cycles === 0 && incidents === 0 && complaints === 0)
  ) {
    return {
      summary: "No data available.",
      source: "rule_based",
      model: null,
      fallback_reason: null,
    };
  }
  if (analytics.narrative) {
    return analytics.narrative;
  }
  return {
    summary: `Recorded RM ${revenue} in estimated revenue across ${cycles} completed cycles, with ${incidents} incident${incidents === 1 ? "" : "s"} and ${complaints} customer report${complaints === 1 ? "" : "s"} in this timeframe.`,
    source: "rule_based",
    model: null,
    fallback_reason: null,
  };
}

export function PerformanceChart({
  branchId,
  initialAnalytics,
  initialError = null,
  branches,
  machineMetricsOnly = false,
  showRevenue = true,
  showReportGenerator = false,
  showAiSummary = true,
  organizationName = "Organization",
  onFetchPeriod,
}: PerformanceChartProps) {
  const multiBranchMode = branches !== undefined && branches.length > 1;
  const { notify } = useActionToast();

  const [selectedBranchId, setSelectedBranchId] = useState<string>(
    branches !== undefined ? branchId || "all" : branchId
  );
  const [period, setPeriod] = useState<OverviewAnalyticsPeriod>(
    initialAnalytics?.period ?? "week"
  );
  const [useLlm, setUseLlm] = useState<boolean>(false);
  const [metricView, setMetricView] = useState<MachineMetricView>("cycles");
  const [analytics, setAnalytics] = useState<BranchOverviewAnalytics | null>(
    initialAnalytics
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(initialError);
  const [reportOpen, setReportOpen] = useState(false);
  const handleCloseReport = useCallback(() => setReportOpen(false), []);
  const [isPending, startTransition] = useTransition();
  const requestSeqRef = useRef(0);

  const activeData = analytics ?? emptyFallbackAnalytics(selectedBranchId, period);
  const viewingAllBranches =
    branches !== undefined &&
    (analytics ? analytics.branch_id === "all" : selectedBranchId === "all");
  const fetchFn = onFetchPeriod ?? fetchBranchOverviewAnalytics;

  function fetchAnalytics(
    nextBranchId: string,
    nextPeriod: OverviewAnalyticsPeriod,
    nextUseLlm: boolean
  ) {
    const requestId = ++requestSeqRef.current;
    startTransition(async () => {
      const res = await fetchFn(nextBranchId, nextPeriod, nextUseLlm);
      if (requestSeqRef.current !== requestId) return;
      if (res.ok) {
        setAnalytics(res.data);
        setErrorMessage(null);
        if (nextUseLlm && res.data.narrative?.source === "rule_based_fallback") {
          const reason = res.data.narrative.fallback_reason;
          const detail =
            reason === "model_not_found"
              ? "Configured LLM model was not found on provider; showing standard summary."
              : reason === "not_configured"
                ? "AI summary endpoint is not configured on the API server; showing standard summary."
                : "AI summary timed out or failed; showing standard summary.";
          notify({
            id: "analytics-summary-llm-fallback",
            kind: "error",
            title: "AI Summary unavailable",
            message: detail,
          });
        }
      } else {
        setErrorMessage(res.message);
      }
    });
  }

  function handleSelectPeriod(nextPeriod: OverviewAnalyticsPeriod) {
    if (nextPeriod === period && analytics !== null && !errorMessage) return;
    setPeriod(nextPeriod);
    fetchAnalytics(selectedBranchId, nextPeriod, useLlm);
  }

  function handleSelectBranch(nextBranchId: string) {
    if (nextBranchId === selectedBranchId && analytics !== null && !errorMessage) return;
    setSelectedBranchId(nextBranchId);
    fetchAnalytics(nextBranchId, period, useLlm);
  }

  function handleSummaryModeChange(nextUseLlm: boolean) {
    if (nextUseLlm === useLlm) return;
    setUseLlm(nextUseLlm);
    fetchAnalytics(selectedBranchId, period, nextUseLlm);
  }

  const orderedMachines = useMemo(() => {
    if (metricView !== "breakdowns") return activeData.machines;
    return [...activeData.machines].sort((a, b) => {
      const diff = (b.breakdown_count ?? 0) - (a.breakdown_count ?? 0);
      if (diff !== 0) return diff;
      return (a.label || a.source_id).localeCompare(b.label || b.source_id);
    });
  }, [activeData.machines, metricView]);

  const totalMachineBreakdowns = useMemo(
    () =>
      orderedMachines.reduce((sum, item) => sum + (item.breakdown_count ?? 0), 0),
    [orderedMachines]
  );

  const topBreakdownMachine = useMemo(() => {
    if (metricView !== "breakdowns" || orderedMachines.length === 0) return null;
    const first = orderedMachines[0];
    const count = first.breakdown_count ?? 0;
    return count > 0 ? { label: first.label || first.source_id, count } : null;
  }, [metricView, orderedMachines]);

  const machineChartConfig = useMemo(() => {
    return (theme: ResolvedTheme): ChartConfiguration =>
      buildMachineMetricsChartConfig(
        orderedMachines,
        activeData.programs,
        metricView,
        theme,
        { viewingAllBranches, stackProgramCycles: true }
      );
  }, [activeData.programs, metricView, orderedMachines, viewingAllBranches]);

  const visibleMetricOptions = showRevenue
    ? METRIC_OPTIONS
    : METRIC_OPTIONS.filter((opt) => opt.key !== "revenue");

  const emptyMachinesMessage = viewingAllBranches
    ? (branches?.length ?? 0) === 0
      ? "No branches recorded yet."
      : "No approved machines across branches."
    : "No approved machines in this branch.";

  const renderMachineMetricsOnlyPanel = () => (
    <div className="rounded-xl border border-rule bg-raised p-4 sm:p-5">
      {topBreakdownMachine && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-negative/40 bg-negative/10 px-4 py-2.5 text-sm">
          <span className="font-medium text-muted">Highest errors</span>
          <span className="font-semibold tabular-nums text-negative">
            {topBreakdownMachine.label} ({topBreakdownMachine.count}{" "}
            {topBreakdownMachine.count === 1 ? "error" : "errors"})
          </span>
        </div>
      )}

      <div className="h-64 w-full min-w-0 sm:h-72">
        {orderedMachines.length === 0 ? (
          <div className="flex h-full items-center justify-center rounded-lg border border-rule bg-canvas/50 p-4 text-center text-sm text-muted">
            {emptyMachinesMessage}
          </div>
        ) : metricView === "breakdowns" && totalMachineBreakdowns === 0 ? (
          <div className="flex h-full items-center justify-center rounded-lg border border-rule bg-canvas/50 p-4 text-center text-sm text-muted">
            No machine errors recorded in this timeframe.
          </div>
        ) : (
          <ChartCanvas
            ariaLabel={`Machine metrics bar chart showing ${metricView}`}
            buildConfig={machineChartConfig}
          />
        )}
      </div>

      <div className="mt-4 overflow-x-auto rounded-lg border border-rule">
        <table className="min-w-full divide-y divide-rule text-left text-sm">
          <thead className="bg-surface/80">
            <tr>
              <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-xs font-semibold text-muted">
                Machine
              </th>
              {viewingAllBranches && (
                <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-xs font-semibold text-muted">
                  Branch
                </th>
              )}
              <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-right text-xs font-semibold text-muted">
                Cycles
              </th>
              <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-right text-xs font-semibold text-muted">
                Runtime (min)
              </th>
              <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-right text-xs font-semibold text-muted">
                Breakdowns
              </th>
              {showRevenue && (
                <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-right text-xs font-semibold text-muted">
                  Revenue (RM)
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-rule bg-surface">
            {orderedMachines.length === 0 ? (
              <tr>
                <td
                  colSpan={4 + (viewingAllBranches ? 1 : 0) + (showRevenue ? 1 : 0)}
                  className="px-3.5 py-3 text-sm text-muted"
                >
                  No recorded machine activity for this timeframe.
                </td>
              </tr>
            ) : (
              orderedMachines.map((machine) => (
                <tr
                  key={`${machine.branch_id ?? ""}:${machine.source_id}`}
                  className="transition-colors hover:bg-raised/30"
                >
                  <td className="whitespace-nowrap px-3.5 py-2.5 font-medium text-ink">
                    {machine.label || machine.source_id}
                  </td>
                  {viewingAllBranches && (
                    <td className="whitespace-nowrap px-3.5 py-2.5 text-muted">
                      {machine.branch_name || "—"}
                    </td>
                  )}
                  <td className="whitespace-nowrap px-3.5 py-2.5 text-right tabular-nums text-ink">
                    {machine.completed_cycles}
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-2.5 text-right tabular-nums text-ink">
                    {machine.running_minutes.toFixed(1)}
                  </td>
                  <td className="whitespace-nowrap px-3.5 py-2.5 text-right tabular-nums text-ink">
                    {machine.breakdown_count ?? 0}
                  </td>
                  {showRevenue && (
                    <td className="whitespace-nowrap px-3.5 py-2.5 text-right tabular-nums text-ink">
                      {Number(machine.estimated_revenue_myr || 0).toFixed(2)}
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );

  if (machineMetricsOnly) {
    return (
      <div className="space-y-4" aria-busy={isPending}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div
            role="group"
            aria-label="Machine metric chart"
            className="flex flex-wrap gap-2"
          >
            {visibleMetricOptions.map((opt) => {
              const active = metricView === opt.key;
              return (
                <Button
                  key={opt.key}
                  variant={active ? "primary" : "subtle"}
                  size="sm"
                  aria-pressed={active}
                  onClick={() => setMetricView(opt.key)}
                >
                  {opt.label}
                </Button>
              );
            })}
          </div>

          <TimeframeSelect
            ariaLabel="Analytics timeframe"
            value={period}
            options={STANDARD_TIMEFRAME_OPTIONS}
            disabled={isPending}
            onChange={handleSelectPeriod}
          />
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="rounded-lg border border-warning/40 bg-warning/10 p-3.5 text-sm text-warning"
          >
            {errorMessage}
          </div>
        )}

        <div
          className={
            isPending
              ? "opacity-60 transition-opacity duration-150"
              : "transition-opacity duration-150"
          }
        >
          {renderMachineMetricsOnlyPanel()}
        </div>
      </div>
    );
  }

  const activeHealth = buildFallbackHealth(analytics);
  const activeNarrative = buildFallbackNarrative(analytics, analytics !== null);
  const showExecutiveRow = showAiSummary || Boolean(analytics?.health);

  return (
    <section
      aria-labelledby="branch-analytics-heading"
      aria-busy={isPending}
      className="space-y-4 rounded-xl border border-line bg-surface p-4 sm:p-5"
    >
      {/* Compact Toolbar: Heading + Scope + Timeframe + Standard/AI Summary + Save Report */}
      <div className="flex flex-col gap-3 border-b border-rule pb-4 xl:flex-row xl:items-center xl:justify-between">
        <h2
          id="branch-analytics-heading"
          className="text-base font-semibold text-ink"
        >
          {viewingAllBranches ? "Organization Analytics" : "Branch Analytics"}
        </h2>

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          {multiBranchMode && (
            <div className="min-w-0">
              <label htmlFor="branch-analytics-filter" className="sr-only">
                Filter analytics by branch
              </label>
              <Select
                id="branch-analytics-filter"
                aria-label="Filter analytics by branch"
                size="sm"
                tone="raised"
                fullWidth={false}
                value={selectedBranchId}
                disabled={isPending}
                onChange={(e) => handleSelectBranch(e.target.value)}
              >
                <option value="all">All branches</option>
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </Select>
            </div>
          )}

          <TimeframeSelect
            ariaLabel="Analytics timeframe"
            value={period}
            options={STANDARD_TIMEFRAME_OPTIONS}
            disabled={isPending}
            onChange={handleSelectPeriod}
          />

          {showAiSummary && (
            <div
              role="group"
              aria-label="Executive summary mode"
              className="grid grid-cols-2 items-center gap-1 rounded-full border border-line bg-canvas p-0.5 sm:inline-flex"
            >
              <Button
                variant={!useLlm ? "primary" : "ghost"}
                size="sm"
                disabled={isPending}
                aria-pressed={!useLlm}
                onClick={() => handleSummaryModeChange(false)}
              >
                Standard
              </Button>
              <Button
                variant={useLlm ? "primary" : "ghost"}
                size="sm"
                disabled={isPending}
                aria-pressed={useLlm}
                onClick={() => handleSummaryModeChange(true)}
              >
                <Sparkles className="size-3.5" aria-hidden="true" />
                AI Summary
              </Button>
            </div>
          )}

          {branchId === "all" && showReportGenerator && (
            <ReportEmailMenu activePeriod={period} />
          )}

          {showReportGenerator && (
            <Button
              variant="primary"
              size="md"
              fullWidthOnMobile
              onClick={() => setReportOpen(true)}
            >
              <FileDown className="size-4" aria-hidden="true" />
              Save Report
            </Button>
          )}
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-warning/40 bg-warning/10 p-3.5 text-sm text-warning"
        >
          {errorMessage}
        </div>
      )}

      <div
        className={`space-y-3.5 transition-opacity duration-150 sm:space-y-4 ${
          isPending ? "opacity-60" : ""
        }`.trim()}
      >
        {showExecutiveRow && (
          <div className="grid grid-cols-1 gap-3.5 sm:gap-4 md:grid-cols-12">
            <div className="md:col-span-5 lg:col-span-4 xl:col-span-3">
              <HealthScoreMeter health={activeHealth} theme="dark" />
            </div>

            <section
              aria-label="Executive health inference"
              aria-busy={isPending}
              className="flex flex-col justify-between rounded-xl border border-rule bg-raised p-4 sm:p-5 md:col-span-7 lg:col-span-8 xl:col-span-9"
            >
              <div className="flex flex-1 flex-col">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-ink">
                    Executive breakdown
                  </h3>
                  {activeHealth.score !== null && activeNarrative.source === "llm" && (
                    <span className="inline-flex items-center rounded-full border border-positive/40 bg-positive/12 px-2.5 py-0.5 text-xs font-medium text-positive">
                      {activeNarrative.model || "Open-source LLM"}
                    </span>
                  )}
                </div>

                <div aria-live="polite" className="sr-only">
                  {isPending
                    ? useLlm
                      ? "Generating AI summary"
                      : "Updating analytics summary"
                    : "Analytics summary ready"}
                </div>

                {activeHealth.score === null ? (
                  <div className="flex flex-1 items-center justify-center py-6 text-center">
                    <p className="text-sm text-muted">No data available.</p>
                  </div>
                ) : (
                  <p className="mt-3 w-full text-sm leading-relaxed text-ink sm:text-base">
                    {activeNarrative.summary}
                  </p>
                )}
              </div>

              <dl className="mt-4 border-t border-rule pt-3">
                <div className="min-w-0">
                  <dt className="text-xs font-medium text-faint">
                    Scoring model
                  </dt>
                  <dd className="mt-0.5 text-xs text-muted">
                    {activeHealth.formula_summary}
                  </dd>
                </div>
              </dl>
            </section>
          </div>
        )}

        <ReportModuleGrid
          analytics={activeData}
          viewingAllBranches={viewingAllBranches}
          enabledModules={DEFAULT_ENABLED_MODULES}
          theme="auto"
          showRevenue={showRevenue}
          printable={false}
        />
      </div>

      {showReportGenerator && (
        <BranchReportModal
          open={reportOpen}
          onClose={handleCloseReport}
          organizationName={organizationName}
          branches={branches ?? []}
          initialBranchId={selectedBranchId}
          initialPeriod={period}
          initialUseLlm={useLlm}
        />
      )}
    </section>
  );
}
