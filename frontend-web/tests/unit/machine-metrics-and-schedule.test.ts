import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type {
  BranchOverviewAnalytics,
  MaintenanceScheduleItem,
  RemoteMachine,
} from "@/lib/auth/business";
import {
  evaluateMachineUsageAdvisory,
  MachineMetricsSection,
  recommendIntervalForUsage,
} from "@/components/workspace/machines/MachineMetricsSection";
import { MaintenanceScheduleModal } from "@/components/workspace/machines/MaintenanceScheduleModal";
import { ScheduleMaintenanceModal } from "@/components/workspace/machines/ScheduleMaintenanceModal";
import { notificationVisuals } from "@/components/workspace/notifications/notificationLogic";

function makeMachine(
  overrides: Partial<RemoteMachine> & {
    source_id: string;
    label: string;
  },
): RemoteMachine {
  return {
    type: "washer",
    source: "simulated",
    capacity_kg: 15,
    state: "idle",
    freshness: "fresh",
    last_update: "2026-11-29T12:00:00Z",
    data: { remaining_seconds: 0 },
    usage: {
      completed_cycles: 0,
      total_running_seconds: 0,
      total_running_minutes: 0,
    },
    ...overrides,
  };
}

function makeAnalytics(): BranchOverviewAnalytics {
  return {
    branch_id: "branch-1",
    period: "day",
    granularity: "hour",
    timezone: "Asia/Kuala_Lumpur",
    coverage: "recorded_cloud_telemetry",
    summary: {
      completed_cycles: 41,
      running_seconds: 1441,
      running_minutes: 24.0,
      estimated_revenue_myr: "246.00",
      avg_gas_ppm: null,
      gas_node_count: 0,
      total_lpg_nodes: 0,
      gas_aggregation_mode: "uncalibrated",
      complaints_total: null,
      incidents_total: 0,
    },
    programs: [],
    machines: [
      {
        source_id: "washer-sim-01",
        label: "Washer 01",
        device_type: "washer",
        completed_cycles: 41,
        running_seconds: 1441,
        running_minutes: 24.0,
        estimated_revenue_myr: "246.00",
        cycles_by_program: {},
      },
    ],
    revenue_series: [],
    gas_series: {
      aggregation_mode: "uncalibrated",
      node_count: 0,
      nodes: [],
      series: [],
    },
    complaints: {
      implemented: false,
      source: "deferred_customer_app",
      total: null,
      series: [],
    },
  };
}

describe("Interval-aware machine maintenance advisor", () => {
  it("returns null when no machine has recorded usage", () => {
    const machines = [
      makeMachine({ source_id: "washer-sim-01", label: "Washer 01" }),
    ];
    expect(evaluateMachineUsageAdvisory(machines)).toBeNull();
  });

  it("recommends 2-week interval for high-usage single peak machine", () => {
    const machines = [
      makeMachine({
        source_id: "washer-sim-01",
        label: "Washer 01",
        usage: { completed_cycles: 41, total_running_seconds: 1441, total_running_minutes: 24.0 },
      }),
      makeMachine({
        source_id: "washer-sim-02",
        label: "Washer 02",
        usage: { completed_cycles: 5, total_running_seconds: 300, total_running_minutes: 5.0 },
      }),
    ];

    const advisory = evaluateMachineUsageAdvisory(machines);
    expect(advisory?.machineIds).toEqual(["washer-sim-01"]);
    expect(advisory?.recommendedIntervalDays).toBe(14);
    expect(advisory?.message).toContain("Washer 01 has the highest number of cycles and runtime");
    expect(advisory?.message).toContain("2-week maintenance interval for it.");
  });

  it("recommends 3-week interval for moderate multi-machine leaders", () => {
    const machines = [
      makeMachine({
        source_id: "washer-sim-01",
        label: "Washer A",
        usage: { completed_cycles: 14, total_running_seconds: 2100, total_running_minutes: 35.0 },
      }),
      makeMachine({
        source_id: "dryer-sim-01",
        label: "Dryer B",
        type: "dryer",
        usage: { completed_cycles: 13, total_running_seconds: 1980, total_running_minutes: 33.0 },
      }),
    ];

    const advisory = evaluateMachineUsageAdvisory(machines);
    expect(advisory?.machineIds).toEqual(["washer-sim-01", "dryer-sim-01"]);
    expect(advisory?.recommendedIntervalDays).toBe(21);
    expect(advisory?.message).toContain("Machines Washer A, Dryer B have the highest");
    expect(advisory?.message).toContain("3-week maintenance interval for them.");
  });

  it("maps usage thresholds to 2-week, 3-week, and 4-week intervals", () => {
    expect(recommendIntervalForUsage(30, 10)).toEqual({ days: 14, label: "2-week" });
    expect(recommendIntervalForUsage(5, 130)).toEqual({ days: 14, label: "2-week" });
    expect(recommendIntervalForUsage(12, 20)).toEqual({ days: 21, label: "3-week" });
    expect(recommendIntervalForUsage(4, 15)).toEqual({ days: 28, label: "4-week" });
  });
});

describe("MachineMetricsSection, full-screen MaintenanceScheduleModal & full-width ScheduleMaintenanceModal", () => {
  it("renders Machine Metrics chart/table and hides revenue for machine_maintenance", () => {
    const machines = [
      makeMachine({
        source_id: "washer-sim-01",
        label: "Washer 01",
        usage: { completed_cycles: 41, total_running_seconds: 1441, total_running_minutes: 24.0 },
      }),
    ];

    const html = renderToStaticMarkup(
      React.createElement(MachineMetricsSection, {
        branchId: "branch-1",
        role: "machine_maintenance",
        machines,
        initialAnalytics: makeAnalytics(),
        upcomingScheduleCount: 1,
        onOpenQuickSchedule: vi.fn(),
        onOpenScheduleModal: vi.fn(),
      }),
    );

    expect(html).toContain("Machine Metrics");
    expect(html).toContain("Maintenance schedule (1)");
    expect(html).toContain("Completed cycles");
    expect(html).toContain("Running minutes");
    expect(html).not.toContain("Estimated revenue");
    expect(html).not.toContain("Revenue (RM)");
    expect(html).not.toContain("Average environmental gas");
    expect(html).toContain('aria-label="Analytics timeframe"');
    expect(html).toContain('<option value="all">All-Time</option>');
    expect(html).toContain("Schedule");
  });

  it("renders full-screen MaintenanceScheduleModal matching MachineDetailModal margins with interval info", () => {
    const schedules: MaintenanceScheduleItem[] = [
      {
        id: "sched-1",
        start_date: "2026-11-29",
        next_due_date: "2026-12-05",
        scheduled_date: "2026-12-05",
        interval_days: 14,
        interval_label: "Every 2 weeks",
        machine_source_ids: ["washer-sim-01", "dryer-sim-01"],
        machines: [
          { source_id: "washer-sim-01", label: "Washer 01", type: "washer" },
          { source_id: "dryer-sim-01", label: "Dryer 01", type: "dryer" },
        ],
      },
    ];

    const html = renderToStaticMarkup(
      React.createElement(MaintenanceScheduleModal, {
        open: true,
        branchId: "branch-1",
        schedules,
        onClose: vi.fn(),
        onOpenScheduleForm: vi.fn(),
        onSchedulesUpdated: vi.fn(),
      }),
    );

    expect(html).toContain("h-11/12 w-11/12 max-w-none");
    expect(html).toContain("Every 2 weeks");
    expect(html).toContain("2026-12-05");
    expect(html).toContain("washer-sim-01");
    expect(html).toContain("dryer-sim-01");
    expect(html).not.toContain("font-mono");
  });

  it("renders full-width stacked rows and interval selector in ScheduleMaintenanceModal", () => {
    const machines = [
      makeMachine({ source_id: "washer-sim-01", label: "Heavy Duty Front Load Washer 01" }),
    ];

    const html = renderToStaticMarkup(
      React.createElement(ScheduleMaintenanceModal, {
        open: true,
        branchId: "branch-1",
        machines,
        initialSelectedIds: ["washer-sim-01"],
        initialIntervalDays: 21,
        onClose: vi.fn(),
        onScheduled: vi.fn(),
      }),
    );

    expect(html).toContain("Starting date");
    expect(html).toContain("Maintenance interval");
    expect(html).toContain("Every 2 weeks (14 days)");
    expect(html).toContain("Every 3 weeks (21 days)");
    expect(html).toContain("Heavy Duty Front Load Washer 01");
    expect(html).not.toContain("sm:grid-cols-2");
    expect(html).not.toContain("font-mono");
  });

  it("maps machine_maintenance_due notification kind to Maintenance Due badge", () => {
    const visuals = notificationVisuals({
      severity: "warning",
      kind: "machine_maintenance_due",
    });
    expect(visuals.kindLabel).toBe("Maintenance Due");
  });
});
