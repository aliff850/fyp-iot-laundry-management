import { describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import { AssignBranchPersonnelModal } from "@/components/workspace/personnel/AssignBranchPersonnelModal";
import {
  PersonnelDirectoryTable,
  formatRoleBadge,
} from "@/components/workspace/personnel/PersonnelDirectoryTable";
import type { OrganizationPersonnel, WorkspaceBranch } from "@/lib/auth/business";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("@/app/personnel/actions", () => ({
  updatePersonnelRole: vi.fn().mockResolvedValue({ success: true }),
  updatePersonnelBranches: vi.fn().mockResolvedValue({ success: true }),
  removePersonnelFromBranch: vi.fn().mockResolvedValue({ success: true }),
  assignPersonnelToBranch: vi.fn().mockResolvedValue({ success: true }),
}));

const mockBranches: WorkspaceBranch[] = [
  {
    id: "b1111111-1111-1111-1111-111111111111",
    name: "MSU Shah Alam",
    address: "Seksyen 13",
    city: "Shah Alam",
    region: "Selangor",
    postal_code: "40100",
    contact_phone: "+60123456789",
    opening_hours: "24 Hours",
    latitude: 3.0738,
    longitude: 101.5183,
    service_status: "open",
    primary_manager_user_id: "u1111111-1111-1111-1111-111111111111",
    created_at: "2026-10-27T00:00:00Z",
  },
];

const mockPersonnel: OrganizationPersonnel[] = [
  {
    user_id: "u1111111-1111-1111-1111-111111111111",
    full_name: "Dr. Owner",
    phone: "+60123456789",
    role: "owner",
    state: "active",
    created_at: "2026-10-27T00:00:00Z",
    assigned_branches: ["MSU Shah Alam"],
    assigned_branch_ids: ["b1111111-1111-1111-1111-111111111111"],
    is_primary_manager: true,
  },
  {
    user_id: "u2222222-2222-2222-2222-222222222222",
    full_name: "Hafiz Manager",
    phone: "+60172223333",
    role: "branch_manager",
    state: "active",
    created_at: "2026-10-28T00:00:00Z",
    assigned_branches: ["MSU Shah Alam"],
    assigned_branch_ids: ["b1111111-1111-1111-1111-111111111111"],
    is_primary_manager: true,
  },
  {
    user_id: "u3333333-3333-3333-3333-333333333333",
    full_name: "Zul Machine Tech",
    phone: "+60198887777",
    role: "machine_maintenance",
    state: "active",
    created_at: "2026-10-29T00:00:00Z",
    assigned_branches: ["MSU Shah Alam"],
    assigned_branch_ids: ["b1111111-1111-1111-1111-111111111111"],
    is_primary_manager: false,
  },
];

const eligibleUnassigned: OrganizationPersonnel[] = [
  {
    user_id: "u4444444-4444-4444-4444-444444444444",
    full_name: "Aina LPG Tech",
    phone: "+60112223344",
    role: null,
    state: "approved_unassigned",
    created_at: "2026-10-30T00:00:00Z",
    assigned_branches: [],
    assigned_branch_ids: [],
    is_primary_manager: false,
  },
];

describe("PersonnelDirectoryTable reusable component", () => {
  it("renders plain text roles with no fancy badge colours", () => {
    for (const role of [
      "owner",
      "branch_manager",
      "machine_maintenance",
      "lpg_maintenance",
      null,
    ]) {
      const badge = formatRoleBadge(role);
      expect(badge.className).not.toContain("bg-");
      expect(badge.className).not.toContain("border-");
      expect(badge.className).not.toContain("text-accent");
      expect(badge.className).not.toContain("text-warning");
      expect(badge.className).not.toContain("text-positive");
    }
  });

  it("renders organization variant as read-only display without location or role management", () => {
    const raw = renderToString(
      React.createElement(PersonnelDirectoryTable, {
        variant: "organization",
        personnel: mockPersonnel,
        branches: mockBranches,
        canManage: false,
      }),
    );
    const text = raw.replace(/<!--.*?-->/g, "");

    expect(text).toContain("Assigned Locations");
    expect(text).toContain("Assigned Role");
    expect(text).toContain("Dr. Owner");
    expect(text).toContain("Hafiz Manager");
    expect(text).toContain("Zul Machine Tech");
    expect(text).toContain("All locations (Owner)");
    expect(text).toContain("MSU Shah Alam");
    expect(text).not.toContain("Role Management");
    expect(text).not.toContain("Assign operational role");
    expect(text).not.toContain("Assign branch locations");
    expect(text).not.toContain("Remove from branch");
    expect(raw).not.toContain("font-mono");
  });

  it("renders branch variant for owner with Remove from branch button and Primary Manager guard", () => {
    const raw = renderToString(
      React.createElement(PersonnelDirectoryTable, {
        variant: "branch",
        branchId: "b1111111-1111-1111-1111-111111111111",
        personnel: mockPersonnel,
        canManage: true,
      }),
    );
    const text = raw.replace(/<!--.*?-->/g, "");

    expect(text).toContain("Branch Assignment");
    expect(text).toContain("Role Management");
    expect(text).toContain("Dr. Owner");
    expect(text).toContain("All locations (Owner)");
    expect(text).toContain("Primary Manager");
    expect(text).toContain("Remove from branch");
    expect(raw).not.toContain("font-mono");
  });

  it("renders branch variant in read-only mode for branch managers", () => {
    const raw = renderToString(
      React.createElement(PersonnelDirectoryTable, {
        variant: "branch",
        branchId: "b1111111-1111-1111-1111-111111111111",
        personnel: mockPersonnel,
        canManage: false,
      }),
    );
    const text = raw.replace(/<!--.*?-->/g, "");

    expect(text).toContain("Branch Assignment");
    expect(text).toContain("Assigned to branch");
    expect(text).toContain("(View only)");
    expect(text).not.toContain("Remove from branch");
  });
});

describe("AssignBranchPersonnelModal", () => {
  it("allows Branch Manager role when no non-owner manager is assigned yet", () => {
    const raw = renderToString(
      React.createElement(AssignBranchPersonnelModal, {
        branchId: "b1111111-1111-1111-1111-111111111111",
        branchName: "MSU Shah Alam",
        eligiblePersonnel: eligibleUnassigned,
        hasAssignedBranchManager: false,
      }),
    );
    const text = raw.replace(/<!--.*?-->/g, "");

    expect(text).toContain("Assign Personnel");
    expect(text).toContain("Aina LPG Tech — Unassigned");
    expect(text).toContain("Branch Manager");
    expect(text).toContain("Machine Maintenance");
    expect(text).toContain("LPG Maintenance");
    expect(text).not.toContain("A Branch Manager is already assigned");
    expect(raw).not.toContain("font-mono");
  });

  it("hides Branch Manager role option when a non-owner manager is already assigned", () => {
    const raw = renderToString(
      React.createElement(AssignBranchPersonnelModal, {
        branchId: "b1111111-1111-1111-1111-111111111111",
        branchName: "MSU Shah Alam",
        eligiblePersonnel: eligibleUnassigned,
        hasAssignedBranchManager: true,
      }),
    );
    const text = raw.replace(/<!--.*?-->/g, "");

    expect(text).toContain("Assign Personnel");
    expect(text).not.toContain(">Branch Manager<");
    expect(text).toContain("Machine Maintenance");
    expect(text).toContain("LPG Maintenance");
    expect(text).toContain("A Branch Manager is already assigned to this branch.");
  });

  it("shows empty state when all approved personnel are already assigned", () => {
    const raw = renderToString(
      React.createElement(AssignBranchPersonnelModal, {
        branchId: "b1111111-1111-1111-1111-111111111111",
        branchName: "MSU Shah Alam",
        eligiblePersonnel: [],
        hasAssignedBranchManager: false,
      }),
    );
    const text = raw.replace(/<!--.*?-->/g, "");

    expect(text).toContain(
      "All approved organization personnel are already assigned to this branch.",
    );
  });
});
