"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import { Calendar, Check, ChevronDown, WashingMachine, Wind, X } from "lucide-react";
import {
  saveMaintenanceSchedule,
  type MaintenanceScheduleItem,
  type RemoteMachine,
} from "@/app/branches/[branchId]/machines/actions";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";

export const MAINTENANCE_INTERVAL_OPTIONS: Array<{
  days: number;
  label: string;
}> = [
  { days: 7, label: "Every 1 week (7 days)" },
  { days: 14, label: "Every 2 weeks (14 days)" },
  { days: 21, label: "Every 3 weeks (21 days)" },
  { days: 28, label: "Every 4 weeks (28 days)" },
  { days: 42, label: "Every 6 weeks (42 days)" },
  { days: 56, label: "Every 8 weeks (56 days)" },
  { days: 84, label: "Every 12 weeks (84 days)" },
];

export function getTodayMytIsoDate(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kuala_Lumpur",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export interface ScheduleMaintenanceModalProps {
  open: boolean;
  branchId: string;
  machines: RemoteMachine[];
  initialSelectedIds: string[];
  initialIntervalDays?: number;
  onClose: () => void;
  onScheduled: (schedules: MaintenanceScheduleItem[]) => void;
}

export function ScheduleMaintenanceModal({
  open,
  branchId,
  machines,
  initialSelectedIds,
  initialIntervalDays = 14,
  onClose,
  onScheduled,
}: ScheduleMaintenanceModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const dateInputId = useId();
  const intervalSelectId = useId();
  const dropdownListId = useId();
  const { notify } = useActionToast();

  const todayIso = getTodayMytIsoDate();
  const [selectedIds, setSelectedIds] = useState<string[]>(initialSelectedIds);
  const [startDate, setStartDate] = useState<string>(todayIso);
  const [intervalDays, setIntervalDays] = useState<number>(initialIntervalDays);
  const [dropdownOpen, setDropdownOpen] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open && typeof dialog.showModal === "function") {
        dialog.showModal();
      }
    } else if (dialog.open && typeof dialog.close === "function") {
      dialog.close();
    }
  }, [open]);

  if (!open) return null;

  const toggleMachine = (sourceId: string) => {
    setSelectedIds((prev) =>
      prev.includes(sourceId)
        ? prev.filter((id) => id !== sourceId)
        : [...prev, sourceId],
    );
  };

  const selectAllMachines = () => {
    setSelectedIds(machines.map((m) => m.source_id));
  };

  const clearSelection = () => {
    setSelectedIds([]);
  };

  const selectedSummary = () => {
    if (selectedIds.length === 0) return "Select machine(s)";
    if (selectedIds.length === 1) {
      const match = machines.find((m) => m.source_id === selectedIds[0]);
      return match ? `${match.label} (${match.source_id})` : selectedIds[0];
    }
    return `${selectedIds.length} machines selected`;
  };

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    if (selectedIds.length === 0) {
      notify({
        kind: "error",
        title: "No machine selected",
        message: "Select at least one machine to schedule maintenance.",
      });
      return;
    }
    if (!startDate) {
      notify({
        kind: "error",
        title: "Missing starting date",
        message: "Choose a starting date before saving.",
      });
      return;
    }

    setSubmitting(true);
    try {
      const result = await saveMaintenanceSchedule(branchId, {
        start_date: startDate,
        interval_days: intervalDays,
        machine_source_ids: selectedIds,
      });
      if (!result.ok) {
        notify({
          kind: "error",
          title: "Schedule failed",
          message: result.message,
        });
        return;
      }
      const selectedInterval =
        MAINTENANCE_INTERVAL_OPTIONS.find((opt) => opt.days === intervalDays)
          ?.label ?? `Every ${intervalDays} days`;
      notify({
        kind: "success",
        title: "Maintenance scheduled",
        message: `Scheduled ${selectedIds.length} machine${selectedIds.length === 1 ? "" : "s"} starting ${startDate} (${selectedInterval}).`,
      });
      onScheduled(result.value.schedules);
      onClose();
    } catch {
      notify({
        kind: "error",
        title: "Schedule failed",
        message: "Could not reach the backend service.",
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      onClose={() => {
        if (!submitting) onClose();
      }}
      onCancel={(event) => {
        if (submitting) event.preventDefault();
      }}
      onClick={(event) => {
        if (!submitting && event.target === dialogRef.current) {
          onClose();
        }
      }}
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 m-auto hidden max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-xl flex-col overflow-hidden rounded-md border border-control bg-surface p-0 text-ink shadow-2xl backdrop:bg-canvas/80 open:flex"
    >
      <div className="flex items-center justify-between gap-3 border-b border-rule px-5 py-4">
        <div className="flex min-w-0 items-center gap-2">
          <Calendar className="size-4 shrink-0 text-accent" aria-hidden="true" />
          <h2 id={titleId} className="truncate text-base font-semibold text-ink">
            Schedule Maintenance
          </h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          aria-label="Close schedule modal"
          className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-line bg-raised text-muted transition-colors hover:border-control hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-1 flex-col overflow-y-auto">
        <div className="flex flex-col gap-4 p-5">
          {/* Full-width Machines Checkbox Multi-Select Dropdown */}
          <div className="w-full space-y-1.5">
            <span className="block text-xs font-medium text-muted">
              Machines
            </span>
            <button
              type="button"
              aria-expanded={dropdownOpen}
              aria-controls={dropdownListId}
              onClick={() => setDropdownOpen((prev) => !prev)}
              className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md border border-control bg-raised px-3 py-2 text-left text-sm text-ink transition-colors hover:border-ink/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <span className="min-w-0 flex-1 break-words">{selectedSummary()}</span>
              <ChevronDown
                className={`size-4 shrink-0 text-muted transition-transform duration-150 ${
                  dropdownOpen ? "rotate-180" : ""
                }`}
                aria-hidden="true"
              />
            </button>

            {dropdownOpen && (
              <div
                id={dropdownListId}
                role="group"
                aria-label="Select machines for maintenance"
                className="mt-1.5 w-full rounded-md border border-control bg-raised p-2"
              >
                <div className="mb-1.5 flex items-center justify-between border-b border-rule pb-1.5 text-xs">
                  <button
                    type="button"
                    onClick={selectAllMachines}
                    className="min-h-11 px-2 font-medium text-accent hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    onClick={clearSelection}
                    className="min-h-11 px-2 font-medium text-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    Clear
                  </button>
                </div>

                <div className="max-h-52 space-y-1 overflow-y-auto">
                  {machines.map((machine) => {
                    const checked = selectedIds.includes(machine.source_id);
                    const MachineIcon =
                      machine.type === "dryer" ? Wind : WashingMachine;
                    return (
                      <label
                        key={machine.source_id}
                        className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-md border px-2.5 py-2 text-sm transition-colors ${
                          checked
                            ? "border-control bg-navy-selected text-ink"
                            : "border-transparent bg-surface/60 text-muted hover:bg-surface hover:text-ink"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleMachine(machine.source_id)}
                          className="size-4 shrink-0 accent-accent"
                        />
                        <MachineIcon
                          className="size-4 shrink-0 text-muted"
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1 font-medium text-ink">
                          {machine.label}
                        </span>
                        <span className="shrink-0 text-xs text-muted">
                          {machine.source_id}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Full-width Starting Date Picker */}
          <div className="w-full space-y-1.5">
            <label
              htmlFor={dateInputId}
              className="block text-xs font-medium text-muted"
            >
              Starting date
            </label>
            <input
              id={dateInputId}
              type="date"
              required
              min={todayIso}
              value={startDate}
              onChange={(event) => setStartDate(event.target.value)}
              className="min-h-11 w-full rounded-md border border-control bg-raised px-3 py-2 text-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            />
          </div>

          {/* Full-width Maintenance Interval Selector */}
          <div className="w-full space-y-1.5">
            <label
              htmlFor={intervalSelectId}
              className="block text-xs font-medium text-muted"
            >
              Maintenance interval
            </label>
            <select
              id={intervalSelectId}
              value={intervalDays}
              onChange={(event) => setIntervalDays(Number(event.target.value))}
              className="min-h-11 w-full rounded-md border border-control bg-raised px-3 py-2 text-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {MAINTENANCE_INTERVAL_OPTIONS.map((opt) => (
                <option key={opt.days} value={opt.days}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {selectedIds.length > 0 && (
            <div className="flex flex-wrap gap-1.5 rounded-md border border-rule bg-raised/40 p-2.5">
              {selectedIds.map((sourceId) => {
                const match = machines.find((m) => m.source_id === sourceId);
                return (
                  <span
                    key={sourceId}
                    className="inline-flex items-center gap-1 rounded-md border border-control bg-navy px-2 py-1 text-xs text-ink"
                  >
                    <Check className="size-3 shrink-0 text-accent" aria-hidden="true" />
                    <span>{match ? match.label : sourceId}</span>
                    <span className="text-xs text-muted">({sourceId})</span>
                  </span>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-col-reverse gap-2 border-t border-rule px-5 py-4 sm:flex-row sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="inline-flex min-h-11 w-full items-center justify-center rounded-md border border-line bg-raised px-4 py-2 text-sm font-medium text-muted transition-colors hover:border-control hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50 sm:w-auto"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || selectedIds.length === 0 || !startDate}
            className="inline-flex min-h-11 w-full items-center justify-center rounded-md border border-accent bg-accent px-4 py-2 text-sm font-semibold text-white transition-colors hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
          >
            {submitting ? "Saving..." : "Save schedule"}
          </button>
        </div>
      </form>
    </dialog>
  );
}
