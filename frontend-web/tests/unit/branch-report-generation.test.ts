import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const createClient = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient }));

import { PerformanceChart } from "@/components/workspace/branches/PerformanceChart";
import { HealthScoreMeter } from "@/components/workspace/branches/report/HealthScoreMeter";
import {
  computeReportModuleLayout,
  DEFAULT_ENABLED_MODULES,
  groupReportModuleRows,
  ReportModuleGrid,
} from "@/components/workspace/branches/report/ReportModuleGrid";
import {
  REPORT_DARK_CHART_THEME,
  REPORT_LIGHT_CHART_THEME,
} from "@/components/workspace/branches/report/reportTheme";
import {
  BranchReportModal,
  resolveInitialReportPeriod,
} from "@/components/workspace/branches/report/BranchReportModal";
import {
  generateBranchReport,
  type BranchHealthScore,
  type BranchReportPayload,
} from "@/lib/auth/business";

const BRANCH_A = "44444444-4444-4444-4444-444444444444";

function sampleHealth(overrides: Partial<BranchHealthScore> = {}): BranchHealthScore {
  return {
    score: 88,
    tier: "healthy",
    label: "Healthy",
    data_sufficiency: "sufficient",
    formula_summary:
      "Weighted linear score: Incident Reliability (40%) + Customer Reports (30%) + Cycle Completion (20%) + Operational Continuity (10%).",
    factors: [
      {
        key: "incident_reliability",
        label: "Incident reliability",
        score: 36,
        max_score: 40,
        detail: "1 warning incident",
      },
      {
        key: "customer_experience",
        label: "Customer reports",
        score: 27,
        max_score: 30,
        detail: "1 resolved report",
      },
      {
        key: "cycle_reliability",
        label: "Cycle reliability",
        score: 18,
        max_score: 20,
        detail: "95.0% completion",
      },
      {
        key: "operational_continuity",
        label: "Activity continuity",
        score: 7,
        max_score: 10,
        detail: "5/7 active days",
      },
    ],
    ...overrides,
  };
}

function sampleReportPayload(scope = "all"): BranchReportPayload {
  return {
    organization_name: "SpinSense Laundry",
    scope,
    scope_label: scope === "all" ? "All Branches" : "MSU Shah Alam",
    period: "month",
    period_label: "Last 30 Days",
    generated_at: "2026-12-05T13:00:00+00:00",
    health: sampleHealth(),
    narrative: {
      summary:
        "SpinSense Laundry achieved an 88% Healthy score over the last 30 days with RM 250.00 in estimated revenue.",
      source: "llm",
      model: "openai/gpt-oss-20b",
      fallback_reason: null,
    },
    analytics: {
      branch_id: scope,
      period: "month",
      granularity: "day",
      timezone: "Asia/Kuala_Lumpur",
      coverage: "recorded_cloud_telemetry",
      summary: {
        completed_cycles: 50,
        running_seconds: 90000,
        running_minutes: 1500,
        estimated_revenue_myr: "250.00",
        avg_gas_ppm: 12,
        gas_node_count: 1,
        total_lpg_nodes: 1,
        gas_aggregation_mode: "single_node",
        complaints_total: 1,
        incidents_total: 1,
      },
      programs: [{ program_id: "quick", label: "Quick" }],
      machines: [
        {
          source_id: "sim-washer-01",
          label: "Washer 01",
          device_type: "washer",
          completed_cycles: 50,
          running_seconds: 90000,
          running_minutes: 1500,
          estimated_revenue_myr: "250.00",
          breakdown_count: 1,
          cycles_by_program: { quick: 50 },
        },
      ],
      branch_breakdown: [],
      branch_reliability: [],
      program_breakdown: [],
      cycle_outcomes: {
        completed: 50,
        stopped: 0,
        faulted: 0,
        interrupted: 0,
        total: 50,
        completion_rate_pct: 100,
      },
      hourly_demand: [],
      revenue_series: [],
      gas_series: {
        aggregation_mode: "single_node",
        node_count: 1,
        nodes: [],
        series: [],
        node_series: [],
      },
      incident_metrics: {
        total_incidents: 1,
        open_count: 0,
        acknowledged_count: 0,
        resolved_count: 1,
        warning_count: 1,
        critical_count: 0,
        machine_count: 1,
        lpg_count: 0,
        avg_acknowledge_minutes: 5,
        avg_resolve_minutes: 15,
        ack_sample_count: 1,
        resolve_sample_count: 1,
        series: [],
      },
      complaints: {
        implemented: true,
        source: "customer_reports",
        total: 1,
        active_count: 0,
        resolved_count: 1,
        dismissed_count: 0,
        categories: [],
        series: [],
      },
    },
  };
}

describe("Branch analytics executive report generation", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_API_URL", "http://localhost:8000");
    createClient.mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({
          data: { user: { email_confirmed_at: "2026-10-27" } },
          error: null,
        }),
        getSession: vi.fn().mockResolvedValue({
          data: { session: { access_token: "verified-owner-token" } },
          error: null,
        }),
      },
    });
  });

  it("posts validated period and scope to /organization/reports/generate", async () => {
    const payload = sampleReportPayload(BRANCH_A);
    const fetcher = vi.fn().mockResolvedValue(Response.json(payload));
    vi.stubGlobal("fetch", fetcher);

    const res = await generateBranchReport(BRANCH_A, "month");
    expect(res).toMatchObject({
      ok: true,
      value: {
        scope: BRANCH_A,
        period: "month",
        health: { score: 88, tier: "healthy" },
      },
    });
    expect(fetcher).toHaveBeenCalledWith(
      "http://localhost:8000/organization/reports/generate",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ branch_id: BRANCH_A, period: "month", use_llm: false }),
      })
    );

    await generateBranchReport(BRANCH_A, "week", true);
    expect(fetcher).toHaveBeenLastCalledWith(
      "http://localhost:8000/organization/reports/generate",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ branch_id: BRANCH_A, period: "week", use_llm: true }),
      })
    );
  });

  it("maps daily overview period to 7 days when opening report modal", () => {
    expect(resolveInitialReportPeriod("day")).toBe("week");
    expect(resolveInitialReportPeriod("week")).toBe("week");
    expect(resolveInitialReportPeriod("month")).toBe("month");
    expect(resolveInitialReportPeriod("all")).toBe("all");
  });

  it("reorganizes toggleable report cards without orphaned trailing half-rows", () => {
    // Default All-Branches: 1 full (kpi_summary) + 8 half modules (even count -> all half modules col-span-6)
    const allSlots = computeReportModuleLayout(DEFAULT_ENABLED_MODULES, true);
    expect(allSlots.some((s) => s.key === "machine_performance")).toBe(false);
    expect(
      allSlots.filter((s) => s.colSpanClass === "lg:col-span-6").length
    ).toBe(8);

    // Turning off one half module yields 7 half modules -> final trailing card expands to lg:col-span-12
    const oddSlots = computeReportModuleLayout(
      { ...DEFAULT_ENABLED_MODULES, peak_hours: false },
      true
    );
    const halfPlusTrailing = oddSlots.filter((s) => s.key !== "kpi_summary");
    expect(halfPlusTrailing).toHaveLength(7);
    expect(halfPlusTrailing[halfPlusTrailing.length - 1].colSpanClass).toBe(
      "lg:col-span-12"
    );

    // Single-branch swaps cross-branch cards for Machine Performance (7 half cards -> trailing expands)
    const singleSlots = computeReportModuleLayout(
      DEFAULT_ENABLED_MODULES,
      false
    );
    expect(singleSlots.some((s) => s.key === "machine_performance")).toBe(true);
    expect(singleSlots.some((s) => s.key === "branch_comparison")).toBe(false);
    expect(singleSlots[singleSlots.length - 1].colSpanClass).toBe(
      "lg:col-span-12"
    );

    const groupedAll = groupReportModuleRows(allSlots);
    expect(groupedAll.map((r) => r.length)).toEqual([1, 2, 2, 2, 2]);
    const groupedOdd = groupReportModuleRows(oddSlots);
    expect(groupedOdd.map((r) => r.length)).toEqual([1, 2, 2, 2, 1]);
  });

  it("renders HealthScoreMeter with accessible meter semantics and insufficient-data fallback", () => {
    const html = renderToStaticMarkup(
      React.createElement(HealthScoreMeter, {
        health: sampleHealth({ score: 88, tier: "healthy", label: "Healthy" }),
        theme: "dark",
      })
    );
    expect(html).toContain('role="meter"');
    expect(html).toContain('aria-valuenow="88"');
    expect(html).toContain("88%");
    expect(html).toContain("Healthy");
    expect(html).toContain("<svg");
    expect(html).not.toContain("style=");

    const emptyHtml = renderToStaticMarkup(
      React.createElement(HealthScoreMeter, {
        health: sampleHealth({
          score: null,
          tier: "insufficient_data",
          label: "Insufficient Data",
        }),
        theme: "light",
      })
    );
    expect(emptyHtml).toContain("Insufficient Data");
    expect(emptyHtml).toContain("—");
    expect(emptyHtml).not.toContain("style=");
  });

  it("renders ReportModuleGrid with structured incident/complaint metrics and pill toggles", () => {
    const html = renderToStaticMarkup(
      React.createElement(ReportModuleGrid, {
        analytics: sampleReportPayload("all").analytics,
        viewingAllBranches: true,
        enabledModules: DEFAULT_ENABLED_MODULES,
        theme: "light",
      })
    );

    expect(html).toContain("Critical");
    expect(html).toContain("Unresolved");
    expect(html).toContain("Active");
    expect(html).toContain("Resolved");
    expect(html).not.toContain("critical /");
    expect(html).not.toContain("active /");
    expect(html).toContain("rounded-full");
    expect(html).toContain("print:grid-cols-12");
    expect(html).toContain("print:col-span-6");
    expect(html).toContain("print:grid-cols-5");
    expect(html).toContain("print:h-60");
    expect(REPORT_DARK_CHART_THEME.canvasBg).toBe("#22252e");
    expect(REPORT_DARK_CHART_THEME.muted).toBe("#ffffff");
    expect(REPORT_LIGHT_CHART_THEME.canvasBg).toBe("#f8fafc");
  });

  it("renders Save Report button in /branches PerformanceChart header only when enabled", () => {
    const withButton = renderToStaticMarkup(
      React.createElement(PerformanceChart, {
        branchId: "all",
        branches: [{ id: BRANCH_A, name: "MSU Shah Alam" }],
        showReportGenerator: true,
        organizationName: "SpinSense Laundry",
        initialAnalytics: sampleReportPayload("all").analytics,
      })
    );
    expect(withButton).toContain("Save Report");

    const withoutButton = renderToStaticMarkup(
      React.createElement(PerformanceChart, {
        branchId: BRANCH_A,
        initialAnalytics: sampleReportPayload(BRANCH_A).analytics,
      })
    );
    expect(withoutButton).not.toContain("Save Report");
  });

  it("renders BranchReportModal controls, restricted 7d/30d/All-Time options, dark/light switcher, and layout", () => {
    const html = renderToStaticMarkup(
      React.createElement(BranchReportModal, {
        open: true,
        onClose: () => {},
        organizationName: "SpinSense Laundry",
        branches: [{ id: BRANCH_A, name: "MSU Shah Alam" }],
        initialBranchId: "all",
        initialPeriod: "day",
        initialReport: sampleReportPayload("all"),
      })
    );

    expect(html).toContain("Report Generation");
    expect(html).toContain("7 days");
    expect(html).toContain("30 days");
    expect(html).toContain("All-Time");
    expect(html).not.toContain(">Today<");
    expect(html).toContain("Dark");
    expect(html).toContain("Light");
    expect(html).toContain("Standard");
    expect(html).toContain("AI Summary");
    expect(html).toContain('data-report-theme="dark"');
    expect(html).toContain("openai/gpt-oss-20b");
    expect(html).toContain("88%");
    expect(html).not.toContain("uppercase");
    expect(html).toContain("report-modal-root");
    expect(html).toContain('role="dialog"');
    expect(html).toContain("print:col-span-4");
    expect(html).toContain("print:col-span-8");
    expect(html).toContain("print:border-0");

    const standardReport = sampleReportPayload("all");
    standardReport.narrative = {
      summary: "Standard deterministic report overview.",
      source: "rule_based",
      model: null,
      fallback_reason: null,
    };
    const standardHtml = renderToStaticMarkup(
      React.createElement(BranchReportModal, {
        open: true,
        onClose: () => {},
        organizationName: "SpinSense Laundry",
        branches: [{ id: BRANCH_A, name: "MSU Shah Alam" }],
        initialBranchId: "all",
        initialPeriod: "day",
        initialReport: standardReport,
      })
    );
    expect(standardHtml).not.toContain("Rule-based fallback");
    expect(standardHtml).not.toContain("Summary engine");
    expect(standardHtml).toContain("Standard deterministic report overview.");

    const closedHtml = renderToStaticMarkup(
      React.createElement(BranchReportModal, {
        open: false,
        onClose: () => {},
        organizationName: "SpinSense Laundry",
        branches: [{ id: BRANCH_A, name: "MSU Shah Alam" }],
        initialBranchId: "all",
        initialPeriod: "day",
      })
    );
    expect(closedHtml).toBe("");
  });

  it("renders single-branch report with Machine Performance and empty-branch Insufficient Data", () => {
    const singleHtml = renderToStaticMarkup(
      React.createElement(BranchReportModal, {
        open: true,
        onClose: () => {},
        organizationName: "MSU Laundry",
        branches: [{ id: BRANCH_A, name: "Subang Jaya Test Branch" }],
        initialBranchId: BRANCH_A,
        initialPeriod: "month",
        initialReport: sampleReportPayload(BRANCH_A),
      })
    );
    expect(singleHtml).toContain("Subang Jaya Test Branch");
    expect(singleHtml).toContain("Machine performance");
    expect(singleHtml).not.toContain("Branch activity comparison");
    expect(singleHtml).toContain("w-full max-w-none");
    expect(singleHtml).toContain("print:max-w-none");
    expect(singleHtml).not.toContain("max-w-6xl");
    expect(singleHtml).toContain("36/40");

    const emptyReport = sampleReportPayload(BRANCH_A);
    emptyReport.scope_label = "MSU Shah Alam Laundry";
    emptyReport.health = sampleHealth({
      score: null,
      tier: "insufficient_data",
      label: "Insufficient Data",
      data_sufficiency: "insufficient_data",
      factors: sampleHealth().factors.map((f) => ({ ...f, score: null })),
    });
    emptyReport.analytics.machines = [];
    emptyReport.analytics.summary.completed_cycles = 0;
    const emptyHtml = renderToStaticMarkup(
      React.createElement(BranchReportModal, {
        open: true,
        onClose: () => {},
        organizationName: "MSU Laundry",
        branches: [{ id: BRANCH_A, name: "MSU Shah Alam Laundry" }],
        initialBranchId: BRANCH_A,
        initialPeriod: "week",
        initialReport: emptyReport,
      })
    );
    expect(emptyHtml).toContain("MSU Shah Alam Laundry");
    expect(emptyHtml).toContain("Insufficient Data");
    expect(emptyHtml).toContain("No data available.");
    expect(emptyHtml).not.toContain("verify gateway connectivity");
    expect(emptyHtml).toContain("No approved machines in this branch.");
    expect(emptyHtml).not.toContain("Email PDF");
    expect(emptyHtml).not.toContain("Automated All-Branches PDF");
    expect(singleHtml).not.toContain("Email PDF");
    expect(singleHtml).not.toContain("max-w-prose");
    expect(singleHtml).toContain("w-full text-sm leading-relaxed");

    const allBranchesHtml = renderToStaticMarkup(
      React.createElement(BranchReportModal, {
        open: true,
        onClose: () => {},
        organizationName: "MSU Laundry",
        branches: [{ id: BRANCH_A, name: "MSU Shah Alam Laundry" }],
        initialBranchId: "all",
        initialPeriod: "week",
        initialReport: sampleReportPayload("all"),
      })
    );
    expect(allBranchesHtml).not.toContain("Email PDF");
    expect(allBranchesHtml).toContain('data-theme="dark"');
  });

  it("renders standalone Email PDF menu, 14-day timeframe option, and theme-isolated report sheet", async () => {
    const { BranchReportModal } = await import(
      "@/components/workspace/branches/report/BranchReportModal"
    );
    const { BranchReportSheet } = await import(
      "@/components/workspace/branches/report/BranchReportSheet"
    );
    const { ReportEmailMenu } = await import(
      "@/components/workspace/branches/report/ReportEmailMenu"
    );
    const { ActionToastProvider } = await import(
      "@/components/workspace/common/ActionToastContext"
    );

    const { default: fs } = await import("node:fs");
    const { default: path } = await import("node:path");

    const modalHtml = renderToStaticMarkup(
      React.createElement(
        ActionToastProvider,
        null,
        React.createElement(BranchReportModal, {
          open: true,
          onClose: () => {},
          organizationName: "SpinSense Laundry",
          branches: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              name: "MSU Shah Alam",
            },
          ],
          initialBranchId: "all",
          initialPeriod: "week",
          initialReport: sampleReportPayload("all"),
        }),
      ),
    );

    expect(modalHtml).not.toContain("Email PDF");
    expect(modalHtml).not.toMatch(/role="dialog"[^>]*data-theme=/);
    expect(modalHtml).toMatch(/data-theme="dark"[^>]*data-report-theme="dark"/);
    expect(modalHtml).toContain("14 days");
    expect(modalHtml).not.toContain("uppercase");

    const emailMenuHtml = renderToStaticMarkup(
      React.createElement(
        ActionToastProvider,
        null,
        React.createElement(ReportEmailMenu, {
          activePeriod: "week",
        }),
      ),
    );
    expect(emailMenuHtml).toContain("Email PDF");

    const sheetHtml = renderToStaticMarkup(
      React.createElement(BranchReportSheet, {
        report: sampleReportPayload("all"),
        theme: "dark",
      }),
    );
    expect(sheetHtml).toContain("SpinSense Laundry");
    expect(sheetHtml).toContain("Operational Performance Report");
    expect(sheetHtml).toContain("Overall Health");
    expect(sheetHtml).not.toContain("uppercase");

    const emailMenuSource = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "components/workspace/branches/report/ReportEmailMenu.tsx",
      ),
      "utf8",
    );
    expect(emailMenuSource).toContain("EMAIL_SCHEDULE_INTERVALS: readonly ReportEmailScheduleInterval[] = [");
    expect(emailMenuSource).toContain("Every {days} days (Past {days} days)");
    expect(emailMenuSource).toContain("Send past {activeSendNowInterval}d PDF now");
    expect(emailMenuSource).toContain("Turn off automated emails");
    expect(emailMenuSource).toContain("ConfirmDialog");
    expect(emailMenuSource).toContain("useActionToast");

    const printClientSource = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "components/workspace/branches/report/ReportPrintClient.tsx",
      ),
      "utf8",
    );
    expect(printClientSource).toContain("data-theme={theme}");
    expect(resolveInitialReportPeriod("biweek")).toBe("biweek");
    expect(resolveInitialReportPeriod("day")).toBe("week");
  });
});
