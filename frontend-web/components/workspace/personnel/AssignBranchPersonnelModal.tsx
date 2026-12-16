"use client";

import React, { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { UserPlus, X } from "lucide-react";
import { assignPersonnelToBranch } from "@/app/personnel/actions";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import { Button, FormField, LinkButton, Select } from "@/components/ui";
import { formatRoleBadge } from "@/components/workspace/personnel/PersonnelDirectoryTable";
import type { OrganizationPersonnel } from "@/lib/auth/business";

export interface AssignBranchPersonnelModalProps {
  branchId: string;
  branchName: string;
  eligiblePersonnel: OrganizationPersonnel[];
  hasAssignedBranchManager: boolean;
}

function isBlockedBranchManager(
  person: OrganizationPersonnel | undefined,
  hasAssignedBranchManager: boolean,
): boolean {
  return Boolean(hasAssignedBranchManager && person?.role === "branch_manager");
}

function pickInitialUserId(
  eligiblePersonnel: OrganizationPersonnel[],
  hasAssignedBranchManager: boolean,
): string {
  const firstSelectable = eligiblePersonnel.find(
    (person) => !isBlockedBranchManager(person, hasAssignedBranchManager),
  );
  return (firstSelectable ?? eligiblePersonnel[0])?.user_id ?? "";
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

  const [open, setOpen] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState<string>(() =>
    pickInitialUserId(eligiblePersonnel, hasAssignedBranchManager),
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
    setSelectedUserId(
      pickInitialUserId(eligiblePersonnel, hasAssignedBranchManager),
    );
    setOpen(true);
  };

  const handleClose = () => {
    if (isPending) return;
    setOpen(false);
  };

  const selectedPerson = eligiblePersonnel.find(
    (person) => person.user_id === selectedUserId,
  );
  const selectedRoleBadge = selectedPerson
    ? formatRoleBadge(selectedPerson.role)
    : null;
  const selectedManagerBlocked = isBlockedBranchManager(
    selectedPerson,
    hasAssignedBranchManager,
  );

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedPerson || selectedManagerBlocked || isPending) return;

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
        existingBranchIds: selectedPerson.assigned_branch_ids ?? [],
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
          <Button
            variant="ghost"
            size="icon"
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
              No unassigned personnel with a predefined role are available. Set
              a member&apos;s role in the Approved Personnel Directory first.
            </p>
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="subtle" onClick={handleClose} fullWidthOnMobile>
                Close
              </Button>
              <LinkButton href="/personnel" variant="primary" fullWidthOnMobile>
                Open Personnel Directory
              </LinkButton>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4 p-5">
            <FormField label="Personnel" htmlFor="assign-personnel-member">
              <Select
                id="assign-personnel-member"
                name="userId"
                value={selectedUserId}
                onChange={(event) => setSelectedUserId(event.target.value)}
                disabled={isPending}
                required
              >
                {eligiblePersonnel.map((person) => {
                  const roleLabel = formatRoleBadge(person.role).label;
                  const blocked = isBlockedBranchManager(
                    person,
                    hasAssignedBranchManager,
                  );
                  return (
                    <option
                      key={person.user_id}
                      value={person.user_id}
                      disabled={blocked}
                    >
                      {person.full_name} — {roleLabel}
                      {blocked ? " (Manager already assigned)" : ""}
                    </option>
                  );
                })}
              </Select>
            </FormField>

            {selectedRoleBadge && (
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-muted">
                  Directory Role
                </span>
                <div className="flex min-h-11 items-center rounded-lg border border-rule bg-canvas px-3 text-sm">
                  <span className={selectedRoleBadge.className}>
                    {selectedRoleBadge.label}
                  </span>
                </div>
                {selectedManagerBlocked ? (
                  <p className="text-xs text-warning">
                    This branch already has an assigned branch manager. Only one
                    non-owner branch manager can be assigned per branch.
                  </p>
                ) : null}
              </div>
            )}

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
                disabled={!selectedPerson || selectedManagerBlocked}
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
