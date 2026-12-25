import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  OrganizationLogoBadge,
  getOrganizationInitials,
} from "@/components/workspace/common/OrganizationLogoBadge";

describe("getOrganizationInitials", () => {
  it("matches the customer mobile app initials rules across name formats", () => {
    expect(getOrganizationInitials("SpinCo Central")).toBe("SC");
    expect(getOrganizationInitials("  SpinSense   Laundry   Group  ")).toBe("SL");
    expect(getOrganizationInitials("FreshWash")).toBe("FR");
    expect(getOrganizationInitials("A")).toBe("A");
    expect(getOrganizationInitials("   ")).toBe("SS");
  });
});

describe("OrganizationLogoBadge", () => {
  it("renders the uploaded public logo with trimmed src and object-cover when available", () => {
    const html = renderToStaticMarkup(
      React.createElement(OrganizationLogoBadge, {
        organizationName: "SpinCo Central",
        logoUrl: "  https://cdn.example.com/organization-logos/org-1/logo.png  ",
        size: "md",
      }),
    );

    expect(html).toContain("<img");
    expect(html).toContain(
      'src="https://cdn.example.com/organization-logos/org-1/logo.png"',
    );
    expect(html).toContain('alt="SpinCo Central logo"');
    expect(html).toContain("object-cover");
    expect(html).toContain("bg-surface");
    expect(html).toContain("size-10");
    expect(html).toContain("rounded-xl");
    expect(html).not.toContain(">SC<");
  });

  it("renders the SpinSense crimson initials badge when no logo is uploaded or URL is blank", () => {
    for (const logoUrl of [null, undefined, "   "]) {
      const html = renderToStaticMarkup(
        React.createElement(OrganizationLogoBadge, {
          organizationName: "SpinCo Central",
          logoUrl,
          size: "md",
        }),
      );

      expect(html).not.toContain("<img");
      expect(html).toContain(">SC<");
      expect(html).toContain("bg-navy");
      expect(html).toContain("text-on-navy");
      expect(html).toContain('role="img"');
      expect(html).toContain('aria-label="SpinCo Central badge"');
    }
  });

  it("marks the badge decorative when paired with an adjacent visible heading", () => {
    const logoHtml = renderToStaticMarkup(
      React.createElement(OrganizationLogoBadge, {
        organizationName: "FreshWash",
        logoUrl: "https://cdn.example.com/logo.webp",
        decorative: true,
      }),
    );
    expect(logoHtml).toContain('aria-hidden="true"');
    expect(logoHtml).toContain('alt=""');

    const fallbackHtml = renderToStaticMarkup(
      React.createElement(OrganizationLogoBadge, {
        organizationName: "FreshWash",
        logoUrl: null,
        decorative: true,
      }),
    );
    expect(fallbackHtml).toContain('aria-hidden="true"');
    expect(fallbackHtml).not.toContain('role="img"');
    expect(fallbackHtml).toContain(">FR<");
  });

  it("supports sm, md, and lg badge sizes", () => {
    const smHtml = renderToStaticMarkup(
      React.createElement(OrganizationLogoBadge, {
        organizationName: "SpinCo",
        size: "sm",
      }),
    );
    const lgHtml = renderToStaticMarkup(
      React.createElement(OrganizationLogoBadge, {
        organizationName: "SpinCo",
        size: "lg",
      }),
    );

    expect(smHtml).toContain("size-8");
    expect(lgHtml).toContain("size-14");
  });
});

describe("/branches page organization logo wiring", () => {
  it("renders OrganizationLogoBadge with member.value.organization.logo_url beside the page title", () => {
    const branchesPagePath = path.resolve(process.cwd(), "app/branches/page.tsx");
    const source = fs.readFileSync(branchesPagePath, "utf8");

    expect(source).toContain("OrganizationLogoBadge");
    expect(source).toContain("member.value.organization?.logo_url");
    const badgeIndex = source.indexOf("<OrganizationLogoBadge");
    const headingIndex = source.indexOf('<Heading as="h1"');
    expect(badgeIndex).toBeGreaterThan(-1);
    expect(headingIndex).toBeGreaterThan(badgeIndex);
  });
});
