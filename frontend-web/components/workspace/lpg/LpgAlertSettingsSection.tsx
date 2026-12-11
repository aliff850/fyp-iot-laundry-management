"use client";

import React, { useMemo, useState } from "react";
import { BellRing } from "lucide-react";
import { updateBranchLpgAlertSettings } from "@/app/branches/[branchId]/lpg/actions";
import { Button, FormField, Input } from "@/components/ui";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import type { SafetyNodeDevice } from "@/lib/auth/business";

export interface LpgAlertSettingsSectionProps {
  devices: SafetyNodeDevice[];
  branchId: string;
  actorName?: string;
  onSaved?: () => Promise<void> | void;
}

export interface AlertSettingsDraft {
  gasWarnPpm: string;
  gasCritPpm: string;
  lowWarnKg: string;
  lowCritKg: string;
}

export interface AlertSettingsValidationErrors {
  gasWarnPpm?: string;
  gasCritPpm?: string;
  lowWarnKg?: string;
  lowCritKg?: string;
}

function initialDraftForDevice(device: SafetyNodeDevice): AlertSettingsDraft {
  const cfg = device.lpg_config;
  const capKg = cfg?.rated_capacity_kg ?? device.capacity_kg ?? null;
  const fallbackWarnKg =
    capKg !== null && Number.isFinite(capKg) && capKg > 0
      ? Number((capKg * 0.15).toFixed(2))
      : null;
  const fallbackCritKg =
    capKg !== null && Number.isFinite(capKg) && capKg > 0
      ? Number((capKg * 0.05).toFixed(2))
      : null;

  return {
    gasWarnPpm: String(cfg?.gas_warn_ppm ?? 20),
    gasCritPpm: String(cfg?.gas_crit_ppm ?? 80),
    lowWarnKg:
      cfg?.low_lpg_warn_kg !== null && cfg?.low_lpg_warn_kg !== undefined
        ? String(cfg.low_lpg_warn_kg)
        : fallbackWarnKg !== null
          ? String(fallbackWarnKg)
          : "",
    lowCritKg:
      cfg?.low_lpg_crit_kg !== null && cfg?.low_lpg_crit_kg !== undefined
        ? String(cfg.low_lpg_crit_kg)
        : fallbackCritKg !== null
          ? String(fallbackCritKg)
          : "",
  };
}

export function validateAlertSettingsDraft(
  draft: AlertSettingsDraft,
  ratedCapacityKg: number | null,
): {
  ok: true;
  values: {
    gas_warn_ppm: number;
    gas_crit_ppm: number;
    low_lpg_warn_kg: number;
    low_lpg_crit_kg: number;
  };
} | {
  ok: false;
  errors: AlertSettingsValidationErrors;
} {
  const errors: AlertSettingsValidationErrors = {};
  const gasWarn = Number(draft.gasWarnPpm.trim());
  const gasCrit = Number(draft.gasCritPpm.trim());
  const lowWarn = Number(draft.lowWarnKg.trim());
  const lowCrit = Number(draft.lowCritKg.trim());

  if (!draft.gasWarnPpm.trim() || !Number.isFinite(gasWarn) || gasWarn < 10 || gasWarn > 10000) {
    errors.gasWarnPpm = "Enter a warning threshold between 10 and 10,000 ppm.";
  }

  if (!draft.gasCritPpm.trim() || !Number.isFinite(gasCrit) || gasCrit < 20 || gasCrit > 20000) {
    errors.gasCritPpm = "Enter a critical threshold between 20 and 20,000 ppm.";
  } else if (!errors.gasWarnPpm && gasCrit <= gasWarn) {
    errors.gasCritPpm = "Critical gas threshold must exceed the warning threshold.";
  }

  if (!draft.lowWarnKg.trim() || !Number.isFinite(lowWarn) || lowWarn < 0.1 || lowWarn > 500) {
    errors.lowWarnKg = "Enter a low-fuel warning weight between 0.10 and 500 kg.";
  } else if (
    ratedCapacityKg !== null &&
    Number.isFinite(ratedCapacityKg) &&
    ratedCapacityKg > 0 &&
    lowWarn > ratedCapacityKg
  ) {
    errors.lowWarnKg = `Cannot exceed cylinder rated capacity (${ratedCapacityKg.toFixed(2)} kg).`;
  }

  if (!draft.lowCritKg.trim() || !Number.isFinite(lowCrit) || lowCrit < 0 || lowCrit > 500) {
    errors.lowCritKg = "Enter a critical depletion weight between 0 and 500 kg.";
  } else if (!errors.lowWarnKg && lowCrit >= lowWarn) {
    errors.lowCritKg = "Critical depletion weight must be lower than the warning weight.";
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    values: {
      gas_warn_ppm: Number(gasWarn.toFixed(1)),
      gas_crit_ppm: Number(gasCrit.toFixed(1)),
      low_lpg_warn_kg: Number(lowWarn.toFixed(2)),
      low_lpg_crit_kg: Number(lowCrit.toFixed(2)),
    },
  };
}

interface NodeAlertSettingsCardProps {
  device: SafetyNodeDevice;
  branchId: string;
  actorName?: string;
  onSaved?: () => Promise<void> | void;
}

function NodeAlertSettingsCard({
  device,
  branchId,
  actorName,
  onSaved,
}: NodeAlertSettingsCardProps) {
  const { notify } = useActionToast();
  const baseDraft = useMemo(() => initialDraftForDevice(device), [device]);
  const [edits, setEdits] = useState<Partial<AlertSettingsDraft>>({});
  const [errors, setErrors] = useState<AlertSettingsValidationErrors>({});
  const [saving, setSaving] = useState(false);

  const draft: AlertSettingsDraft = {
    gasWarnPpm: edits.gasWarnPpm ?? baseDraft.gasWarnPpm,
    gasCritPpm: edits.gasCritPpm ?? baseDraft.gasCritPpm,
    lowWarnKg: edits.lowWarnKg ?? baseDraft.lowWarnKg,
    lowCritKg: edits.lowCritKg ?? baseDraft.lowCritKg,
  };

  const isDirty = Object.keys(edits).length > 0;
  const ratedCapKg = device.lpg_config?.rated_capacity_kg ?? device.capacity_kg ?? null;
  const usingWeightConfig =
    (device.lpg_config?.low_lpg_warn_kg !== null &&
      device.lpg_config?.low_lpg_warn_kg !== undefined) ||
    (device.lpg_config?.low_lpg_crit_kg !== null &&
      device.lpg_config?.low_lpg_crit_kg !== undefined);

  const toastId = `lpg-alert-settings-${branchId}-${device.source_id}`;

  const updateField = (field: keyof AlertSettingsDraft, value: string) => {
    setEdits((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const handleReset = () => {
    setEdits({});
    setErrors({});
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const validation = validateAlertSettingsDraft(draft, ratedCapKg);
    if (!validation.ok) {
      setErrors(validation.errors);
      notify({
        id: toastId,
        kind: "error",
        title: "Invalid alert settings",
        message: "Review highlighted threshold limits before saving.",
      });
      return;
    }

    setErrors({});
    setSaving(true);
    notify({
      id: toastId,
      kind: "info",
      title: "Saving alert settings",
      message: `Updating alert thresholds for ${device.label}…`,
    });

    try {
      const result = await updateBranchLpgAlertSettings(branchId, device.source_id, {
        ...validation.values,
        updated_by: actorName?.trim() || undefined,
      });

      if (!result.ok) {
        notify({
          id: toastId,
          kind: "error",
          title: "Save failed",
          message: result.message || "Could not update LPG warning alert thresholds.",
        });
        return;
      }

      setEdits({});
      await onSaved?.();
      notify({
        id: toastId,
        kind: "success",
        title: "Warning alert settings saved",
        message: `${device.label} thresholds updated for in-app alerts and push notifications.`,
      });
    } finally {
      setSaving(false);
    }
  };

  const idPrefix = `alert-${device.source_id}`;

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      className="flex min-w-0 flex-col gap-5 rounded-xl border border-line bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-col gap-2 border-b border-rule pb-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2.5">
          <BellRing className="size-4 shrink-0 text-accent" aria-hidden="true" />
          <div className="min-w-0">
            <h4 className="truncate text-sm font-semibold text-ink">{device.label}</h4>
            <p className="truncate font-mono text-xs text-muted">{device.source_id}</p>
          </div>
        </div>
        {ratedCapKg !== null && Number.isFinite(ratedCapKg) && (
          <p className="text-xs tabular-nums text-muted">
            Rated capacity {ratedCapKg.toFixed(2)} kg
          </p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="space-y-3 rounded-lg border border-rule bg-raised/30 p-3.5 sm:p-4">
          <h5 className="text-xs font-semibold uppercase tracking-wide text-muted">
            Gas leak alerts (MQ-6)
          </h5>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField
              label="Gas warning (ppm)"
              htmlFor={`${idPrefix}-gas-warn`}
              helpText="Trigger in-app & push warning"
              helpId={`${idPrefix}-gas-warn-help`}
              error={errors.gasWarnPpm}
              errorId={`${idPrefix}-gas-warn-err`}
            >
              <Input
                id={`${idPrefix}-gas-warn`}
                type="number"
                min="10"
                max="10000"
                step="1"
                value={draft.gasWarnPpm}
                onChange={(e) => updateField("gasWarnPpm", e.target.value)}
                disabled={saving}
                aria-invalid={Boolean(errors.gasWarnPpm)}
                aria-describedby={
                  errors.gasWarnPpm ? `${idPrefix}-gas-warn-err` : `${idPrefix}-gas-warn-help`
                }
                className="tabular-nums"
              />
            </FormField>

            <FormField
              label="Gas critical (ppm)"
              htmlFor={`${idPrefix}-gas-crit`}
              helpText="Trigger critical leak alarm"
              helpId={`${idPrefix}-gas-crit-help`}
              error={errors.gasCritPpm}
              errorId={`${idPrefix}-gas-crit-err`}
            >
              <Input
                id={`${idPrefix}-gas-crit`}
                type="number"
                min="20"
                max="20000"
                step="1"
                value={draft.gasCritPpm}
                onChange={(e) => updateField("gasCritPpm", e.target.value)}
                disabled={saving}
                aria-invalid={Boolean(errors.gasCritPpm)}
                aria-describedby={
                  errors.gasCritPpm ? `${idPrefix}-gas-crit-err` : `${idPrefix}-gas-crit-help`
                }
                className="tabular-nums"
              />
            </FormField>
          </div>
        </div>

        <div className="space-y-3 rounded-lg border border-rule bg-raised/30 p-3.5 sm:p-4">
          <h5 className="text-xs font-semibold uppercase tracking-wide text-muted">
            Low LPG fuel alerts (Scale)
          </h5>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <FormField
              label="Low LPG warning (kg)"
              htmlFor={`${idPrefix}-low-warn`}
              helpText="Remaining fuel warning"
              helpId={`${idPrefix}-low-warn-help`}
              error={errors.lowWarnKg}
              errorId={`${idPrefix}-low-warn-err`}
            >
              <Input
                id={`${idPrefix}-low-warn`}
                type="number"
                min="0.1"
                max={ratedCapKg !== null ? String(ratedCapKg) : "500"}
                step="0.1"
                placeholder="e.g. 2.10"
                value={draft.lowWarnKg}
                onChange={(e) => updateField("lowWarnKg", e.target.value)}
                disabled={saving}
                aria-invalid={Boolean(errors.lowWarnKg)}
                aria-describedby={
                  errors.lowWarnKg ? `${idPrefix}-low-warn-err` : `${idPrefix}-low-warn-help`
                }
                className="tabular-nums"
              />
            </FormField>

            <FormField
              label="Critical depletion (kg)"
              htmlFor={`${idPrefix}-low-crit`}
              helpText="Urgent cylinder swap alert"
              helpId={`${idPrefix}-low-crit-help`}
              error={errors.lowCritKg}
              errorId={`${idPrefix}-low-crit-err`}
            >
              <Input
                id={`${idPrefix}-low-crit`}
                type="number"
                min="0"
                max={ratedCapKg !== null ? String(ratedCapKg) : "500"}
                step="0.1"
                placeholder="e.g. 0.70"
                value={draft.lowCritKg}
                onChange={(e) => updateField("lowCritKg", e.target.value)}
                disabled={saving}
                aria-invalid={Boolean(errors.lowCritKg)}
                aria-describedby={
                  errors.lowCritKg ? `${idPrefix}-low-crit-err` : `${idPrefix}-low-crit-help`
                }
                className="tabular-nums"
              />
            </FormField>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-3 border-t border-rule pt-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-faint">
          {isDirty
            ? "Unsaved threshold changes."
            : usingWeightConfig
              ? "Active exact weight and gas leak limits synced to branch alerts."
              : "Save thresholds to replace default percentage fuel limits."}
        </p>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            fullWidthOnMobile
            disabled={!isDirty || saving}
            onClick={handleReset}
          >
            Reset
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            fullWidthOnMobile
            disabled={saving}
          >
            {saving ? "Saving…" : "Save alert settings"}
          </Button>
        </div>
      </div>
    </form>
  );
}

export function LpgAlertSettingsSection({
  devices,
  branchId,
  actorName,
  onSaved,
}: LpgAlertSettingsSectionProps) {
  if (devices.length === 0) return null;

  return (
    <section
      aria-label="Warning alert settings"
      className="space-y-4 border-t border-rule pt-6"
    >
      <h3 className="text-lg font-semibold tracking-tight text-ink">
        Warning alert settings
      </h3>

      <div className="space-y-4">
        {devices.map((device) => (
          <NodeAlertSettingsCard
            key={device.source_id}
            device={device}
            branchId={branchId}
            actorName={actorName}
            onSaved={onSaved}
          />
        ))}
      </div>
    </section>
  );
}
