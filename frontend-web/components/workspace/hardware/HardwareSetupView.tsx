"use client";

import React, { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { pollClaimStatusAction } from "@/app/branches/[branchId]/hardware-setup/actions";
import { PairingCodeCard } from "@/components/workspace/hardware/PairingCodeCard";
import { FingerprintComparisonCard } from "@/components/workspace/hardware/FingerprintComparisonCard";
import { GatewayStatusCard } from "@/components/workspace/hardware/GatewayStatusCard";
import { CommissionedDevicesCard } from "@/components/workspace/hardware/CommissionedDevicesCard";
import { PendingDiscoveriesList } from "@/components/workspace/hardware/PendingDiscoveriesList";
import type {
  BranchDeviceItem,
  GatewayItem,
  GatewayClaimItem,
  DeviceDiscoveryItem,
} from "@/lib/auth/business";

interface HardwareSetupViewProps {
  branchId: string;
  initialGateways: GatewayItem[];
  initialClaim: GatewayClaimItem | null;
  initialDiscoveries: DeviceDiscoveryItem[];
  initialDevices: BranchDeviceItem[];
  isOwner: boolean;
}

export function HardwareSetupView({
  branchId,
  initialGateways,
  initialClaim,
  initialDiscoveries,
  initialDevices,
  isOwner,
}: HardwareSetupViewProps) {
  const router = useRouter();
  const [polledClaim, setPolledClaim] = useState<GatewayClaimItem | null>(null);
  const [postConfirmPollRemaining, setPostConfirmPollRemaining] = useState(0);
  const activeGateway = initialGateways.find((g) => g.status === "active") || null;
  const lastRevokedGateway = activeGateway
    ? null
    : initialGateways.find((g) => g.status === "revoked") || null;
  const hasLiveDevices = initialDevices.some((d) => d.status !== "retired");
  const claim =
    polledClaim && initialClaim && polledClaim.claim_id === initialClaim.claim_id
      ? polledClaim
      : initialClaim;
  const claimId = claim?.claim_id ?? null;
  const claimStatus = claim?.status ?? null;
  const isSyncingPostConfirm = postConfirmPollRemaining > 0 && !hasLiveDevices;

  const pollClaim = useCallback(async () => {
    if (!claimId) return;
    try {
      const updated = await pollClaimStatusAction(branchId, claimId);
      if (updated) {
        setPolledClaim(updated);
        if (updated.status === "confirmed") {
          setPostConfirmPollRemaining(5);
          router.refresh();
        }
      }
    } catch {
      // Ignore transient poll errors
    }
  }, [branchId, claimId, router]);

  useEffect(() => {
    if (claimId && (claimStatus === "issued" || claimStatus === "redeemed_pending")) {
      const interval = setInterval(pollClaim, 4000);
      return () => clearInterval(interval);
    }
  }, [claimId, claimStatus, pollClaim]);

  // Brief post-confirmation refresh window while Pi's sync_worker pushes its local fleet
  useEffect(() => {
    if (!isSyncingPostConfirm) return;
    const timer = setTimeout(() => {
      router.refresh();
      setPostConfirmPollRemaining((prev) => Math.max(0, prev - 1));
    }, 4000);
    return () => clearTimeout(timer);
  }, [isSyncingPostConfirm, postConfirmPollRemaining, router]);

  const handleRefresh = () => {
    router.refresh();
  };

  const handleGatewayConfirmed = () => {
    setPostConfirmPollRemaining(5);
    router.refresh();
  };

  return (
    <div className="space-y-6">
      {/* 1. Fingerprint Comparison Prompt (if redeemed_pending) */}
      {claim && claim.status === "redeemed_pending" && (
        <FingerprintComparisonCard
          branchId={branchId}
          claim={claim}
          isOwner={isOwner}
          onConfirmed={handleGatewayConfirmed}
          onCancelled={handleRefresh}
        />
      )}

      {/* 2. Pairing Code Issuance & Status */}
      <PairingCodeCard
        branchId={branchId}
        currentClaim={claim}
        hasActiveGateway={Boolean(activeGateway)}
        activeGatewayId={activeGateway?.id}
        isOwner={isOwner}
        onClaimUpdate={handleRefresh}
      />

      {/* 3. Active Gateway Status */}
      <GatewayStatusCard
        branchId={branchId}
        gateway={activeGateway}
        lastRevokedGateway={lastRevokedGateway}
        isOwner={isOwner}
        onRevoked={handleRefresh}
      />

      {/* 4. Commissioned Branch Devices (synced from Pi 5) */}
      <CommissionedDevicesCard
        branchId={branchId}
        devices={initialDevices}
        hasActiveGateway={Boolean(activeGateway)}
        syncingPostConfirm={isSyncingPostConfirm}
        isOwner={isOwner}
        onChanged={handleRefresh}
      />

      {/* 5. Legacy Pending Cloud Discoveries (shown only if any exist) */}
      {initialDiscoveries.length > 0 && (
        <PendingDiscoveriesList
          branchId={branchId}
          discoveries={initialDiscoveries}
          isOwner={isOwner}
          onRefresh={handleRefresh}
        />
      )}
    </div>
  );
}
