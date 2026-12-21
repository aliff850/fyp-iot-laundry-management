import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
}));

vi.mock("@/components/workspace/common/ActionToastContext", () => ({
  useActionToast: () => ({
    notify: vi.fn(),
    dismiss: vi.fn(),
  }),
}));

import { reapplyJoinRequest } from "@/app/membership-status/actions";
import { RejectedMembershipActions } from "@/components/auth/RejectedMembershipActions";

const ORG_A = { id: "11111111-1111-1111-1111-111111111111", name: "SpinSense Alpha" };
const ORG_B = { id: "22222222-2222-2222-2222-222222222222", name: "FreshWash Beta" };

describe("Rejected staff reapply & organization reselection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders Resend request and Select another organization reusable buttons", () => {
    const html = renderToStaticMarkup(
      React.createElement(RejectedMembershipActions, {
        currentOrganizationId: ORG_A.id,
        currentOrganizationName: ORG_A.name,
        organizations: [ORG_A, ORG_B],
        directoryAvailable: true,
      }),
    );
    expect(html).toContain("Resend request");
    expect(html).toContain("Select another organization");
    expect(html).not.toContain("Check again");
  });

  it("reuses OrganizationSelect, excludes declined org, and omits Check again on rejected state", () => {
    const actionsSrc = fs.readFileSync(
      path.join(process.cwd(), "components/auth/RejectedMembershipActions.tsx"),
      "utf8",
    );
    expect(actionsSrc).toContain("OrganizationSelect");
    expect(actionsSrc).toContain("org.id !== currentOrganizationId");

    const pageSrc = fs.readFileSync(
      path.join(process.cwd(), "app/membership-status/page.tsx"),
      "utf8",
    );
    expect(pageSrc).toContain("<RejectedMembershipActions");
    expect(pageSrc).toContain('membership?.state === "rejected" && membership.organization');
    expect(pageSrc).toContain('<RefreshButton>Check again</RefreshButton>');
  });

  it("validates UUID and posts to /join-requests/reapply", async () => {
    const invalid = await reapplyJoinRequest("not-a-uuid");
    expect(invalid.success).toBe(false);
    expect(businessRequestMock).not.toHaveBeenCalled();

    businessRequestMock.mockResolvedValueOnce({
      ok: true,
      value: { state: "pending" },
    });
    const ok = await reapplyJoinRequest(ORG_B.id);
    expect(ok).toEqual({ success: true, message: "Join request sent." });
    expect(businessRequestMock).toHaveBeenCalledWith(
      "/join-requests/reapply",
      "POST",
      { organization_id: ORG_B.id },
    );
    expect(revalidatePathMock).toHaveBeenCalledWith("/membership-status");
    expect(revalidatePathMock).toHaveBeenCalledWith("/personnel");
  });
});
