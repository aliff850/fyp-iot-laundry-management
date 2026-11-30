"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import {
  CalendarClock,
  CalendarPlus,
  Repeat,
  Trash2,
  WashingMachine,
  Wind,
  X,
} from "lucide-react";
import {
  removeMaintenanceSchedule,
  type MaintenanceScheduleItem,
} from "@/app/branches/[branchId]/machines/actions";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import { getTodayMytIsoDate } from "@/components/workspace/machines/ScheduleMaintenanceModal";

export function formatScheduleDateLabel(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(parsed);
}

export interface MaintenanceScheduleModalProps {
  open: boolean;
  branchId: string;
  schedules: MaintenanceScheduleItem[];
  onClose: () => void;
  onOpenScheduleForm: () => void;
  onSchedulesUpdated: (schedules: MaintenanceScheduleItem[]) => void;
}

export function MaintenanceScheduleModal({
  open,
  branchId,
  schedules,
  onClose,
  onOpenScheduleForm,
  onSchedulesUpdated,
}: MaintenanceScheduleModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const { notify } = useActionToast();
  const [removingId, setRemovingId] = useState<string | null>(null);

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

  const todayIso = getTodayMytIsoDate();

  const handleRemove = async (item: MaintenanceScheduleItem) => {
    if (removingId) return;
    setRemovingId(item.id);
    try {
      const result = await removeMaintenanceSchedule(branchId, item.id);
      if (!result.ok) {
        notify({
          kind: "error",
          title: "Removal failed",
          message: result.message,
        });
        return;
      }
      onSchedulesUpdated(result.value.schedules);
      notify({
        kind: "success",
        title: "Schedule removed",
        message: `Removed maintenance scheduled for ${formatScheduleDateLabel(item.next_due_date)}.`,
      });
    } catch {
      notify({
        kind: "error",
        title: "Removal failed",
        message: "Could not reach the backend service.",
      });
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      onClose={() => {
        if (!removingId) onClose();
      }}
      onCancel={(event) => {
        if (removingId) event.preventDefault();
      }}
      onClick={(event) => {
        if (!removingId && event.target === dialogRef.current) {
          onClose();
        }
      }}
      aria-labelledby={titleId}
      className="fixed inset-0 z-50 m-auto hidden h-11/12 w-11/12 max-w-none flex-col overflow-hidden rounded-md border border-control bg-surface p-4 text-ink shadow-2xl backdrop:bg-canvas/80 open:flex sm:p-6"
    >
      <div className="flex flex-col gap-3 border-b border-rule pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2.5">
          <CalendarClock className="size-5 shrink-0 text-accent" aria-hidden="true" />
          <h2 id={titleId} className="truncate text-xl font-bold tracking-tight text-ink">
            Maintenance Schedule
          </h2>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onOpenScheduleForm}
            className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-md border border-accent bg-accent px-4 py-2 text-sm font-semibold text-white transition-colors hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent sm:flex-initial"
          >
            <CalendarPlus className="size-4 shrink-0" aria-hidden="true" />
            <span>Schedule service</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={Boolean(removingId)}
            aria-label="Close maintenance schedule"
            className="flex size-11 shrink-0 items-center justify-center rounded-md border border-control bg-raised/40 text-muted transition-colors hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="mt-4 flex-1 overflow-y-auto">
        {schedules.length === 0 ? (
          <div className="flex h-full min-h-60 flex-col items-center justify-center rounded-md border border-rule bg-raised/30 p-8 text-center">
            <CalendarClock className="size-10 text-faint" aria-hidden="true" />
            <h3 className="mt-3 text-sm font-semibold text-ink">
              No Upcoming Maintenance Scheduled
            </h3>
            <button
              type="button"
              onClick={onOpenScheduleForm}
              className="mt-4 inline-flex min-h-11 items-center justify-center gap-2 rounded-md border border-control bg-navy px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-navy-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <CalendarPlus className="size-4 shrink-0" aria-hidden="true" />
              <span>Schedule service</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {schedules.map((item) => {
              const dueDate = item.next_due_date || item.scheduled_date;
              const isToday = dueDate === todayIso;
              const isRemoving = removingId === item.id;
              return (
                <article
                  key={item.id}
                  className="flex flex-col justify-between gap-3 rounded-md border border-line bg-raised/50 p-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2 border-b border-rule pb-3">
                      <div className="min-w-0 space-y-1">
                        <p className="text-base font-semibold text-ink">
                          {formatScheduleDateLabel(dueDate)}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                          <span className="inline-flex items-center gap-1 rounded-md border border-control bg-navy px-2 py-0.5 font-medium text-ink">
                            <Repeat className="size-3 shrink-0 text-accent" aria-hidden="true" />
                            <span>{item.interval_label}</span>
                          </span>
                          <span>{dueDate}</span>
                        </div>
                      </div>
                      <span
                        className={`inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-xs font-medium ${
                          isToday
                            ? "border-warning/60 bg-warning/15 text-warning"
                            : "border-control bg-navy text-ink"
                        }`}
                      >
                        {isToday ? "Due today" : "Scheduled"}
                      </span>
                    </div>

                    <div className="space-y-1.5">
                      <p className="text-xs font-medium text-muted">
                        Scheduled machines ({item.machines.length})
                      </p>
                      <ul className="space-y-1.5">
                        {item.machines.map((machine) => {
                          const Icon =
                            machine.type === "dryer" ? Wind : WashingMachine;
                          return (
                            <li
                              key={machine.source_id}
                              className="flex items-center justify-between gap-2 rounded-md border border-rule bg-surface px-3 py-2 text-sm"
                            >
                              <span className="flex min-w-0 items-center gap-2 font-medium text-ink">
                                <Icon
                                  className="size-4 shrink-0 text-muted"
                                  aria-hidden="true"
                                />
                                <span className="truncate">{machine.label}</span>
                              </span>
                              <span className="shrink-0 text-xs text-muted">
                                {machine.source_id}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  </div>

                  <div className="flex justify-end border-t border-rule pt-3">
                    <button
                      type="button"
                      disabled={isRemoving}
                      onClick={() => handleRemove(item)}
                      className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md border border-line bg-surface px-3 py-2 text-xs font-medium text-muted transition-colors hover:border-negative/60 hover:text-negative focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
                    >
                      <Trash2 className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>{isRemoving ? "Removing..." : "Remove"}</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </dialog>
  );
}
