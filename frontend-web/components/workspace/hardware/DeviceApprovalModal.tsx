"use client";

import React, { useState } from "react";
import { Check, Loader2, X } from "lucide-react";
import { approveDeviceAction } from "@/app/branches/[branchId]/hardware-setup/actions";
import { Button, FormField, Input, Select } from "@/components/ui";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import type { DeviceDiscoveryItem } from "@/lib/auth/business";

interface DeviceApprovalModalProps {
  branchId: string;
  candidate: DeviceDiscoveryItem;
  isOpen: boolean;
  onClose: () => void;
  onApproved?: () => void;
}

export function DeviceApprovalModal({
  branchId,
  candidate,
  isOpen,
  onClose,
  onApproved,
}: DeviceApprovalModalProps) {
  const { notify } = useActionToast();
  const initialType = candidate.proposed_type || "washer";
  const hintedKind =
    typeof candidate.evidence_quality?.source_kind_hint === "string"
      ? candidate.evidence_quality.source_kind_hint
      : initialType === "lpg_edge_node"
        ? "physical"
        : "simulated";
  const [deviceType, setDeviceType] = useState<string>(initialType);
  const [label, setLabel] = useState<string>(`Device ${candidate.source_id}`);
  const [sourceKind, setSourceKind] = useState<string>(hintedKind);
  const [capacityKg, setCapacityKg] = useState<string>(initialType === "lpg_edge_node" ? "14" : "15");
  const [loading, setLoading] = useState(false);

  if (!isOpen) return null;

  const toastId = `hardware-approve-${branchId}-${candidate.candidate_id}`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    notify({
      id: toastId,
      kind: "info",
      title: "Commissioning device",
      message: `Approving ${label.trim() || candidate.source_id}…`,
    });

    const parsedCap = capacityKg ? parseFloat(capacityKg) : NaN;
    const cap = Number.isFinite(parsedCap) ? parsedCap : undefined;

    try {
      const res = await approveDeviceAction(branchId, candidate.candidate_id, {
        device_type: deviceType,
        label: label.trim(),
        source_kind: sourceKind,
        capacity_kg: cap,
      });

      if (res.success) {
        notify({
          id: toastId,
          kind: "success",
          title: "Device commissioned",
          message: res.message || `${label.trim() || candidate.source_id} approved for branch.`,
        });
        onApproved?.();
        onClose();
      } else {
        notify({
          id: toastId,
          kind: "error",
          title: "Device approval failed",
          message: res.message || "Failed to approve device.",
        });
      }
    } catch {
      notify({
        id: toastId,
        kind: "error",
        title: "Device approval failed",
        message: "Network error during device approval.",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-canvas/80 p-4 backdrop-blur-xs" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
      <div className="w-full max-w-md rounded-xl border border-line bg-surface p-5 sm:p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-rule pb-3">
          <h2 id="modalTitle" className="text-base font-semibold text-ink">
            Approve & Commission Device
          </h2>
          <Button variant="ghost" size="icon"
            onClick={onClose}
            aria-label="Close dialog"
          >
            <X className="h-5 w-5" />
          </Button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label className="block text-xs font-medium text-muted mb-1">
              Source Identity (MQTT)
            </label>
            <span className="block rounded-lg border border-rule bg-raised px-3 py-2 font-mono text-xs text-ink select-all">
              {candidate.source_id}
            </span>
          </div>

          <FormField label="Operational Label *" htmlFor="labelInput">
            <Input
              id="labelInput"
              type="text"
              required
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="e.g. Washer #01 or LPG Edge Node"
            />
          </FormField>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FormField label="Device Type *" htmlFor="typeSelect">
              <Select
                id="typeSelect"
                value={deviceType}
                onChange={(e) => setDeviceType(e.target.value)}
              >
                <option value="washer">Washer</option>
                <option value="dryer">Dryer</option>
                <option value="washer_dryer">Washer/Dryer</option>
                <option value="lpg_edge_node">LPG Edge Node</option>
              </Select>
            </FormField>

            <FormField label="Source Kind *" htmlFor="sourceKindSelect">
              <Select
                id="sourceKindSelect"
                value={sourceKind}
                onChange={(e) => setSourceKind(e.target.value)}
              >
                <option value="physical">Physical Node</option>
                <option value="simulated">Simulator</option>
                <option value="vendor">Vendor Controller</option>
              </Select>
            </FormField>
          </div>

          <FormField
            label={deviceType === "lpg_edge_node" ? "Rated Fuel Capacity (kg)" : "Load Capacity (kg)"}
            htmlFor="capInput"
          >
            <Input
              id="capInput"
              type="number"
              min="0.1"
              max="500"
              step="0.5"
              value={capacityKg}
              onChange={(e) => setCapacityKg(e.target.value)}
            />
          </FormField>

          <div className="flex flex-col sm:flex-row justify-end gap-2 pt-2 border-t border-rule">
            <Button
              variant="subtle"
              size="sm"
              onClick={onClose}
              disabled={loading}
              fullWidthOnMobile
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              loading={loading}
              fullWidthOnMobile
            >
              {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
              <span>Commission Asset</span>
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
