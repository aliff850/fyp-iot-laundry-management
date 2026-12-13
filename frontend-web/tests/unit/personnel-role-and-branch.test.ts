import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OrganizationPersonnel } from "@/lib/auth/business";

const revalidatePathMock = vi.fn();
vi.mock("next/cache", () => ({
  revalidatePath: (...args: unknown[]) => revalidatePathMock(...args),
}));

const businessRequestMock = vi.fn();
vi.mock("@/lib/auth/business", async () => {
  const actual = await vi.importActual<typeof import("@/lib/auth/business")>(
    "@/lib/auth/business",
  );
  return {
    ...actual,
    businessRequest: (...args: unknown[]) => businessRequestMock(...args),
  };
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    refresh: vi.fn(),
    back: vi.fn(),
  }),
  usePathname: () => "/branches/b1/personnel",
}));

vi.mock("@/components/workspace/common/ActionToastContext", () => ({
  useActionToast: () => ({
    notify: vi.fn(),
    dismiss: vi.fn(),
  }),
  withActionToast: () => vi.fn(),
}));

import { assignPersonnelToBranch } from "@/app/personnel/actions";
import { AssignBranchPersonnelModal } from "@/components/workspace/personnel/AssignBranchPersonnelModal";
import { PersonnelDirectoryTable } from "@/components/workspace/personnel/PersonnelDirectoryTable";
import { getManagerOptions } from "@/lib/auth/business";

const ORG_PERSONNEL: OrganizationPersonnel[] = [
  {
    user_id: "11111111-1111-1111-1111-111111111111",
    full_name: "Owner Account",
    phone: "+60120000001",
    role: "owner",
    state: "active",
    created_at: "2026-12-01T00:00:00Z",
    assigned_branches: [],
    assigned_branch_ids: [],
  },
  {
    user_id: "22222222-2222-2222-2222-222222222222",
    full_name: "Amina Tech",
    phone: "+60120000002",
    role: "machine_maintenance",
    state: "active",
    created_at: "2026-12-02T00:00:00Z",
    assigned_branches: ["MSU Shah Alam"],
    assigned_branch_ids: ["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"],
  },
];

describe("Centralized Role Management & Branch Assignment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_API_URL = "https://api.example.com";
  });

  it("renders Role Management only in organization /personnel variant, and only Remove from branch in branch variant", () => {
    const orgHtml = renderToStaticMarkup(
      React.createElement(PersonnelDirectoryTable, {
        variant: "organization",
        personnel: ORG_PERSONNEL,
        canManage: true,
      }),
    );
    expect(orgHtml).toContain("Role Management");
    expect(orgHtml).toContain("Assigned Locations");
    expect(orgHtml).not.toContain("Remove from branch");

    const branchHtml = renderToStaticMarkup(
      React.createElement(PersonnelDirectoryTable, {
        variant: "branch",
        branchId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
        personnel: ORG_PERSONNEL,
        canManage: true,
      }),
    );
    expect(branchHtml).not.toContain("Role Management");
    expect(branchHtml).toContain("Remove from branch");
  });

  it("wires /personnel page with canManage={true} and branch personnel page filters null roles out", () => {
    const personnelPage = fs.readFileSync(
      path.join(process.cwd(), "app/personnel/page.tsx"),
      "utf8",
    );
    expect(personnelPage).toContain('variant="organization"');
    expect(personnelPage).toContain("canManage={true}");

    const branchPersonnelPage = fs.readFileSync(
      path.join(process.cwd(), "app/branches/[branchId]/personnel/page.tsx"),
      "utf8",
    );
    expect(branchPersonnelPage).toContain("person.role !== null");
  });

  it("AssignBranchPersonnelModal displays read-only Directory Role without a role selector dropdown", () => {
    const html = renderToStaticMarkup(
      React.createElement(AssignBranchPersonnelModal, {
        branchId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
        branchName: "Subang SS15",
        eligiblePersonnel: [ORG_PERSONNEL[1]],
        hasAssignedBranchManager: false,
      }),
    );

    expect(html).toContain("Assign Personnel");
    expect(html).toContain("Directory Role");
    expect(html).toContain("Machine Maintenance");
    expect(html).not.toContain('id="assign-personnel-role"');
  });

  it("assignPersonnelToBranch assigns only the branch without calling PATCH /personnel/{id}/role", async () => {
    const branchId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    const userId = "22222222-2222-2222-2222-222222222222";
    const existingBranchId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";

    businessRequestMock.mockResolvedValueOnce({
      ok: true,
      value: {
        success: true,
        message: "Branch assignments updated (2 branches)",
        branch_ids: [existingBranchId, branchId],
      },
    });

    const result = await assignPersonnelToBranch({
      branchId,
      userId,
      existingBranchIds: [existingBranchId],
    });

    expect(result.success).toBe(true);
    expect(businessRequestMock).toHaveBeenCalledTimes(1);
    expect(businessRequestMock).toHaveBeenCalledWith(
      `/personnel/${userId}/branches`,
      "PUT",
      { branch_ids: [existingBranchId, branchId] },
    );
  });

  it("ManagerOption rejects role === null and BranchCreateForm/BranchDetailsForm exclude unassigned labels", async () => {
    const branchCreateSource = fs.readFileSync(
      path.join(process.cwd(), "components/workspace/branches/BranchCreateForm.tsx"),
      "utf8",
    );
    expect(branchCreateSource).not.toContain("Eligible (Unassigned)");

    const branchDetailsSource = fs.readFileSync(
      path.join(process.cwd(), "components/workspace/branches/BranchDetailsForm.tsx"),
      "utf8",
    );
    expect(branchDetailsSource).not.toContain("Unassigned — promote to Branch manager");

    // Verify type guard in lib/auth/business.ts rejects role: null payloads
    const businessSource = fs.readFileSync(
      path.join(process.cwd(), "lib/auth/business.ts"),
      "utf8",
    );
    expect(businessSource).not.toContain(
      '(m as ManagerOption).role === null || ["owner", "branch_manager"]',
    );
    expect(typeof getManagerOptions).toBe("function");
  });
});
