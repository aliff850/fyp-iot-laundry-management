"use client";

import React, { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { UserPlus, X } from "lucide-react";
import { assignPersonnelToBranch } from "@/app/personnel/actions";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import { formatRoleBadge } from "@/components/workspace/personnel/PersonnelDirectoryTable";
import type { OrganizationPersonnel } from "@/lib/auth/business";

export type AssignableRole =
  | "branch_manager"
  | "machine_maintenance"
  | "lpg_maintenance";

const ALL_ASSIGNABLE_ROLES: { value: AssignableRole; label: string }[] = [
  { value: "branch_manager", label: "Branch Manager" },
  { value: "machine_maintenance", label: "Machine Maintenance" },
  { value: "lpg_maintenance", label: "LPG Maintenance" },
];

export interface AssignBranchPersonnelModalProps {
  branchId: string;
  branchName: string;
  eligiblePersonnel: OrganizationPersonnel[];
  hasAssignedBranchManager: boolean;
}

function resolveDefaultRole(
  person: OrganizationPersonnel | undefined,
  availableRoles: { value: AssignableRole; label: string }[],
): AssignableRole {
  const existing = person?.role;
  if (
    existing &&
    availableRoles.some((opt) => opt.value === existing)
  ) {
    return existing as AssignableRole;
  }
  return availableRoles[0]?.value ?? "machine_maintenance";
}

export function AssignBranchPersonnelModal({
  branchId,
  branchName,
  eligiblePersonnel,
  hasAssignedBranchManager,
}: AssignBranchPersonnelModalProps) {
  const router = useRouter();
  const { notify } = useActionToast();
  const dialogRef = useRef<HTMLDialogElement>(null);

  const availableRoles = useMemo(
    () =>
      hasAssignedBranchManager
        ? ALL_ASSIGNABLE_ROLES.filter((opt) => opt.value !== "branch_manager")
        : ALL_ASSIGNABLE_ROLES,
    [hasAssignedBranchManager],
  );

  const [open, setOpen] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState<string>(
    eligiblePersonnel[0]?.user_id ?? "",
  );
  const [selectedRole, setSelectedRole] = useState<AssignableRole>(() =>
    resolveDefaultRole(eligiblePersonnel[0], availableRoles),
  );
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleOpen = () => {
    const firstPerson = eligiblePersonnel[0];
    setSelectedUserId(firstPerson?.user_id ?? "");
    setSelectedRole(resolveDefaultRole(firstPerson, availableRoles));
    setOpen(true);
  };

  const handleClose = () => {
    if (isPending) return;
    setOpen(false);
  };

  const handlePersonChange = (nextUserId: string) => {
    setSelectedUserId(nextUserId);
    const nextPerson = eligiblePersonnel.find((p) => p.user_id === nextUserId);
    setSelectedRole(resolveDefaultRole(nextPerson, availableRoles));
  };

  const selectedPerson = eligiblePersonnel.find(
    (person) => person.user_id === selectedUserId,
  );

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedPerson || isPending) return;

    const toastId = `personnel-assign-${branchId}-${selectedPerson.user_id}`;
    notify({
      id: toastId,
      kind: "info",
      title: "Assigning personnel",
      message: `Assigning ${selectedPerson.full_name} to ${branchName}…`,
    });

    startTransition(async () => {
      const result = await assignPersonnelToBranch({
        branchId,
        userId: selectedPerson.user_id,
        role: selectedRole,
        existingBranchIds: selectedPerson.assigned_branch_ids ?? [],
        currentRole: selectedPerson.role,
      });

      if (!result.success) {
        notify({
          id: toastId,
          kind: "error",
          title: "Assignment failed",
          message: result.message,
        });
        return;
      }

      notify({
        id: toastId,
        kind: "success",
        title: "Personnel assigned",
        message: `${selectedPerson.full_name} assigned to ${branchName}.`,
      });
      setOpen(false);
      router.refresh();
    });
  };

  return (
    <>
      <button
        type="button"
        onClick={handleOpen}
        className="inline-flex min-h-11 items-center justify-center gap-2 rounded bg-accent px-4 py-2 font-sans text-sm font-medium text-ink transition-colors hover:bg-accent/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        <UserPlus className="size-4 shrink-0" aria-hidden="true" />
        <span>Assign Personnel</span>
      </button>

      <dialog
        ref={dialogRef}
        onCancel={(event) => {
          event.preventDefault();
          handleClose();
        }}
        onClick={(event) => {
          if (event.target === dialogRef.current) {
            handleClose();
          }
        }}
        aria-labelledby="assign-branch-personnel-title"
        className="m-auto hidden w-[calc(100%-2rem)] max-w-md flex-col overflow-hidden rounded-md border border-line bg-surface p-0 font-sans text-ink backdrop:bg-canvas/75 backdrop:backdrop-blur-xs open:flex"
      >
        <div className="flex items-center justify-between gap-3 border-b border-rule px-5 py-4">
          <div className="min-w-0">
            <h3
              id="assign-branch-personnel-title"
              className="truncate text-base font-semibold text-ink"
            >
              Assign Personnel
            </h3>
            <p className="mt-0.5 truncate text-xs text-muted">{branchName}</p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            disabled={isPending}
            aria-label="Close modal"
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded border border-transparent text-muted transition-colors hover:border-line hover:bg-raised hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>

        {eligiblePersonnel.length === 0 ? (
          <div className="space-y-4 p-5">
            <p className="text-sm text-muted">
              All approved organization personnel are already assigned to this
              branch.
            </p>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleClose}
                className="inline-flex min-h-11 items-center justify-center rounded border border-line bg-raised px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-control focus-visible:outline-2 focus-visible:outline-accent"
              >
                Close
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4 p-5">
            <div className="space-y-1.5">
              <label
                htmlFor="assign-personnel-member"
                className="block text-xs font-medium text-muted"
              >
                Personnel
              </label>
              <select
                id="assign-personnel-member"
                name="userId"
                value={selectedUserId}
                onChange={(event) => handlePersonChange(event.target.value)}
                disabled={isPending}
                required
                className="min-h-11 w-full rounded border border-line bg-control px-3 py-2 font-sans text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
              >
                {eligiblePersonnel.map((person) => {
                  const roleLabel = formatRoleBadge(person.role).label;
                  return (
                    <option key={person.user_id} value={person.user_id}>
                      {person.full_name} — {roleLabel}
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="assign-personnel-role"
                className="block text-xs font-medium text-muted"
              >
                Assigned Role
              </label>
              <select
                id="assign-personnel-role"
                name="role"
                value={selectedRole}
                onChange={(event) =>
                  setSelectedRole(event.target.value as AssignableRole)
                }
                disabled={isPending}
                required
                className="min-h-11 w-full rounded border border-line bg-control px-3 py-2 font-sans text-sm text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-60"
              >
                {availableRoles.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              {hasAssignedBranchManager && (
                <p className="text-xs text-muted">
                  A Branch Manager is already assigned to this branch.
                </p>
              )}
            </div>

            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={handleClose}
                disabled={isPending}
                className="inline-flex min-h-11 items-center justify-center rounded border border-line bg-raised px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-control focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isPending || !selectedPerson}
                className="inline-flex min-h-11 items-center justify-center rounded bg-accent px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-accent/90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isPending ? "Assigning…" : "Assign to Branch"}
              </button>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}
