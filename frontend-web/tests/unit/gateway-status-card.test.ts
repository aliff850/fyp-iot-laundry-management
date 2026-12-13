import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { GatewayItem } from "@/lib/auth/business";

vi.mock("@/app/branches/[branchId]/hardware-setup/actions", () => ({
  revokeGatewayAction: vi.fn(),
}));

vi.mock("@/components/workspace/common/ActionToastContext", () => ({
  useActionToast: () => ({ notify: vi.fn(), dismiss: vi.fn() }),
}));

import { ConfirmDialog } from "@/components/ui";
import { GatewayStatusCard } from "@/components/workspace/hardware/GatewayStatusCard";

function makeGateway(overrides: Partial<GatewayItem> = {}): GatewayItem {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    branch_id: "22222222-2222-2222-2222-222222222222",
    label: "Pi 5 Gateway",
    status: "active",
    firmware_version: null,
    config_revision: 4,
    last_contact_at: "2026-12-14T00:00:00Z",
    last_sync_at: "2026-12-14T00:00:00Z",
    created_at: "2026-12-01T00:00:00Z",
    revoked_at: null,
    ...overrides,
  };
}

describe("GatewayStatusCard revocation modal", () => {
  it("uses the reusable ConfirmDialog modal rather than an inline alert box", () => {
    const sourcePath = path.resolve(
      process.cwd(),
      "components/workspace/hardware/GatewayStatusCard.tsx",
    );
    const source = fs.readFileSync(sourcePath, "utf8");
    expect(source).toContain("ConfirmDialog");
    expect(source).toContain('tone="destructive"');
    expect(source).toContain('confirmLabel="Confirm Revocation"');
    expect(source).toContain('cancelLabel="Cancel"');
    expect(source).not.toContain('role="alert"');

    const activeHtml = renderToStaticMarkup(
      React.createElement(GatewayStatusCard, {
        branchId: "22222222-2222-2222-2222-222222222222",
        gateway: makeGateway(),
        isOwner: true,
      }),
    );
    expect(activeHtml).toContain("Revoke Gateway");
    expect(activeHtml).not.toContain("Confirm Revocation");

    const modalHtml = renderToStaticMarkup(
      React.createElement(ConfirmDialog, {
        open: true,
        tone: "destructive",
        title: "Revoke Gateway Authorization?",
        description:
          "Revoking this gateway immediately cuts cloud telemetry sync and remote controls for this branch. Local Pi 5 hardware keeps running, and prior branch records and analytics remain conserved until the branch is deleted.",
        details: [
          { label: "Gateway ID", value: "11111111-1111-1111-1111-111111111111", mono: true },
          { label: "Config Revision", value: "Rev 4" },
        ],
        confirmLabel: "Confirm Revocation",
        cancelLabel: "Cancel",
        onConfirm: () => undefined,
        onCancel: () => undefined,
      }),
    );
    expect(modalHtml).toContain('role="alertdialog"');
    expect(modalHtml).toContain("Revoke Gateway Authorization?");
    expect(modalHtml).toContain("Confirm Revocation");
    expect(modalHtml).toContain("Cancel");
    expect(modalHtml).toContain("Rev 4");
  });

  it("renders the Revoked fallback metadata when no active gateway is bound", () => {
    const revokedHtml = renderToStaticMarkup(
      React.createElement(GatewayStatusCard, {
        branchId: "22222222-2222-2222-2222-222222222222",
        gateway: null,
        lastRevokedGateway: makeGateway({
          status: "revoked",
          revoked_at: "2026-12-14T00:30:00Z",
        }),
        isOwner: true,
      }),
    );
    expect(revokedHtml).toContain("Revoked");
    expect(revokedHtml).toContain("Previous Gateway ID");
    expect(revokedHtml).toContain("11111111-1111-1111-1111-111111111111");
  });
});
