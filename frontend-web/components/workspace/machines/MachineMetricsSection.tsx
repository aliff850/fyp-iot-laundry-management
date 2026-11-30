"use client";

import React, { useMemo } from "react";
import { AlertTriangle, CalendarClock, CalendarPlus } from "lucide-react";
import type { RemoteMachine } from "@/app/branches/[branchId]/machines/actions";
import type { BranchOverviewAnalytics } from "@/lib/auth/business";
import { PerformanceChart } from "@/components/workspace/branches/PerformanceChart";

export interface MachineUsageAdvisory {
  machineIds: string[];
  machineLabels: string[];
  recommendedIntervalDays: number;
  recommendedIntervalLabel: string;
  message: string;
}

export function recommendIntervalForUsage(
  completedCycles: number,
  totalRunningMinutes: number,
): { days: number; label: string } {
  if (completedCycles >= 30 || totalRunningMinutes >= 120) {
    return { days: 14, label: "2-week" };
  }
  if (completedCycles >= 10 || totalRunningMinutes >= 30) {
    return { days: 21, label: "3-week" };
  }
  return { days: 28, label: "4-week" };
}

export function evaluateMachineUsageAdvisory(
  machines: RemoteMachine[],
): MachineUsageAdvisory | null {
  if (machines.length === 0) return null;

  const entries = machines
    .map((machine) => {
      const completedCycles = Math.max(0, machine.usage?.completed_cycles ?? 0);
      const totalRunningSeconds = Math.max(
        0,
        machine.usage?.total_running_seconds ?? 0,
      );
      const totalRunningMinutes =
        typeof machine.usage?.total_running_minutes === "number"
          ? Math.max(0, machine.usage.total_running_minutes)
          : Math.round((totalRunningSeconds / 60) * 10) / 10;
      return {
        machine,
        completedCycles,
        totalRunningSeconds,
        totalRunningMinutes,
      };
    })
    .filter((item) => item.completedCycles > 0 || item.totalRunningSeconds > 0);

  if (entries.length === 0) return null;

  const maxCycles = entries.reduce(
    (acc, item) => Math.max(acc, item.completedCycles),
    0,
  );
  const maxSeconds = entries.reduce(
    (acc, item) => Math.max(acc, item.totalRunningSeconds),
    0,
  );

  const scored = entries.map((item) => {
    const cycleNorm = maxCycles > 0 ? item.completedCycles / maxCycles : 0;
    const runtimeNorm = maxSeconds > 0 ? item.totalRunningSeconds / maxSeconds : 0;
    const denom = (maxCycles > 0 ? 1 : 0) + (maxSeconds > 0 ? 1 : 0);
    const score = denom > 0 ? (cycleNorm + runtimeNorm) / denom : 0;
    return { ...item, score };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.completedCycles !== a.completedCycles) {
      return b.completedCycles - a.completedCycles;
    }
    return b.totalRunningSeconds - a.totalRunningSeconds;
  });

  const peakScore = scored[0].score;
  const flagged = scored.filter(
    (entry) => entry.score >= 0.85 && entry.score >= peakScore - 0.15,
  );
  const targets = flagged.length > 0 ? flagged : [scored[0]];

  const topCycles = targets.reduce(
    (acc, item) => Math.max(acc, item.completedCycles),
    0,
  );
  const topMinutes = targets.reduce(
    (acc, item) => Math.max(acc, item.totalRunningMinutes),
    0,
  );
  const interval = recommendIntervalForUsage(topCycles, topMinutes);

  const machineIds = targets.map((t) => t.machine.source_id);
  const machineLabels = targets.map((t) => t.machine.label);

  const message =
    targets.length === 1
      ? `${machineLabels[0]} has the highest number of cycles and runtime — consider setting a ${interval.label} maintenance interval for it.`
      : `Machines ${machineLabels.join(", ")} have the highest number of cycles and runtime — consider setting a ${interval.label} maintenance interval for them.`;

  return {
    machineIds,
    machineLabels,
    recommendedIntervalDays: interval.days,
    recommendedIntervalLabel: interval.label,
    message,
  };
}

export interface MachineMetricsSectionProps {
  branchId: string;
  role: "owner" | "branch_manager" | "machine_maintenance";
  machines: RemoteMachine[];
  initialAnalytics: BranchOverviewAnalytics | null;
  initialAnalyticsError?: string | null;
  upcomingScheduleCount: number;
  onOpenQuickSchedule: (
    preselectedMachineIds: string[],
    recommendedIntervalDays: number,
  ) => void;
  onOpenScheduleModal: () => void;
}

export function MachineMetricsSection({
  branchId,
  role,
  machines,
  initialAnalytics,
  initialAnalyticsError = null,
  upcomingScheduleCount,
  onOpenQuickSchedule,
  onOpenScheduleModal,
}: MachineMetricsSectionProps) {
  const advisory = useMemo(() => evaluateMachineUsageAdvisory(machines), [machines]);

  if (machines.length === 0) return null;

  return (
    <section
      aria-label="Machine Metrics"
      className="space-y-5 rounded-md border border-line bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-col gap-3 border-b border-rule pb-4 sm:flex-row sm:items-center sm:justify-between">
        <h3 className="text-base font-semibold tracking-tight text-ink">
          Machine Metrics
        </h3>

        <button
          type="button"
          onClick={onOpenScheduleModal}
          className="inline-flex min-h-11 w-full items-center justify-center gap-2 whitespace-nowrap rounded-md border border-control bg-navy px-3.5 py-2 text-xs font-medium text-ink transition-colors duration-150 hover:bg-navy-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:w-auto sm:text-sm"
        >
          <CalendarClock className="size-4 shrink-0" aria-hidden="true" />
          <span>
            Maintenance schedule
            {upcomingScheduleCount > 0 ? ` (${upcomingScheduleCount})` : ""}
          </span>
        </button>
      </div>

      {advisory && (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-md border border-warning/50 bg-warning/10 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:p-4"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 size-4 shrink-0 text-warning"
              aria-hidden="true"
            />
            <p className="text-sm font-medium text-ink">{advisory.message}</p>
          </div>
          <button
            type="button"
            onClick={() =>
              onOpenQuickSchedule(
                advisory.machineIds,
                advisory.recommendedIntervalDays,
              )
            }
            className="inline-flex min-h-11 w-full shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md border border-accent bg-accent px-4 py-2 text-sm font-semibold text-white transition-colors duration-150 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:w-auto"
          >
            <CalendarPlus className="size-4 shrink-0" aria-hidden="true" />
            <span>Schedule</span>
          </button>
        </div>
      )}

      <PerformanceChart
        branchId={branchId}
        initialAnalytics={initialAnalytics}
        initialError={initialAnalyticsError}
        machineMetricsOnly
        showRevenue={role !== "machine_maintenance"}
      />
    </section>
  );
}
