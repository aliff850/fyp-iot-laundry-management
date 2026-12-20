import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ActiveIncidentsBanner } from "@/components/workspace/overview/ActiveIncidentsBanner";
import { BranchWorkspaceShell } from "@/components/workspace/layout/BranchWorkspaceShell";
import type { BranchDetail, BranchOverviewIncident } from "@/lib/auth/business";

const BRANCH_ID = "44444444-4444-4444-4444-444444444444";

function makeIncident(
  severity: BranchOverviewIncident["severity"],
  id = "11111111-1111-1111-1111-111111111111",
): BranchOverviewIncident {
  return {
    id,
    title: "Test incident",
    description: "Incident detail",
    severity,
    created_at: "2026-12-20T08:00:00Z",
  };
}

describe("ActiveIncidentsBanner", () => {
  it("renders nothing when totalCount is 0 and incidents is empty", () => {
    const html = renderToStaticMarkup(
      React.createElement(ActiveIncidentsBanner, {
        branchId: BRANCH_ID,
        incidents: [],
        totalCount: 0,
      }),
    );
    expect(html).toBe("");
  });

  it("renders compact floating bar with singular count and View All Incidents button", () => {
    const html = renderToStaticMarkup(
      React.createElement(ActiveIncidentsBanner, {
        branchId: BRANCH_ID,
        incidents: [makeIncident("warning")],
        totalCount: 1,
      }),
    );

    expect(html).toContain("1 active incident");
    expect(html).toContain("View All Incidents");
    expect(html).toContain(`/branches/${BRANCH_ID}/incidents`);
    expect(html).toContain("sticky");
    expect(html).toContain("bg-surface");
    expect(html).toContain("border-warning/50");
    expect(html).not.toContain("<article");
    expect(html).not.toContain("Inspect Incident");
  });

  it("uses negative styling when any incident is critical and handles plural count-only payloads", () => {
    const criticalHtml = renderToStaticMarkup(
      React.createElement(ActiveIncidentsBanner, {
        branchId: BRANCH_ID,
        incidents: [makeIncident("warning"), makeIncident("critical", "22222222-2222-2222-2222-222222222222")],
        totalCount: 3,
      }),
    );

    expect(criticalHtml).toContain("3 active incidents");
    expect(criticalHtml).toContain("border-negative/50");
    expect(criticalHtml).toContain("bg-negative/10");

    const countOnlyHtml = renderToStaticMarkup(
      React.createElement(ActiveIncidentsBanner, {
        branchId: BRANCH_ID,
        totalCount: 2,
      }),
    );
    expect(countOnlyHtml).toContain("2 active incidents");
    expect(countOnlyHtml).toContain("View All Incidents");
  });

  it("renders breadcrumb LinkButton above ActiveIncidentsBanner in BranchWorkspaceShell", () => {
    const branch: BranchDetail = {
      id: BRANCH_ID,
      name: "MSU Shah Alam",
      address: "Jalan Persiaran",
      city: "Shah Alam",
      region: "Selangor",
      postal_code: "40100",
      latitude: null,
      longitude: null,
      opening_hours: "08:00 - 22:00",
      contact_phone: "0123456789",
      service_status: "open",
      is_published: true,
      primary_manager_user_id: "mgr-1",
      created_at: "2026-12-01T00:00:00Z",
      images: [],
    };
    const html = renderToStaticMarkup(
      React.createElement(BranchWorkspaceShell, {
        branch,
        activeTab: "overview",
        userRole: "owner",
        initialActiveIncidents: {
          totalCount: 1,
          incidents: [makeIncident("critical")],
        },
      }),
    );

    const breadcrumbIdx = html.indexOf('aria-label="Breadcrumb"');
    const bannerIdx = html.indexOf('data-active-incidents-banner="true"');
    expect(breadcrumbIdx).toBeGreaterThan(-1);
    expect(bannerIdx).toBeGreaterThan(breadcrumbIdx);
    expect(html).toContain('href="/branches"');
    expect(html).toContain("rounded-full");
  });
});
