"use client";

import React, { useState } from "react";
import { CheckCircle, Clock, Radio, X } from "lucide-react";
import { dismissDeviceDiscoveryAction } from "@/app/branches/[branchId]/hardware-setup/actions";
import { DeviceApprovalModal } from "@/components/workspace/hardware/DeviceApprovalModal";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import type { DeviceDiscoveryItem } from "@/lib/auth/business";
import { formatMytTime } from "@/lib/formatDate";
import { Button } from "@/components/ui";

interface PendingDiscoveriesListProps {
  branchId: string;
  discoveries: DeviceDiscoveryItem[];
  isOwner: boolean;
  onRefresh?: () => void;
}

export function PendingDiscoveriesList({
  branchId,
  discoveries,
  isOwner,
  onRefresh,
}: PendingDiscoveriesListProps) {
  const { notify } = useActionToast();
  const [selectedCandidate, setSelectedCandidate] = useState<DeviceDiscoveryItem | null>(null);
  const [dismissingId, setDismissingId] = useState<string | null>(null);

  const handleDismiss = async (candidate: DeviceDiscoveryItem) => {
    const toastId = `hardware-dismiss-${branchId}-${candidate.candidate_id}`;
    setDismissingId(candidate.candidate_id);
    notify({
      id: toastId,
      kind: "info",
      title: "Dismissing discovery",
      message: `Dismissing ${candidate.source_id}…`,
    });
    try {
      const res = await dismissDeviceDiscoveryAction(branchId, candidate.candidate_id);
      if (res.success) {
        notify({
          id: toastId,
          kind: "success",
          title: "Discovery dismissed",
          message: res.message || `${candidate.source_id} dismissed.`,
        });
        onRefresh?.();
      } else {
        notify({
          id: toastId,
          kind: "error",
          title: "Dismiss failed",
          message: res.message || "Could not dismiss discovery.",
        });
      }
    } catch {
      notify({
        id: toastId,
        kind: "error",
        title: "Dismiss failed",
        message: "Network error while dismissing discovery.",
      });
    } finally {
      setDismissingId(null);
    }
  };

  if (!discoveries || discoveries.length === 0) {
    return (
      <section className="rounded-xl border border-line bg-surface p-4 sm:p-6" aria-labelledby="discoveriesHeading">
        <div className="flex items-center gap-2">
          <Radio className="h-5 w-5 text-muted stroke-current fill-none" aria-hidden="true" />
          <h2 id="discoveriesHeading" className="text-base font-semibold leading-normal text-ink">
            Pending Device Discoveries
          </h2>
        </div>
        <p className="mt-3 text-sm text-muted">
          No new or unapproved IoT devices detected on this gateway. When new ESP32 nodes or machine simulators publish to the Pi broker, they will appear here for approval.
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-line bg-surface p-4 sm:p-6" aria-labelledby="discoveriesHeading">
      <div className="flex items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2">
          <Radio className="h-5 w-5 text-accent stroke-current fill-none" aria-hidden="true" />
          <h2 id="discoveriesHeading" className="text-base font-semibold leading-normal text-ink">
            Pending Device Discoveries
          </h2>
          <span className="rounded-lg bg-accent/15 px-2 py-0.5 text-xs font-semibold text-accent">
            {discoveries.length}
          </span>
        </div>
      </div>

      {/* Desktop / Tablet Table View */}
      <div className="hidden sm:block overflow-x-auto rounded-xl border border-rule">
        <table className="w-full text-left text-xs">
          <thead className="bg-raised text-muted uppercase tracking-wider border-b border-rule font-medium">
            <tr>
              <th className="px-4 py-3">Source ID</th>
              <th className="px-4 py-3">Proposed Type</th>
              <th className="px-4 py-3">First Seen</th>
              <th className="px-4 py-3">Last Seen</th>
              {isOwner && <th className="px-4 py-3 text-right">Action</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-rule font-mono">
            {discoveries.map((d) => (
              <tr key={d.candidate_id} className="hover:bg-raised/50 transition-colors">
                <td className="px-4 py-3 font-semibold text-ink">{d.source_id}</td>
                <td className="px-4 py-3 text-muted">{d.proposed_type || "Unknown"}</td>
                <td className="px-4 py-3 text-faint">
                  {formatMytTime(d.first_seen_at)}
                </td>
                <td className="px-4 py-3 text-faint">
                  {formatMytTime(d.last_seen_at)}
                </td>
                {isOwner && (
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      <Button variant="secondary" size="sm"
                        onClick={() => setSelectedCandidate(d)}
                        disabled={dismissingId === d.candidate_id}
                      >
                        <CheckCircle className="h-3.5 w-3.5 stroke-current fill-none" aria-hidden="true" />
                        <span>Approve</span>
                      </Button>
                      <Button variant="subtle" size="sm"
                        onClick={() => handleDismiss(d)}
                        disabled={dismissingId === d.candidate_id}
                      >
                        <X className="h-3.5 w-3.5 stroke-current fill-none" aria-hidden="true" />
                        <span>Dismiss</span>
                      </Button>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Mobile Card Alternative (320px - 640px) */}
      <div className="sm:hidden space-y-3">
        {discoveries.map((d) => (
          <div key={d.candidate_id} className="rounded-lg border border-rule bg-raised p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-mono text-sm font-semibold text-ink">{d.source_id}</span>
              <span className="rounded-lg bg-surface border border-line px-2 py-0.5 text-xs text-muted">
                {d.proposed_type || "Unknown"}
              </span>
            </div>
            <div className="text-xs text-faint flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" />
              <span>Last seen {formatMytTime(d.last_seen_at)}</span>
            </div>
            {isOwner && (
              <div className="flex flex-col gap-2">
                <Button variant="secondary" size="sm" className="w-full"
                  onClick={() => setSelectedCandidate(d)}
                  disabled={dismissingId === d.candidate_id}
                >
                  <CheckCircle className="h-3.5 w-3.5 stroke-current fill-none" aria-hidden="true" />
                  <span>Approve Device</span>
                </Button>
                <Button variant="subtle" size="sm" className="w-full"
                  onClick={() => handleDismiss(d)}
                  disabled={dismissingId === d.candidate_id}
                >
                  <X className="h-3.5 w-3.5 stroke-current fill-none" aria-hidden="true" />
                  <span>Dismiss</span>
                </Button>
              </div>
            )}
          </div>
        ))}
      </div>

      {selectedCandidate && (
        <DeviceApprovalModal
          branchId={branchId}
          candidate={selectedCandidate}
          isOpen={true}
          onClose={() => setSelectedCandidate(null)}
          onApproved={onRefresh}
        />
      )}
    </section>
  );
}
