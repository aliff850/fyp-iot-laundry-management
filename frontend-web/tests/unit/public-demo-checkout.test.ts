import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PublicDemoCheckoutClient } from "@/components/demo/PublicDemoCheckoutClient";
import {
  confirmPublicDemoCheckoutApi,
  getPublicDemoCheckout,
  isValidDemoToken,
  parsePublicDemoCheckout,
  type PublicDemoCheckout,
} from "@/lib/demo-checkout";

vi.mock("@/app/demo/checkout/[token]/actions", () => ({
  fetchPublicDemoCheckoutAction: vi.fn(),
  confirmPublicDemoCheckoutAction: vi.fn(),
}));

const BASE_CHECKOUT: PublicDemoCheckout = {
  program_id: "quick",
  program_name: "Quick",
  price_myr: "4.00",
  machine_label: "Washer 1",
  branch_name: "MSU Shah Alam",
  branch_service_status: "open",
  status: "awaiting_demo_payment",
  command_id: null,
  command_status: null,
  command_reason: null,
  machine_state: "idle",
  remaining_seconds: null,
  expires_at: "2099-01-01T00:00:00Z",
  confirmed_at: null,
};

describe("public demo checkout helpers", () => {
  it("validates URL token format and parses backend checkout payloads", () => {
    expect(isValidDemoToken("a1b2c3d4e5f60718293a4b5c6d7e8f90")).toBe(true);
    expect(isValidDemoToken("short")).toBe(false);
    expect(isValidDemoToken("bad token!")).toBe(false);
    expect(parsePublicDemoCheckout(BASE_CHECKOUT)).toEqual(BASE_CHECKOUT);
    expect(parsePublicDemoCheckout({ status: "bogus" })).toBeNull();
  });

  it("handles 200, 404, and 409 responses cleanly across load and confirm", async () => {
    process.env.NEXT_PUBLIC_API_URL = "https://api.spinsense.test";
    const token = "a1b2c3d4e5f60718293a4b5c6d7e8f90";

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(BASE_CHECKOUT)));
    expect(await getPublicDemoCheckout(token)).toEqual({
      kind: "ready",
      checkout: BASE_CHECKOUT,
    });

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
    expect(await getPublicDemoCheckout(token)).toEqual({ kind: "not_found" });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json({ detail: "Checkout expired. Select a program again on the machine." }, { status: 409 }),
      ),
    );
    expect(await confirmPublicDemoCheckoutApi(token)).toEqual({
      kind: "rejected",
      message: "Checkout expired. Select a program again on the machine.",
    });
  });
});

describe("PublicDemoCheckoutClient UI states", () => {
  it("renders simulated payment CTA and 44px touch target when awaiting confirmation", () => {
    const html = renderToStaticMarkup(
      React.createElement(PublicDemoCheckoutClient, {
        token: "a1b2c3d4e5f60718293a4b5c6d7e8f90",
        initialCheckout: BASE_CHECKOUT,
      }),
    );
    expect(html).toContain("Washer Checkout");
    expect(html).toContain("MSU Shah Alam");
    expect(html).toContain("Washer 1");
    expect(html).toContain("RM 4.00");
    expect(html).toContain("Simulate Payment &amp; Start Washer");
    expect(html).toContain("min-h-11");
    expect(html).not.toContain("10.42.0.1");
  });

  it("renders started wash feedback and hides confirm button after confirmation", () => {
    const html = renderToStaticMarkup(
      React.createElement(PublicDemoCheckoutClient, {
        token: "a1b2c3d4e5f60718293a4b5c6d7e8f90",
        initialCheckout: {
          ...BASE_CHECKOUT,
          status: "confirmed",
          command_status: "succeeded",
          machine_state: "running",
          remaining_seconds: 28,
        },
      }),
    );
    expect(html).toContain("Wash in progress");
    expect(html).toContain("Running (28s remaining)");
    expect(html).not.toContain("Simulate Payment &amp; Start Washer");
  });
});
