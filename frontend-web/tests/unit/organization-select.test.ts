import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  OrganizationAvatar,
  OrganizationSelect,
  organizationInitials,
} from "@/components/auth/OrganizationSelect";
import { AuthForm } from "@/components/auth/AuthForm";
import type { PublicOrganization } from "@/lib/auth/organizations";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/app/auth/actions", () => ({
  signIn: vi.fn(),
  signUp: vi.fn(),
  resendConfirmation: vi.fn(),
}));

const ORGS: PublicOrganization[] = [
  {
    id: "org-1",
    name: "SpinCo Central",
    logo_url: "https://cdn.example.com/organization-logos/org-1/logo.png",
  },
  {
    id: "org-2",
    name: "FreshWash",
    logo_url: null,
  },
];

describe("organizationInitials", () => {
  it("extracts two uppercase initials for multi-word and single-word names", () => {
    expect(organizationInitials("SpinCo Central")).toBe("SC");
    expect(organizationInitials("FreshWash")).toBe("FR");
    expect(organizationInitials("   ")).toBe("SS");
  });
});

describe("OrganizationAvatar", () => {
  it("renders the organization logo when logoUrl is valid and not failed", () => {
    const html = renderToStaticMarkup(
      React.createElement(OrganizationAvatar, {
        name: "SpinCo Central",
        logoUrl: "https://cdn.example.com/logo.png",
      }),
    );
    expect(html).toContain("<img");
    expect(html).toContain('src="https://cdn.example.com/logo.png"');
    expect(html).not.toContain(">SC<");
  });

  it("renders a fallback initials badge when logoUrl is null or failed", () => {
    const unsetHtml = renderToStaticMarkup(
      React.createElement(OrganizationAvatar, {
        name: "SpinCo Central",
        logoUrl: null,
      }),
    );
    expect(unsetHtml).not.toContain("<img");
    expect(unsetHtml).toContain(">SC<");

    const failedHtml = renderToStaticMarkup(
      React.createElement(OrganizationAvatar, {
        name: "SpinCo Central",
        logoUrl: "https://cdn.example.com/broken.png",
        failed: true,
      }),
    );
    expect(failedHtml).not.toContain("<img");
    expect(failedHtml).toContain(">SC<");
  });
});

describe("OrganizationSelect", () => {
  it("renders a hidden form input and accessible trigger showing placeholder before selection", () => {
    const html = renderToStaticMarkup(
      React.createElement(OrganizationSelect, {
        id: "organizationId",
        name: "organizationId",
        organizations: ORGS,
        value: "",
        onChange: vi.fn(),
        required: true,
        ariaDescribedBy: "organization-help",
      }),
    );
    expect(html).toContain('type="hidden" name="organizationId" value=""');
    expect(html).toContain('id="organizationId"');
    expect(html).toContain('aria-haspopup="listbox"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-describedby="organization-help"');
    expect(html).toContain("min-h-11");
    expect(html).toContain("Select your organization");
  });

  it("renders the selected organization name and logo in the trigger", () => {
    const html = renderToStaticMarkup(
      React.createElement(OrganizationSelect, {
        id: "organizationId",
        name: "organizationId",
        organizations: ORGS,
        value: "org-1",
        onChange: vi.fn(),
      }),
    );
    expect(html).toContain('type="hidden" name="organizationId" value="org-1"');
    expect(html).toContain("SpinCo Central");
    expect(html).toContain('src="https://cdn.example.com/organization-logos/org-1/logo.png"');
  });

  it("renders the fallback icon when the selected organization has no logo_url", () => {
    const html = renderToStaticMarkup(
      React.createElement(OrganizationSelect, {
        id: "organizationId",
        name: "organizationId",
        organizations: ORGS,
        value: "org-2",
        onChange: vi.fn(),
      }),
    );
    expect(html).toContain("FreshWash");
    expect(html).not.toContain("<img");
    expect(html).toContain(">FR<");
  });

  it("propagates disabled and invalid attributes", () => {
    const html = renderToStaticMarkup(
      React.createElement(OrganizationSelect, {
        id: "organizationId",
        name: "organizationId",
        organizations: [],
        value: "",
        onChange: vi.fn(),
        disabled: true,
        invalid: true,
      }),
    );
    expect(html).toContain("disabled");
    expect(html).toContain('aria-invalid="true"');
  });
});

describe("AuthForm personnel organization picker", () => {
  it("renders OrganizationSelect instead of native select for personnel signup", () => {
    const html = renderToStaticMarkup(
      React.createElement(AuthForm, {
        mode: "personnel",
        configured: true,
        directory: { status: "ready", organizations: ORGS },
      }),
    );
    expect(html).toContain('for="organizationId"');
    expect(html).toContain('aria-haspopup="listbox"');
    expect(html).not.toContain("<select");
  });

  it("disables the organization selector when the directory is unavailable", () => {
    const html = renderToStaticMarkup(
      React.createElement(AuthForm, {
        mode: "personnel",
        configured: true,
        directory: { status: "unavailable", organizations: [] },
      }),
    );
    expect(html).toContain('id="organizationId"');
    expect(html).toContain("disabled");
    expect(html).toContain("The organization directory is unavailable right now.");
  });
});
