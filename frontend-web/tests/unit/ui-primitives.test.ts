import { describe, expect, it } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import {
  Button,
  FormField,
  Heading,
  Input,
  LinkButton,
  MetricValue,
  ModalDialog,
  Panel,
  SectionHeader,
  Select,
  StatusBadge,
  TEXT_PRESETS,
  Text,
  Textarea,
  Well,
  buttonClasses,
} from "@/components/ui";

describe("UI design-system primitives", () => {
  it("renders slimmer pill-shaped buttons with smooth hover/press motion and accessible loading state", () => {
    const primaryHtml = renderToString(
      React.createElement(Button, { variant: "primary" }, "Save changes")
    );
    expect(primaryHtml).toContain("rounded-full");
    expect(primaryHtml).toContain("bg-navy");
    expect(primaryHtml).toContain("text-ink");
    expect(primaryHtml).toContain("motion-safe:enabled:active:scale-95");
    expect(primaryHtml).toContain('type="button"');

    const loadingHtml = renderToString(
      React.createElement(
        Button,
        { variant: "destructive", loading: true, loadingLabel: "Removing…" },
        "Remove"
      )
    );
    expect(loadingHtml).toContain('aria-busy="true"');
    expect(loadingHtml).toContain("disabled");
    expect(loadingHtml).toContain("Removing…");

    const linkHtml = renderToString(
      React.createElement(
        LinkButton,
        { href: "/branches", variant: "secondary", size: "sm" },
        "View branch"
      )
    );
    expect(linkHtml).toContain("rounded-full");
    expect(linkHtml).toContain("bg-raised");
    expect(linkHtml).toContain('href="/branches"');
    expect(buttonClasses({ variant: "primary", fullWidthOnMobile: true })).toContain(
      "w-full sm:w-auto"
    );
    expect(buttonClasses({ variant: "positive-subtle", size: "sm" })).toContain(
      "text-positive"
    );
    expect(buttonClasses({ variant: "warning-subtle", size: "sm" })).toContain(
      "text-warning"
    );
    expect(buttonClasses({ variant: "accent-subtle", size: "sm" })).toContain(
      "border-accent/55"
    );
  });

  it("provides consistent preset typography without arbitrary pixel font sizes", () => {
    for (const cls of Object.values(TEXT_PRESETS)) {
      expect(cls).not.toMatch(/text-\[\d+px\]/);
    }
    const headingHtml = renderToString(
      React.createElement(Heading, { as: "h1", preset: "pageTitle" }, "Branches")
    );
    expect(headingHtml).toContain("<h1");
    expect(headingHtml).toContain("text-2xl font-bold");

    const textHtml = renderToString(
      React.createElement(Text, { preset: "caption" }, "Synced 2m ago")
    );
    expect(textHtml).toContain("text-xs");
    expect(textHtml).toContain("text-faint");

    const metricHtml = renderToString(
      React.createElement(MetricValue, { value: "14.2", unit: "kg", size: "hero" })
    );
    expect(metricHtml).toContain("text-4xl");
    expect(metricHtml).toContain("tabular-nums");
    expect(metricHtml).toContain("kg");
  });

  it("renders rounded-lg StatusBadge tones and concentric rounded-xl Panel / rounded-lg Well surfaces", () => {
    const badgeHtml = renderToString(
      React.createElement(StatusBadge, { tone: "positive", dot: true }, "Online")
    );
    expect(badgeHtml).toContain("rounded-lg");
    expect(badgeHtml).toContain("text-positive");
    expect(badgeHtml).toContain("bg-positive");

    const panelHtml = renderToString(
      React.createElement(
        Panel,
        null,
        React.createElement(SectionHeader, { title: "Overview" }),
        React.createElement(Well, { interactive: true }, "Well content")
      )
    );
    expect(panelHtml).toContain("rounded-xl");
    expect(panelHtml).toContain("bg-surface");
    expect(panelHtml).toContain("rounded-lg");
    expect(panelHtml).toContain("bg-raised/50");
  });

  it("renders accessible native ModalDialog with rounded-xl surface and close trigger", () => {
    const closedHtml = renderToString(
      React.createElement(
        ModalDialog,
        { open: false, onClose: () => {}, title: "Confirm action" },
        "Body"
      )
    );
    expect(closedHtml).toBe("");

    const openHtml = renderToString(
      React.createElement(
        ModalDialog,
        {
          open: true,
          onClose: () => {},
          title: "Confirm action",
          footer: React.createElement(Button, { variant: "primary" }, "Confirm"),
        },
        "Body text"
      )
    );
    expect(openHtml).toContain("<dialog");
    expect(openHtml).toContain("rounded-xl");
    expect(openHtml).toContain('aria-label="Close Confirm action"');
    expect(openHtml).toContain("Body text");
  });

  it("renders standardized rounded-xl Input, Select, Textarea, and FormField primitives", () => {
    const fieldHtml = renderToString(
      React.createElement(
        FormField,
        {
          label: "Branch name",
          htmlFor: "branch-name",
          helpText: "Visible to operators.",
          helpId: "branch-name-help",
          error: "Required field",
          errorId: "branch-name-error",
        },
        React.createElement(Input, {
          id: "branch-name",
          name: "name",
          invalid: true,
          placeholder: "MSU Shah Alam",
        })
      )
    );
    expect(fieldHtml).toContain("rounded-xl");
    expect(fieldHtml).toContain("min-h-11");
    expect(fieldHtml).toContain('aria-invalid="true"');
    expect(fieldHtml).toContain("Visible to operators.");
    expect(fieldHtml).toContain('role="alert"');
    expect(fieldHtml).toContain("Required field");

    const selectHtml = renderToString(
      React.createElement(
        Select,
        { id: "tz", tone: "raised", size: "sm", fullWidth: false },
        React.createElement("option", { value: "Asia/Kuala_Lumpur" }, "Asia/Kuala_Lumpur")
      )
    );
    expect(selectHtml).toContain("<select");
    expect(selectHtml).toContain("rounded-xl");
    expect(selectHtml).toContain("appearance-none");
    expect(selectHtml).toContain("bg-raised");
    expect(selectHtml).toContain("<svg");

    const textareaHtml = renderToString(
      React.createElement(Textarea, {
        id: "notes",
        rows: 3,
        invalid: true,
        placeholder: "Add notes",
      })
    );
    expect(textareaHtml).toContain("<textarea");
    expect(textareaHtml).toContain("rounded-xl");
    expect(textareaHtml).toContain('aria-invalid="true"');
  });
});
