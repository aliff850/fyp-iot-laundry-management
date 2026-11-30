"use server";

import { revalidatePath } from "next/cache";
import {
  businessRequest,
  getBranchPersonnel,
  updateOrganizationDetails,
} from "@/lib/auth/business";

export type OrganizationSettingsActionState = {
  success?: boolean;
  message?: string;
  fieldErrors?: Partial<Record<"name" | "business_timezone", string>>;
  name?: string;
  businessTimezone?: string;
};

export async function updateOrganizationSettingsAction(
  _prevState: OrganizationSettingsActionState,
  formData: FormData,
): Promise<OrganizationSettingsActionState> {
  const rawName = formData.get("name");
  const rawTimezone = formData.get("business_timezone");
  const name = typeof rawName === "string" ? rawName.trim() : "";
  const businessTimezone = typeof rawTimezone === "string" ? rawTimezone.trim() : "";

  const fieldErrors: OrganizationSettingsActionState["fieldErrors"] = {};
  if (name.length < 1 || name.length > 120) {
    fieldErrors.name = "Enter an organization name (1–120 characters).";
  }
  if (!businessTimezone || businessTimezone.length > 64) {
    fieldErrors.business_timezone = "Select a business timezone.";
  }
  if (Object.keys(fieldErrors).length > 0) {
    return {
      success: false,
      message: "Review the highlighted organization fields.",
      fieldErrors,
    };
  }

  const result = await updateOrganizationDetails({
    name,
    business_timezone: businessTimezone,
  });
  if (!result.ok) {
    return { success: false, message: result.message };
  }

  revalidatePath("/personnel");
  revalidatePath("/branches", "layout");
  revalidatePath("/account", "layout");
  return {
    success: true,
    message: "Organization details updated.",
    name: result.value.organization.name,
    businessTimezone: result.value.organization.business_timezone ?? businessTimezone,
  };
}

export type RoleUpdateActionState = { message?: string; success?: boolean };

export async function updatePersonnelRole(
  _state: RoleUpdateActionState,
  form: FormData
): Promise<RoleUpdateActionState> {
  const userId = form.get("userId");
  const roleValue = form.get("role");

  if (typeof userId !== "string" || !/^[0-9a-fA-F-]{36}$/.test(userId)) {
    return { message: "Invalid personnel identifier." };
  }

  const role =
    roleValue === "" || roleValue === null
      ? null
      : String(roleValue);

  if (
    role !== null &&
    !["branch_manager", "machine_maintenance", "lpg_maintenance"].includes(role)
  ) {
    return { message: "Select a valid operational role or leave unassigned." };
  }

  const result = await businessRequest<{ success: boolean; message: string }>(
    `/personnel/${userId}/role`,
    "PATCH",
    { role }
  );

  if (!result.ok) {
    return { message: result.message };
  }

  revalidatePath("/personnel");
  revalidatePath("/branches/new");
  revalidatePath("/branches", "layout");
  return {
    success: true,
    message: result.value?.message ?? "Role updated successfully.",
  };
}

export async function removePersonnelFromBranch(
  branchId: string,
  userId: string
): Promise<{ success: boolean; message: string }> {
  if (!branchId || !/^[0-9a-fA-F-]{36}$/.test(branchId)) {
    return { success: false, message: "Invalid branch identifier." };
  }
  if (!userId || !/^[0-9a-fA-F-]{36}$/.test(userId)) {
    return { success: false, message: "Invalid personnel identifier." };
  }

  const result = await businessRequest<{ success: boolean; message: string }>(
    `/branches/${branchId}/personnel/${userId}`,
    "DELETE"
  );

  if (!result.ok) {
    return { success: false, message: result.message };
  }

  revalidatePath("/personnel");
  revalidatePath("/branches");
  revalidatePath(`/branches/${branchId}/personnel`);
  revalidatePath(`/branches/${branchId}/overview`);

  return {
    success: true,
    message:
      result.value?.message ??
      "Personnel unassigned from branch and role cleared.",
  };
}

export type BranchUpdateActionState = { message?: string; success?: boolean };

export async function updatePersonnelBranches(
  _state: BranchUpdateActionState,
  form: FormData
): Promise<BranchUpdateActionState> {
  const userId = form.get("userId");
  const branchIds = form.getAll("branchIds").map(String).filter(Boolean);

  if (typeof userId !== "string" || !/^[0-9a-fA-F-]{36}$/.test(userId)) {
    return { message: "Invalid personnel identifier." };
  }

  for (const bid of branchIds) {
    if (!/^[0-9a-fA-F-]{36}$/.test(bid)) {
      return { message: "Invalid branch identifier." };
    }
  }

  const result = await businessRequest<{ success: boolean; message: string; branch_ids: string[] }>(
    `/personnel/${userId}/branches`,
    "PUT",
    { branch_ids: branchIds }
  );

  if (!result.ok) {
    return { message: result.message };
  }

  revalidatePath("/personnel");
  revalidatePath("/branches");
  return {
    success: true,
    message: result.value?.message ?? "Branch assignments updated.",
  };
}

export interface AssignPersonnelToBranchInput {
  branchId: string;
  userId: string;
  role: "branch_manager" | "machine_maintenance" | "lpg_maintenance";
  existingBranchIds: string[];
  currentRole: string | null;
}

export async function assignPersonnelToBranch(
  input: AssignPersonnelToBranchInput,
): Promise<{ success: boolean; message: string }> {
  const { branchId, userId, role, existingBranchIds, currentRole } = input;

  if (!branchId || !/^[0-9a-fA-F-]{36}$/.test(branchId)) {
    return { success: false, message: "Invalid branch identifier." };
  }
  if (!userId || !/^[0-9a-fA-F-]{36}$/.test(userId)) {
    return { success: false, message: "Invalid personnel identifier." };
  }
  if (
    !["branch_manager", "machine_maintenance", "lpg_maintenance"].includes(role)
  ) {
    return { success: false, message: "Select a valid operational role." };
  }

  for (const bid of existingBranchIds) {
    if (!/^[0-9a-fA-F-]{36}$/.test(bid)) {
      return { success: false, message: "Invalid existing branch identifier." };
    }
  }

  // Enforce single non-owner branch manager per branch
  if (role === "branch_manager") {
    const branchRoster = await getBranchPersonnel(branchId);
    if (!branchRoster.ok) {
      return {
        success: false,
        message: branchRoster.message || "Unable to verify branch manager status.",
      };
    }
    const existingManager = branchRoster.value.find(
      (person) => person.role === "branch_manager" && person.user_id !== userId,
    );
    if (existingManager) {
      return {
        success: false,
        message: `${existingManager.full_name} is already assigned as Branch Manager for this branch.`,
      };
    }
  }

  // Step 1: Update role first so approved_unassigned members transition to active when assigned
  if (currentRole !== role) {
    const roleResult = await businessRequest<{ success: boolean; message: string }>(
      `/personnel/${userId}/role`,
      "PATCH",
      { role },
    );
    if (!roleResult.ok) {
      return { success: false, message: roleResult.message };
    }
  }

  // Step 2: Merge target branch into the member's branch assignments
  const mergedBranchIds = Array.from(new Set([...existingBranchIds, branchId]));
  const branchResult = await businessRequest<{
    success: boolean;
    message: string;
    branch_ids: string[];
  }>(`/personnel/${userId}/branches`, "PUT", { branch_ids: mergedBranchIds });

  if (!branchResult.ok) {
    return { success: false, message: branchResult.message };
  }

  revalidatePath("/personnel");
  revalidatePath("/branches");
  revalidatePath(`/branches/${branchId}/personnel`);
  revalidatePath(`/branches/${branchId}/overview`);

  return {
    success: true,
    message: "Personnel assigned to branch.",
  };
}

