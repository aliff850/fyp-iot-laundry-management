"use client";

import React, { useMemo, useRef, useState } from "react";
import { Bell, Flame, Volume2, VolumeX } from "lucide-react";
import {
  fetchLpgCommandStatus,
  testBranchLpgBuzzer,
  updateBranchLpgBuzzerSettings,
} from "@/app/branches/[branchId]/lpg/actions";
import { Button, FormField, Input } from "@/components/ui";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import type {
  LpgAlertSettings,
  SafetyNodeDevice,
} from "@/lib/auth/business";

export interface LpgBuzzerSettingsSectionProps {
  branchId: string;
  device: SafetyNodeDevice;
  alertSettings?: LpgAlertSettings | null;
  actorName?: string;
  onOpenGasCalibration?: () => void;
  onUpdated?: () => Promise<void> | void;
}

export interface BuzzerDraft {
  enabled: boolean;
  matchBranch: boolean;
  warnPpm: string;
  critPpm: string;
}

export interface BuzzerValidationErrors {
  warnPpm?: string;
  critPpm?: string;
}

const POLL_INTERVAL_MS = 1000;
const POLL_TIMEOUT_MS = 20000;

function randomRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function toBaseDraft(
  device: SafetyNodeDevice,
  alertSettings?: LpgAlertSettings | null,
): BuzzerDraft {
  const cfg = device.lpg_config;
  const branchWarn = alertSettings?.gas_warn_ppm ?? cfg?.gas_warn_ppm ?? 20;
  const branchCrit = alertSettings?.gas_crit_ppm ?? cfg?.gas_crit_ppm ?? 80;
  const matchBranch = cfg?.buzzer_match_branch ?? true;
  return {
    enabled: cfg?.buzzer_enabled ?? true,
    matchBranch,
    warnPpm: String(cfg?.buzzer_warn_ppm ?? branchWarn),
    critPpm: String(cfg?.buzzer_crit_ppm ?? branchCrit),
  };
}

export function validateBuzzerDraft(
  draft: BuzzerDraft,
):
  | { ok: true; warn_ppm: number | null; crit_ppm: number | null }
  | { ok: false; errors: BuzzerValidationErrors } {
  if (draft.matchBranch || !draft.enabled) {
    return { ok: true, warn_ppm: null, crit_ppm: null };
  }
  const errors: BuzzerValidationErrors = {};
  const warnVal = Number(draft.warnPpm.trim());
  const critVal = Number(draft.critPpm.trim());
  if (!draft.warnPpm.trim() || !Number.isFinite(warnVal) || warnVal <= 0) {
    errors.warnPpm = "Enter a warning threshold greater than 0 ppm.";
  }
  if (!draft.critPpm.trim() || !Number.isFinite(critVal) || critVal <= 0) {
    errors.critPpm = "Enter a critical alarm threshold greater than 0 ppm.";
  } else if (!errors.warnPpm && critVal <= warnVal) {
    errors.critPpm = "Critical alarm threshold must exceed warning threshold.";
  }
  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    warn_ppm: Number(warnVal.toFixed(1)),
    crit_ppm: Number(critVal.toFixed(1)),
  };
}

export function LpgBuzzerSettingsSection({
  branchId,
  device,
  alertSettings,
  actorName,
  onOpenGasCalibration,
  onUpdated,
}: LpgBuzzerSettingsSectionProps) {
  const { notify } = useActionToast();
  const baseDraft = useMemo(
    () => toBaseDraft(device, alertSettings),
    [device, alertSettings],
  );
  const [edits, setEdits] = useState<Partial<BuzzerDraft>>({});
  const [errors, setErrors] = useState<BuzzerValidationErrors>({});
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const requestIdRef = useRef<string>(randomRequestId());

  const draft: BuzzerDraft = {
    enabled: edits.enabled ?? baseDraft.enabled,
    matchBranch: edits.matchBranch ?? baseDraft.matchBranch,
    warnPpm: edits.warnPpm ?? baseDraft.warnPpm,
    critPpm: edits.critPpm ?? baseDraft.critPpm,
  };

  const cfg = device.lpg_config ?? null;
  const branchWarn = alertSettings?.gas_warn_ppm ?? cfg?.gas_warn_ppm ?? 20;
  const branchCrit = alertSettings?.gas_crit_ppm ?? cfg?.gas_crit_ppm ?? 80;
  const isCalibrated =
    (cfg?.mq6_ro_kohm ?? null) !== null ||
    Boolean(device.gas_interpretation?.ppm_calibrated);
  const liveBuzzer = device.buzzer_status ?? null;
  const isFresh = device.observation?.freshness === "fresh";
  const isDirty = Object.keys(edits).length > 0;
  const toastId = `lpg-buzzer-${branchId}-${device.source_id}`;
  const idPrefix = `lpg-buzzer-${branchId}-${device.source_id}`;

  const statusBadge = !isFresh
    ? { label: "Offline", className: "border-rule bg-raised text-muted" }
    : liveBuzzer && !liveBuzzer.enabled
      ? { label: "Muted", className: "border-rule bg-raised text-muted" }
      : liveBuzzer?.state === "alarm" || liveBuzzer?.state === "test_alarm"
        ? { label: "Alarm active", className: "border-negative/45 bg-negative/10 text-negative" }
        : liveBuzzer?.state === "warning"
          ? { label: "Warning beep", className: "border-warning/45 bg-warning/10 text-warning" }
          : liveBuzzer?.state === "test"
            ? { label: "Testing", className: "border-accent/45 bg-accent/10 text-accent" }
            : { label: "Ready", className: "border-positive/40 bg-positive/10 text-positive" };

  const pollUntilDone = async (
    commandId: string,
    successTitle: string,
    successMessage: string,
  ): Promise<boolean> => {
    const deadline = Date.now() + POLL_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await new Promise((resolve) => window.setTimeout(resolve, POLL_INTERVAL_MS));
      const statusRes = await fetchLpgCommandStatus(branchId, device.source_id, commandId);
      if (!statusRes.ok) {
        notify({
          id: toastId,
          kind: "error",
          title: "Buzzer command failed",
          message: statusRes.message || "Could not verify buzzer status with gateway.",
        });
        return false;
      }
      const st = statusRes.value.status;
      if (st === "succeeded") {
        await onUpdated?.();
        notify({
          id: toastId,
          kind: "success",
          title: successTitle,
          message: successMessage,
        });
        return true;
      }
      if (st === "failed" || st === "expired" || st === "unknown") {
        notify({
          id: toastId,
          kind: "error",
          title: "Buzzer command rejected",
          message: statusRes.value.reason || "LPG node did not confirm the buzzer command.",
        });
        return false;
      }
    }
    notify({
      id: toastId,
      kind: "error",
      title: "Buzzer command timed out",
      message: "Timed out waiting for ESP32 confirmation.",
    });
    return false;
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busyAction) return;

    if (draft.enabled && !isCalibrated) {
      notify({
        id: toastId,
        kind: "error",
        title: "Gas calibration required",
        message: "Calibrate the MQ-6 gas baseline before syncing PPM buzzer thresholds.",
      });
      return;
    }

    const validation = validateBuzzerDraft(draft);
    if (!validation.ok) {
      setErrors(validation.errors);
      notify({
        id: toastId,
        kind: "error",
        title: "Invalid buzzer thresholds",
        message: "Review highlighted PPM limits before saving.",
      });
      return;
    }

    setErrors({});
    setBusyAction("save");
    const reqId = randomRequestId();
    requestIdRef.current = reqId;
    notify({
      id: toastId,
      kind: "info",
      title: "Updating buzzer settings",
      message: `Sending buzzer configuration to ${device.label}…`,
    });

    try {
      const dispatch = await updateBranchLpgBuzzerSettings(branchId, device.source_id, {
        request_id: reqId,
        enabled: draft.enabled,
        match_branch: draft.matchBranch,
        warn_ppm: draft.matchBranch ? null : validation.warn_ppm,
        crit_ppm: draft.matchBranch ? null : validation.crit_ppm,
        updated_by: actorName?.trim() || undefined,
      });
      if (!dispatch.ok) {
        notify({
          id: toastId,
          kind: "error",
          title: "Save failed",
          message: dispatch.message || "Could not queue buzzer settings update.",
        });
        return;
      }
      const ok = await pollUntilDone(
        dispatch.value.command_id,
        "Buzzer settings saved",
        draft.enabled
          ? `${device.label} confirmed updated buzzer alarm thresholds.`
          : `${device.label} local buzzer is muted.`,
      );
      if (ok) {
        setEdits({});
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleTest = async (mode: "chirp" | "alarm" | "stop") => {
    if (busyAction) return;
    setBusyAction(`test-${mode}`);
    const labelMap = {
      chirp: "test chirp",
      alarm: "2s test alarm",
      stop: "stop signal",
    };
    notify({
      id: toastId,
      kind: "info",
      title: "Testing buzzer",
      message: `Sending ${labelMap[mode]} to ${device.label}…`,
    });
    try {
      const dispatch = await testBranchLpgBuzzer(branchId, device.source_id, {
        request_id: randomRequestId(),
        mode,
        duration_ms: 2000,
      });
      if (!dispatch.ok) {
        notify({
          id: toastId,
          kind: "error",
          title: "Buzzer test failed",
          message: dispatch.message || "Could not queue buzzer test.",
        });
        return;
      }
      await pollUntilDone(
        dispatch.value.command_id,
        "Buzzer test confirmed",
        `${device.label} confirmed ${labelMap[mode]}.`,
      );
    } finally {
      setBusyAction(null);
    }
  };

  const syncedWarnV = liveBuzzer?.warn_v ?? cfg?.buzzer_warn_v ?? null;
  const syncedAlarmV = liveBuzzer?.alarm_v ?? cfg?.buzzer_alarm_v ?? null;

  return (
    <section
      aria-label="Local buzzer alarm"
      className="space-y-4 rounded-xl border border-line bg-surface p-4"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-2">
          <Bell className="size-4 shrink-0 text-accent" aria-hidden="true" />
          <h3 className="text-base font-semibold leading-snug text-ink">
            Local buzzer alarm
          </h3>
        </div>
        <span
          className={`inline-flex w-fit items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusBadge.className}`}
        >
          {statusBadge.label}
        </span>
      </div>

      <form onSubmit={handleSave} noValidate className="space-y-4">
        <div className="flex flex-col gap-3 rounded-lg border border-rule bg-raised/30 p-3.5 sm:flex-row sm:items-center sm:justify-between">
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium text-ink">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(e) =>
                setEdits((prev) => ({ ...prev, enabled: e.target.checked }))
              }
              disabled={Boolean(busyAction)}
              className="size-4 rounded border-control accent-accent focus-visible:outline-2 focus-visible:outline-accent"
            />
            <span className="inline-flex items-center gap-1.5">
              {draft.enabled ? (
                <Volume2 className="size-4 text-positive" aria-hidden="true" />
              ) : (
                <VolumeX className="size-4 text-muted" aria-hidden="true" />
              )}
              Enable local buzzer
            </span>
          </label>

          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-ink">
            <input
              type="checkbox"
              checked={draft.matchBranch}
              onChange={(e) => {
                setErrors({});
                setEdits((prev) => ({ ...prev, matchBranch: e.target.checked }));
              }}
              disabled={Boolean(busyAction) || !draft.enabled}
              className="size-4 rounded border-control accent-accent focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
            />
            <span>Match branch-wide thresholds</span>
          </label>
        </div>

        {draft.enabled && !isCalibrated && (
          <div className="flex flex-col gap-3 rounded-lg border border-warning/40 bg-warning/10 p-3.5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs leading-relaxed text-warning">
              MQ-6 baseline calibration is required before converting PPM thresholds to ESP32 alarm voltages.
            </p>
            {onOpenGasCalibration && (
              <Button
                variant="warning-subtle"
                size="sm"
                fullWidthOnMobile
                onClick={onOpenGasCalibration}
              >
                <Flame className="size-4 shrink-0" aria-hidden="true" />
                <span>Gas calibration</span>
              </Button>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {draft.matchBranch ? (
            <>
              <div className="rounded-lg border border-rule bg-canvas px-3.5 py-2.5">
                <p className="text-xs text-muted">Warning threshold (branch-wide)</p>
                <p className="mt-1 text-base font-semibold tabular-nums text-ink">
                  {branchWarn} ppm
                  {syncedWarnV !== null && syncedWarnV > 0 && (
                    <span className="ml-2 text-xs font-normal text-faint">
                      ({syncedWarnV.toFixed(2)} V)
                    </span>
                  )}
                </p>
              </div>
              <div className="rounded-lg border border-rule bg-canvas px-3.5 py-2.5">
                <p className="text-xs text-muted">Critical alarm threshold (branch-wide)</p>
                <p className="mt-1 text-base font-semibold tabular-nums text-ink">
                  {branchCrit} ppm
                  {syncedAlarmV !== null && syncedAlarmV > 0 && (
                    <span className="ml-2 text-xs font-normal text-faint">
                      ({syncedAlarmV.toFixed(2)} V)
                    </span>
                  )}
                </p>
              </div>
            </>
          ) : (
            <>
              <FormField
                label="Warning threshold (ppm)"
                htmlFor={`${idPrefix}-warn`}
                error={errors.warnPpm}
                errorId={`${idPrefix}-warn-err`}
                helpText={
                  syncedWarnV !== null && syncedWarnV > 0
                    ? `Synced voltage: ${syncedWarnV.toFixed(2)} V`
                    : undefined
                }
              >
                <Input
                  id={`${idPrefix}-warn`}
                  type="number"
                  min="1"
                  step="1"
                  value={draft.warnPpm}
                  onChange={(e) => {
                    setEdits((prev) => ({ ...prev, warnPpm: e.target.value }));
                    setErrors((prev) => ({ ...prev, warnPpm: undefined }));
                  }}
                  disabled={Boolean(busyAction) || !draft.enabled}
                  aria-invalid={Boolean(errors.warnPpm)}
                  aria-describedby={errors.warnPpm ? `${idPrefix}-warn-err` : undefined}
                  className="tabular-nums"
                />
              </FormField>

              <FormField
                label="Critical alarm threshold (ppm)"
                htmlFor={`${idPrefix}-crit`}
                error={errors.critPpm}
                errorId={`${idPrefix}-crit-err`}
                helpText={
                  syncedAlarmV !== null && syncedAlarmV > 0
                    ? `Synced voltage: ${syncedAlarmV.toFixed(2)} V`
                    : undefined
                }
              >
                <Input
                  id={`${idPrefix}-crit`}
                  type="number"
                  min="2"
                  step="1"
                  value={draft.critPpm}
                  onChange={(e) => {
                    setEdits((prev) => ({ ...prev, critPpm: e.target.value }));
                    setErrors((prev) => ({ ...prev, critPpm: undefined }));
                  }}
                  disabled={Boolean(busyAction) || !draft.enabled}
                  aria-invalid={Boolean(errors.critPpm)}
                  aria-describedby={errors.critPpm ? `${idPrefix}-crit-err` : undefined}
                  className="tabular-nums"
                />
              </FormField>
            </>
          )}
        </div>

        <div className="flex flex-col gap-3 border-t border-rule pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <Button
              variant="subtle"
              size="sm"
              fullWidthOnMobile
              disabled={Boolean(busyAction) || !draft.enabled}
              loading={busyAction === "test-chirp"}
              onClick={() => void handleTest("chirp")}
            >
              Test chirp
            </Button>
            <Button
              variant="warning-subtle"
              size="sm"
              fullWidthOnMobile
              disabled={Boolean(busyAction) || !draft.enabled}
              loading={busyAction === "test-alarm"}
              onClick={() => void handleTest("alarm")}
            >
              Test alarm
            </Button>
            <Button
              variant="subtle"
              size="sm"
              fullWidthOnMobile
              disabled={Boolean(busyAction)}
              loading={busyAction === "test-stop"}
              onClick={() => void handleTest("stop")}
            >
              Stop
            </Button>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            {isDirty && (
              <Button
                variant="subtle"
                size="sm"
                fullWidthOnMobile
                disabled={Boolean(busyAction)}
                onClick={() => {
                  setEdits({});
                  setErrors({});
                }}
              >
                Reset
              </Button>
            )}
            <Button
              type="submit"
              variant="primary"
              size="sm"
              fullWidthOnMobile
              disabled={Boolean(busyAction) || (draft.enabled && !isCalibrated)}
              loading={busyAction === "save"}
              loadingLabel="Saving…"
            >
              Save buzzer settings
            </Button>
          </div>
        </div>
      </form>
    </section>
  );
}
