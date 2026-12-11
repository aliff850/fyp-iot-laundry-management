import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { CustomerReportItem } from "@/lib/auth/business";
import {
  buildCustomerReportFollowUpMessage,
  buildWhatsAppChatUrl,
  normalizeWhatsAppDigits,
} from "@/lib/whatsapp";

vi.mock("@/components/workspace/common/ActionToastContext", () => ({
  useActionToast: () => ({ notify: vi.fn() }),
}));

import { CustomerReportCard } from "@/components/workspace/reports/CustomerReportCard";
import { CustomerReportTriageModal } from "@/components/workspace/reports/CustomerReportTriageModal";

function makeReport(overrides: Partial<CustomerReportItem> = {}): CustomerReportItem {
  return {
    id: "rpt-1",
    reference_code: "RPT-1024",
    branch_id: "branch-1",
    asset_id: "machine-1",
    asset_name: "Washer 01",
    asset_type: "washer",
    category: "wont_start",
    description: "Paid via QR but drum stayed idle.",
    status: "received",
    source_kind: "customer_portal",
    reporter_name: "Aina",
    reporter_contact: "012-345 6789",
    reporter_contact_type: "phone",
    can_notify_customer: true,
    created_at: "2026-12-11T04:00:00Z",
    updated_at: "2026-12-11T04:00:00Z",
    investigation_notes: null,
    assigned_specialist_role: null,
    resolution_reason: null,
    history: [],
    ...overrides,
  };
}

describe("WhatsApp customer report follow-up helpers & UI", () => {
  it("normalizes Malaysian local, +60, 00-prefixed, and invalid phone numbers", () => {
    expect(normalizeWhatsAppDigits("012-345 6789")).toBe("60123456789");
    expect(normalizeWhatsAppDigits("+60 3-5521 2888")).toBe("60355212888");
    expect(normalizeWhatsAppDigits("0065 6123 4567")).toBe("6561234567");
    expect(normalizeWhatsAppDigits("   ")).toBeNull();
    expect(normalizeWhatsAppDigits("123")).toBeNull();

    const url = buildWhatsAppChatUrl("012-345 6789", "Hello SpinSense");
    expect(url).toBe("https://wa.me/60123456789?text=Hello%20SpinSense");
  });

  it("renders 1-click WhatsApp links for phone reports in CustomerReportCard and TriageModal", () => {
    const report = makeReport({
      status: "resolved",
      resolution_reason: "Refund issued at counter.",
    });
    const followUpMsg = buildCustomerReportFollowUpMessage(report);
    expect(followUpMsg).toContain("#RPT-1024");
    expect(followUpMsg).toContain("Washer 01");
    expect(followUpMsg).toContain("Refund issued at counter.");

    const cardHtml = renderToStaticMarkup(
      React.createElement(CustomerReportCard, {
        report,
        onSelectReport: vi.fn(),
      }),
    );
    expect(cardHtml).toContain("https://wa.me/60123456789?text=");
    expect(cardHtml).toContain("WhatsApp");

    const modalHtml = renderToStaticMarkup(
      React.createElement(CustomerReportTriageModal, {
        report,
        branchId: "branch-1",
        onClose: vi.fn(),
        onReportUpdated: vi.fn(),
      }),
    );
    expect(modalHtml).toContain("https://wa.me/60123456789?text=");
    expect(modalHtml).toContain("Message on WhatsApp");
    expect(modalHtml).toContain("Phone follow-up is manual");
  });

  it("omits WhatsApp links when reporter contact is email or redacted for specialists", () => {
    const emailReport = makeReport({
      reporter_contact: "aina@example.com",
      reporter_contact_type: "email",
    });
    const emailModalHtml = renderToStaticMarkup(
      React.createElement(CustomerReportTriageModal, {
        report: emailReport,
        branchId: "branch-1",
        onClose: vi.fn(),
        onReportUpdated: vi.fn(),
      }),
    );
    expect(emailModalHtml).not.toContain("https://wa.me/");
    expect(emailModalHtml).toContain(
      "Closing this ticket will send a SpinSense email update to the customer.",
    );

    const redactedReport = makeReport({
      reporter_contact: "",
      reporter_contact_type: null,
      can_notify_customer: false,
    });
    const redactedCardHtml = renderToStaticMarkup(
      React.createElement(CustomerReportCard, {
        report: redactedReport,
        onSelectReport: vi.fn(),
      }),
    );
    expect(redactedCardHtml).not.toContain("https://wa.me/");
    expect(redactedCardHtml).not.toContain("Message on WhatsApp");
  });
});
