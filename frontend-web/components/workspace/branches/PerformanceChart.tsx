"use client";

import React, { useMemo, useRef, useState, useTransition } from "react";
import type { ChartConfiguration } from "chart.js/auto";
import {
  fetchBranchOverviewAnalytics,
  type FetchOverviewAnalyticsResult,
} from "@/app/branches/[branchId]/overview/actions";
import type {
  BranchOverviewAnalytics,
  OverviewAnalyticsPeriod,
  OverviewIncidentMetrics,
  WorkspaceBranch,
} from "@/lib/auth/business";
import {
  ChartCanvas,
  withHexAlpha,
  type ResolvedTheme,
} from "@/components/workspace/branches/ChartCanvas";
import { BusinessInsightsSections } from "@/components/workspace/branches/BusinessInsightsSections";
import {
  TimeframeSelect,
  type TimeframeOption,
} from "@/components/workspace/common/TimeframeSelect";
import { Select } from "@/components/ui";

export type MachineMetricView = "cycles" | "runtime" | "revenue";

export interface PerformanceChartProps {
  branchId: string;
  initialAnalytics: BranchOverviewAnalytics | null;
  initialError?: string | null;
  branches?: Array<Pick<WorkspaceBranch, "id" | "name">>;
  showMachineMetrics?: boolean;
  showBusinessInsights?: boolean;
  machineMetricsOnly?: boolean;
  showRevenue?: boolean;
  onFetchPeriod?: (
    branchId: string,
    period: OverviewAnalyticsPeriod
  ) => Promise<FetchOverviewAnalyticsResult>;
}

const PERIOD_OPTIONS: ReadonlyArray<TimeframeOption<OverviewAnalyticsPeriod>> = [
  { value: "day", label: "Today" },
  { value: "week", label: "7 days" },
  { value: "month", label: "30 days" },
  { value: "all", label: "All-Time" },
];

const METRIC_OPTIONS: { key: MachineMetricView; label: string }[] = [
  { key: "cycles", label: "Completed cycles" },
  { key: "runtime", label: "Running minutes" },
  { key: "revenue", label: "Estimated revenue" },
];

const EMPTY_INCIDENT_METRICS: OverviewIncidentMetrics = {
  total_incidents: 0,
  open_count: 0,
  acknowledged_count: 0,
  resolved_count: 0,
  warning_count: 0,
  critical_count: 0,
  machine_count: 0,
  lpg_count: 0,
  avg_acknowledge_minutes: null,
  avg_resolve_minutes: null,
  ack_sample_count: 0,
  resolve_sample_count: 0,
  series: [],
};

export function formatIncidentDuration(
  minutes: number | null,
  hasLoadedData: boolean
): string {
  if (!hasLoadedData) return "—";
  if (minutes === null || !Number.isFinite(minutes)) return "None recorded";
  return `${minutes.toFixed(1)} min`;
}

function emptyFallbackAnalytics(branchId: string, period: OverviewAnalyticsPeriod): BranchOverviewAnalytics {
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

export function selectRevenueSeriesValues(analytics: Pick<BranchOverviewAnalytics, "period" | "granularity" | "revenue_series">): {
  isHourly: boolean;
  heading: string;
  datasetLabel: string;
  values: number[];
} {
  const isHourly = analytics.period === "day" || analytics.granularity === "hour";
  return {
    isHourly,
    heading: isHourly ? "Hourly estimated revenue" : "Daily estimated revenue",
    datasetLabel: isHourly ? "Hourly revenue (RM)" : "Daily revenue (RM)",
    values: analytics.revenue_series.map((pt) => Number(pt.period_revenue_myr || 0)),
  };
}

export function buildGasChartDatasets(
  gasSeries: BranchOverviewAnalytics["gas_series"],
  viewingAllBranches: boolean,
  theme: Pick<
    ResolvedTheme,
    "positive" | "accent" | "warning" | "idle" | "negative" | "control"
  >,
) {
  const pointRadius = gasSeries.series.length > 24 ? 2 : 3;
  const nodeSeries = (gasSeries.node_series ?? []).filter((n) => n.calibrated);
  const lineColors = [
    theme.positive,
    theme.accent,
    theme.warning,
    theme.idle,
    theme.negative,
    theme.control,
  ];

  if (nodeSeries.length > 0) {
    const isSingle = nodeSeries.length === 1;
    return nodeSeries.map((node, idx) => {
      const color = lineColors[idx % lineColors.length];
      const baseLabel = node.label || node.source_id;
      const label =
        viewingAllBranches && node.branch_name
          ? `${baseLabel} (${node.branch_name})`
          : baseLabel;
      return {
        label,
        data: node.values,
        borderColor: color,
        backgroundColor: isSingle ? withHexAlpha(color, "22") : color,
        fill: isSingle,
        spanGaps: false,
        tension: 0.2,
        pointRadius,
        pointHoverRadius: 5,
      };
    });
  }

  return [
    {
      label: "Average gas (PPM)",
      data: gasSeries.series.map((pt) => pt.avg_ppm),
      borderColor: theme.positive,
      backgroundColor: withHexAlpha(theme.positive, "22"),
      fill: true,
      spanGaps: false,
      tension: 0.2,
      pointRadius,
      pointHoverRadius: 5,
    },
  ];
}

const DEFAULT_COMPLAINT_CATEGORY_LABELS: Record<string, string> = {
  payment_qr: "Payment / QR",
  wont_start: "Won't Start",
  door_lock: "Door Lock",
  stopped_or_faulted: "Stopped / Faulted",
  wash_dry_result: "Wash / Dry Result",
  cleanliness: "Cleanliness",
  other: "Other",
};

export function buildComplaintsChartConfig(
  complaints: BranchOverviewAnalytics["complaints"],
  granularity: "hour" | "day",
  theme: ResolvedTheme,
): ChartConfiguration {
  const series = complaints.series ?? [];
  const categoryColors = [
    theme.accent,
    theme.warning,
    theme.negative,
    theme.positive,
    theme.idle,
    theme.control,
    theme.ink,
  ];

  // Determine ordered categories to render as stacked bars
  const categories =
    complaints.categories && complaints.categories.length > 0
      ? complaints.categories
      : Array.from(
          new Set(
            series.flatMap((pt) => Object.keys(pt.by_category ?? {})),
          ),
        ).map((category) => ({
          category,
          label: DEFAULT_COMPLAINT_CATEGORY_LABELS[category] ?? category,
          count: series.reduce(
            (sum, pt) => sum + (pt.by_category?.[category] ?? 0),
            0,
          ),
        }));

  const barDatasets =
    categories.length > 0
      ? categories.map((cat, idx) => ({
          type: "bar" as const,
          label: cat.label,
          data: series.map((pt) => pt.by_category?.[cat.category] ?? 0),
          backgroundColor: categoryColors[idx % categoryColors.length],
          borderRadius: 3,
          stack: "complaints-by-category",
          order: 2,
        }))
      : [
          {
            type: "bar" as const,
            label: "Complaints",
            data: series.map((pt) => pt.count ?? 0),
            backgroundColor: theme.accent,
            borderRadius: 3,
            stack: "complaints-by-category",
            order: 2,
          },
        ];

  const totalLineDataset = {
    type: "line" as const,
    label: "Total complaints",
    data: series.map((pt) => pt.count ?? 0),
    borderColor: theme.ink,
    backgroundColor: theme.ink,
    borderWidth: 2,
    fill: false,
    tension: 0.25,
    pointRadius: series.length > 24 ? 2 : 3,
    pointHoverRadius: 5,
    order: 1,
  };

  return {
    type: "bar",
    data: {
      labels: series.map((pt) => pt.label),
      datasets: [...barDatasets, totalLineDataset],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: theme.reducedMotion ? false : undefined,
      plugins: {
        legend: {
          display: true,
          labels: {
            color: theme.muted,
            boxWidth: 12,
            boxHeight: 12,
          },
        },
      },
      scales: {
        x: {
          stacked: true,
          title: {
            display: true,
            text: granularity === "hour" ? "Hourly MYT" : "Daily MYT",
            color: theme.faint,
          },
          ticks: { color: theme.muted, maxRotation: 0, autoSkip: true },
          grid: { color: theme.rule },
        },
        y: {
          stacked: true,
          beginAtZero: true,
          suggestedMax: 3,
          title: { display: true, text: "Complaints", color: theme.muted },
          ticks: { color: theme.muted, precision: 0 },
          grid: { color: theme.rule },
        },
      },
    },
  };
}

export function PerformanceChart({
  branchId,
  initialAnalytics,
  initialError = null,
  branches,
  showMachineMetrics = true,
  showBusinessInsights = false,
  machineMetricsOnly = false,
  showRevenue = true,
  onFetchPeriod,
}: PerformanceChartProps) {
  const multiBranchMode = branches !== undefined;
  const [selectedBranchId, setSelectedBranchId] = useState<string>(
    multiBranchMode ? branchId || "all" : branchId
  );
  const [period, setPeriod] = useState<OverviewAnalyticsPeriod>(
    initialAnalytics?.period ?? "day"
  );
  const [metricView, setMetricView] = useState<MachineMetricView>("cycles");
  const [analytics, setAnalytics] = useState<BranchOverviewAnalytics | null>(initialAnalytics);
  const [errorMessage, setErrorMessage] = useState<string | null>(initialError);
  const [isPending, startTransition] = useTransition();
  const requestSeqRef = useRef(0);

  const activeData = analytics ?? emptyFallbackAnalytics(selectedBranchId, period);
  const viewingAllBranches =
    multiBranchMode &&
    (analytics ? analytics.branch_id === "all" : selectedBranchId === "all");
  const fetchFn = onFetchPeriod ?? fetchBranchOverviewAnalytics;

  function fetchAnalytics(nextBranchId: string, nextPeriod: OverviewAnalyticsPeriod) {
    const requestId = ++requestSeqRef.current;
    startTransition(async () => {
      const res = await fetchFn(nextBranchId, nextPeriod);
      if (requestSeqRef.current !== requestId) return;
      if (res.ok) {
        setAnalytics(res.data);
        setErrorMessage(null);
      } else {
        setErrorMessage(res.message);
      }
    });
  }

  function handleSelectPeriod(nextPeriod: OverviewAnalyticsPeriod) {
    if (nextPeriod === period && analytics !== null && !errorMessage) return;
    setPeriod(nextPeriod);
    fetchAnalytics(selectedBranchId, nextPeriod);
  }

  function handleSelectBranch(nextBranchId: string) {
    if (nextBranchId === selectedBranchId && analytics !== null && !errorMessage) return;
    setSelectedBranchId(nextBranchId);
    fetchAnalytics(nextBranchId, period);
  }

  const gasLabel = useMemo(() => {
    const gas = activeData.gas_series;
    if (gas.aggregation_mode === "uncalibrated") {
      return "Calibration required";
    }
    if (gas.aggregation_mode === "single_node") {
      const calNode = gas.nodes.find((n) => n.calibrated);
      if (!calNode) return "Single LPG node";
      return viewingAllBranches && calNode.branch_name
        ? `${calNode.label} (${calNode.branch_name})`
        : calNode.label;
    }
    const count =
      gas.node_series && gas.node_series.length > 0
        ? gas.node_series.length
        : gas.node_count;
    return `${count} nodes (separate lines)`;
  }, [activeData, viewingAllBranches]);

  const machineChartConfig = useMemo(() => {
    return (theme: ResolvedTheme): ChartConfiguration => {
      const labels = activeData.machines.map((m) => {
        const name = m.label || m.source_id;
        return viewingAllBranches && m.branch_name ? [name, m.branch_name] : name;
      });
      const programColors = [
        theme.accent,
        theme.positive,
        theme.warning,
        theme.control,
        theme.ink,
        theme.negative,
      ];

      if (metricView === "cycles") {
        const programs = activeData.programs;
        const datasets =
          programs.length > 0
            ? programs.map((prog, idx) => {
                const color = programColors[idx % programColors.length];
                return {
                  label: prog.label,
                  data: activeData.machines.map(
                    (m) => m.cycles_by_program[prog.program_id] ?? 0
                  ),
                  backgroundColor: color,
                  borderRadius: 3,
                };
              })
            : [
                {
                  label: "Completed cycles",
                  data: activeData.machines.map((m) => m.completed_cycles),
                  backgroundColor: theme.accent,
                  borderRadius: 3,
                },
              ];

        return {
          type: "bar",
          data: { labels, datasets },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: theme.reducedMotion ? false : undefined,
            plugins: {
              legend: {
                display: programs.length > 0,
                position: "bottom",
                labels: { color: theme.muted, boxWidth: 12, padding: 14 },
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
                title: { display: true, text: "Cycles", color: theme.muted },
                ticks: { color: theme.muted, precision: 0 },
                grid: { color: theme.rule },
              },
            },
          },
        };
      }

      if (metricView === "runtime") {
        return {
          type: "bar",
          data: {
            labels,
            datasets: [
              {
                label: "Running minutes",
                data: activeData.machines.map((m) => m.running_minutes),
                backgroundColor: theme.positive,
                borderRadius: 3,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: theme.reducedMotion ? false : undefined,
            plugins: {
              legend: { display: false },
            },
            scales: {
              x: {
                ticks: { color: theme.muted },
                grid: { color: theme.rule },
              },
              y: {
                beginAtZero: true,
                title: { display: true, text: "Minutes", color: theme.muted },
                ticks: { color: theme.muted },
                grid: { color: theme.rule },
              },
            },
          },
        };
      }

      return {
        type: "bar",
        data: {
          labels,
          datasets: [
            {
              label: "Estimated revenue (RM)",
              data: activeData.machines.map((m) => Number(m.estimated_revenue_myr || 0)),
              backgroundColor: theme.warning,
              borderRadius: 3,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: theme.reducedMotion ? false : undefined,
          plugins: {
            legend: { display: false },
          },
          scales: {
            x: {
              ticks: { color: theme.muted },
              grid: { color: theme.rule },
            },
            y: {
              beginAtZero: true,
              title: { display: true, text: "RM", color: theme.muted },
              ticks: { color: theme.muted },
              grid: { color: theme.rule },
            },
          },
        },
      };
    };
  }, [activeData.machines, activeData.programs, metricView, viewingAllBranches]);

  const revenueView = useMemo(
    () => selectRevenueSeriesValues(activeData),
    [activeData]
  );

  const revenueChartConfig = useMemo(() => {
    return (theme: ResolvedTheme): ChartConfiguration => {
      const series = activeData.revenue_series;
      return {
        type: "line",
        data: {
          labels: series.map((pt) => pt.label),
          datasets: [
            {
              label: revenueView.datasetLabel,
              data: revenueView.values,
              borderColor: theme.accent,
              backgroundColor: withHexAlpha(theme.accent, "26"),
              fill: true,
              tension: 0.25,
              pointRadius: series.length > 24 ? 2 : 3,
              pointHoverRadius: 5,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: theme.reducedMotion ? false : undefined,
          plugins: {
            legend: { display: false },
          },
          scales: {
            x: {
              title: {
                display: true,
                text: activeData.granularity === "hour" ? "Hourly MYT" : "Daily MYT",
                color: theme.faint,
              },
              ticks: { color: theme.muted, maxRotation: 0, autoSkip: true },
              grid: { color: theme.rule },
            },
            y: {
              beginAtZero: true,
              title: { display: true, text: "RM", color: theme.muted },
              ticks: { color: theme.muted },
              grid: { color: theme.rule },
            },
          },
        },
      };
    };
  }, [activeData.granularity, activeData.revenue_series, revenueView.datasetLabel, revenueView.values]);

  const gasChartConfig = useMemo(() => {
    return (theme: ResolvedTheme): ChartConfiguration => {
      const series = activeData.gas_series.series;
      const datasets = buildGasChartDatasets(
        activeData.gas_series,
        viewingAllBranches,
        theme,
      );
      return {
        type: "line",
        data: {
          labels: series.map((pt) => pt.label),
          datasets,
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: theme.reducedMotion ? false : undefined,
          plugins: {
            legend: {
              display: datasets.length > 1,
              labels: {
                color: theme.muted,
                boxWidth: 12,
                boxHeight: 12,
              },
            },
          },
          scales: {
            x: {
              title: {
                display: true,
                text: activeData.granularity === "hour" ? "Hourly MYT" : "Daily MYT",
                color: theme.faint,
              },
              ticks: { color: theme.muted, maxRotation: 0, autoSkip: true },
              grid: { color: theme.rule },
            },
            y: {
              beginAtZero: true,
              title: { display: true, text: "PPM", color: theme.muted },
              ticks: { color: theme.muted },
              grid: { color: theme.rule },
            },
          },
        },
      };
    };
  }, [activeData.gas_series, activeData.granularity, viewingAllBranches]);

  const complaintsChartConfig = useMemo(() => {
    return (theme: ResolvedTheme): ChartConfiguration =>
      buildComplaintsChartConfig(
        activeData.complaints,
        activeData.granularity,
        theme,
      );
  }, [activeData.complaints, activeData.granularity]);

  const complaintsTotal = activeData.complaints.total ?? 0;
  const activeComplaintsCount = activeData.complaints.active_count ?? 0;
  const resolvedComplaintsCount = activeData.complaints.resolved_count ?? 0;
  const hasComplaintsActivity =
    analytics !== null &&
    complaintsTotal > 0 &&
    activeData.complaints.series.length > 0;

  const hasLoadedData = analytics !== null;
  const incidentMetrics = activeData.incident_metrics ?? EMPTY_INCIDENT_METRICS;
  const incidentSeries = useMemo(
    () => incidentMetrics.series ?? [],
    [incidentMetrics.series]
  );
  const hasIncidentActivity =
    hasLoadedData && incidentMetrics.total_incidents > 0 && incidentSeries.length > 0;
  const unresolvedIncidentsCount =
    incidentMetrics.open_count + incidentMetrics.acknowledged_count;
  const formattedResolveDuration = formatIncidentDuration(
    incidentMetrics.avg_resolve_minutes,
    hasLoadedData
  );

  const incidentChartConfig = useMemo(() => {
    return (theme: ResolvedTheme): ChartConfiguration => ({
      type: "bar",
      data: {
        labels: incidentSeries.map((pt) => pt.label),
        datasets: [
          {
            label: "Warning",
            data: incidentSeries.map((pt) => pt.warning),
            backgroundColor: theme.warning,
            borderRadius: 3,
          },
          {
            label: "Critical",
            data: incidentSeries.map((pt) => pt.critical),
            backgroundColor: theme.negative,
            borderRadius: 3,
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
            labels: {
              color: theme.muted,
              boxWidth: 12,
              boxHeight: 12,
            },
          },
        },
        scales: {
          x: {
            stacked: true,
            ticks: { color: theme.muted, maxRotation: 0, autoSkip: true },
            grid: { color: theme.rule },
          },
          y: {
            stacked: true,
            beginAtZero: true,
            title: { display: true, text: "Incidents", color: theme.muted },
            ticks: { color: theme.muted, precision: 0 },
            grid: { color: theme.rule },
          },
        },
      },
    });
  }, [incidentSeries]);

  const summary = activeData.summary;
  const formattedRevenue = `RM ${Number(summary.estimated_revenue_myr || 0).toFixed(2)}`;
  const formattedRuntime = `${Number(summary.running_minutes || 0).toFixed(1)} min`;
  const calibratedNodeAvgs = activeData.gas_series.nodes
    .filter((n) => n.calibrated && n.period_avg_ppm !== null && Number.isFinite(n.period_avg_ppm))
    .map((n) => Number(n.period_avg_ppm));
  const isMultiNodeGas = calibratedNodeAvgs.length > 1;
  const formattedGas = isMultiNodeGas
    ? `${Math.max(...calibratedNodeAvgs).toFixed(1)} ppm`
    : summary.avg_gas_ppm !== null && summary.avg_gas_ppm !== undefined
      ? `${Number(summary.avg_gas_ppm).toFixed(1)} ppm`
      : "—";

  const visibleMetricOptions = showRevenue
    ? METRIC_OPTIONS
    : METRIC_OPTIONS.filter((opt) => opt.key !== "revenue");

  if (machineMetricsOnly) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label="Machine metric chart"
            className="flex flex-wrap gap-2"
          >
            {visibleMetricOptions.map((opt) => {
              const active = metricView === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setMetricView(opt.key)}
                  className={
                    active
                      ? "min-h-11 whitespace-nowrap rounded-lg border border-navy-selected bg-navy-selected px-3.5 py-2 text-xs font-semibold text-ink transition-colors focus-visible:outline-2 focus-visible:outline-accent"
                      : "min-h-11 whitespace-nowrap rounded-lg border border-control bg-canvas px-3.5 py-2 text-xs font-semibold text-muted transition-colors hover:border-ink/40 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
                  }
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <TimeframeSelect
            ariaLabel="Analytics timeframe"
            value={period}
            options={PERIOD_OPTIONS}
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

        <div className="rounded-lg border border-rule bg-raised p-4 sm:p-5">
          <div className="h-64 w-full min-w-0 sm:h-72">
            {activeData.machines.length === 0 ? (
              <div className="flex h-full items-center justify-center rounded-lg border border-rule bg-canvas/50 p-4 text-center text-sm text-muted">
                No approved machines in this branch.
              </div>
            ) : (
              <ChartCanvas
                ariaLabel={`Machine metrics bar chart showing ${metricView}`}
                buildConfig={machineChartConfig}
              />
            )}
          </div>

          <div className="mt-4 overflow-x-auto rounded-xl border border-rule">
            <table className="min-w-full divide-y divide-rule text-left text-sm">
              <thead className="bg-surface/80">
                <tr>
                  <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-xs font-semibold text-muted">
                    Machine
                  </th>
                  <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-right text-xs font-semibold text-muted">
                    Cycles
                  </th>
                  <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-right text-xs font-semibold text-muted">
                    Runtime (min)
                  </th>
                  {showRevenue && (
                    <th scope="col" className="whitespace-nowrap px-3.5 py-2.5 text-right text-xs font-semibold text-muted">
                      Revenue (RM)
                    </th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-rule bg-surface">
                {activeData.machines.length === 0 ? (
                  <tr>
                    <td colSpan={showRevenue ? 4 : 3} className="px-3.5 py-3 text-sm text-muted">
                      No recorded machine activity for this timeframe.
                    </td>
                  </tr>
                ) : (
                  activeData.machines.map((machine) => (
                    <tr
                      key={`${machine.branch_id ?? ""}:${machine.source_id}`}
                      className="hover:bg-raised/30"
                    >
                      <td className="whitespace-nowrap px-3.5 py-2.5 font-medium text-ink">
                        {machine.label || machine.source_id}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-2.5 text-right text-ink">
                        {machine.completed_cycles}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-2.5 text-right text-ink">
                        {machine.running_minutes.toFixed(1)}
                      </td>
                      {showRevenue && (
                        <td className="whitespace-nowrap px-3.5 py-2.5 text-right text-ink">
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
      </div>
    );
  }

  return (
    <section
      aria-labelledby="branch-analytics-heading"
      className="space-y-4 rounded-xl border border-line bg-surface p-4 sm:space-y-6 sm:p-5"
    >
      {/* Top Toolbar: Heading + Optional Branch Filter + Period Selector */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2
          id="branch-analytics-heading"
          className="text-base font-bold text-ink"
        >
          Branch analytics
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
                value={selectedBranchId}
                disabled={isPending}
                onChange={(e) => handleSelectBranch(e.target.value)}
                className="min-h-11 w-full rounded-lg border border-control bg-canvas px-3 py-2 text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60 sm:w-auto"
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
            options={PERIOD_OPTIONS}
            disabled={isPending}
            onChange={handleSelectPeriod}
          />
        </div>
      </div>

      {/* Inline Service Error Alert (preserves existing data rather than showing fake zeros) */}
      {errorMessage && (
        <div
          role="alert"
          className="rounded-lg border border-warning/40 bg-warning/10 p-3.5 text-sm text-warning"
        >
          {errorMessage}
        </div>
      )}

      {/* 4 Summary KPI Tiles */}
      <dl
        aria-label="Overview performance summary"
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      >
        <div className="min-w-0 rounded-lg border border-rule bg-raised p-3.5 sm:p-4">
          <dt className="text-xs font-medium text-muted">Completed cycles</dt>
          <dd className="mt-1 text-lg font-extrabold tabular-nums text-ink sm:text-2xl">
            {analytics ? summary.completed_cycles : "—"}
          </dd>
        </div>
        <div className="min-w-0 rounded-lg border border-rule bg-raised p-3.5 sm:p-4">
          <dt className="text-xs font-medium text-muted">Total runtime</dt>
          <dd className="mt-1 text-lg font-extrabold tabular-nums text-ink sm:text-2xl">
            {analytics ? formattedRuntime : "—"}
          </dd>
        </div>
        <div className="min-w-0 rounded-lg border border-rule bg-raised p-3.5 sm:p-4">
          <dt className="text-xs font-medium text-muted">Est. revenue</dt>
          <dd className="mt-1 text-lg font-extrabold tabular-nums text-ink sm:text-2xl">
            {analytics ? formattedRevenue : "—"}
          </dd>
        </div>
        <div className="min-w-0 rounded-lg border border-rule bg-raised p-3.5 sm:p-4">
          <dt className="text-xs font-medium text-muted">
            {isMultiNodeGas ? "Peak node avg gas" : "Avg gas PPM"}
          </dt>
          <dd className="mt-1 text-lg font-extrabold tabular-nums text-ink sm:text-2xl">
            {analytics ? formattedGas : "—"}
          </dd>
        </div>
      </dl>

      {/* Section 1: Machine Metrics Bar Chart (Toggleable) + Exact Breakdown Table */}
      {showMachineMetrics && (
      <div className="rounded-lg border border-rule bg-raised p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="text-base font-bold text-ink">Machine metrics</h3>

          <div
            role="group"
            aria-label="Machine metric chart"
            className="flex flex-wrap gap-2"
          >
            {METRIC_OPTIONS.map((opt) => {
              const active = metricView === opt.key;
              return (
                <button
                  key={opt.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setMetricView(opt.key)}
                  className={
                    active
                      ? "min-h-11 whitespace-nowrap rounded-lg border border-navy-selected bg-navy-selected px-3.5 py-2 text-xs font-semibold text-ink transition-colors focus-visible:outline-2 focus-visible:outline-accent"
                      : "min-h-11 whitespace-nowrap rounded-lg border border-control bg-canvas px-3.5 py-2 text-xs font-semibold text-muted transition-colors hover:border-ink/40 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
                  }
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-4 h-64 w-full min-w-0 sm:h-72">
          {activeData.machines.length === 0 ? (
            <div className="flex h-full items-center justify-center rounded-lg border border-rule bg-canvas/50 p-4 text-center text-sm text-muted">
              {viewingAllBranches
                ? (branches?.length ?? 0) === 0
                  ? "No branches recorded yet."
                  : "No approved machines across branches."
                : "No approved machines in this branch."}
            </div>
          ) : (
            <ChartCanvas
              ariaLabel={`Machine metrics bar chart showing ${metricView}`}
              buildConfig={machineChartConfig}
            />
          )}
        </div>

        <div className="mt-4 overflow-x-auto rounded-xl border border-rule">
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
                  Revenue (RM)
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-rule bg-surface">
              {activeData.machines.length === 0 ? (
                <tr>
                  <td colSpan={viewingAllBranches ? 5 : 4} className="px-3.5 py-3 text-sm text-muted">
                    No recorded machine activity for this timeframe.
                  </td>
                </tr>
              ) : (
                activeData.machines.map((machine) => (
                  <tr
                    key={`${machine.branch_id ?? ""}:${machine.source_id}`}
                    className="hover:bg-raised/30"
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
                      {Number(machine.estimated_revenue_myr || 0).toFixed(2)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      )}

      {showBusinessInsights && (
        <BusinessInsightsSections
          analytics={activeData}
          viewingAllBranches={viewingAllBranches}
          hasLoadedData={analytics !== null}
        />
      )}

      {/* Section 2: Estimated Revenue Timeline (Hourly for Today; Cumulative for 7d/30d) */}
      <div className="rounded-lg border border-rule bg-raised p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-ink">
            {revenueView.heading}
          </h3>
          <span className="text-xs font-medium text-faint">
            {activeData.granularity === "hour" ? "Hourly MYT" : "Daily MYT"}
          </span>
        </div>

        <div className="mt-4 h-64 w-full min-w-0">
          {activeData.revenue_series.length === 0 ? (
            <div className="flex h-full items-center justify-center rounded-lg border border-rule bg-canvas/50 p-4 text-center text-sm text-muted">
              No revenue intervals recorded yet.
            </div>
          ) : (
            <ChartCanvas
              ariaLabel={`${revenueView.heading} line chart`}
              buildConfig={revenueChartConfig}
            />
          )}
        </div>
      </div>

      {/* Section 3: Average Environmental Gas (PPM) */}
      <div className="rounded-lg border border-rule bg-raised p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-ink">
            Average environmental gas
          </h3>
          <span className="text-xs font-medium text-muted">{gasLabel}</span>
        </div>

        <div className="mt-4 h-64 w-full min-w-0">
          {activeData.gas_series.series.length === 0 ? (
            <div className="flex h-full items-center justify-center rounded-lg border border-rule bg-canvas/50 p-4 text-center text-sm text-muted">
              No gas telemetry recorded for this timeframe.
            </div>
          ) : (
            <ChartCanvas
              ariaLabel="Average environmental gas PPM line chart"
              buildConfig={gasChartConfig}
            />
          )}
        </div>

        {activeData.gas_series.aggregation_mode === "uncalibrated" && (
          <p className="mt-3 text-xs text-muted">
            Gas PPM readings require a calibrated LPG edge node.
          </p>
        )}
      </div>

      {/* Section 4: Incident Metrics */}
      <div className="rounded-lg border border-rule bg-raised p-4 sm:p-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="text-base font-bold text-ink">Incident metrics</h3>
          <span className="text-xs font-medium text-faint">
            {activeData.granularity === "hour" ? "Hourly MYT" : "Daily MYT"}
          </span>
        </div>

        <dl
          aria-label="Incident metrics summary"
          className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"
        >
          <div className="min-w-0 rounded-xl border border-rule bg-surface p-3.5">
            <dt className="text-xs font-medium text-muted">Incidents</dt>
            <dd className="mt-1 text-lg font-extrabold tabular-nums text-ink sm:text-xl">
              {hasLoadedData ? incidentMetrics.total_incidents : "—"}
            </dd>
          </div>

          <div className="min-w-0 rounded-xl border border-rule bg-surface p-3.5">
            <dt className="text-xs font-medium text-muted">Critical alerts</dt>
            <dd
              className={`mt-1 text-lg font-extrabold tabular-nums sm:text-xl ${
                hasLoadedData && incidentMetrics.critical_count > 0
                  ? "text-negative"
                  : "text-ink"
              }`}
            >
              {hasLoadedData ? incidentMetrics.critical_count : "—"}
            </dd>
          </div>

          <div className="min-w-0 rounded-xl border border-rule bg-surface p-3.5">
            <dt className="text-xs font-medium text-muted">Unresolved</dt>
            <dd className="mt-1 text-lg font-extrabold tabular-nums text-ink sm:text-xl">
              {hasLoadedData ? unresolvedIncidentsCount : "—"}
            </dd>
          </div>

          <div className="min-w-0 rounded-xl border border-rule bg-surface p-3.5">
            <dt className="text-xs font-medium text-muted">Resolved</dt>
            <dd className="mt-1 text-lg font-extrabold tabular-nums text-ink sm:text-xl">
              {hasLoadedData ? incidentMetrics.resolved_count : "—"}
            </dd>
          </div>

          <div className="min-w-0 rounded-xl border border-rule bg-surface p-3.5">
            <dt className="text-xs font-medium text-muted">Avg resolution</dt>
            <dd className="mt-1 text-lg font-extrabold tabular-nums text-ink sm:text-xl">
              {formattedResolveDuration}
            </dd>
          </div>

          <div className="min-w-0 rounded-xl border border-rule bg-surface p-3.5">
            <dt className="text-xs font-medium text-muted">By domain</dt>
            <dd className="mt-1 text-sm font-bold tabular-nums text-ink sm:text-base">
              {hasLoadedData
                ? `${incidentMetrics.machine_count} Machine / ${incidentMetrics.lpg_count} LPG`
                : "—"}
            </dd>
          </div>
        </dl>

        <div className="mt-4 h-56 w-full min-w-0">
          {!hasIncidentActivity ? (
            <div className="flex h-full items-center justify-center rounded-lg border border-rule bg-canvas/50 p-4 text-center text-sm text-muted">
              No incidents recorded in this timeframe.
            </div>
          ) : (
            <ChartCanvas
              ariaLabel="Incident severity trend stacked bar chart"
              buildConfig={incidentChartConfig}
            />
          )}
        </div>
      </div>

      {/* Section 5: Customer Complaints */}
      <div className="rounded-lg border border-rule bg-raised p-4 sm:p-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="text-base font-bold text-ink">Customer complaints</h3>
          <span className="text-xs font-medium text-faint">
            {activeData.granularity === "hour" ? "Hourly MYT" : "Daily MYT"}
          </span>
        </div>

        <dl
          aria-label="Customer complaints summary"
          className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3"
        >
          <div className="min-w-0 rounded-xl border border-rule bg-surface p-3.5">
            <dt className="text-xs font-medium text-muted">Total complaints</dt>
            <dd className="mt-1 text-lg font-extrabold tabular-nums text-ink sm:text-xl">
              {hasLoadedData ? complaintsTotal : "—"}
            </dd>
          </div>

          <div className="min-w-0 rounded-xl border border-rule bg-surface p-3.5">
            <dt className="text-xs font-medium text-muted">Active complaints</dt>
            <dd
              className={`mt-1 text-lg font-extrabold tabular-nums sm:text-xl ${
                hasLoadedData && activeComplaintsCount > 0
                  ? "text-warning"
                  : "text-ink"
              }`}
            >
              {hasLoadedData ? activeComplaintsCount : "—"}
            </dd>
          </div>

          <div className="min-w-0 rounded-xl border border-rule bg-surface p-3.5">
            <dt className="text-xs font-medium text-muted">Resolved complaints</dt>
            <dd
              className={`mt-1 text-lg font-extrabold tabular-nums sm:text-xl ${
                hasLoadedData && resolvedComplaintsCount > 0
                  ? "text-positive"
                  : "text-ink"
              }`}
            >
              {hasLoadedData ? resolvedComplaintsCount : "—"}
            </dd>
          </div>
        </dl>

        <div className="mt-4 h-64 w-full min-w-0">
          {!hasComplaintsActivity ? (
            <div className="flex h-full items-center justify-center rounded-lg border border-rule bg-canvas/50 p-4 text-center text-sm text-muted">
              No customer complaints recorded in this timeframe.
            </div>
          ) : (
            <ChartCanvas
              ariaLabel="Customer complaints by category combo chart"
              buildConfig={complaintsChartConfig}
            />
          )}
        </div>
      </div>
    </section>
  );
}
