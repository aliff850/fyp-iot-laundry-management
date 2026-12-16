"use client";

import React, { useTransition } from "react";
import { UserMinus } from "lucide-react";
import { removePersonnelFromBranch } from "@/app/personnel/actions";
import { Button } from "@/components/ui";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";

interface RemoveFromBranchButtonProps {
  branchId: string;
  userId: string;
  fullName: string;
  isOwnerRow?: boolean;
  isPrimaryManager?: boolean;
}

export function RemoveFromBranchButton({
  branchId,
  userId,
  fullName,
  isOwnerRow = false,
  isPrimaryManager = false,
}: RemoveFromBranchButtonProps) {
  const { notify } = useActionToast();
  const [isPending, startTransition] = useTransition();

  if (isOwnerRow) {
    return <span className="text-xs text-faint">All locations (Owner)</span>;
  }

  if (isPrimaryManager) {
    return <span className="text-xs text-faint">Primary Manager</span>;
  }

  const handleRemove = () => {
    const toastId = `personnel-remove-${branchId}-${userId}`;
    notify({
      id: toastId,
      kind: "info",
      title: "Updating branch roster",
      message: `Removing ${fullName} from branch…`,
    });
    startTransition(async () => {
      const res = await removePersonnelFromBranch(branchId, userId);
      if (!res.success) {
        notify({
          id: toastId,
          kind: "error",
          title: "Removal failed",
          message: res.message,
        });
        return;
      }
      notify({
        id: toastId,
        kind: "success",
        title: "Removed from branch",
        message: res.message || `${fullName} removed from branch.`,
      });
    });
  };

  return (
    <div className="inline-flex items-center gap-2">
      <Button
        variant="destructive-subtle"
        size="sm"
        onClick={handleRemove}
        loading={isPending}
        aria-label={`Remove ${fullName} from branch`}
      >
        <UserMinus className="size-3.5 shrink-0" aria-hidden="true" />
        <span>{isPending ? "Removing…" : "Remove from branch"}</span>
      </Button>
    </div>
  );
}

