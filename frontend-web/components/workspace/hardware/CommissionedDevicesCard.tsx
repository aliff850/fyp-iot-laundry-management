"use client";

import React, { useState } from "react";
import { AlertTriangle, Cpu, Loader2, PowerOff } from "lucide-react";
import { retireDeviceAction } from "@/app/branches/[branchId]/hardware-setup/actions";
import { Button } from "@/components/ui";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import type { BranchDeviceItem } from "@/lib/auth/business";
import { formatMytTime } from "@/lib/formatDate";

interface CommissionedDevicesCardProps {
  branchId: string;
  devices: BranchDeviceItem[];
  hasActiveGateway: boolean;
  syncingPostConfirm?: boolean;
  isOwner: boolean;
  onChanged?: () => void;
}

function formatDeviceType(deviceType: string): string {
  switch (deviceType) {
    case "lpg_edge_node":
      return "LPG Edge Node";
    case "washer_dryer":
      return "Washer / Dryer";
    case "dryer":
      return "Dryer";
    case "washer":
      return "Washer";
    default:
      return deviceType.replaceAll("_", " ");
  }
}

function statusPillClasses(status: string): string {
  if (status === "active") {
    return "border border-positive/30 bg-positive/10 text-positive";
  }
  if (status === "maintenance") {
    return "border border-warning/30 bg-warning/10 text-warning";
  }
  return "border border-rule bg-surface text-muted";
}

export function CommissionedDevicesCard({
  branchId,
  devices,
  hasActiveGateway,
  syncingPostConfirm = false,
  isOwner,
  onChanged,
}: CommissionedDevicesCardProps) {
  const { notify } = useActionToast();
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [retiringId, setRetiringId] = useState<string | null>(null);
  const [showRetired, setShowRetired] = useState(false);

  const liveDevices = devices.filter((d) => d.status !== "retired");
  const retiredDevices = devices.filter((d) => d.status === "retired");
  const visibleDevices = showRetired ? devices : liveDevices;

  const handleRetire = async (device: BranchDeviceItem) => {
    const toastId = `hardware-retire-device-${branchId}-${device.id}`;
    setRetiringId(device.id);
    notify({
      id: toastId,
      kind: "info",
      title: "Retiring device",
      message: `Retiring ${device.label} (${device.source_id})…`,
    });
    try {
      const res = await retireDeviceAction(branchId, device.id);
      if (res.success) {
        setConfirmingId(null);
        notify({
          id: toastId,
          kind: "success",
          title: "Device retired",
          message: res.message || `${device.label} retired from branch.`,
        });
        onChanged?.();
      } else {
        notify({
          id: toastId,
          kind: "error",
          title: "Device retirement failed",
          message: res.message || "Could not retire device.",
        });
      }
    } catch {
      notify({
        id: toastId,
        kind: "error",
        title: "Device retirement failed",
        message: "Network error while retiring device.",
      });
    } finally {
      setRetiringId(null);
    }
  };

  return (
    <section
      className="rounded-xl border border-line bg-surface p-4 sm:p-6"
      aria-labelledby="commissionedDevicesHeading"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2">
          <Cpu className="h-5 w-5 shrink-0 text-accent stroke-current fill-none" aria-hidden="true" />
          <h2
            id="commissionedDevicesHeading"
            className="text-base font-semibold leading-normal text-ink"
          >
            Commissioned Devices
          </h2>
        </div>

        {retiredDevices.length > 0 && (
          <Button
            variant="subtle"
            size="sm"
            onClick={() => setShowRetired((prev) => !prev)}
            className="min-h-11 sm:min-h-9"
          >
            {showRetired
              ? "Hide retired"
              : `Show retired (${retiredDevices.length})`}
          </Button>
        )}
      </div>

      {syncingPostConfirm && liveDevices.length === 0 && (
        <div
          className="mt-4 flex items-center gap-2 rounded-lg border border-rule bg-raised px-3.5 py-3 text-xs text-muted"
          role="status"
          aria-live="polite"
        >
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" aria-hidden="true" />
          <span>Syncing commissioned devices from the paired Pi 5 gateway…</span>
        </div>
      )}

      {visibleDevices.length === 0 ? (
        <p className="mt-3 text-sm text-muted">
          {hasActiveGateway
            ? "No commissioned devices synced yet. Approve connected ESP32 nodes or machines on the Pi 5 local dashboard and they will appear here automatically."
            : "Pair your Pi 5 gateway above. Any devices already commissioned locally on the Pi will sync to this branch automatically."}
        </p>
      ) : (
        <>
          {/* Desktop / Tablet Table */}
          <div className="mt-4 hidden sm:block overflow-x-auto rounded-lg border border-rule">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-rule bg-raised font-medium uppercase tracking-wider text-muted">
                <tr>
                  <th className="px-4 py-3">Device</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Capacity</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Updated</th>
                  {isOwner && <th className="px-4 py-3 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {visibleDevices.map((device) => {
                  const canRetire = isOwner && device.status !== "retired";
                  const isConfirming = confirmingId === device.id;
                  const isBusy = retiringId === device.id;
                  return (
                    <tr key={device.id} className="hover:bg-raised/40 transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-ink">{device.label}</div>
                        <div className="font-mono text-faint">{device.source_id}</div>
                      </td>
                      <td className="px-4 py-3 text-muted">
                        {formatDeviceType(device.device_type)}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-muted">
                        {device.capacity_kg !== null ? `${device.capacity_kg} kg` : "—"}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center rounded-lg px-2 py-0.5 text-xs font-medium capitalize ${statusPillClasses(device.status)}`}
                        >
                          {device.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-faint">
                        {formatMytTime(device.updated_at)}
                      </td>
                      {isOwner && (
                        <td className="px-4 py-3 text-right">
                          {canRetire && !isConfirming && (
                            <Button
                              variant="destructive-subtle"
                              size="sm"
                              onClick={() => setConfirmingId(device.id)}
                            >
                              <PowerOff className="h-3.5 w-3.5 stroke-current fill-none" aria-hidden="true" />
                              <span>Retire</span>
                            </Button>
                          )}
                          {canRetire && isConfirming && (
                            <div className="inline-flex items-center gap-2">
                              <Button
                                variant="destructive-subtle"
                                size="sm"
                                disabled={isBusy}
                                onClick={() => handleRetire(device)}
                              >
                                {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                                <span>Confirm</span>
                              </Button>
                              <Button
                                variant="subtle"
                                size="sm"
                                disabled={isBusy}
                                onClick={() => setConfirmingId(null)}
                              >
                                Cancel
                              </Button>
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Card Stack (320px - 639px) */}
          <div className="mt-4 space-y-3 sm:hidden">
            {visibleDevices.map((device) => {
              const canRetire = isOwner && device.status !== "retired";
              const isConfirming = confirmingId === device.id;
              const isBusy = retiringId === device.id;
              return (
                <article
                  key={device.id}
                  className="rounded-lg border border-rule bg-raised p-3.5 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="break-words text-sm font-semibold text-ink">
                        {device.label}
                      </h3>
                      <p className="break-all font-mono text-xs text-muted">
                        {device.source_id}
                      </p>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center rounded-lg px-2 py-0.5 text-xs font-medium capitalize ${statusPillClasses(device.status)}`}
                    >
                      {device.status}
                    </span>
                  </div>

                  <dl className="grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <dt className="text-faint">Type</dt>
                      <dd className="mt-0.5 font-medium text-ink">
                        {formatDeviceType(device.device_type)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-faint">Capacity</dt>
                      <dd className="mt-0.5 font-medium tabular-nums text-ink">
                        {device.capacity_kg !== null ? `${device.capacity_kg} kg` : "—"}
                      </dd>
                    </div>
                  </dl>

                  {canRetire && !isConfirming && (
                    <Button
                      variant="destructive-subtle"
                      size="sm"
                      fullWidthOnMobile
                      onClick={() => setConfirmingId(device.id)}
                    >
                      <PowerOff className="h-3.5 w-3.5 stroke-current fill-none" aria-hidden="true" />
                      <span>Retire Device</span>
                    </Button>
                  )}

                  {canRetire && isConfirming && (
                    <div
                      className="rounded-lg border border-negative/40 bg-negative/5 p-3 space-y-2"
                      role="alert"
                    >
                      <div className="flex items-start gap-2 text-xs text-muted">
                        <AlertTriangle className="h-4 w-4 shrink-0 text-negative" aria-hidden="true" />
                        <span>
                          Retiring removes this device from branch operations while keeping history intact.
                        </span>
                      </div>
                      <div className="flex flex-col gap-2">
                        <Button
                          variant="destructive-subtle"
                          size="sm"
                          fullWidthOnMobile
                          disabled={isBusy}
                          onClick={() => handleRetire(device)}
                        >
                          {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                          <span>Confirm Retirement</span>
                        </Button>
                        <Button
                          variant="subtle"
                          size="sm"
                          fullWidthOnMobile
                          disabled={isBusy}
                          onClick={() => setConfirmingId(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
