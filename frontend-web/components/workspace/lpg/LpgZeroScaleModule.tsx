"use client";

import React, { useRef, useState } from "react";
import { Scale } from "lucide-react";
import {
  fetchLpgCommandStatus,
  zeroBranchLpgEmptyScale,
} from "@/app/branches/[branchId]/lpg/actions";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import type { SafetyNodeDevice } from "@/lib/auth/business";
import { Button } from "@/components/ui";

export interface LpgZeroScaleModuleProps {
  branchId: string;
  sourceId: string;
  assetLabel: string;
  device: SafetyNodeDevice | null;
  maintenanceActive: boolean;
  actorName: string;
  disabled?: boolean;
  onConfigured?: () => Promise<void> | void;
}

const POLL_INTERVAL_MS = 1000;
const POLL_TIMEOUT_MS = 45000;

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

export function LpgZeroScaleModule({
  branchId,
  sourceId,
  assetLabel,
  device,
  maintenanceActive,
  actorName,
  disabled = false,
  onConfigured,
}: LpgZeroScaleModuleProps) {
  const { notify } = useActionToast();
  const [zeroing, setZeroing] = useState(false);
  const [emptyConfirmed, setEmptyConfirmed] = useState(false);
  const zeroRequestIdRef = useRef<string>(randomRequestId());

  const obs = device?.observation ?? null;
  const liveGross =
    obs?.freshness === "fresh" &&
    typeof obs.values.gross_weight_kg === "number" &&
    Number.isFinite(obs.values.gross_weight_kg)
      ? obs.values.gross_weight_kg
      : null;

  const controlsLocked = !maintenanceActive || disabled || zeroing;
  const zeroToastId = `lpg-zero-${branchId}-${sourceId}`;

  const awaitGatewayConfirmation = async (commandId: string) => {
    const deadline = Date.now() + POLL_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await new Promise((resolve) => window.setTimeout(resolve, POLL_INTERVAL_MS));
      const statusRes = await fetchLpgCommandStatus(branchId, sourceId, commandId);
      if (!statusRes.ok) {
        notify({
          id: zeroToastId,
          kind: "error",
          title: "Scale zero failed",
          message: statusRes.message || "Could not verify gateway command status.",
        });
        return;
      }
      const st = statusRes.value.status;
      if (st === "succeeded") {
        zeroRequestIdRef.current = randomRequestId();
        setEmptyConfirmed(false);
        await onConfigured?.();
        notify({
          id: zeroToastId,
          kind: "success",
          title: "Empty scale zeroed",
          message: `${assetLabel} scale offset saved at 0.00 kg.`,
        });
        return;
      }
      if (st === "failed" || st === "expired" || st === "unknown") {
        zeroRequestIdRef.current = randomRequestId();
        setEmptyConfirmed(false);
        notify({
          id: zeroToastId,
          kind: "error",
          title: "Scale zero failed",
          message: statusRes.value.reason || "Branch gateway could not confirm zeroing.",
        });
        return;
      }
    }

    zeroRequestIdRef.current = randomRequestId();
    setEmptyConfirmed(false);
    notify({
      id: zeroToastId,
      kind: "error",
      title: "Scale zero timed out",
      message: "Timed out waiting for branch gateway confirmation.",
    });
  };

  const handleZeroEmptyScale = async () => {
    if (controlsLocked || !emptyConfirmed) return;

    setZeroing(true);
    notify({
      id: zeroToastId,
      kind: "info",
      title: "Zeroing empty scale",
      message: `Sending scale zero command to ${assetLabel}…`,
    });

    try {
      const res = await zeroBranchLpgEmptyScale(branchId, sourceId, {
        request_id: zeroRequestIdRef.current,
        updated_by: actorName.trim() || "Operator",
      });

      if (!res.ok) {
        notify({
          id: zeroToastId,
          kind: "error",
          title: "Scale zero failed",
          message: res.message || "Could not dispatch scale zero command.",
        });
        return;
      }

      if (res.value.status === "succeeded") {
        zeroRequestIdRef.current = randomRequestId();
        setEmptyConfirmed(false);
        await onConfigured?.();
        notify({
          id: zeroToastId,
          kind: "success",
          title: "Empty scale zeroed",
          message: `${assetLabel} scale offset saved at 0.00 kg.`,
        });
        return;
      }

      await awaitGatewayConfirmation(res.value.command_id);
    } finally {
      setZeroing(false);
    }
  };

  return (
    <section
      aria-label="Empty scale zeroing"
      className="space-y-4 rounded-xl border border-line bg-raised/40 p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule pb-3">
        <div className="flex items-center gap-2">
          <Scale className="size-4 shrink-0 text-warning" aria-hidden="true" />
          <h3 className="text-base font-semibold text-ink">Empty scale zeroing</h3>
        </div>
        <dl className="flex items-baseline gap-2 text-xs">
          <dt className="text-faint">Live scale</dt>
          <dd className="text-sm font-semibold tabular-nums text-ink">
            {liveGross !== null ? `${liveGross.toFixed(2)} kg` : "—"}
          </dd>
        </dl>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-ink select-none">
          <input
            type="checkbox"
            checked={emptyConfirmed}
            disabled={controlsLocked}
            onChange={(e) => {
              setEmptyConfirmed(e.target.checked);
              zeroRequestIdRef.current = randomRequestId();
            }}
            className="size-4 shrink-0 rounded border border-control bg-canvas accent-accent focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed"
          />
          <span>Platform is empty (base plate only)</span>
        </label>

        <Button
          variant="secondary"
          size="sm"
          fullWidthOnMobile
          disabled={controlsLocked || !emptyConfirmed}
          onClick={() => void handleZeroEmptyScale()}
          className="shrink-0"
        >
          {zeroing ? "Zeroing…" : "Zero empty scale"}
        </Button>
      </div>
    </section>
  );
}
