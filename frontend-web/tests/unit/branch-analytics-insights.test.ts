import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  buildComplaintsChartConfig,
  buildMachineMetricsChartConfig,
  PerformanceChart,
} from "@/components/workspace/branches/PerformanceChart";
import {
  buildBranchComparisonDonutConfig,
  buildBranchReliabilityComboConfig,
  buildProgramMixDonutConfig,
} from "@/components/workspace/branches/analyticsChartConfigs";
import {
  LpgTankLevelsChart,
  deriveLpgTankEntries,
} from "@/components/workspace/branches/LpgTankLevelsChart";
import {
  STANDARD_TIMEFRAME_OPTIONS,
  TimeframeSelect,
} from "@/components/workspace/common/TimeframeSelect";
import { BranchRecordsTable } from "@/components/workspace/records/BranchRecordsTable";
import { BranchIncidentsClient } from "@/components/workspace/incidents/BranchIncidentsClient";
import type { ResolvedTheme } from "@/components/workspace/branches/ChartCanvas";
import type {
  BranchOverviewAnalytics,
  IncidentSummary,
  SafetyNodeDevice,
} from "@/lib/auth/business";

const BRANCH_A = "44444444-4444-4444-4444-444444444444";
const BRANCH_B = "55555555-5555-5555-5555-555555555555";

const THEME: ResolvedTheme = {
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

function makeAnalytics(
  overrides: Partial<BranchOverviewAnalytics> = {},
): BranchOverviewAnalytics {
  return {
    branch_id: "all",
    branch_count: 2,
    period: "day",
    granularity: "hour",
    timezone: "Asia/Kuala_Lumpur",
    coverage: "recorded_cloud_telemetry",
    summary: {
      completed_cycles: 6,
      running_seconds: 1800,
      running_minutes: 30,
      estimated_revenue_myr: "30.00",
      avg_gas_ppm: 18.5,
      gas_node_count: 2,
      total_lpg_nodes: 2,
      gas_aggregation_mode: "multi_node_separate",
      complaints_total: 0,
      incidents_total: 3,
    },
    programs: [{ program_id: "quick", label: "Quick" }],
    machines: [],
    branch_breakdown: [
      {
        branch_id: BRANCH_A,
        branch_name: "MSU Shah Alam",
        completed_cycles: 4,
        running_seconds: 1200,
        running_minutes: 20,
        estimated_revenue_myr: "20.00",
        revenue_share_pct: 66.7,
      },
      {
        branch_id: BRANCH_B,
        branch_name: "Subang SS15",
        completed_cycles: 2,
        running_seconds: 600,
        running_minutes: 10,
        estimated_revenue_myr: "10.00",
        revenue_share_pct: 33.3,
      },
    ],
    branch_reliability: [
      {
        branch_id: BRANCH_A,
        branch_name: "MSU Shah Alam",
        machine_incidents: 2,
        lpg_incidents: 1,
        total_incidents: 3,
        unresolved_incidents: 1,
      },
      {
        branch_id: BRANCH_B,
        branch_name: "Subang SS15",
        machine_incidents: 0,
        lpg_incidents: 0,
        total_incidents: 0,
        unresolved_incidents: 0,
      },
    ],
    program_breakdown: [
      {
        program_id: "quick",
        label: "Quick",
        completed_cycles: 4,
        estimated_revenue_myr: "16.00",
        avg_revenue_myr: "4.00",
        share_pct: 66.7,
      },
      {
        program_id: "standard",
        label: "Standard",
        completed_cycles: 2,
        estimated_revenue_myr: "14.00",
        avg_revenue_myr: "7.00",
        share_pct: 33.3,
      },
    ],
    cycle_outcomes: {
      completed: 6,
      stopped: 0,
      faulted: 0,
      interrupted: 0,
      total: 6,
      completion_rate_pct: 100,
    },
    hourly_demand: [],
    revenue_series: [],
    gas_series: {
      aggregation_mode: "multi_node_separate",
      node_count: 2,
      nodes: [
        {
          branch_id: BRANCH_A,
          branch_name: "MSU Shah Alam",
          source_id: "lpg-01",
          label: "Main Bank",
          calibrated: true,
          period_avg_ppm: 18.5,
          sample_count: 5,
        },
      ],
      series: [{ bucket: "10:00", label: "10:00", avg_ppm: 18.5, contributing_nodes: 1 }],
      node_series: [],
    },
    complaints: {
      implemented: true,
      source: "customer_reports",
      total: 0,
      series: [],
    },
    ...overrides,
  };
}

describe("PerformanceChart removes Average Environmental Gas across organization and branch views", () => {
  it("omits Average environmental gas chart and Avg gas PPM KPI in main branches overview", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const html = renderToStaticMarkup(
      React.createElement(PerformanceChart, {
        branchId: "all",
        branches: [
          { id: BRANCH_A, name: "MSU Shah Alam" },
          { id: BRANCH_B, name: "Subang SS15" },
        ],
        showReportGenerator: true,
        initialAnalytics: makeAnalytics(),
      }),
    );

    expect(html).toContain("Organization Analytics");
    expect(html).toContain("Email PDF");
    expect(html).toContain("Save Report");
    const perfSrc = fs.readFileSync(
      path.resolve(process.cwd(), "components/workspace/branches/PerformanceChart.tsx"),
      "utf8",
    );
    expect(perfSrc).toContain('theme="auto"');
    expect(html).toContain("Overall Health");
    expect(html).toContain("Executive breakdown");
    expect(html).toContain("No data available.");
    expect(html).not.toContain("max-w-prose");
    expect(html).not.toContain("verify gateway connectivity");
    expect(html).toContain("Standard");
    expect(html).toContain("AI Summary");
    expect(html).toContain("Completed cycles");
    expect(html).toContain("Total runtime");
    expect(html).toContain("Est. revenue");
    expect(html).toContain("Incidents");
    expect(html).toContain("Customer reports");
    expect(html).toContain("Branch activity comparison");
    expect(html).toContain("Branch reliability");
    expect(html).toContain("Program mix");
    expect(html).toContain("sm:w-auto");
    expect(html).not.toContain("<table");
    expect(html).not.toContain("Sections (");
    expect(html).not.toContain(">Dark<");
    expect(html).not.toContain(">Light<");
    expect(html).not.toContain("Machine / ");
    expect(html).not.toContain("Average environmental gas");
    expect(html).not.toContain("Avg gas PPM");
    expect(html).not.toContain("Peak node avg gas");
  });

  it("omits Average environmental gas chart, Avg gas PPM KPI, and machine table in specific branch overview", () => {
    const html = renderToStaticMarkup(
      React.createElement(PerformanceChart, {
        branchId: BRANCH_A,
        branches: [{ id: BRANCH_A, name: "MSU Shah Alam" }],
        showReportGenerator: true,
        initialAnalytics: makeAnalytics({ branch_id: BRANCH_A }),
      }),
    );

    expect(html).toContain("Branch Analytics");
    expect(html).not.toContain("Organization Analytics");
    expect(html).toContain("Completed cycles");
    expect(html).toContain("Total runtime");
    expect(html).toContain("Est. revenue");
    expect(html).toContain("Machine performance");
    expect(html).toContain("Program mix");
    expect(html).toContain("Cycle reliability");
    expect(html).toContain("Save Report");
    expect(html).not.toContain("Email PDF");
    expect(html).not.toContain("<table");
    expect(html).not.toContain('aria-valuenow="0"');
    expect(html).not.toContain("Average environmental gas");
    expect(html).not.toContain("Avg gas PPM");
    expect(html).not.toContain("Peak node avg gas");
  });

  it("omits Follow-up open tasks and linked reports on active incidents while keeping Resolved by on resolved incidents", () => {
    const baseIncident: IncidentSummary = {
      id: "11111111-1111-1111-1111-111111111111",
      reference_code: "INC-001",
      branch_id: BRANCH_A,
      branch_name: "MSU Shah Alam",
      device_id: "22222222-2222-2222-2222-222222222222",
      source_id: "washer-sim-01",
      asset_name: "Washer 01",
      domain: "machine",
      condition_key: "fault_code:E01",
      severity: "warning",
      edge_condition_state: "active",
      workflow_state: "open",
      fault_code: "E01",
      fault_name: "Drain timeout",
      summary: "Drain pump exceeded timeout threshold.",
      rule_version: "1.0",
      revision: 1,
      opened_at: "2026-12-20T08:00:00Z",
      last_sample_at: "2026-12-20T08:05:00Z",
      cleared_at: null,
      acknowledged_at: null,
      resolved_at: null,
      resolution_note: null,
      linked_reports_count: 2,
      open_tasks_count: 3,
      diagnosis: null,
    };

    const activeHtml = renderToStaticMarkup(
      React.createElement(BranchIncidentsClient, {
        branchId: BRANCH_A,
        userRole: "owner",
        initialIncidents: [baseIncident],
      }),
    );
    expect(activeHtml).toContain("Hardware ID");
    expect(activeHtml).toContain("Opened");
    expect(activeHtml).toContain("sm:grid-cols-2");
    expect(activeHtml).not.toContain("Follow-up");
    expect(activeHtml).not.toContain("open tasks");
    expect(activeHtml).not.toContain("linked reports");

    const resolvedHtml = renderToStaticMarkup(
      React.createElement(BranchIncidentsClient, {
        branchId: BRANCH_A,
        userRole: "owner",
        initialIncidents: [
          {
            ...baseIncident,
            id: "33333333-3333-3333-3333-333333333333",
            workflow_state: "resolved",
            edge_condition_state: "cleared",
            resolved_at: "2026-12-20T09:00:00Z",
            resolved_by_name: "Aina",
            resolved_by_role: "owner",
          },
        ],
      }),
    );
    expect(resolvedHtml).toContain("Resolved by");
    expect(resolvedHtml).toContain("Aina");
    expect(resolvedHtml).not.toContain("Follow-up");
  });

  it("renders Number of breakdowns in machineMetricsOnly mode even for machine_maintenance when revenue is hidden", () => {
    const html = renderToStaticMarkup(
      React.createElement(PerformanceChart, {
        branchId: BRANCH_A,
        machineMetricsOnly: true,
        showRevenue: false,
        initialAnalytics: makeAnalytics({
          branch_id: BRANCH_A,
          machines: [
            {
              source_id: "washer-01",
              label: "Washer 01",
              device_type: "washer",
              completed_cycles: 5,
              running_seconds: 300,
              running_minutes: 5,
              estimated_revenue_myr: "0.00",
              breakdown_count: 3,
              cycles_by_program: {},
            },
          ],
        }),
      }),
    );

    expect(html).toContain("Completed cycles");
    expect(html).toContain("Running minutes");
    expect(html).toContain("Number of breakdowns");
    expect(html).toContain("Breakdowns");
    expect(html).toContain("tabular-nums");
    expect(html).toContain(">3<");
    expect(html).not.toContain("Estimated revenue");
  });
});

describe("Business insight chart config builders", () => {
  it("builds doughnut configs for branch activity comparison and program mix and combo bar+line for branch reliability", () => {
    const analytics = makeAnalytics();
    const branchCfg = buildBranchComparisonDonutConfig(
      analytics.branch_breakdown ?? [],
      "revenue",
      THEME,
    );
    expect(branchCfg.type).toBe("doughnut");
    expect(branchCfg.data.labels).toEqual(["MSU Shah Alam", "Subang SS15"]);

    const programCfg = buildProgramMixDonutConfig(
      analytics.program_breakdown ?? [],
      THEME,
    );
    expect(programCfg.type).toBe("doughnut");
    expect(programCfg.data.labels).toEqual(["Quick", "Standard"]);
    expect(programCfg.data.datasets[0]?.data).toEqual([4, 2]);

    const reliabilityCfg = buildBranchReliabilityComboConfig(
      analytics.branch_reliability ?? [],
      THEME,
    );
    expect(reliabilityCfg.type).toBe("bar");
    expect(reliabilityCfg.data.labels).toEqual(["MSU Shah Alam", "Subang SS15"]);
    expect(reliabilityCfg.data.datasets.map((d) => [d.label, (d as { type?: string }).type])).toEqual([
      ["Machine incidents", "bar"],
      ["LPG incidents", "bar"],
      ["Total incidents", "line"],
    ]);

    const machineCfg = buildMachineMetricsChartConfig(
      [
        {
          source_id: "washer-01",
          label: "Washer 01",
          device_type: "washer",
          completed_cycles: 5,
          running_seconds: 300,
          running_minutes: 5,
          estimated_revenue_myr: "25.00",
          breakdown_count: 1,
          cycles_by_program: { quick: 5 },
        },
      ],
      analytics.programs,
      "cycles",
      THEME,
    );
    expect(machineCfg.options?.scales?.x?.ticks).toMatchObject({
      maxRotation: 25,
      autoSkip: true,
      autoSkipPadding: 6,
    });

    const complaintsCfg = buildComplaintsChartConfig(
      analytics.complaints,
      "day",
      THEME,
    );
    expect(complaintsCfg.options?.scales?.x?.ticks).toMatchObject({
      autoSkip: true,
      autoSkipPadding: 8,
    });
  });
});

describe("LpgTankLevelsChart live per-node Gas PPM projection", () => {
  it("surfaces live per-node Gas PPM alongside tank levels without averaging", () => {
    const devices: SafetyNodeDevice[] = [
      {
        id: "dev-1",
        source_id: "lpg-node-01",
        type: "lpg_edge_node",
        source_kind: "physical",
        label: "Bank A",
        capacity_kg: 14,
        gas_interpretation: {
          ppm_calibrated: true,
          gas_condition: "normal",
          estimated_ppm: 14.2,
        },
        observation: {
          record_id: "rec-1",
          source_id: "lpg-node-01",
          sample_at: "2026-12-04T14:00:00Z",
          received_at: "2026-12-04T14:00:01Z",
          cloud_received_at: "2026-12-04T14:00:02Z",
          source_time_quality: "gateway_receipt_only",
          freshness: "fresh",
          source_kind: "physical",
          sync_state: "synced",
          quality: { ppm_calibrated: true, gas_condition: "normal" },
          values: {
            lpg_percent: 80,
            lpg_weight_kg: 11.2,
            gross_weight_kg: 26.4,
            mq6_raw_adc: 420,
            voltage: 0.48,
            estimated_ppm: 14.2,
            temperature: 29.0,
            humidity: 66.0,
          },
        },
      },
      {
        id: "dev-2",
        source_id: "lpg-node-02",
        type: "lpg_edge_node",
        source_kind: "physical",
        label: "Bank B",
        capacity_kg: 14,
        gas_interpretation: {
          ppm_calibrated: true,
          gas_condition: "warning",
          estimated_ppm: 32.0,
        },
        observation: {
          record_id: "rec-2",
          source_id: "lpg-node-02",
          sample_at: "2026-12-04T13:55:00Z",
          received_at: "2026-12-04T13:55:01Z",
          cloud_received_at: "2026-12-04T13:55:02Z",
          source_time_quality: "gateway_receipt_only",
          freshness: "stale",
          source_kind: "physical",
          sync_state: "synced",
          quality: {},
          values: {
            lpg_percent: 50,
            lpg_weight_kg: 7.0,
            gross_weight_kg: 22.2,
            mq6_raw_adc: 510,
            voltage: 0.62,
            estimated_ppm: 32.0,
            temperature: 29.5,
            humidity: 67.0,
          },
        },
      },
    ];

    const entries = deriveLpgTankEntries(devices);
    expect(entries[0]?.gasPpm).toBe(14.2);
    expect(entries[0]?.gasPpmText).toBe("14.2 ppm");
    expect(entries[0]?.gasStatusLabel).toBe("Normal");
    expect(entries[1]?.stateLabel).toBe("Offline");
    expect(entries[1]?.gasPpm).toBeNull();
    expect(entries[1]?.gasStatusLabel).toBe("Offline");

    const html = renderToStaticMarkup(
      React.createElement(LpgTankLevelsChart, {
        branchId: BRANCH_A,
        initialSnapshot: {
          branch_id: BRANCH_A,
          checked_at: "2026-12-04T14:00:05Z",
          devices,
          summary: {
            total_nodes: 2,
            fresh_nodes: 1,
            stale_nodes: 1,
            offline_nodes: 0,
            uninitialized_nodes: 0,
          },
        },
      }),
    );

    expect(html).toContain("14.2 ppm");
    expect(html).toContain("Normal");
    expect(html).toContain("11.20 kg");
  });

  it("includes 14 days (biweek) across TimeframeSelect, PerformanceChart, BranchRecordsTable and defaults PerformanceChart & /branches layout to 7 days first", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");

    expect(STANDARD_TIMEFRAME_OPTIONS.some((opt) => opt.value === "biweek" && opt.label === "14 days")).toBe(true);

    const selectHtml = renderToStaticMarkup(
      React.createElement(TimeframeSelect, {
        value: "week",
        onChange: () => {},
      }),
    );
    expect(selectHtml).toContain('value="biweek"');
    expect(selectHtml).toContain("14 days");
    expect(selectHtml).toMatch(/<option[^>]*value="week"[^>]*selected/);

    const fallbackChartHtml = renderToStaticMarkup(
      React.createElement(PerformanceChart, {
        branchId: BRANCH_A,
        initialAnalytics: null,
      }),
    );
    expect(fallbackChartHtml).toContain('value="biweek"');
    expect(fallbackChartHtml).toContain("14 days");
    expect(fallbackChartHtml).toMatch(/<option[^>]*value="week"[^>]*selected/);

    const recordsHtml = renderToStaticMarkup(
      React.createElement(BranchRecordsTable, {
        branchId: BRANCH_A,
        allowedScopes: ["machines"],
        initialData: null,
      }),
    );
    expect(recordsHtml).toContain('value="biweek"');
    expect(recordsHtml).toContain("14 days");

    const branchesPage = fs.readFileSync(
      path.resolve(process.cwd(), "app/branches/page.tsx"),
      "utf8",
    );
    expect(branchesPage).toContain('getOrganizationAnalytics("week")');
    const orgOverviewIdx = branchesPage.indexOf("Organization overview");
    const chartIdx = branchesPage.indexOf("<PerformanceChart");
    const directoryIdx = branchesPage.indexOf("<BranchDirectoryView");
    expect(orgOverviewIdx).toBeGreaterThan(-1);
    expect(chartIdx).toBeGreaterThan(orgOverviewIdx);
    expect(directoryIdx).toBeGreaterThan(chartIdx);

    const branchOverviewPage = fs.readFileSync(
      path.resolve(process.cwd(), "app/branches/[branchId]/overview/page.tsx"),
      "utf8",
    );
    expect(branchOverviewPage).toContain('getBranchOverviewAnalytics(branchId, "week")');

    const machinesPage = fs.readFileSync(
      path.resolve(process.cwd(), "app/branches/[branchId]/machines/page.tsx"),
      "utf8",
    );
    expect(machinesPage).toContain('getBranchOverviewAnalytics(branchId, "week")');
  });
});
