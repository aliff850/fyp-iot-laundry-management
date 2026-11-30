"use client";

import React, { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { UserPlus, X } from "lucide-react";
import { assignPersonnelToBranch } from "@/app/personnel/actions";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import { Button, FormField, Select } from "@/components/ui";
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
      <Button variant="primary" onClick={handleOpen}>
        <UserPlus className="size-4 shrink-0" aria-hidden="true" />
        <span>Assign Personnel</span>
      </Button>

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
        className="m-auto hidden w-[calc(100%-2rem)] max-w-md flex-col overflow-hidden rounded-xl border border-line bg-surface p-0 font-sans text-ink backdrop:bg-canvas/75 backdrop:backdrop-blur-xs open:flex"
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
          <Button variant="ghost" size="icon"
            onClick={handleClose}
            disabled={isPending}
            aria-label="Close modal"
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>

        {eligiblePersonnel.length === 0 ? (
          <div className="space-y-4 p-5">
            <p className="text-sm text-muted">
              All approved organization personnel are already assigned to this
              branch.
            </p>
            <div className="flex justify-end">
              <Button variant="subtle"
                onClick={handleClose}
              >
                Close
              </Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4 p-5">
            <FormField label="Personnel" htmlFor="assign-personnel-member">
              <Select
                id="assign-personnel-member"
                name="userId"
                value={selectedUserId}
                onChange={(event) => handlePersonChange(event.target.value)}
                disabled={isPending}
                required
              >
                {eligiblePersonnel.map((person) => {
                  const roleLabel = formatRoleBadge(person.role).label;
                  return (
                    <option key={person.user_id} value={person.user_id}>
                      {person.full_name} — {roleLabel}
                    </option>
                  );
                })}
              </Select>
            </FormField>

            <FormField
              label="Assigned Role"
              htmlFor="assign-personnel-role"
              helpText={
                hasAssignedBranchManager
                  ? "A Branch Manager is already assigned to this branch."
                  : undefined
              }
            >
              <Select
                id="assign-personnel-role"
                name="role"
                value={selectedRole}
                onChange={(event) =>
                  setSelectedRole(event.target.value as AssignableRole)
                }
                disabled={isPending}
                required
              >
                {availableRoles.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </FormField>

            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <Button
                variant="subtle"
                onClick={handleClose}
                disabled={isPending}
                fullWidthOnMobile
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={!selectedPerson}
                loading={isPending}
                loadingLabel="Assigning…"
                fullWidthOnMobile
              >
                Assign to Branch
              </Button>
            </div>
          </form>
        )}
      </dialog>
    </>
  );
}
