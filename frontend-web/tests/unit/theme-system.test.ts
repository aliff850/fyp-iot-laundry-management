import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ThemeProvider } from "@/components/workspace/common/ThemeProvider";
import { DEFAULT_APP_THEME, normalizeAppTheme } from "@/lib/theme";
import { ThemeToggle } from "@/components/workspace/common/ThemeToggle";
import { buttonClasses } from "@/components/ui/Button";

function readSource(relativePath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relativePath), "utf8");
}

describe("Operator web light and dark theme system", () => {
  it("defaults to light theme and normalizes persisted values safely", () => {
    expect(DEFAULT_APP_THEME).toBe("light");
    expect(normalizeAppTheme("dark")).toBe("dark");
    expect(normalizeAppTheme("light")).toBe("light");
    expect(normalizeAppTheme("invalid")).toBe("light");
    expect(normalizeAppTheme(undefined)).toBe("light");
  });

  it("defines Warm Linen light canvas, charcoal hierarchy, subtle card shadow, constant red header/buttons, and scrim tokens in globals.css", () => {
    const css = readSource("app/globals.css");
    expect(css).toContain('html[data-theme="light"]');
    expect(css).toContain("--color-canvas: #f6f4f1;");
    expect(css).toContain("--color-surface: #ffffff;");
    expect(css).toContain("--color-raised: #efeae4;");
    expect(css).toContain("--color-ink: #171413;");
    expect(css).toContain("--color-muted: #4a4340;");
    expect(css).toContain("--color-faint: #665d58;");
    expect(css).toContain("--color-positive: #0b745a;");
    expect(css).toContain("--color-navy: #aa2a46;");
    expect(css).toContain("--color-on-navy: #ffffff;");
    expect(css).toContain("--color-on-destructive: #ffffff;");
    expect(css).toContain("--color-scrim:");
    expect(css).toContain("0 1px 2px rgb(23 20 19 / 0.05)");
    expect(css).toContain("color-scheme: light;");
    expect(css).toContain("color-scheme: dark;");
  });

  it("keeps white text on red primary and destructive buttons while adapting secondary/subtle buttons", () => {
    const primary = buttonClasses({ variant: "primary" });
    const destructive = buttonClasses({ variant: "destructive" });
    const secondary = buttonClasses({ variant: "secondary" });

    expect(primary).toContain("bg-navy");
    expect(primary).toContain("text-on-navy");
    expect(primary).not.toContain("text-ink");

    expect(destructive).toContain("bg-negative");
    expect(destructive).toContain("text-on-destructive");
    expect(destructive).not.toContain("text-canvas");

    expect(secondary).toContain("bg-raised");
    expect(secondary).toContain("text-ink");
  });

  it("removes hardcoded scheme-dark classes, scopes landing hero to dark, and observes theme changes in ChartCanvas", () => {
    const layout = readSource("app/layout.tsx");
    const shell = readSource("components/workspace/layout/WorkspaceShell.tsx");
    const loading = readSource("app/branches/[branchId]/loading.tsx");
    const landing = readSource("app/page.tsx");
    const chartCanvas = readSource("components/workspace/branches/ChartCanvas.tsx");
    const manifest = readSource("app/manifest.ts");

    expect(layout).not.toContain("scheme-dark");
    expect(layout).toContain("ThemeProvider");
    expect(layout).toContain("THEME_INIT_SCRIPT");
    expect(layout).toContain('from "@/lib/theme"');
    expect(layout).toContain('import { ThemeProvider } from "@/components/workspace/common/ThemeProvider"');
    expect(readSource("lib/theme.ts")).not.toContain("use client");
    expect(shell).not.toContain("scheme-dark");
    expect(shell).toContain("ThemeToggle");
    expect(loading).not.toContain("scheme-dark");
    expect(landing).toContain('data-theme="dark"');
    expect(chartCanvas).toContain("MutationObserver");
    expect(chartCanvas).toContain("data-theme");
    expect(manifest).toContain('background_color: "#f6f4f1"');
  });

  it("renders accessible header and account card theme toggles", () => {
    const headerLight = renderToStaticMarkup(
      React.createElement(
        ThemeProvider,
        { initialTheme: "light" },
        React.createElement(ThemeToggle, { variant: "header" }),
      ),
    );
    expect(headerLight).toContain('aria-label="Switch to dark theme"');
    expect(headerLight).toContain("text-on-navy");
    expect(headerLight).toContain("min-h-11 min-w-11");

    const cardLight = renderToStaticMarkup(
      React.createElement(
        ThemeProvider,
        { initialTheme: "light" },
        React.createElement(ThemeToggle, { variant: "card" }),
      ),
    );
    expect(cardLight).toContain("Appearance");
    expect(cardLight).toContain('aria-label="Color theme"');
    expect(cardLight).toContain("Light");
    expect(cardLight).toContain("Dark");
    expect(cardLight).toContain('aria-pressed="true"');
  });

  it("uses backdrop:bg-scrim across all modal dialogs instead of backdrop:bg-canvas", () => {
    const modalFiles = [
      "components/ui/ModalDialog.tsx",
      "components/ui/ConfirmDialog.tsx",
      "components/workspace/machines/MachineDetailModal.tsx",
      "components/workspace/machines/MaintenanceScheduleModal.tsx",
      "components/workspace/machines/ScheduleMaintenanceModal.tsx",
      "components/workspace/common/ServiceAndIncidentModal.tsx",
      "components/workspace/personnel/AssignBranchPersonnelModal.tsx",
    ];
    for (const file of modalFiles) {
      const src = readSource(file);
      expect(src).toContain("backdrop:bg-scrim");
      expect(src).not.toContain("backdrop:bg-canvas");
    }
  });

  it("uses borderless SpinSense red headers and footers with crisp white text across shells", () => {
    const shell = readSource("components/workspace/layout/WorkspaceShell.tsx");
    const authShell = readSource("components/auth/AuthShell.tsx");
    const nav = readSource("components/workspace/layout/WorkspaceNav.tsx");
    const loading = readSource("app/branches/[branchId]/loading.tsx");

    expect(shell).toContain('<header className="fixed inset-x-0 top-0 z-30 bg-navy">');
    expect(shell).toContain('<footer className="hidden bg-navy md:block">');
    expect(shell).toContain("text-on-navy/85");
    expect(shell).not.toContain("border-b border-line bg-navy");
    expect(shell).not.toContain("border-t border-line bg-canvas");

    expect(authShell).toContain('<header className="bg-navy">');
    expect(authShell).toContain('<footer className="bg-navy">');
    expect(authShell).toContain("text-on-navy/85");
    expect(authShell).not.toContain("border-b border-line bg-navy");

    expect(nav).not.toContain("border-t border-line bg-navy/95");
    expect(loading).toContain('<header className="fixed inset-x-0 top-0 z-30 bg-navy">');
  });

  it("pins public routes strictly to light mode without a toggle and uses LinkButton for Back to home", () => {
    const authShell = readSource("components/auth/AuthShell.tsx");
    const demoCheckout = readSource("app/demo/checkout/[token]/page.tsx");
    const workspaceShell = readSource("components/workspace/layout/WorkspaceShell.tsx");
    const accountPage = readSource("app/account/page.tsx");

    expect(authShell).toContain('data-theme="light"');
    expect(authShell).not.toContain("ThemeToggle");
    expect(authShell).toContain('<LinkButton href={backHref} variant="secondary" size="sm">');
    expect(demoCheckout).toContain('data-theme="light"');
    expect(workspaceShell).toContain('<ThemeToggle variant="header" />');
    expect(accountPage).toContain('<ThemeToggle variant="card" />');
  });
});
