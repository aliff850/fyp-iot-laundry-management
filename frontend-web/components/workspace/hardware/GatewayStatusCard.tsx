"use client";

import React, { useState, useEffect } from "react";
import { AlertTriangle, Cpu, Loader2, PowerOff } from "lucide-react";
import { revokeGatewayAction } from "@/app/branches/[branchId]/hardware-setup/actions";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import type { GatewayItem } from "@/lib/auth/business";
import { formatMytTime } from "@/lib/formatDate";
import { Button } from "@/components/ui";

interface GatewayStatusCardProps {
  branchId: string;
  gateway: GatewayItem | null;
  lastRevokedGateway?: GatewayItem | null;
  isOwner: boolean;
  onRevoked?: () => void;
}

export function GatewayStatusCard({
  branchId,
  gateway,
  lastRevokedGateway = null,
  isOwner,
  onRevoked,
}: GatewayStatusCardProps) {
  const { notify } = useActionToast();
  const [loading, setLoading] = useState(false);
  const [confirmingRevoke, setConfirmingRevoke] = useState(false);
  const [nowMs, setNowMs] = useState<number | null>(null);

  useEffect(() => {
    if (!gateway?.last_contact_at) {
      return;
    }
    const tick = () => setNowMs(Date.now());
    const initial = setTimeout(tick, 0);
    const interval = setInterval(tick, 5000);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
    };
  }, [gateway?.last_contact_at]);

  const isOnline =
    Boolean(gateway?.last_contact_at) &&
    nowMs !== null &&
    nowMs - new Date(gateway!.last_contact_at!).getTime() < 30000;

  const handleRevoke = async () => {
    if (!gateway) return;
    const toastId = `hardware-revoke-${branchId}-${gateway.id}`;
    setLoading(true);
    notify({
      id: toastId,
      kind: "info",
      title: "Revoking gateway",
      message: "Revoking edge gateway authorization…",
    });
    try {
      const res = await revokeGatewayAction(branchId, gateway.id);
      if (res.success) {
        setConfirmingRevoke(false);
        notify({
          id: toastId,
          kind: "success",
          title: "Gateway revoked",
          message: res.message || "Edge gateway authorization revoked.",
        });
        onRevoked?.();
      } else {
        notify({
          id: toastId,
          kind: "error",
          title: "Revocation failed",
          message: res.message || "Failed to revoke gateway.",
        });
      }
    } catch {
      notify({
        id: toastId,
        kind: "error",
        title: "Revocation failed",
        message: "Network error during gateway revocation.",
      });
    } finally {
      setLoading(false);
    }
  };

  if (!gateway) {
    return (
      <section className="rounded-xl border border-line bg-surface p-4 sm:p-6" aria-labelledby="gatewayStatusHeading">
        <div className="flex flex-wrap items-center gap-2">
          <Cpu className="h-5 w-5 text-muted stroke-current fill-none" aria-hidden="true" />
          <h2 id="gatewayStatusHeading" className="text-base font-semibold leading-normal text-ink">
            Edge Gateway Status
          </h2>
          {lastRevokedGateway && (
            <span className="inline-flex items-center rounded-lg border border-negative/30 bg-negative/10 px-2 py-0.5 text-xs font-medium text-negative">
              Revoked
            </span>
          )}
        </div>
        <p className="mt-3 text-sm text-muted">
          No edge gateway is currently bound to this branch. Generate a pairing code above to connect your Raspberry Pi 5.
        </p>
        {lastRevokedGateway && (
          <div className="mt-4 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
            <div className="rounded-lg border border-rule bg-raised p-3">
              <span className="mb-1 block text-muted">Previous Gateway ID</span>
              <span className="block truncate font-mono text-xs text-ink" title={lastRevokedGateway.id}>
                {lastRevokedGateway.id}
              </span>
            </div>
            <div className="rounded-lg border border-rule bg-raised p-3">
              <span className="mb-1 block text-muted">Revoked At</span>
              <span className="text-ink">
                {formatMytTime(lastRevokedGateway.revoked_at, "Unknown")}
              </span>
            </div>
          </div>
        )}
      </section>
    );
  }


  return (
    <section className="rounded-xl border border-line bg-surface p-4 sm:p-6" aria-labelledby="gatewayStatusHeading">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Cpu className="h-5 w-5 text-accent stroke-current fill-none" aria-hidden="true" />
          <h2 id="gatewayStatusHeading" className="text-base font-semibold leading-normal text-ink">
            Edge Gateway Status
          </h2>
          <span
            className={`inline-flex items-center rounded-lg px-2 py-0.5 text-xs font-medium ${
              gateway.status === "active"
                ? isOnline
                  ? "bg-positive/10 text-positive border border-positive/30"
                  : "bg-warning/10 text-warning border border-warning/30"
                : "bg-negative/10 text-negative border border-negative/30"
            }`}
          >
            {gateway.status === "active" ? (isOnline ? "Online" : "Contact Stale") : gateway.status}
          </span>
        </div>

        {isOwner && gateway.status === "active" && !confirmingRevoke && (
          <Button variant="destructive-subtle" size="sm"
            onClick={() => setConfirmingRevoke(true)}
          >
            <PowerOff className="h-3.5 w-3.5 stroke-current fill-none" aria-hidden="true" />
            <span>Revoke Gateway</span>
          </Button>
        )}
      </div>

      {confirmingRevoke && (
        <div className="mt-4 rounded-lg border border-negative/40 bg-negative/5 p-4" role="alert">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-negative flex-none stroke-current fill-none" aria-hidden="true" />
            <div className="flex-1 space-y-2">
              <p className="text-sm font-semibold text-ink">Revoke Gateway Authorization?</p>
              <p className="text-xs text-muted">
                Revoking this gateway immediately cuts cloud telemetry sync and remote controls for this branch. Local Pi 5 hardware keeps running, and prior branch records and analytics remain conserved until the branch is deleted.
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button variant="destructive-subtle" size="sm"
                  onClick={handleRevoke}
                  disabled={loading}
                >
                  {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  <span>Confirm Revocation</span>
                </Button>
                <Button variant="subtle" size="sm"
                  onClick={() => setConfirmingRevoke(false)}
                  disabled={loading}
                >
                  Cancel
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
        <div className="rounded-lg border border-rule bg-raised p-3">
          <span className="text-muted block mb-1">Gateway ID</span>
          <span className="font-mono text-ink text-xs truncate block" title={gateway.id}>
            {gateway.id}
          </span>
        </div>
        <div className="rounded-lg border border-rule bg-raised p-3">
          <span className="text-muted block mb-1">Config Revision</span>
          <span className="font-semibold text-ink">Rev {gateway.config_revision}</span>
        </div>
        <div className="rounded-lg border border-rule bg-raised p-3">
          <span className="text-muted block mb-1">Last Heartbeat</span>
          <span className="text-ink">
            {formatMytTime(gateway.last_contact_at, "Never")}
          </span>
        </div>
        <div className="rounded-lg border border-rule bg-raised p-3">
          <span className="text-muted block mb-1">Last Telemetry Sync</span>
          <span className="text-ink">
            {formatMytTime(gateway.last_sync_at, "Never")}
          </span>
        </div>
      </div>
    </section>
  );
}
