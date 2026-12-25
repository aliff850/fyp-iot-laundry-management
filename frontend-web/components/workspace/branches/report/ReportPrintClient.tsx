"use client";

import React, { useEffect, useState } from "react";
import type { BranchReportPayload } from "@/lib/auth/business";
import { BranchReportSheet } from "@/components/workspace/branches/report/BranchReportSheet";
import {
  getReportSheetPalette,
  type ReportThemeMode,
} from "@/components/workspace/branches/report/reportTheme";

export function ReportPrintClient({
  report,
  theme,
}: {
  report: BranchReportPayload;
  theme: ReportThemeMode;
}) {
  const [ready, setReady] = useState(false);
  const palette = getReportSheetPalette(theme);

  useEffect(() => {
    let cancelled = false;
    document.documentElement.classList.add("report-modal-open");
    document.body.classList.add("report-modal-open");

    async function prepareSheet() {
      if (document.fonts?.ready) {
        await document.fonts.ready.catch(() => undefined);
      }
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
      window.dispatchEvent(new CustomEvent("spinsense:prepare-print"));
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );
      if (!cancelled) {
        setReady(true);
      }
    }

    void prepareSheet();

    return () => {
      cancelled = true;
      document.documentElement.classList.remove("report-modal-open");
      document.body.classList.remove("report-modal-open");
    };
  }, []);

  return (
    <div
      data-theme={theme}
      data-report-ready={ready ? "true" : "false"}
      className={`report-modal-root min-h-dvh w-full p-4 ${
        theme === "light" ? "bg-white text-slate-900" : "bg-canvas text-ink"
      }`}
    >
      <div
        data-report-theme={theme}
        className={`report-a4-sheet mx-auto w-full max-w-6xl space-y-5 rounded-xl border p-6 print:w-full print:max-w-none print:space-y-4 print:rounded-none print:border-0 print:bg-transparent print:p-0 print:shadow-none ${palette.sheet}`}
      >
        <BranchReportSheet report={report} theme={theme} />
      </div>
    </div>
  );
}
