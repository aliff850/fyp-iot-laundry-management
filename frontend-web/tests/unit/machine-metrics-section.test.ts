import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  evaluateMachineUsageAdvisory,
  MachineMetricsSection,
  recommendIntervalForUsage,
} from "@/components/workspace/machines/MachineMetricsSection";
import { MaintenanceScheduleModal } from "@/components/workspace/machines/MaintenanceScheduleModal";
import { ScheduleMaintenanceModal } from "@/components/workspace/machines/ScheduleMaintenanceModal";
import { ActionToastProvider } from "@/components/workspace/common/ActionToastContext";
import { PerformanceChart } from "@/components/workspace/branches/PerformanceChart";
import type {
  MaintenanceScheduleItem,
  RemoteMachine,
} from "@/app/branches/[branchId]/machines/actions";
import type { BranchOverviewAnalytics } from "@/lib/auth/business";

const BRANCH_ID = "44444444-4444-4444-4444-444444444444";

function makeMachine(
  source_id: string,
  label: string,
  completed_cycles: number,
  total_running_seconds: number,
): RemoteMachine {
  return {
    source_id,
    type: "washer",
    source: "simulated",
    label,
    capacity_kg: 10,
    state: "idle",
    freshness: "fresh",
    last_update: "2026-12-21T02:00:00Z",
    data: null,
    usage: {
      completed_cycles,
      total_running_seconds,
      total_running_minutes: Math.round((total_running_seconds / 60) * 10) / 10,
    },
  };
}

function makeSchedule(
  id: string,
  interval_days: number,
  machine_source_ids: string[],
): MaintenanceScheduleItem {
  return {
    id,
    start_date: "2026-12-01",
    next_due_date: "2026-12-15",
    scheduled_date: "2026-12-15",
    interval_days,
    interval_label: `${interval_days} days`,
    machine_source_ids,
    machines: machine_source_ids.map((source_id) => ({
      source_id,
      label: source_id,
      type: "washer",
    })),
  };
}

function makeAnalytics(): BranchOverviewAnalytics {
  return {
    branch_id: BRANCH_ID,
    branch_count: 1,
    period: "week",
    granularity: "day",
    timezone: "Asia/Kuala_Lumpur",
    coverage: "recorded_cloud_telemetry",
    summary: {
      completed_cycles: 32,
      running_seconds: 7200,
      running_minutes: 120,
      estimated_revenue_myr: "160.00",
      avg_gas_ppm: null,
      gas_node_count: 0,
      total_lpg_nodes: 0,
      gas_aggregation_mode: "uncalibrated",
      complaints_total: 0,
      incidents_total: 2,
    },
    programs: [{ program_id: "quick", label: "Quick" }],
    machines: [
      {
        source_id: "washer-01",
        label: "Washer 01",
        device_type: "washer",
        completed_cycles: 32,
        running_seconds: 7200,
        running_minutes: 120,
        estimated_revenue_myr: "160.00",
        breakdown_count: 2,
        cycles_by_program: { quick: 32 },
      },
    ],
    cycle_outcomes: {
      completed: 32,
      stopped: 0,
      faulted: 2,
      interrupted: 0,
      total: 34,
      completion_rate_pct: 94.1,
    },
    hourly_demand: [],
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
      series: [],
    },
  };
}

describe("recommendIntervalForUsage", () => {
  it("returns 14, 21, or 28 days at usage boundaries", () => {
    expect(recommendIntervalForUsage(30, 0)).toEqual({ days: 14, label: "2-week" });
    expect(recommendIntervalForUsage(0, 120)).toEqual({ days: 14, label: "2-week" });
    expect(recommendIntervalForUsage(10, 0)).toEqual({ days: 21, label: "3-week" });
    expect(recommendIntervalForUsage(0, 30)).toEqual({ days: 21, label: "3-week" });
    expect(recommendIntervalForUsage(9, 29.9)).toEqual({ days: 28, label: "4-week" });
  });
});

describe("evaluateMachineUsageAdvisory", () => {
  it("returns null for empty list or zero-usage machines", () => {
    expect(evaluateMachineUsageAdvisory([])).toBeNull();
    expect(evaluateMachineUsageAdvisory([makeMachine("w-1", "Washer 01", 0, 0)])).toBeNull();
  });

  it("formats singular and plural advisories with grounded metrics and no em-dash", () => {
    const single = evaluateMachineUsageAdvisory([makeMachine("w-1", "Washer 01", 1, 600)]);
    expect(single).not.toBeNull();
    expect(single?.message).toBe(
      "Washer 01 has the highest usage (1 cycle, 10.0 min). Consider setting a 4-week maintenance interval.",
    );
    expect(single?.message).not.toContain("—");

    const plural = evaluateMachineUsageAdvisory([
      makeMachine("w-1", "Washer 01", 32, 7200),
      makeMachine("w-2", "Washer 02", 30, 7200),
    ]);
    expect(plural?.machineIds).toEqual(["w-1", "w-2"]);
    expect(plural?.recommendedIntervalDays).toBe(14);
    expect(plural?.message).toBe(
      "Washer 01, Washer 02 have the highest usage (up to 32 cycles, 120.0 min). Consider setting a 2-week maintenance interval.",
    );
    expect(plural?.message).not.toContain("—");
  });

  it("suppresses machines already covered by a schedule at or tighter than the recommended interval", () => {
    const machines = [
      makeMachine("w-1", "Washer 01", 32, 7200),
      makeMachine("w-2", "Washer 02", 30, 7200),
    ];

    // All flagged machines covered by a 14-day schedule -> suppressed
    expect(
      evaluateMachineUsageAdvisory(machines, [makeSchedule("s-1", 14, ["w-1", "w-2"])]),
    ).toBeNull();

    // Tighter schedule (7 days) also satisfies a 14-day recommendation
    expect(
      evaluateMachineUsageAdvisory(machines, [makeSchedule("s-1", 7, ["w-1", "w-2"])]),
    ).toBeNull();

    // Looser schedule (28 days) does not suppress a 14-day recommendation
    const looser = evaluateMachineUsageAdvisory(machines, [
      makeSchedule("s-1", 28, ["w-1", "w-2"]),
    ]);
    expect(looser?.machineIds).toEqual(["w-1", "w-2"]);

    // Partial coverage -> recommends only the uncovered machine with accurate wording
    const partial = evaluateMachineUsageAdvisory(machines, [
      makeSchedule("s-1", 14, ["w-1"]),
    ]);
    expect(partial?.machineIds).toEqual(["w-2"]);
    expect(partial?.recommendedIntervalDays).toBe(14);
    expect(partial?.message).toBe(
      "Washer 02 is among the highest-usage machines (30 cycles, 120.0 min). Consider setting a 2-week maintenance interval.",
    );
  });
});

describe("MachineMetricsSection and PerformanceChart machineMetricsOnly polish", () => {
  it("links aria-labelledby to h3, defaults schedule count from schedules, uses size-sm controls, and aligns rounded-xl banner", () => {
    const html = renderToStaticMarkup(
      React.createElement(MachineMetricsSection, {
        branchId: BRANCH_ID,
        role: "owner",
        machines: [makeMachine("washer-01", "Washer 01", 32, 7200)],
        schedules: [
          makeSchedule("s-1", 28, ["washer-01"]),
          makeSchedule("s-2", 28, ["other-machine"]),
        ],
        initialAnalytics: makeAnalytics(),
        onOpenQuickSchedule: () => {},
        onOpenScheduleModal: () => {},
      }),
    );

    const labelledBy = html.match(/aria-labelledby="([^"]+)"/)?.[1];
    expect(labelledBy).toBeTruthy();
    expect(html).toContain(`<h3 id="${labelledBy}"`);
    expect(html).toContain("Machine metrics");
    expect(html).not.toContain("<h2");
    expect(html).toContain("Maintenance schedule");
    expect(html).toContain("tabular-nums text-muted");
    expect(html).toContain(">2<");
    expect(html).toContain('role="status"');
    expect(html).toContain("rounded-xl border border-warning/50 bg-warning/10");
    expect(html).toContain("border-warning/45 bg-warning/12");
    expect(html).toContain("max-w-prose break-words text-sm font-medium leading-relaxed text-ink");
  });

  it("hides advisory banner when schedulesError is present", () => {
    const html = renderToStaticMarkup(
      React.createElement(MachineMetricsSection, {
        branchId: BRANCH_ID,
        role: "owner",
        machines: [makeMachine("washer-01", "Washer 01", 32, 7200)],
        schedules: [],
        schedulesError: "Could not load maintenance schedules.",
        initialAnalytics: makeAnalytics(),
        onOpenQuickSchedule: () => {},
        onOpenScheduleModal: () => {},
      }),
    );

    expect(html).not.toContain('role="status"');
    expect(html).not.toContain("Consider setting a 2-week maintenance interval.");
  });

  it("hides advisory banner when an existing matching schedule covers the peak machine", () => {
    const html = renderToStaticMarkup(
      React.createElement(MachineMetricsSection, {
        branchId: BRANCH_ID,
        role: "owner",
        machines: [makeMachine("washer-01", "Washer 01", 32, 7200)],
        schedules: [makeSchedule("s-1", 14, ["washer-01"])],
        initialAnalytics: makeAnalytics(),
        upcomingScheduleCount: 1,
        onOpenQuickSchedule: () => {},
        onOpenScheduleModal: () => {},
      }),
    );

    expect(html).not.toContain('role="status"');
    expect(html).not.toContain("Consider setting a 2-week maintenance interval.");
  });

  it("renders readable text-sm Highest errors banner and smooth table row hover in machineMetricsOnly mode", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");

    const html = renderToStaticMarkup(
      React.createElement(PerformanceChart, {
        branchId: BRANCH_ID,
        machineMetricsOnly: true,
        showRevenue: true,
        initialAnalytics: makeAnalytics(),
      }),
    );

    expect(html).toContain("transition-colors hover:bg-raised/30");
    expect(html).toContain("Number of breakdowns");

    const chartSource = fs.readFileSync(
      path.resolve(process.cwd(), "components/workspace/branches/PerformanceChart.tsx"),
      "utf8",
    );
    expect(chartSource).toContain("px-4 py-2.5 text-sm");
    expect(chartSource).toContain("Highest errors");
  });

  it("renders sibling schedule modals and fleet empty state in Sentence case without duplicate ISO due dates", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");

    const listHtml = renderToStaticMarkup(
      React.createElement(
        ActionToastProvider,
        null,
        React.createElement(MaintenanceScheduleModal, {
          open: true,
          branchId: BRANCH_ID,
          schedules: [makeSchedule("s-1", 14, ["washer-01"])],
          onClose: () => {},
          onOpenScheduleForm: () => {},
          onSchedulesUpdated: () => {},
        }),
      ),
    );
    expect(listHtml).toContain("Maintenance schedule");
    expect(listHtml).not.toContain("Maintenance Schedule");
    expect(listHtml).toContain("15 Dec 2026");
    expect(listHtml).not.toContain(">2026-12-15<");

    const errorHtml = renderToStaticMarkup(
      React.createElement(
        ActionToastProvider,
        null,
        React.createElement(MaintenanceScheduleModal, {
          open: true,
          branchId: BRANCH_ID,
          schedules: [],
          loadError: "Schedule service is temporarily unavailable.",
          onClose: () => {},
          onOpenScheduleForm: () => {},
          onSchedulesUpdated: () => {},
        }),
      ),
    );
    expect(errorHtml).toContain('role="alert"');
    expect(errorHtml).toContain("Schedule service is temporarily unavailable.");
    expect(errorHtml).not.toContain("No upcoming maintenance scheduled");

    const emptyHtml = renderToStaticMarkup(
      React.createElement(
        ActionToastProvider,
        null,
        React.createElement(MaintenanceScheduleModal, {
          open: true,
          branchId: BRANCH_ID,
          schedules: [],
          onClose: () => {},
          onOpenScheduleForm: () => {},
          onSchedulesUpdated: () => {},
        }),
      ),
    );
    expect(emptyHtml).toContain("No upcoming maintenance scheduled");
    expect(emptyHtml).not.toContain("No Upcoming Maintenance Scheduled");

    const formHtml = renderToStaticMarkup(
      React.createElement(
        ActionToastProvider,
        null,
        React.createElement(ScheduleMaintenanceModal, {
          open: true,
          branchId: BRANCH_ID,
          machines: [makeMachine("washer-01", "Washer 01", 32, 7200)],
          initialSelectedIds: ["washer-01"],
          onClose: () => {},
          onScheduled: () => {},
        }),
      ),
    );
    expect(formHtml).toContain("Schedule maintenance");
    expect(formHtml).not.toContain("Schedule Maintenance");

    const fleetSource = fs.readFileSync(
      path.resolve(process.cwd(), "components/workspace/machines/RemoteMachineFleet.tsx"),
      "utf8",
    );
    expect(fleetSource).toContain("No machines match filter");
    expect(fleetSource).toContain("Reset filters");
    expect(fleetSource).not.toContain("No Machines Match Filter");
    expect(fleetSource).not.toContain("Reset Filters");
  });
});
