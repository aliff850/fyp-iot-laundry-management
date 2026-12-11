import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

const businessRequest = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/business", () => ({ businessRequest }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { createWorkspaceBranch } from "@/app/branches/new/actions";
import {
  summarizeMissedFieldLabels,
  validateBranchCreateStep0,
  validateBranchCreateStep1,
} from "@/lib/branches/branchCreateValidation";

describe("BranchCreateForm per-field validation", () => {
  it("flags every missed required field while allowing optional blank coordinates", () => {
    const errors = validateBranchCreateStep0({
      name: "  ",
      address: "",
      city: "",
      region: "",
      postal_code: "",
      contact_phone: "",
      opening_hours: "07:00 - 23:00",
      is24Hours: false,
      openTime: "07:00",
      closeTime: "23:00",
      latitude: "",
      longitude: "",
    });

    expect(errors).toEqual({
      name: "Branch name is required.",
      address: "Street address is required.",
      city: "City is required.",
      region: "State or region is required.",
      postal_code: "Postal code is required.",
      contact_phone: "Contact phone is required.",
    });
    expect(errors.location).toBeUndefined();
    expect(summarizeMissedFieldLabels(errors)).toEqual([
      "Branch name",
      "Street address",
      "City",
      "State or region",
      "Postal code",
      "Contact phone",
    ]);
  });

  it("catches cleared opening or closing time even when separator remains, and allows 24 Hours", () => {
    const missingClose = validateBranchCreateStep0({
      name: "MSU Shah Alam",
      address: "Persiaran Sukan",
      city: "Shah Alam",
      region: "Selangor",
      postal_code: "40100",
      contact_phone: "+60123456789",
      opening_hours: "",
      is24Hours: false,
      openTime: "07:00",
      closeTime: "",
      latitude: "",
      longitude: "",
    });
    expect(missingClose).toEqual({ close_time: "Closing time is required." });

    const allDayValid = validateBranchCreateStep0({
      name: "MSU Shah Alam",
      address: "Persiaran Sukan",
      city: "Shah Alam",
      region: "Selangor",
      postal_code: "40100",
      contact_phone: "+60123456789",
      opening_hours: "24 Hours",
      is24Hours: true,
      openTime: "",
      closeTime: "",
      latitude: "",
      longitude: "",
    });
    expect(allDayValid).toEqual({});
  });

  it("flags partial or out-of-range coordinates and malformed phone numbers", () => {
    const errors = validateBranchCreateStep0({
      name: "MSU Shah Alam",
      address: "Persiaran Sukan",
      city: "Shah Alam",
      region: "Selangor",
      postal_code: "40100",
      contact_phone: "abc",
      opening_hours: "07:00 - 23:00",
      is24Hours: false,
      openTime: "07:00",
      closeTime: "23:00",
      latitude: "3.07",
      longitude: "",
    });

    expect(errors.contact_phone).toContain("valid contact phone number");
    expect(errors.location).toContain("Pin both coordinates");

    const rangeErr = validateBranchCreateStep0({
      name: "MSU Shah Alam",
      address: "Persiaran Sukan",
      city: "Shah Alam",
      region: "Selangor",
      postal_code: "40100",
      contact_phone: "+60123456789",
      opening_hours: "07:00 - 23:00",
      is24Hours: false,
      openTime: "07:00",
      closeTime: "23:00",
      latitude: "120",
      longitude: "101.5",
    });
    expect(rangeErr).toEqual({
      location: "Map coordinates are outside the valid range.",
    });
  });

  it("validates Step 1 primary manager requirement", () => {
    expect(validateBranchCreateStep1("")).toEqual({
      primary_manager_user_id: "Select an eligible primary manager for this branch.",
    });
    expect(
      validateBranchCreateStep1("not-a-uuid", { requireUuid: true }),
    ).toEqual({
      primary_manager_user_id: "The selected manager is invalid.",
    });
    expect(
      validateBranchCreateStep1("11111111-1111-4111-8111-111111111111", {
        requireUuid: true,
      }),
    ).toEqual({});
  });

  it("returns fieldErrors from createWorkspaceBranch server action before hitting FastAPI", async () => {
    const fd = new FormData();
    fd.set("request_id", "11111111-1111-4111-8111-111111111111");
    fd.set("name", "");
    fd.set("address", "Persiaran Sukan");
    fd.set("city", "");
    fd.set("region", "Selangor");
    fd.set("postal_code", "40100");
    fd.set("contact_phone", "123");
    fd.set("opening_hours", "07:00 - ");
    fd.set("latitude", "");
    fd.set("longitude", "");
    fd.set("primary_manager_user_id", "");

    const res = await createWorkspaceBranch({}, fd);
    expect(res.success).toBeUndefined();
    expect(res.fieldErrors).toEqual({
      name: "Branch name is required.",
      city: "City is required.",
      contact_phone:
        "Enter a valid contact phone number (7 to 32 digits; symbols + ( ) - . allowed).",
      close_time: "Closing time is required.",
      primary_manager_user_id: "Select an eligible primary manager for this branch.",
    });
    expect(res.message).toContain("Branch name");
    expect(res.message).toContain("City");
    expect(res.message).toContain("Manager");
    expect(businessRequest).not.toHaveBeenCalled();
  });

  it("wires FormField, invalid state, aria-describedby, onBlur, and auto-focus into BranchCreateForm", () => {
    const formPath = path.resolve(
      process.cwd(),
      "components/workspace/branches/BranchCreateForm.tsx",
    );
    const formSrc = fs.readFileSync(formPath, "utf8");
    expect(formSrc).toContain("<FormField");
    expect(formSrc).toContain("invalid={Boolean(error)}");
    expect(formSrc).toContain("invalid={Boolean(fieldErrors.open_time)}");
    expect(formSrc).toContain("invalid={Boolean(fieldErrors.close_time)}");
    expect(formSrc).toContain("invalid={Boolean(fieldErrors.primary_manager_user_id)}");
    expect(formSrc).toContain("aria-describedby={");
    expect(formSrc).toContain("validateSingleFieldOnBlur");
    expect(formSrc).toContain("focusFirstFieldError");
  });
});
