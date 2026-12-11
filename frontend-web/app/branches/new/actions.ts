"use server";

import { revalidatePath } from "next/cache";
import { businessRequest } from "@/lib/auth/business";
import {
  BRANCH_UUID_PATTERN,
  summarizeMissedFieldLabels,
  validateBranchCreateStep0,
  validateBranchCreateStep1,
  type BranchCreateFieldErrors,
} from "@/lib/branches/branchCreateValidation";

export type CreateBranchState = {
  message?: string;
  success?: boolean;
  branchId?: string;
  fieldErrors?: BranchCreateFieldErrors;
};

export async function createWorkspaceBranch(_state: CreateBranchState, form: FormData): Promise<CreateBranchState> {
  const readStr = (key: string) => {
    const val = form.get(key);
    return typeof val === "string" ? val : "";
  };

  const requestId = readStr("request_id").trim();
  if (!BRANCH_UUID_PATTERN.test(requestId)) {
    return { message: "The branch creation request identifier is invalid." };
  }

  const name = readStr("name").trim();
  const address = readStr("address").trim();
  const city = readStr("city").trim();
  const region = readStr("region").trim();
  const postalCode = readStr("postal_code").trim();
  const contactPhone = readStr("contact_phone").trim();
  const openingHours = readStr("opening_hours").trim();
  const latitude = readStr("latitude").trim();
  const longitude = readStr("longitude").trim();
  const primaryManagerUserId = readStr("primary_manager_user_id").trim();

  const fieldErrors: BranchCreateFieldErrors = {
    ...validateBranchCreateStep0({
      name,
      address,
      city,
      region,
      postal_code: postalCode,
      contact_phone: contactPhone,
      opening_hours: openingHours,
      latitude,
      longitude,
    }),
    ...validateBranchCreateStep1(primaryManagerUserId, { requireUuid: true }),
  };

  const missedLabels = summarizeMissedFieldLabels(fieldErrors);
  if (missedLabels.length > 0) {
    return {
      message: `Please complete or fix: ${missedLabels.join(", ")}.`,
      fieldErrors,
    };
  }

  const lat = latitude ? Number(latitude) : null;
  const lng = longitude ? Number(longitude) : null;
  const payload = {
    request_id: requestId,
    name,
    address,
    city,
    region,
    postal_code: postalCode,
    contact_phone: contactPhone,
    opening_hours: openingHours,
    primary_manager_user_id: primaryManagerUserId,
  };
  const result = await businessRequest<{ branch: { id: string } }>("/branches", "POST", { ...payload, latitude: lat, longitude: lng });
  if (!result.ok) return { message: result.message };
  if (!result.value?.branch?.id) return { message: "The business service returned an invalid branch." };
  revalidatePath("/branches");
  return { success: true, branchId: result.value.branch.id, message: "Branch created." };
}
