"use client";

import React, { useId } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import type { RemoteMachine } from "@/app/branches/[branchId]/machines/actions";
import { programDisplayName } from "@/components/workspace/machines/MachineCard";

export interface ProgramEditorModalProps {
  open: boolean;
  machine: RemoteMachine;
  creatingProgram: boolean;
  editingProgramId: string | null;
  selectedProgramRecord: Record<string, unknown> | undefined;
  settings: Record<string, unknown>;
  canEditSettings: boolean;
  savingProgram: boolean;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => void;
  onClose: () => void;
}

export function ProgramEditorModal({
  open,
  machine,
  creatingProgram,
  editingProgramId,
  selectedProgramRecord,
  settings,
  canEditSettings,
  savingProgram,
  onSubmit,
  onClose,
}: ProgramEditorModalProps) {
  const titleId = useId();

  if (!open) return null;

  const heading = creatingProgram
    ? "Add program"
    : `Edit ${programDisplayName(editingProgramId ?? "", selectedProgramRecord)}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      onClick={(event) => {
        if (!savingProgram && event.target === event.currentTarget) {
          onClose();
        }
      }}
      className="fixed inset-0 z-20 flex items-center justify-center bg-canvas/85 p-4"
    >
      <div className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-md border border-control bg-surface text-ink shadow-2xl">
        <div className="flex items-center justify-between gap-3 border-b border-rule px-5 py-4">
          <div className="flex min-w-0 items-center gap-2">
            <SlidersHorizontal
              className="size-4 shrink-0 text-accent"
              aria-hidden="true"
            />
            <h3 id={titleId} className="truncate text-base font-semibold text-ink">
              {heading}
            </h3>
          </div>
          <button
            type="button"
            disabled={savingProgram}
            onClick={onClose}
            aria-label="Close program editor"
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-md border border-line bg-raised text-muted transition-colors hover:border-control hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {!canEditSettings && (
            <div className="mb-4 rounded border border-warning/30 bg-warning/10 p-3 text-xs text-ink">
              <p className="font-semibold text-warning">
                Modifications Restricted
              </p>
              <p className="mt-0.5 text-muted">
                Programs can be changed only while the machine is connected and
                idle.
              </p>
            </div>
          )}

          <form
            key={`${machine.source_id}-${editingProgramId ?? "new"}-${creatingProgram ? "c" : "e"}`}
            onSubmit={onSubmit}
            className="grid grid-cols-1 gap-4 sm:grid-cols-2"
          >
            <label className="flex flex-col gap-1.5 text-xs font-medium text-ink">
              Program name
              <input
                name="name"
                type="text"
                required
                maxLength={18}
                pattern="[A-Za-z0-9][A-Za-z0-9 -]{0,17}"
                disabled={!canEditSettings}
                defaultValue={
                  creatingProgram
                    ? ""
                    : programDisplayName(
                        editingProgramId ?? "",
                        selectedProgramRecord,
                      )
                }
                className="min-h-11 w-full rounded-md border border-control bg-canvas px-3 py-2 text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:bg-raised disabled:text-muted"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-xs font-medium text-ink">
              Cycle Rate (MYR)
              <input
                name="price_myr"
                type="number"
                required
                min="0"
                max="999"
                step="0.01"
                disabled={!canEditSettings}
                defaultValue={String(
                  selectedProgramRecord?.price_myr ??
                    settings.price_myr ??
                    "",
                )}
                className="min-h-11 w-full rounded-md border border-control bg-canvas px-3 py-2 text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:bg-raised disabled:text-muted"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-xs font-medium text-ink">
              Default Duration (Seconds)
              <input
                name="duration_seconds"
                type="number"
                required
                min="1"
                max="7200"
                step="1"
                disabled={!canEditSettings}
                defaultValue={String(
                  selectedProgramRecord?.duration_seconds ??
                    settings.duration_seconds ??
                    "",
                )}
                className="min-h-11 w-full rounded-md border border-control bg-canvas px-3 py-2 text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:bg-raised disabled:text-muted"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-xs font-medium text-ink">
              Operating Temperature (°C)
              <input
                name="target_temperature_c"
                type="number"
                required
                min="0"
                max="90"
                step="1"
                disabled={!canEditSettings}
                defaultValue={String(
                  selectedProgramRecord?.target_temperature_c ??
                    settings.target_temperature_c ??
                    "",
                )}
                className="min-h-11 w-full rounded-md border border-control bg-canvas px-3 py-2 text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:bg-raised disabled:text-muted"
              />
            </label>

            {machine.type !== "dryer" && (
              <>
                <label className="flex flex-col gap-1.5 text-xs font-medium text-ink">
                  Water Level Setting
                  <select
                    name="water_level"
                    disabled={!canEditSettings}
                    defaultValue={String(
                      selectedProgramRecord?.water_level ??
                        settings.water_level ??
                        "",
                    )}
                    className="min-h-11 w-full rounded-md border border-control bg-canvas px-3 py-2 text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:bg-raised disabled:text-muted"
                  >
                    <option value="">Unavailable</option>
                    <option value="low">Low (Economic load)</option>
                    <option value="medium">Medium (Standard load)</option>
                    <option value="high">High (Full drum)</option>
                  </select>
                </label>

                <label className="flex flex-col gap-1.5 text-xs font-medium text-ink">
                  Maximum Spin Speed (RPM)
                  <input
                    name="spin_rpm"
                    type="number"
                    required
                    min="0"
                    max="1200"
                    step="1"
                    disabled={!canEditSettings}
                    defaultValue={String(
                      selectedProgramRecord?.spin_rpm ??
                        settings.spin_rpm ??
                        "",
                    )}
                    className="min-h-11 w-full rounded-md border border-control bg-canvas px-3 py-2 text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:bg-raised disabled:text-muted"
                  />
                </label>
              </>
            )}

            <div className="flex flex-col-reverse gap-2 border-t border-rule pt-4 sm:col-span-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={savingProgram}
                onClick={onClose}
                className="inline-flex min-h-11 min-w-11 w-full items-center justify-center rounded-md border border-control bg-navy px-5 text-sm font-medium text-ink transition-colors hover:bg-navy-hover focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 sm:w-auto"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!canEditSettings || savingProgram}
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-md border border-ink bg-ink px-5 py-2 text-sm font-semibold text-surface transition-colors enabled:hover:border-muted enabled:hover:bg-muted focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:bg-raised disabled:text-muted sm:w-auto"
              >
                {savingProgram ? "Saving..." : "Save program"}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
