import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { metadata } from "@/app/layout";
import {
  PwaLaunchScreen,
  shouldShowPwaLaunchSplash,
} from "@/components/workspace/common/PwaLaunchScreen";

describe("PwaLaunchScreen standalone launch branding", () => {
  it("gates launch screen strictly to first cold standalone PWA launch per session", () => {
    expect(
      shouldShowPwaLaunchSplash({ standalone: false, seenInSession: false }),
    ).toBe(false);
    expect(
      shouldShowPwaLaunchSplash({ standalone: true, seenInSession: true }),
    ).toBe(false);
    expect(
      shouldShowPwaLaunchSplash({ standalone: true, seenInSession: false }),
    ).toBe(true);
  });

  it("renders nothing during SSR and renders SpinSense logo + title text when shown", () => {
    const ssrHtml = renderToStaticMarkup(React.createElement(PwaLaunchScreen));
    expect(ssrHtml).toBe("");

    const shownHtml = renderToStaticMarkup(
      React.createElement(PwaLaunchScreen, { forceShow: true }),
    );
    expect(shownHtml).toContain("/branding/spinsense.svg");
    expect(shownHtml).toContain("SpinSense Operator");
    expect(shownHtml).toContain("bg-canvas");
    expect(shownHtml).toContain("font-display");
    expect(shownHtml).toContain("motion-reduce:transition-none");
  });

  it("wires PwaLaunchScreen and iOS apple-touch-startup-image in RootLayout metadata", () => {
    const layoutPath = path.resolve(process.cwd(), "app", "layout.tsx");
    const layoutSrc = fs.readFileSync(layoutPath, "utf8");
    expect(layoutSrc).toContain("<PwaLaunchScreen />");

    const appleMeta = metadata.appleWebApp;
    expect(appleMeta && typeof appleMeta === "object" ? appleMeta.startupImage : null).toEqual([
      "/branding/apple-startup-1170x2532.png",
    ]);

    const startupAssetPath = path.resolve(
      process.cwd(),
      "public",
      "branding",
      "apple-startup-1170x2532.png",
    );
    expect(fs.existsSync(startupAssetPath)).toBe(true);
  });
});
