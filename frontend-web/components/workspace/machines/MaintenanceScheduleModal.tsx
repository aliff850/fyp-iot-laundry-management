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
import { Button } from "@/components/ui";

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
  loadError?: string | null;
  onClose: () => void;
  onOpenScheduleForm: () => void;
  onSchedulesUpdated: (schedules: MaintenanceScheduleItem[]) => void;
}

export function MaintenanceScheduleModal({
  open,
  branchId,
  schedules,
  loadError = null,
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
      className="fixed inset-0 z-50 m-auto hidden h-11/12 w-11/12 max-w-none flex-col overflow-hidden rounded-xl border border-control bg-surface p-4 text-ink shadow-2xl backdrop:bg-scrim open:flex sm:p-6"
    >
      <div className="flex flex-col gap-3 border-b border-rule pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2.5">
          <CalendarClock className="size-5 shrink-0 text-accent" aria-hidden="true" />
          <h2 id={titleId} className="truncate text-xl font-bold tracking-tight text-ink">
            Maintenance schedule
          </h2>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="primary" className="flex-1 sm:flex-initial"
            onClick={onOpenScheduleForm}
          >
            <CalendarPlus className="size-4 shrink-0" aria-hidden="true" />
            <span>Schedule service</span>
          </Button>
          <Button variant="subtle" size="icon"
            onClick={onClose}
            disabled={Boolean(removingId)}
            aria-label="Close maintenance schedule"
          >
            <X className="size-5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="mt-4 flex-1 overflow-y-auto">
        {schedules.length === 0 ? (
          loadError ? (
            <div
              role="alert"
              className="flex h-full min-h-60 flex-col items-center justify-center rounded-xl border border-warning/50 bg-warning/10 p-6 text-center text-sm text-ink"
            >
              <CalendarClock className="size-10 text-warning" aria-hidden="true" />
              <p className="mt-3 max-w-md font-medium leading-relaxed">{loadError}</p>
            </div>
          ) : (
            <div className="flex h-full min-h-60 flex-col items-center justify-center rounded-lg border border-rule bg-raised/30 p-8 text-center">
              <CalendarClock className="size-10 text-faint" aria-hidden="true" />
              <h3 className="mt-3 text-sm font-semibold text-ink">
                No upcoming maintenance scheduled
              </h3>
              <Button variant="secondary" className="mt-4"
                onClick={onOpenScheduleForm}
              >
                <CalendarPlus className="size-4 shrink-0" aria-hidden="true" />
                <span>Schedule service</span>
              </Button>
            </div>
          )
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {schedules.map((item) => {
              const dueDate = item.next_due_date || item.scheduled_date;
              const isToday = dueDate === todayIso;
              const isRemoving = removingId === item.id;
              return (
                <article
                  key={item.id}
                  className="flex flex-col justify-between gap-3 rounded-lg border border-line bg-raised/50 p-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2 border-b border-rule pb-3">
                      <div className="min-w-0 space-y-1">
                        <p className="text-base font-semibold text-ink">
                          {formatScheduleDateLabel(dueDate)}
                        </p>
                        <span className="inline-flex items-center gap-1 rounded-lg border border-control bg-navy px-2 py-0.5 text-xs font-medium text-on-navy">
                          <Repeat className="size-3 shrink-0 text-accent" aria-hidden="true" />
                          <span>{item.interval_label}</span>
                        </span>
                      </div>
                      <span
                        className={`inline-flex shrink-0 items-center rounded-lg border px-2 py-0.5 text-xs font-medium ${
                          isToday
                            ? "border-warning/60 bg-warning/15 text-warning"
                            : "border-control bg-navy text-on-navy"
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
                              className="flex items-center justify-between gap-2 rounded-xl border border-rule bg-surface px-3 py-2 text-sm"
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
                    <Button variant="destructive-subtle" size="sm"
                      disabled={isRemoving}
                      onClick={() => handleRemove(item)}
                    >
                      <Trash2 className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>{isRemoving ? "Removing..." : "Remove"}</span>
                    </Button>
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
