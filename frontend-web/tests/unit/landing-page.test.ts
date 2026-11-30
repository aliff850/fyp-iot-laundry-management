import { describe, expect, it } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import LandingPage from "@/app/page";

describe("LandingPage component", () => {
  it("renders centered heading, tagline, and call-to-action buttons with mobile-first styling", () => {
    const raw = renderToString(React.createElement(LandingPage));
    const text = raw.replace(/<!--.*?-->/g, "");

    // 1. Text contents
    expect(text).toContain("Your laundry,");
    expect(text).toContain("in view.");
    expect(text).toContain("Monitor machines, track fuel and respond to incidents across your branches.");
    expect(text).toContain("Log in");
    expect(text).toContain("Register");

    // 2. Centering classes
    expect(raw).toContain("justify-center");
    expect(raw).toContain("items-center");
    expect(raw).toContain("text-center");
    expect(raw).toContain("mx-auto");

    // 3. Mobile-friendly responsive buttons (full width stacked on mobile, row on sm+)
    expect(raw).toContain('href="/login"');
    expect(raw).toContain('href="/register"');
    expect(raw).toContain("w-full sm:w-auto");
    expect(raw).toMatch(/<a[^>]*min-h-11[^>]*href="\/login"/);
    expect(raw).toMatch(/<a[^>]*min-h-11[^>]*href="\/register"/);

    // 4. Custom SVG brand logo, Michroma display font, hero background photo, and no prohibited middle dots
    expect(raw).toContain("/branding/spinsense.svg");
    expect(raw).toContain("/branding/landing_BG.png");
    expect(raw).toContain("bg-black/80");
    expect(raw).toContain("font-display");
    expect(raw).not.toContain("lucide-washing-machine");
    expect(raw).not.toContain("·");

    // 5. Public header title, centered 2026 copyright footer, and clean hero without three pillars
    expect(text).toContain("SpinSense Operator");
    expect(text).not.toContain("Operator workspace");
    expect(text).toContain("© 2026 SpinSense");
    expect(text).not.toContain("Laundry operations, connected.");
    expect(text).not.toContain("Machine fleet");
    expect(text).not.toContain("LPG continuity");
    expect(text).not.toContain("Incident response");
  });
});
