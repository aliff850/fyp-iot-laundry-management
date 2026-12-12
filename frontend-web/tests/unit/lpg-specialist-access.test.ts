import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BranchWorkspaceShell } from "@/components/workspace/layout/BranchWorkspaceShell";
import { MaintenanceHistoryView } from "@/components/workspace/machines/MaintenanceHistoryView";
import type { BranchDetail } from "@/lib/auth/business";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/branches/branch-1/maintenance",
}));

vi.mock("@/components/workspace/layout/WorkspaceShell", () => ({
  WorkspaceShell: ({ children }: { children: React.ReactNode }) =>
    React.createElement("div", { "data-testid": "workspace-shell" }, children),
}));

vi.mock("@/app/branches/[branchId]/machines/actions", () => ({
  loadBranchMaintenanceLogs: vi.fn(),
}));

const BRANCH: BranchDetail = {
  id: "branch-1",
  name: "MSU Shah Alam",
  address: "123 Jalan Laundry",
  city: "Shah Alam",
  region: "Selangor",
  postal_code: "40100",
  latitude: 3.073,
  longitude: 101.518,
  contact_phone: "+60123456789",
  opening_hours: "08:00 - 22:00",
  service_status: "open",
  is_published: true,
  primary_manager_user_id: "mgr-1",
  created_at: "2026-12-01T00:00:00Z",
  images: [],
};

describe("LPG specialist workspace access boundaries", () => {
  it("shows Maintenance Logs and hides Customer Reports for lpg_maintenance", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        BranchWorkspaceShell,
        {
          branch: BRANCH,
          activeTab: "maintenance",
          userRole: "lpg_maintenance",
          hideIncidentsBanner: true,
        },
        React.createElement("div", null, "Logs"),
      ),
    );
    expect(html).toContain("/branches/branch-1/maintenance");
    expect(html).toContain("/branches/branch-1/lpg");
    expect(html).toContain("/branches/branch-1/incidents");
    expect(html).not.toContain("/branches/branch-1/customer-reports");
    expect(html).not.toContain("/branches/branch-1/machines");
  });

  it("shows Customer Reports tab for machine_maintenance", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        BranchWorkspaceShell,
        {
          branch: BRANCH,
          activeTab: "customer-reports",
          userRole: "machine_maintenance",
          hideIncidentsBanner: true,
        },
        React.createElement("div", null, "Reports"),
      ),
    );
    expect(html).toContain("/branches/branch-1/customer-reports");
    expect(html).toContain("/branches/branch-1/machines");
    expect(html).toContain("/branches/branch-1/maintenance");
    expect(html).not.toContain("/branches/branch-1/lpg");
  });
});

describe("MaintenanceHistoryView domain copy", () => {
  it("directs empty LPG maintenance log views to LPG & Safety and hides domain filter", () => {
    const html = renderToStaticMarkup(
      React.createElement(MaintenanceHistoryView, {
        branchId: "branch-1",
        userRole: "lpg_maintenance",
        machines: [{ source_id: "lpg-node-01", label: "Main LPG Bank" }],
        initialPage: { items: [], total: 0, page: 1, page_size: 20, has_more: false },
      }),
    );
    expect(html).toContain("Go to LPG &amp; Safety");
    expect(html).toContain("/branches/branch-1/lpg");
    expect(html).not.toContain("/branches/branch-1/machines");
    expect(html).not.toContain('name="domain"');
  });
});
