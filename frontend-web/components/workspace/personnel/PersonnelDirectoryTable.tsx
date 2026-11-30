import React from "react";
import { PersonnelRoleSelect } from "@/components/workspace/personnel/PersonnelRoleSelect";
import { RemoveFromBranchButton } from "@/components/workspace/personnel/RemoveFromBranchButton";
import { formatMytDate } from "@/lib/formatDate";
import type {
  OrganizationPersonnel,
  WorkspaceBranch,
} from "@/lib/auth/business";

export interface PersonnelDirectoryTableProps {
  variant: "organization" | "branch";
  personnel: OrganizationPersonnel[];
  branches?: WorkspaceBranch[];
  branchId?: string;
  canManage?: boolean;
}

export function PersonnelDirectoryTable({
  variant,
  personnel,
  branchId = "",
  canManage = true,
}: PersonnelDirectoryTableProps) {
  if (personnel.length === 0) {
    return (
      <div className="mt-4 rounded-md border border-rule bg-raised/20 p-6 text-center">
        <p className="text-xs text-muted">
          {variant === "branch"
            ? "No personnel are currently assigned to this branch."
            : "No approved personnel members found in this organization."}
        </p>
      </div>
    );
  }

  const isBranchVariant = variant === "branch";
  const assignedBranchManagerId = isBranchVariant
    ? (personnel.find((person) => person.role === "branch_manager")?.user_id ?? null)
    : null;

  return (
    <div className="mt-4 overflow-x-auto rounded-md border border-rule">
      <table className="w-full min-w-160 border-collapse text-left font-sans text-sm">
        <thead>
          <tr className="border-b border-rule bg-raised/30 text-xs font-normal text-muted">
            <th className="px-4 py-3">Member</th>
            <th className="px-4 py-3">Contact</th>
            <th className="px-4 py-3">Assigned Role</th>
            <th className="px-4 py-3">Access Status</th>
            <th className="px-4 py-3">
              {variant === "organization"
                ? "Assigned Locations"
                : "Branch Assignment"}
            </th>
            {isBranchVariant && <th className="px-4 py-3">Role Management</th>}
            <th className="px-4 py-3">Joined</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-rule">
          {personnel.map((person) => {
            const roleBadge = formatRoleBadge(person.role);
            const allowBranchManager =
              assignedBranchManagerId === null ||
              assignedBranchManagerId === person.user_id;

            return (
              <tr
                key={person.user_id}
                className="transition-colors hover:bg-raised/40"
              >
                <td className="px-4 py-3 font-medium text-ink">
                  {person.full_name}
                </td>
                <td className="px-4 py-3 text-xs text-muted tabular-nums">
                  {person.phone}
                </td>
                <td className="px-4 py-3">
                  <span className={roleBadge.className}>{roleBadge.label}</span>
                </td>
                <td className="px-4 py-3 text-xs">
                  {person.state === "active" ? (
                    <span className="inline-flex items-center gap-1.5 font-medium text-positive">
                      <span className="size-1.5 rounded-full bg-positive" />
                      Active
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 font-medium text-warning">
                      <span className="size-1.5 rounded-full bg-warning" />
                      Approved (Unassigned)
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 text-xs text-muted">
                  {variant === "organization" ? (
                    person.role === "owner" ? (
                      <span className="text-faint">All locations (Owner)</span>
                    ) : (
                      <span className="text-ink">
                        {person.assigned_branches &&
                        person.assigned_branches.length > 0
                          ? person.assigned_branches.join(", ")
                          : "Unassigned"}
                      </span>
                    )
                  ) : canManage ? (
                    <RemoveFromBranchButton
                      branchId={branchId}
                      userId={person.user_id}
                      fullName={person.full_name}
                      isOwnerRow={person.role === "owner"}
                      isPrimaryManager={Boolean(person.is_primary_manager)}
                    />
                  ) : person.role === "owner" ? (
                    <span className="text-faint">All locations (Owner)</span>
                  ) : person.is_primary_manager ? (
                    <span className="text-faint">Primary Manager</span>
                  ) : (
                    <span className="text-muted">Assigned to branch</span>
                  )}
                </td>
                {isBranchVariant && (
                  <td className="px-4 py-3">
                    {canManage ? (
                      <PersonnelRoleSelect
                        userId={person.user_id}
                        currentRole={person.role}
                        isOwnerRow={person.role === "owner"}
                        allowBranchManager={allowBranchManager}
                      />
                    ) : (
                      <span className="text-xs text-faint">
                        {roleBadge.label} (View only)
                      </span>
                    )}
                  </td>
                )}
                <td className="whitespace-nowrap px-4 py-3 text-xs tabular-nums text-faint">
                  {formatMytDate(person.created_at)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function formatRoleBadge(role: string | null): {
  label: string;
  className: string;
} {
  if (!role) {
    return {
      label: "Unassigned",
      className: "text-xs font-normal text-muted",
    };
  }
  switch (role) {
    case "owner":
      return {
        label: "Owner",
        className: "text-xs font-medium text-ink",
      };
    case "branch_manager":
      return {
        label: "Branch Manager",
        className: "text-xs font-medium text-ink",
      };
    case "machine_maintenance":
      return {
        label: "Machine Maintenance",
        className: "text-xs font-medium text-ink",
      };
    case "lpg_maintenance":
      return {
        label: "LPG Maintenance",
        className: "text-xs font-medium text-ink",
      };
    default:
      return {
        label: role,
        className: "text-xs font-normal text-muted",
      };
  }
}

