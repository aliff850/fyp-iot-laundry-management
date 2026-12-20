import type { ChartConfiguration } from "chart.js/auto";
import type {
  BranchOverviewAnalytics,
  OverviewBranchBreakdown,
  OverviewBranchReliabilityRow,
  OverviewIncidentMetrics,
  OverviewProgramBreakdown,
} from "@/lib/auth/business";
import {
  withHexAlpha,
  type ResolvedTheme,
} from "@/components/workspace/branches/ChartCanvas";

export type MachineMetricView = "cycles" | "runtime" | "revenue" | "breakdowns";

export function formatIncidentDuration(
  minutes: number | null,
  hasLoadedData: boolean
): string {
  if (!hasLoadedData) return "—";
  if (minutes === null || !Number.isFinite(minutes)) return "None recorded";
  return `${minutes.toFixed(1)} min`;
}

export function selectRevenueSeriesValues(
  analytics: Pick<BranchOverviewAnalytics, "period" | "granularity" | "revenue_series">
): {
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
  theme: ResolvedTheme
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

  const categories =
    complaints.categories && complaints.categories.length > 0
      ? complaints.categories
      : Array.from(
          new Set(series.flatMap((pt) => Object.keys(pt.by_category ?? {})))
        ).map((category) => ({
          category,
          label: DEFAULT_COMPLAINT_CATEGORY_LABELS[category] ?? category,
          count: series.reduce(
            (sum, pt) => sum + (pt.by_category?.[category] ?? 0),
            0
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
          maxBarThickness: 48,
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
            maxBarThickness: 48,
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
          position: "bottom",
          labels: {
            color: theme.muted,
            boxWidth: 10,
            boxHeight: 10,
            padding: 8,
            font: { size: 11 },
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
          ticks: {
            color: theme.muted,
            maxRotation: 0,
            autoSkip: true,
            autoSkipPadding: 8,
            font: { size: 11 },
          },
          grid: { color: theme.rule },
        },
        y: {
          stacked: true,
          beginAtZero: true,
          suggestedMax: 3,
          title: { display: true, text: "Complaints", color: theme.muted },
          ticks: { color: theme.muted, precision: 0, font: { size: 11 } },
          grid: { color: theme.rule },
        },
      },
    },
  };
}

/** Build shared Chart.js bar configuration for machine cycles, runtime, breakdowns, or estimated revenue. */
export function buildMachineMetricsChartConfig(
  orderedMachines: BranchOverviewAnalytics["machines"],
  programs: BranchOverviewAnalytics["programs"],
  metricView: MachineMetricView,
  theme: ResolvedTheme,
  options: { viewingAllBranches?: boolean; stackProgramCycles?: boolean } = {}
): ChartConfiguration {
  const { viewingAllBranches = false, stackProgramCycles = true } = options;
  const labels = orderedMachines.map((m) => {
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
    const useStackedPrograms = stackProgramCycles && programs.length > 0;
    const datasets = useStackedPrograms
      ? programs.map((prog, idx) => ({
          label: prog.label,
          data: orderedMachines.map((m) => m.cycles_by_program[prog.program_id] ?? 0),
          backgroundColor: programColors[idx % programColors.length],
          borderRadius: 3,
          maxBarThickness: 48,
        }))
      : [
          {
            label: "Completed cycles",
            data: orderedMachines.map((m) => m.completed_cycles),
            backgroundColor: theme.accent,
            borderRadius: 3,
            maxBarThickness: 48,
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
            display: useStackedPrograms,
            position: "bottom",
            labels: {
              color: theme.muted,
              boxWidth: 10,
              boxHeight: 10,
              padding: 8,
              font: { size: 11 },
            },
          },
        },
        scales: {
          x: {
            stacked: useStackedPrograms,
            ticks: {
              color: theme.muted,
              maxRotation: 25,
              minRotation: 0,
              autoSkip: true,
              autoSkipPadding: 6,
              font: { size: 11 },
            },
            grid: { color: theme.rule },
          },
          y: {
            stacked: useStackedPrograms,
            beginAtZero: true,
            title: { display: true, text: "Cycles", color: theme.muted },
            ticks: { color: theme.muted, precision: 0, font: { size: 11 } },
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
            data: orderedMachines.map((m) => m.running_minutes),
            backgroundColor: theme.positive,
            borderRadius: 3,
            maxBarThickness: 48,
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
            ticks: {
              color: theme.muted,
              maxRotation: 25,
              minRotation: 0,
              autoSkip: true,
              autoSkipPadding: 6,
              font: { size: 11 },
            },
            grid: { color: theme.rule },
          },
          y: {
            beginAtZero: true,
            title: { display: true, text: "Minutes", color: theme.muted },
            ticks: { color: theme.muted, font: { size: 11 } },
            grid: { color: theme.rule },
          },
        },
      },
    };
  }

  if (metricView === "breakdowns") {
    return {
      type: "bar",
      data: {
        labels,
        datasets: [
          {
            label: "Breakdowns",
            data: orderedMachines.map((m) => m.breakdown_count ?? 0),
            backgroundColor: theme.negative,
            borderRadius: 3,
            maxBarThickness: 48,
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
            ticks: {
              color: theme.muted,
              maxRotation: 25,
              minRotation: 0,
              autoSkip: true,
              autoSkipPadding: 6,
              font: { size: 11 },
            },
            grid: { color: theme.rule },
          },
          y: {
            beginAtZero: true,
            suggestedMax: 3,
            title: { display: true, text: "Errors", color: theme.muted },
            ticks: { color: theme.muted, precision: 0, font: { size: 11 } },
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
          data: orderedMachines.map((m) => Number(m.estimated_revenue_myr || 0)),
          backgroundColor: theme.warning,
          borderRadius: 3,
          maxBarThickness: 48,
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
          ticks: {
            color: theme.muted,
            maxRotation: 25,
            minRotation: 0,
            autoSkip: true,
            autoSkipPadding: 6,
            font: { size: 11 },
          },
          grid: { color: theme.rule },
        },
        y: {
          beginAtZero: true,
          title: { display: true, text: "RM", color: theme.muted },
          ticks: { color: theme.muted, font: { size: 11 } },
          grid: { color: theme.rule },
        },
      },
    },
  };
}

/** Build shared Chart.js line configuration for estimated revenue trends. */
export function buildRevenueLineChartConfig(
  revenueSeries: BranchOverviewAnalytics["revenue_series"],
  revenueView: ReturnType<typeof selectRevenueSeriesValues>,
  granularity: BranchOverviewAnalytics["granularity"],
  theme: ResolvedTheme,
  options: { showXAxisTitle?: boolean } = {}
): ChartConfiguration {
  const { showXAxisTitle = true } = options;
  return {
    type: "line",
    data: {
      labels: revenueSeries.map((pt) => pt.label),
      datasets: [
        {
          label: revenueView.datasetLabel,
          data: revenueView.values,
          borderColor: theme.accent,
          backgroundColor: withHexAlpha(theme.accent, "26"),
          fill: true,
          tension: 0.25,
          pointRadius: revenueSeries.length > 24 ? 1.5 : 3,
          pointHoverRadius: 5,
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
          title: showXAxisTitle
            ? {
                display: true,
                text: granularity === "hour" ? "Hourly MYT" : "Daily MYT",
                color: theme.faint,
              }
            : { display: false },
          ticks: {
            color: theme.muted,
            maxRotation: 0,
            autoSkip: true,
            autoSkipPadding: 8,
            font: { size: 11 },
          },
          grid: { color: theme.rule },
        },
        y: {
          beginAtZero: true,
          title: { display: true, text: "RM", color: theme.muted },
          ticks: { color: theme.muted, font: { size: 11 } },
          grid: { color: theme.rule },
        },
      },
    },
  };
}

/** Build shared Chart.js bar configuration for hourly demand distribution. */
export function buildHourlyDemandChartConfig(
  hourlyDemand: NonNullable<BranchOverviewAnalytics["hourly_demand"]>,
  theme: ResolvedTheme
): ChartConfiguration {
  return {
    type: "bar",
    data: {
      labels: hourlyDemand.map((item) => item.hour_label),
      datasets: [
        {
          label: "Completed cycles",
          data: hourlyDemand.map((item) => item.completed_cycles),
          backgroundColor: theme.accent,
          borderRadius: 3,
          maxBarThickness: 48,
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
          ticks: {
            color: theme.muted,
            maxRotation: 0,
            autoSkip: true,
            autoSkipPadding: 8,
            font: { size: 11 },
          },
          grid: { color: theme.rule },
        },
        y: {
          beginAtZero: true,
          title: { display: true, text: "Cycles", color: theme.muted },
          ticks: { color: theme.muted, precision: 0, font: { size: 11 } },
          grid: { color: theme.rule },
        },
      },
    },
  };
}

/** Build shared Chart.js stacked bar configuration for warning vs critical incidents. */
export function buildIncidentSeverityChartConfig(
  incidentSeries: OverviewIncidentMetrics["series"],
  theme: ResolvedTheme
): ChartConfiguration {
  return {
    type: "bar",
    data: {
      labels: incidentSeries.map((pt) => pt.label),
      datasets: [
        {
          label: "Warning",
          data: incidentSeries.map((pt) => pt.warning),
          backgroundColor: theme.warning,
          borderRadius: 3,
          maxBarThickness: 48,
        },
        {
          label: "Critical",
          data: incidentSeries.map((pt) => pt.critical),
          backgroundColor: theme.negative,
          borderRadius: 3,
          maxBarThickness: 48,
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
            color: theme.muted,
            boxWidth: 10,
            boxHeight: 10,
            padding: 10,
            font: { size: 11 },
          },
        },
      },
      scales: {
        x: {
          stacked: true,
          ticks: {
            color: theme.muted,
            maxRotation: 0,
            autoSkip: true,
            autoSkipPadding: 8,
            font: { size: 11 },
          },
          grid: { color: theme.rule },
        },
        y: {
          stacked: true,
          beginAtZero: true,
          suggestedMax: 3,
          title: { display: true, text: "Incidents", color: theme.muted },
          ticks: { color: theme.muted, precision: 0, font: { size: 11 } },
          grid: { color: theme.rule },
        },
      },
    },
  };
}

export type BranchComparisonView = "revenue" | "cycles";
export type ProgramMixMetric = "cycles" | "revenue";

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
  theme: ResolvedTheme
): ChartConfiguration<"doughnut"> {
  const palette = getInsightPalette(theme);
  const isRevenue = branchMetric === "revenue";
  const values = branchBreakdown.map((item) =>
    isRevenue ? Number(item.estimated_revenue_myr || 0) : item.completed_cycles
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

export function buildProgramMixDonutConfig(
  programBreakdown: OverviewProgramBreakdown[],
  theme: ResolvedTheme,
  metric: ProgramMixMetric = "cycles"
): ChartConfiguration<"doughnut"> {
  const palette = getInsightPalette(theme);
  const useCycles = metric === "cycles";
  const values = programBreakdown.map((item) =>
    useCycles ? item.completed_cycles : Number(item.estimated_revenue_myr || 0)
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

export function buildBranchReliabilityComboConfig(
  branchReliability: OverviewBranchReliabilityRow[],
  theme: ResolvedTheme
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
