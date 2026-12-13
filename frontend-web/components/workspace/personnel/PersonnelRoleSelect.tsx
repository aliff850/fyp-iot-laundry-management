"use client";

import { PersonnelSelectionDropdown, type SelectionOption } from "./PersonnelSelectionDropdown";
import { updatePersonnelRole } from "@/app/personnel/actions";

interface PersonnelRoleSelectProps {
  userId: string;
  currentRole: string | null;
  isOwnerRow?: boolean;
  allowBranchManager?: boolean;
}

const ROLE_OPTIONS: SelectionOption[] = [
  { value: "", label: "Unassigned", description: "Clears role and removes branch assignments" },
  { value: "branch_manager", label: "Branch Manager", description: "Oversees assigned branches and incident response" },
  { value: "machine_maintenance", label: "Machine Maintenance", description: "Diagnostics and servicing for washers and dryers" },
  { value: "lpg_maintenance", label: "LPG Maintenance", description: "Safety and manifold servicing for gas cylinders" },
];

export function PersonnelRoleSelect({
  userId,
  currentRole,
  isOwnerRow = false,
  allowBranchManager = true,
}: PersonnelRoleSelectProps) {
  const options =
    allowBranchManager || currentRole === "branch_manager"
      ? ROLE_OPTIONS
      : ROLE_OPTIONS.filter((opt) => opt.value !== "branch_manager");

  return (
    <PersonnelSelectionDropdown
      mode="radio"
      userId={userId}
      isOwnerRow={isOwnerRow}
      ownerText="Owner (Permanent)"
      buttonPlaceholder="Unassigned"
      fieldName="role"
      ariaLabel="Assign operational role"
      currentValues={currentRole ? [currentRole] : [""]}
      serverAction={updatePersonnelRole}
      options={options}
    />
  );
}
