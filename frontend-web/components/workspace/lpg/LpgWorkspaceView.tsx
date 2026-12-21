"use client";

import React, { useCallback, useEffect, useState } from "react";
import type { LpgSafetySnapshot, SafetyNodeDevice } from "@/lib/auth/business";
import {
  refreshBranchLpgDeviceStatistics,
  refreshBranchLpgSafety,
} from "@/app/branches/[branchId]/lpg/actions";
import {
  ServiceAndIncidentModal,
  type LpgMaintenanceOption,
} from "@/components/workspace/common/ServiceAndIncidentModal";
import { LpgDetailModal } from "@/components/workspace/machines/MachineDetailModal";
import { LpgSafetyPanel } from "./LpgSafetyPanel";
import { LpgAlertSettingsSection } from "./LpgAlertSettingsSection";

export interface LpgWorkspaceViewProps {
  initialSnapshot: LpgSafetySnapshot;
  branchId: string;
  defaultActorName?: string | null;
}

export function LpgWorkspaceView({
  initialSnapshot,
  branchId,
  defaultActorName,
}: LpgWorkspaceViewProps) {
  const [snapshot, setSnapshot] = useState<LpgSafetySnapshot>(initialSnapshot);
  const [serviceError, setServiceError] = useState<string | null>(null);
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [serviceRequest, setServiceRequest] = useState<{
    sourceId: string;
    initialOption?: LpgMaintenanceOption;
  } | null>(null);

  const selectedDevice: SafetyNodeDevice | null =
    snapshot.devices.find((d) => d.source_id === selectedSourceId) ?? null;
  const serviceDevice: SafetyNodeDevice | null =
    snapshot.devices.find((d) => d.source_id === serviceRequest?.sourceId) ?? null;

  const refreshNow = useCallback(async () => {
    const result = await refreshBranchLpgSafety(branchId);
    if (result.ok) {
      setSnapshot(result.value);
      setServiceError(null);
    } else {
      setServiceError(result.message);
    }
  }, [branchId]);

  useEffect(() => {
    let active = true;
    let inFlight = false;
    let activeController: AbortController | null = null;

    async function poll() {
      if (!active || inFlight) return;
      if (document.visibilityState !== "visible") return;
      inFlight = true;
      const controller = new AbortController();
      activeController = controller;
      try {
        const res = await fetch(
          `/api/workspace/branches/${encodeURIComponent(branchId)}/lpg-safety`,
          { method: "GET", cache: "no-store", signal: controller.signal },
        );
        const result = (await res.json()) as
          | { ok: true; value: LpgSafetySnapshot }
          | { ok: false; message: string };
        if (!active) return;
        if (result.ok) {
          setSnapshot(result.value);
          setServiceError(null);
        } else {
          setServiceError(result.message);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        if (active) {
          setServiceError("The business service is unavailable. Please retry.");
        }
      } finally {
        if (activeController === controller) {
          activeController = null;
        }
        inFlight = false;
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void poll();
      }
    };
    const timer = window.setInterval(poll, 12000);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      active = false;
      activeController?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [branchId]);

  const serviceIsMaintenance = Boolean(
    serviceDevice &&
      (serviceDevice.operating_mode === "maintenance" ||
        serviceDevice.maintenance_mode ||
        serviceDevice.status === "maintenance"),
  );
  const serviceOperatingMode = serviceDevice
    ? serviceDevice.operating_mode ?? (serviceIsMaintenance ? "maintenance" : "offline")
    : "OFFLINE";

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <h2 className="text-2xl font-semibold tracking-tight text-ink">
          LPG &amp; Safety
        </h2>
      </div>

      <LpgSafetyPanel
        devices={snapshot.devices}
        branchId={branchId}
        alertSettings={snapshot.alert_settings ?? null}
        onOpenDetails={(device) => setSelectedSourceId(device.source_id)}
        errorMessage={serviceError}
      />

      <LpgAlertSettingsSection
        initialSettings={snapshot.alert_settings ?? null}
        branchId={branchId}
        actorName={defaultActorName ?? undefined}
        onSaved={refreshNow}
      />

      <LpgDetailModal
        key={selectedDevice?.source_id ?? "closed"}
        device={selectedDevice}
        branchId={branchId}
        alertSettings={snapshot.alert_settings ?? null}
        actorName={defaultActorName ?? undefined}
        onFetchStatistics={async (sourceId, period) => {
          const result = await refreshBranchLpgDeviceStatistics(branchId, sourceId, period);
          if (!result.ok) throw new Error(result.message);
          return result.value;
        }}
        onOpenServiceModal={(device, initialOption) => {
          setServiceRequest({ sourceId: device.source_id, initialOption });
        }}
        onBuzzerUpdated={refreshNow}
        onDeviceRenamed={(sourceId, nextLabel) => {
          setSnapshot((prev) => ({
            ...prev,
            devices: prev.devices.map((item) =>
              item.source_id === sourceId ? { ...item, label: nextLabel } : item,
            ),
          }));
          void refreshNow();
        }}
        onClose={() => setSelectedSourceId(null)}
      />

      {serviceDevice && (
        <ServiceAndIncidentModal
          key={`${serviceDevice.source_id}:${serviceRequest?.initialOption ?? "default"}`}
          open
          branchId={branchId}
          domain="lpg"
          sourceId={serviceDevice.source_id}
          assetLabel={serviceDevice.label}
          assetStatus={serviceOperatingMode.toUpperCase()}
          isMaintenanceMode={serviceIsMaintenance}
          lpgDevice={serviceDevice}
          initialLpgOption={serviceRequest?.initialOption}
          defaultTechnicianName={defaultActorName ?? ""}
          defaultErrorCode={
            serviceDevice.gas_interpretation?.gas_condition === "critical"
              ? "GAS_CRITICAL"
              : serviceDevice.gas_interpretation?.gas_condition === "warning"
                ? "GAS_WARNING"
                : null
          }
          onClose={() => setServiceRequest(null)}
          onCompleted={refreshNow}
        />
      )}
    </div>
  );
}
