"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, MapPin, Plus } from "lucide-react";
import { Button, Heading, LinkButton, ModalDialog, Text, Well } from "@/components/ui";
import { BranchMap } from "@/components/workspace/branches/BranchMap";
import { BranchDirectoryList } from "@/components/workspace/branches/BranchDirectoryList";
import { deleteWorkspaceBranch } from "@/app/branches/actions";
import type { WorkspaceBranch } from "@/lib/auth/business";

export function BranchDirectoryView({
  branches,
  owner = false,
}: {
  branches: WorkspaceBranch[];
  owner?: boolean;
}) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WorkspaceBranch | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  async function handleDelete() {
    if (!deleteTarget) return;
    setIsDeleting(true);
    setDeleteError(null);
    try {
      const res = await deleteWorkspaceBranch(deleteTarget.id);
      if (!res.success) {
        setDeleteError(res.message || "Failed to delete branch.");
        setIsDeleting(false);
        return;
      }
      if (selectedId === deleteTarget.id) {
        setSelectedId(null);
      }
      setDeleteTarget(null);
      setIsDeleting(false);
      router.refresh();
    } catch {
      setDeleteError("A network error occurred. Please try again.");
      setIsDeleting(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Left Column: Interactive Map (always rendered) */}
      <div className="relative z-0 flex flex-col lg:col-span-6">
        <BranchMap
          branches={branches}
          selectedId={selectedId}
          onSelect={setSelectedId}
        />
      </div>

      {/* Right Column: Branch Directory List or Empty State */}
      <div className="relative flex flex-col lg:col-span-6">
        {branches.length === 0 ? (
          <section
            className="flex h-auto flex-col justify-between rounded-xl border border-line bg-surface p-6 md:p-8 lg:absolute lg:inset-0"
            aria-labelledby="empty-locations-title"
          >
            <div>
              <div className="inline-flex size-11 items-center justify-center rounded-lg border border-line bg-raised">
                <MapPin className="size-5 text-accent" aria-hidden="true" />
              </div>
              <Heading
                as="h3"
                preset="sectionTitle"
                id="empty-locations-title"
                className="mt-5"
              >
                {owner ? "Your first branch starts here" : "No branches assigned yet"}
              </Heading>
              <Text preset="bodyMuted" className="mt-2">
                {owner
                  ? "Add your first location to begin organizing the laundry operation. Machines and sensors are configured later."
                  : "Your owner has approved your role but has not assigned a branch. Contact them for access."}
              </Text>
            </div>
            {owner && (
              <div className="mt-8">
                <LinkButton href="/branches/new" variant="primary" fullWidthOnMobile>
                  <Plus className="size-4" aria-hidden="true" />
                  Create branch
                </LinkButton>
              </div>
            )}
          </section>
        ) : (
          <section
            className="flex h-auto flex-col rounded-xl border border-line bg-surface p-5 md:p-6 lg:absolute lg:inset-0"
            aria-labelledby="locations-title"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-rule pb-3">
              <div>
                <Heading as="h3" preset="sectionTitle" id="locations-title">
                  Locations
                </Heading>
                <Text preset="meta" className="mt-0.5">
                  {branches.length} {branches.length === 1 ? "location" : "locations"} available
                </Text>
              </div>
              {owner && (
                <LinkButton href="/branches/new" variant="primary" size="sm">
                  <Plus className="size-3.5" aria-hidden="true" />
                  Add branch
                </LinkButton>
              )}
            </div>

            <BranchDirectoryList
              branches={branches}
              selectedId={selectedId}
              onSelectBranch={setSelectedId}
              onDeleteBranch={branch => {
                setDeleteError(null);
                setDeleteTarget(branch);
              }}
              owner={owner}
            />
          </section>
        )}
      </div>

      {/* Branch Deletion Confirmation Modal */}
      <ModalDialog
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (!isDeleting) setDeleteTarget(null);
        }}
        title="Delete branch"
        size="md"
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={isDeleting}
              onClick={() => setDeleteTarget(null)}
              fullWidthOnMobile
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              loading={isDeleting}
              loadingLabel="Deleting…"
              onClick={handleDelete}
              fullWidthOnMobile
            >
              Delete branch
            </Button>
          </>
        }
      >
        {deleteTarget && (
          <div className="space-y-3">
            <div className="flex items-start gap-2.5 text-negative">
              <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
              <Text preset="bodyMuted">
                Are you sure you want to delete{" "}
                <strong className="font-semibold text-ink">{deleteTarget.name}</strong>?
              </Text>
            </div>

            <Well className="p-3 text-xs text-muted">
              <span className="font-medium text-ink">{deleteTarget.name}</span>
              <br />
              {deleteTarget.address}, {deleteTarget.city}, {deleteTarget.region}{" "}
              {deleteTarget.postal_code}
            </Well>

            <Text preset="meta" className="text-negative">
              This action is permanent and cannot be undone. All assigned personnel records
              for this branch will be removed.
            </Text>

            {deleteError && (
              <Text preset="meta" className="font-medium text-negative" role="alert">
                {deleteError}
              </Text>
            )}
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
