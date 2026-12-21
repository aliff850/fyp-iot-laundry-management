"use client";

import React, { useId, useMemo } from "react";
import { AlertTriangle, CalendarClock, CalendarPlus } from "lucide-react";
import type {
  MaintenanceScheduleItem,
  RemoteMachine,
} from "@/app/branches/[branchId]/machines/actions";
import type { BranchOverviewAnalytics } from "@/lib/auth/business";
import { PerformanceChart } from "@/components/workspace/branches/PerformanceChart";
import { Button } from "@/components/ui";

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

function isCoveredBySchedule(
  sourceId: string,
  recommendedIntervalDays: number,
  schedules: MaintenanceScheduleItem[],
): boolean {
  return schedules.some((schedule) => {
    if (schedule.interval_days <= 0 || schedule.interval_days > recommendedIntervalDays) {
      return false;
    }
    return (
      schedule.machine_source_ids.includes(sourceId) ||
      schedule.machines.some((machine) => machine.source_id === sourceId)
    );
  });
}

export function evaluateMachineUsageAdvisory(
  machines: RemoteMachine[],
  schedules: MaintenanceScheduleItem[] = [],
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

  const uncoveredTargets = targets.filter(
    (item) => !isCoveredBySchedule(item.machine.source_id, interval.days, schedules),
  );
  if (uncoveredTargets.length === 0) return null;

  const displayCycles = uncoveredTargets.reduce(
    (acc, item) => Math.max(acc, item.completedCycles),
    0,
  );
  const displayMinutes = uncoveredTargets.reduce(
    (acc, item) => Math.max(acc, item.totalRunningMinutes),
    0,
  );
  const cycleUnit = displayCycles === 1 ? "cycle" : "cycles";

  const machineIds = uncoveredTargets.map((t) => t.machine.source_id);
  const machineLabels = uncoveredTargets.map((t) => t.machine.label);

  const partiallySuppressed = uncoveredTargets.length < targets.length;
  const message =
    uncoveredTargets.length === 1
      ? `${machineLabels[0]} ${partiallySuppressed ? "is among the highest-usage machines" : "has the highest usage"} (${displayCycles} ${cycleUnit}, ${displayMinutes.toFixed(1)} min). Consider setting a ${interval.label} maintenance interval.`
      : `${machineLabels.join(", ")} ${partiallySuppressed ? "are among the highest-usage machines" : "have the highest usage"} (up to ${displayCycles} ${cycleUnit}, ${displayMinutes.toFixed(1)} min). Consider setting a ${interval.label} maintenance interval.`;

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
  schedules?: MaintenanceScheduleItem[];
  schedulesError?: string | null;
  initialAnalytics: BranchOverviewAnalytics | null;
  initialAnalyticsError?: string | null;
  upcomingScheduleCount?: number;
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
  schedules = [],
  schedulesError = null,
  initialAnalytics,
  initialAnalyticsError = null,
  upcomingScheduleCount,
  onOpenQuickSchedule,
  onOpenScheduleModal,
}: MachineMetricsSectionProps) {
  const headingId = useId();
  const scheduleCount = upcomingScheduleCount ?? schedules.length;
  const advisory = useMemo(
    () => (schedulesError ? null : evaluateMachineUsageAdvisory(machines, schedules)),
    [machines, schedules, schedulesError],
  );

  if (machines.length === 0) return null;

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-4 rounded-xl border border-line bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-col gap-3 border-b border-rule pb-3 sm:flex-row sm:items-center sm:justify-between">
        <h3
          id={headingId}
          className="text-base font-semibold tracking-tight text-ink"
        >
          Machine metrics
        </h3>

        <Button
          variant="secondary"
          size="sm"
          fullWidthOnMobile
          onClick={onOpenScheduleModal}
        >
          <CalendarClock className="size-4 shrink-0" aria-hidden="true" />
          <span>Maintenance schedule</span>
          {scheduleCount > 0 && (
            <span className="rounded-full bg-surface px-1.5 text-xs font-semibold tabular-nums text-muted">
              {scheduleCount}
            </span>
          )}
        </Button>
      </div>

      {advisory && (
        <div
          role="status"
          className="flex flex-col gap-3 rounded-xl border border-warning/50 bg-warning/10 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:p-4"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <AlertTriangle
              className="mt-0.5 size-4 shrink-0 text-warning"
              aria-hidden="true"
            />
            <p className="max-w-prose break-words text-sm font-medium leading-relaxed text-ink">
              {advisory.message}
            </p>
          </div>
          <Button
            variant="warning-subtle"
            size="sm"
            fullWidthOnMobile
            className="shrink-0"
            onClick={() =>
              onOpenQuickSchedule(
                advisory.machineIds,
                advisory.recommendedIntervalDays,
              )
            }
          >
            <CalendarPlus className="size-4 shrink-0" aria-hidden="true" />
            <span>Schedule</span>
          </Button>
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
