"use client";

import React, { useId, useMemo, useState } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import type { RemoteMachine } from "@/app/branches/[branchId]/machines/actions";
import { programDisplayName } from "@/components/workspace/machines/MachineCard";
import {
  Button,
  ConfirmDialog,
  type ConfirmDialogDetail,
  Input,
  Select,
} from "@/components/ui";

export interface ProgramDraftPayload {
  program_id: string;
  create?: boolean;
  name: string;
  price_myr: string;
  duration_seconds: number;
  target_temperature_c: number;
  water_level?: string;
  spin_rpm?: number;
}

export interface ProgramEditorModalProps {
  open: boolean;
  machine: RemoteMachine;
  creatingProgram: boolean;
  editingProgramId: string | null;
  selectedProgramRecord: Record<string, unknown> | undefined;
  settings: Record<string, unknown>;
  canEditSettings: boolean;
  savingProgram: boolean;
  onSubmit: (draft: ProgramDraftPayload) => void | Promise<void>;
  onClose: () => void;
}

/**
 * Parse validated HTML form fields into a typed machine program payload.
 */
export function buildProgramDraftPayload({
  formData,
  programId,
  creatingProgram,
  machineType,
}: {
  formData: FormData;
  programId: string;
  creatingProgram: boolean;
  machineType: RemoteMachine["type"];
}): ProgramDraftPayload {
  const payload: ProgramDraftPayload = {
    program_id: programId,
    ...(creatingProgram ? { create: true } : {}),
    name: String(formData.get("name") || "").trim(),
    price_myr: String(formData.get("price_myr") || ""),
    duration_seconds: Number(formData.get("duration_seconds")),
    target_temperature_c: Number(formData.get("target_temperature_c")),
  };
  if (machineType !== "dryer") {
    payload.water_level = String(formData.get("water_level") || "medium");
    payload.spin_rpm = Number(formData.get("spin_rpm"));
  }
  return payload;
}

function formatWaterLevelLabel(level?: string): string {
  switch (level) {
    case "low":
      return "Low";
    case "high":
      return "High";
    default:
      return "Medium";
  }
}

function buildProgramSummaryDetails(
  draft: ProgramDraftPayload,
  machineType: RemoteMachine["type"],
): ConfirmDialogDetail[] {
  const parsedPrice = Number(draft.price_myr);
  const priceLabel = Number.isFinite(parsedPrice)
    ? `RM ${parsedPrice.toFixed(2)}`
    : `RM ${draft.price_myr}`;
  const details: ConfirmDialogDetail[] = [
    { label: "Program", value: draft.name },
    { label: "Cycle rate", value: priceLabel },
    { label: "Duration", value: `${draft.duration_seconds} s` },
    { label: "Temperature", value: `${draft.target_temperature_c} °C` },
  ];
  if (machineType !== "dryer") {
    details.push(
      { label: "Water level", value: formatWaterLevelLabel(draft.water_level) },
      { label: "Spin speed", value: `${draft.spin_rpm ?? 0} RPM` },
    );
  }
  return details;
}

function ProgramEditorModalContent({
  machine,
  creatingProgram,
  editingProgramId,
  selectedProgramRecord,
  settings,
  canEditSettings,
  savingProgram,
  onSubmit,
  onClose,
}: Omit<ProgramEditorModalProps, "open">) {
  const titleId = useId();
  const [pendingDraft, setPendingDraft] = useState<ProgramDraftPayload | null>(null);

  const heading = creatingProgram
    ? "Add program"
    : `Edit ${programDisplayName(editingProgramId ?? "", selectedProgramRecord)}`;

  const confirmDetails = useMemo(
    () =>
      pendingDraft
        ? buildProgramSummaryDetails(pendingDraft, machine.type)
        : undefined,
    [pendingDraft, machine.type],
  );

  const handleFormSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canEditSettings || savingProgram || !editingProgramId) return;
    const draft = buildProgramDraftPayload({
      formData: new FormData(event.currentTarget),
      programId: editingProgramId,
      creatingProgram,
      machineType: machine.type,
    });
    setPendingDraft(draft);
  };

  const handleConfirmSave = () => {
    if (!pendingDraft || !canEditSettings || savingProgram) return;
    const confirmed = pendingDraft;
    setPendingDraft(null);
    void onSubmit(confirmed);
  };

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => {
          event.stopPropagation();
          if (!savingProgram && !pendingDraft && event.target === event.currentTarget) {
            onClose();
          }
        }}
        className="fixed inset-0 z-20 flex items-center justify-center bg-canvas/85 p-4"
      >
        <div className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-line bg-surface text-ink shadow-2xl">
          <div className="flex items-center justify-between gap-3 border-b border-rule px-5 py-4">
            <div className="flex min-w-0 items-center gap-2">
              <SlidersHorizontal
                className="size-4 shrink-0 text-accent"
                aria-hidden="true"
              />
              <h3 id={titleId} className="truncate text-base font-semibold leading-snug text-ink">
                {heading}
              </h3>
            </div>
            <Button
              variant="ghost"
              size="icon"
              disabled={savingProgram}
              onClick={onClose}
              aria-label="Close program editor"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </div>

          <div className="flex-1 overflow-y-auto p-5">
            {!canEditSettings && (
              <div className="mb-4 rounded-lg border border-warning/30 bg-warning/10 p-3.5 text-sm text-ink">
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
              onSubmit={handleFormSubmit}
              className="grid grid-cols-1 gap-4 sm:grid-cols-2"
            >
              <label className="flex flex-col gap-1.5 text-sm font-medium leading-normal text-ink">
                Program name
                <Input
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
                />
              </label>

              <label className="flex flex-col gap-1.5 text-sm font-medium leading-normal text-ink">
                Cycle Rate (MYR)
                <Input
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
                />
              </label>

              <label className="flex flex-col gap-1.5 text-sm font-medium leading-normal text-ink">
                Default Duration (Seconds)
                <Input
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
                />
              </label>

              <label className="flex flex-col gap-1.5 text-sm font-medium leading-normal text-ink">
                Operating Temperature (°C)
                <Input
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
                />
              </label>

              {machine.type !== "dryer" && (
                <>
                  <label className="flex flex-col gap-1.5 text-sm font-medium leading-normal text-ink">
                    Water Level Setting
                    <Select
                      name="water_level"
                      disabled={!canEditSettings}
                      defaultValue={String(
                        selectedProgramRecord?.water_level ??
                          settings.water_level ??
                          "",
                      )}
                      tone="raised"
                    >
                      <option value="">Unavailable</option>
                      <option value="low">Low (Economic load)</option>
                      <option value="medium">Medium (Standard load)</option>
                      <option value="high">High (Full drum)</option>
                    </Select>
                  </label>

                  <label className="flex flex-col gap-1.5 text-sm font-medium leading-normal text-ink">
                    Maximum Spin Speed (RPM)
                    <Input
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
                    />
                  </label>
                </>
              )}

              <div className="flex flex-col-reverse gap-2 border-t border-rule pt-4 sm:col-span-2 sm:flex-row sm:justify-end">
                <Button
                  variant="subtle"
                  fullWidthOnMobile
                  disabled={savingProgram}
                  onClick={onClose}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  fullWidthOnMobile
                  type="submit"
                  disabled={!canEditSettings || savingProgram}
                >
                  {savingProgram ? "Saving..." : "Save program"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingDraft)}
        tone="accent"
        icon={<SlidersHorizontal className="size-5 shrink-0" aria-hidden="true" />}
        title={creatingProgram ? "Confirm New Program" : "Confirm Program Update"}
        description={
          <>
            Send these program settings to{" "}
            <span className="font-semibold text-ink">{machine.label}</span>?
          </>
        }
        details={confirmDetails}
        confirmLabel={creatingProgram ? "Confirm & Create" : "Confirm & Save"}
        loading={savingProgram}
        loadingLabel="Saving..."
        confirmDisabled={!canEditSettings}
        onCancel={() => {
          if (!savingProgram) setPendingDraft(null);
        }}
        onConfirm={handleConfirmSave}
      />
    </>
  );
}

/**
 * Modal for creating or editing a machine wash/dry program with in-page confirmation.
 */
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
  if (!open) return null;

  return (
    <ProgramEditorModalContent
      key={`${machine.source_id}-${editingProgramId ?? "new"}-${creatingProgram ? "c" : "e"}`}
      machine={machine}
      creatingProgram={creatingProgram}
      editingProgramId={editingProgramId}
      selectedProgramRecord={selectedProgramRecord}
      settings={settings}
      canEditSettings={canEditSettings}
      savingProgram={savingProgram}
      onSubmit={onSubmit}
      onClose={onClose}
    />
  );
}
