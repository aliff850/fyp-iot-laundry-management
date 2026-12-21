"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Building2, RefreshCw } from "lucide-react";
import { reapplyJoinRequest } from "@/app/membership-status/actions";
import { OrganizationSelect } from "@/components/auth/OrganizationSelect";
import { Button } from "@/components/ui";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import type { PublicOrganization } from "@/lib/auth/organizations";

export interface RejectedMembershipActionsProps {
  currentOrganizationId: string;
  currentOrganizationName: string;
  organizations: PublicOrganization[];
  directoryAvailable: boolean;
}

export function RejectedMembershipActions({
  currentOrganizationId,
  currentOrganizationName,
  organizations,
  directoryAvailable,
}: RejectedMembershipActionsProps) {
  const router = useRouter();
  const { notify } = useActionToast();
  const [showPicker, setShowPicker] = useState(false);
  const [selectedOrgId, setSelectedOrgId] = useState("");
  const [pendingAction, setPendingAction] = useState<"resend" | "reselect" | null>(null);
  const [, startTransition] = useTransition();

  const otherOrganizations = organizations.filter(
    (org) => org.id !== currentOrganizationId,
  );
  const isBusy = pendingAction !== null;

  const submitReapply = (
    targetOrgId: string,
    targetOrgName: string,
    mode: "resend" | "reselect",
  ) => {
    if (isBusy) return;
    const toastId = "join-request-reapply";
    setPendingAction(mode);
    notify({
      id: toastId,
      kind: "info",
      title: "Sending request",
      message: `Submitting join request to ${targetOrgName}…`,
    });

    startTransition(async () => {
      try {
        const res = await reapplyJoinRequest(targetOrgId);
        if (!res.success) {
          notify({
            id: toastId,
            kind: "error",
            title: "Request failed",
            message: res.message || "Could not submit your join request.",
          });
          return;
        }
        notify({
          id: toastId,
          kind: "success",
          title: "Join request sent",
          message: `Waiting for approval from ${targetOrgName}.`,
        });
        setShowPicker(false);
        setSelectedOrgId("");
        router.refresh();
      } finally {
        setPendingAction(null);
      }
    });
  };

  const handleReselectSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const target = otherOrganizations.find((org) => org.id === selectedOrgId);
    if (!target) {
      notify({
        id: "join-request-reapply",
        kind: "error",
        title: "Organization required",
        message: "Select an organization before sending your join request.",
      });
      return;
    }
    submitReapply(target.id, target.name, "reselect");
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-2.5 sm:flex-row">
        <Button
          variant="primary"
          fullWidthOnMobile
          disabled={isBusy}
          loading={pendingAction === "resend"}
          loadingLabel="Sending…"
          onClick={() =>
            submitReapply(currentOrganizationId, currentOrganizationName, "resend")
          }
        >
          <RefreshCw className="size-4 shrink-0" aria-hidden="true" />
          <span>Resend request</span>
        </Button>

        <Button
          variant="secondary"
          fullWidthOnMobile
          disabled={isBusy}
          aria-expanded={showPicker}
          onClick={() => setShowPicker((prev) => !prev)}
        >
          <Building2 className="size-4 shrink-0" aria-hidden="true" />
          <span>Select another organization</span>
        </Button>
      </div>

      {showPicker && (
        <form
          onSubmit={handleReselectSubmit}
          className="space-y-4 rounded-xl border border-line bg-surface p-4"
        >
          {!directoryAvailable ? (
            <p className="text-xs leading-relaxed text-warning">
              The organization directory is unavailable right now. Try again shortly, or resend your request to {currentOrganizationName}.
            </p>
          ) : otherOrganizations.length === 0 ? (
            <p className="text-xs leading-relaxed text-muted">
              No other active organizations are available right now.
            </p>
          ) : (
            <div className="space-y-1.5">
              <label
                htmlFor="reapply-organization-select"
                className="block text-xs font-medium text-muted"
              >
                Organization
              </label>
              <OrganizationSelect
                id="reapply-organization-select"
                name="organizationId"
                organizations={otherOrganizations}
                value={selectedOrgId}
                onChange={setSelectedOrgId}
                disabled={isBusy}
                required
                placeholder="Select another organization"
                emptyLabel="No other active organizations"
              />
            </div>
          )}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              variant="subtle"
              fullWidthOnMobile
              disabled={isBusy}
              onClick={() => {
                setShowPicker(false);
                setSelectedOrgId("");
              }}
            >
              Cancel
            </Button>
            {directoryAvailable && otherOrganizations.length > 0 && (
              <Button
                type="submit"
                variant="primary"
                fullWidthOnMobile
                disabled={isBusy || !selectedOrgId}
                loading={pendingAction === "reselect"}
                loadingLabel="Sending…"
              >
                Send join request
              </Button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
