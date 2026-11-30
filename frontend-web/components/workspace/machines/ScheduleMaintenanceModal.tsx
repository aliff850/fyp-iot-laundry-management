"use client";

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { Calendar, Check, ChevronDown, WashingMachine, Wind, X } from "lucide-react";
import {
  saveMaintenanceSchedule,
  type MaintenanceScheduleItem,
  type RemoteMachine,
} from "@/app/branches/[branchId]/machines/actions";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import { Button, Input, Select } from "@/components/ui";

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
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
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
  const [popoverCoords, setPopoverCoords] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    placement: "bottom" | "top";
  } | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);

  const updatePopoverCoords = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const padding = 12;
    const spacing = 6;
    const spaceBelow = window.innerHeight - rect.bottom - padding - spacing;
    const spaceAbove = rect.top - padding - spacing;
    const openUpward = spaceBelow < 220 && spaceAbove > spaceBelow;
    const availableHeight = Math.max(160, Math.min(300, openUpward ? spaceAbove : spaceBelow));
    const width = Math.min(rect.width, window.innerWidth - padding * 2);
    const left = Math.max(padding, Math.min(rect.left, window.innerWidth - width - padding));

    setPopoverCoords({
      top: openUpward ? rect.top - spacing : rect.bottom + spacing,
      left,
      width,
      maxHeight: availableHeight,
      placement: openUpward ? "top" : "bottom",
    });
  }, []);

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

  useEffect(() => {
    if (!dropdownOpen) return;

    const handleOutside = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        popoverRef.current &&
        !popoverRef.current.contains(target)
      ) {
        setDropdownOpen(false);
      }
    };

    const handleReposition = () => updatePopoverCoords();

    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside);
    return () => {
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
    };
  }, [dropdownOpen, updatePopoverCoords]);

  if (!open) return null;

  const toggleDropdown = () => {
    setDropdownOpen((prev) => {
      const next = !prev;
      if (next) {
        updatePopoverCoords();
      }
      return next;
    });
  };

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
        if (!submitting) {
          setDropdownOpen(false);
          onClose();
        }
      }}
      onCancel={(event) => {
        if (dropdownOpen) {
          event.preventDefault();
          setDropdownOpen(false);
          triggerRef.current?.focus();
          return;
        }
        if (submitting) event.preventDefault();
      }}
      onClick={(event) => {
        if (!submitting && event.target === dialogRef.current) {
          setDropdownOpen(false);
          onClose();
        }
      }}
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 m-auto hidden max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-xl flex-col overflow-hidden rounded-xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-canvas/80 open:flex"
    >
      <div className="flex items-center justify-between gap-3 border-b border-rule px-5 py-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <Calendar className="size-4 shrink-0 text-accent" aria-hidden="true" />
          <h2 id={titleId} className="truncate text-base font-semibold leading-snug text-ink">
            Schedule Maintenance
          </h2>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={onClose}
          disabled={submitting}
          aria-label="Close schedule modal"
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-1 flex-col overflow-y-auto">
        <div className="flex flex-col gap-4 p-5 sm:px-6">
          {/* Full-width Machines Checkbox Multi-Select Floating Dropdown */}
          <div className="relative w-full space-y-1.5">
            <span className="block text-sm font-medium leading-normal text-ink">
              Machines
            </span>
            <button
              ref={triggerRef}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={dropdownOpen}
              aria-controls={dropdownListId}
              onClick={toggleDropdown}
              className={`flex min-h-11 sm:min-h-10 w-full items-center justify-between gap-2 rounded-xl border px-3.5 py-2 text-left text-sm text-ink transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                dropdownOpen
                  ? "border-accent bg-raised/60"
                  : "border-control/80 bg-canvas hover:border-control hover:bg-raised/40"
              }`}
            >
              <span className="min-w-0 flex-1 truncate">{selectedSummary()}</span>
              <ChevronDown
                className={`size-4 shrink-0 text-muted transition-transform duration-150 ${
                  dropdownOpen ? "rotate-180" : ""
                }`}
                aria-hidden="true"
              />
            </button>

            {dropdownOpen && (
              <div
                ref={popoverRef}
                id={dropdownListId}
                role="dialog"
                aria-label="Select machines for maintenance"
                style={
                  popoverCoords
                    ? {
                        position: "fixed",
                        top: `${popoverCoords.top}px`,
                        left: `${popoverCoords.left}px`,
                        width: `${popoverCoords.width}px`,
                        transform:
                          popoverCoords.placement === "top"
                            ? "translateY(-100%)"
                            : "none",
                        zIndex: 60,
                      }
                    : undefined
                }
                className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface p-2 shadow-2xl"
              >
                <div className="mb-1.5 flex items-center justify-between gap-2 border-b border-rule pb-1.5">
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={selectAllMachines}
                    >
                      Select all
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={clearSelection}
                    >
                      Clear
                    </Button>
                  </div>
                  <Button
                    variant="subtle"
                    size="sm"
                    onClick={() => setDropdownOpen(false)}
                  >
                    Done
                  </Button>
                </div>

                <div
                  style={
                    popoverCoords
                      ? { maxHeight: `${Math.max(120, popoverCoords.maxHeight - 64)}px` }
                      : undefined
                  }
                  className="max-h-56 space-y-1 overflow-y-auto pr-0.5"
                >
                  {machines.length === 0 ? (
                    <p className="px-3 py-4 text-center text-xs text-muted">
                      No machines available in this branch.
                    </p>
                  ) : (
                    machines.map((machine) => {
                      const checked = selectedIds.includes(machine.source_id);
                      const MachineIcon =
                        machine.type === "dryer" ? Wind : WashingMachine;
                      return (
                        <button
                          key={machine.source_id}
                          type="button"
                          role="checkbox"
                          aria-checked={checked}
                          onClick={() => toggleMachine(machine.source_id)}
                          className={`flex min-h-11 w-full items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
                            checked
                              ? "border-accent/40 bg-navy/15 text-ink"
                              : "border-transparent bg-transparent text-ink hover:bg-raised"
                          }`}
                        >
                          <span
                            className={`flex size-4 shrink-0 items-center justify-center rounded border transition-colors ${
                              checked
                                ? "border-accent bg-accent text-ink"
                                : "border-control bg-canvas"
                            }`}
                            aria-hidden="true"
                          >
                            {checked && <Check className="size-2.5 stroke-[3]" />}
                          </span>
                          <MachineIcon
                            className="size-4 shrink-0 text-muted"
                            aria-hidden="true"
                          />
                          <span className="min-w-0 flex-1 truncate font-medium text-ink">
                            {machine.label}
                          </span>
                          <span className="shrink-0 text-xs text-muted">
                            {machine.source_id}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Full-width Starting Date Picker */}
          <div className="w-full space-y-1.5">
            <label
              htmlFor={dateInputId}
              className="block text-sm font-medium leading-normal text-ink"
            >
              Starting date
            </label>
            <Input
              id={dateInputId}
              type="date"
              required
              min={todayIso}
              value={startDate}
              onChange={(event) => setStartDate(event.target.value)}
            />
          </div>

          {/* Full-width Maintenance Interval Selector */}
          <div className="w-full space-y-1.5">
            <label
              htmlFor={intervalSelectId}
              className="block text-sm font-medium leading-normal text-ink"
            >
              Maintenance interval
            </label>
            <Select
              id={intervalSelectId}
              value={intervalDays}
              onChange={(event) => setIntervalDays(Number(event.target.value))}
            >
              {MAINTENANCE_INTERVAL_OPTIONS.map((opt) => (
                <option key={opt.days} value={opt.days}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </div>

          {selectedIds.length > 0 && (
            <div className="flex flex-wrap gap-1.5 rounded-lg border border-rule bg-raised/40 p-2.5">
              {selectedIds.map((sourceId) => {
                const match = machines.find((m) => m.source_id === sourceId);
                const label = match ? match.label : sourceId;
                return (
                  <span
                    key={sourceId}
                    className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface py-1 pl-2.5 pr-1.5 text-xs text-ink"
                  >
                    <Check className="size-3 shrink-0 text-positive" aria-hidden="true" />
                    <span className="font-medium">{label}</span>
                    <span className="text-muted">({sourceId})</span>
                    <button
                      type="button"
                      onClick={() => toggleMachine(sourceId)}
                      aria-label={`Remove ${label}`}
                      className="inline-flex size-5 items-center justify-center rounded-full text-muted transition-colors hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
                    >
                      <X className="size-3" aria-hidden="true" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-col-reverse gap-2 border-t border-rule px-5 py-4 sm:flex-row sm:justify-end sm:px-6">
          <Button variant="subtle" fullWidthOnMobile
            onClick={onClose}
            disabled={submitting}
          >
            Cancel
          </Button>
          <Button variant="primary" fullWidthOnMobile
            type="submit"
            disabled={submitting || selectedIds.length === 0 || !startDate}
          >
            {submitting ? "Saving..." : "Save schedule"}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
