"use client";

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Moon,
  Printer,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import { generateBranchesReportAction } from "@/app/branches/actions";
import type {
  BranchReportPayload,
  OverviewAnalyticsPeriod,
  ReportPeriod,
  WorkspaceBranch,
} from "@/lib/auth/business";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import { Button, Heading, Select } from "@/components/ui";
import { BranchReportSheet } from "@/components/workspace/branches/report/BranchReportSheet";
import {
  DEFAULT_ENABLED_MODULES,
  getVisibleModuleDefinitions,
  type ReportModuleKey,
} from "@/components/workspace/branches/report/ReportModuleGrid";
import {
  getReportSheetPalette,
  type ReportThemeMode,
} from "@/components/workspace/branches/report/reportTheme";

export interface BranchReportModalProps {
  open: boolean;
  onClose: () => void;
  organizationName: string;
  branches: Array<Pick<WorkspaceBranch, "id" | "name">>;
  initialBranchId: string;
  initialPeriod: OverviewAnalyticsPeriod;
  initialUseLlm?: boolean;
  initialReport?: BranchReportPayload | null;
}

const REPORT_TIMEFRAME_OPTIONS: ReadonlyArray<{
  value: ReportPeriod;
  label: string;
}> = [
  { value: "week", label: "7 days" },
  { value: "biweek", label: "14 days" },
  { value: "month", label: "30 days" },
  { value: "all", label: "All-Time" },
];

export function resolveInitialReportPeriod(
  period: OverviewAnalyticsPeriod
): ReportPeriod {
  if (period === "week" || period === "biweek" || period === "month" || period === "all") {
    return period;
  }
  return "week";
}

export function BranchReportModal(props: BranchReportModalProps) {
  const { open } = props;
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    document.documentElement.classList.add("report-modal-open");
    document.body.classList.add("report-modal-open");

    return () => {
      document.documentElement.classList.remove("report-modal-open");
      document.body.classList.remove("report-modal-open");
      const prev = previousFocusRef.current;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [open]);

  if (!open) return null;
  return <BranchReportModalContent {...props} />;
}

function BranchReportModalContent({
  onClose,
  organizationName,
  branches,
  initialBranchId,
  initialPeriod,
  initialUseLlm = false,
  initialReport = null,
}: BranchReportModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const requestSeqRef = useRef(0);
  const onCloseRef = useRef(onClose);
  const reportScopeRef = useRef<string | null>(initialReport?.scope ?? null);
  const { notify } = useActionToast();

  const [scope, setScope] = useState<string>(() => initialBranchId || "all");
  const [period, setPeriod] = useState<ReportPeriod>(() =>
    resolveInitialReportPeriod(initialPeriod)
  );
  const [useLlm, setUseLlm] = useState<boolean>(initialUseLlm);
  const [reportTheme, setReportTheme] = useState<ReportThemeMode>("dark");
  const [showSectionToggles, setShowSectionToggles] = useState(false);
  const [enabledModules, setEnabledModules] = useState<
    Record<ReportModuleKey, boolean>
  >(() => ({ ...DEFAULT_ENABLED_MODULES }));
  const [report, setReport] = useState<BranchReportPayload | null>(
    initialReport
  );
  const [loading, setLoading] = useState<boolean>(() => initialReport === null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    reportScopeRef.current = report?.scope ?? null;
  }, [report?.scope]);

  const loadReport = useCallback(
    async (
      nextScope: string,
      nextPeriod: ReportPeriod,
      nextUseLlm: boolean,
      announceToast = false
    ) => {
      const requestId = ++requestSeqRef.current;
      setLoading(true);
      setErrorMessage(null);
      const res = await generateBranchesReportAction(
        nextScope,
        nextPeriod,
        nextUseLlm
      );
      if (requestSeqRef.current !== requestId) return;
      setLoading(false);
      if (res.ok) {
        setReport(res.data);
        setErrorMessage(null);
        if (nextUseLlm && res.data.narrative.source === "rule_based_fallback") {
          const reason = res.data.narrative.fallback_reason;
          const detail =
            reason === "model_not_found"
              ? "Configured LLM model was not found on provider; showing standard summary."
              : reason === "not_configured"
                ? "AI summary endpoint is not configured on the API server; showing standard summary."
                : "AI summary timed out or failed; showing standard summary.";
          notify({
            id: "report-generation-llm-fallback",
            kind: "error",
            title: "AI Summary unavailable",
            message: detail,
          });
        } else if (announceToast) {
          notify({
            id: "report-generation-refresh",
            kind: "success",
            title: "Report updated",
            message: `${res.data.scope_label} (${res.data.period_label}) report ready.`,
          });
        }
      } else {
        if (reportScopeRef.current !== nextScope) {
          setReport(null);
        }
        setErrorMessage(res.message);
        notify({
          id: "report-generation-error",
          kind: "error",
          title: "Report generation failed",
          message: res.message,
        });
      }
    },
    [notify]
  );

  useEffect(() => {
    dialogRef.current?.focus({ preventScroll: true });

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key === "Tab" && dialogRef.current) {
        const focusable = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), select:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
          )
        ).filter((el) => el.offsetParent !== null);
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;
        if (event.shiftKey) {
          if (active === first || active === dialogRef.current) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!initialReport) {
      const targetScope = initialBranchId || "all";
      const targetPeriod = resolveInitialReportPeriod(initialPeriod);
      const requestId = ++requestSeqRef.current;
      void generateBranchesReportAction(targetScope, targetPeriod, initialUseLlm).then(
        (res) => {
          if (cancelled || requestSeqRef.current !== requestId) return;
          setLoading(false);
          if (res.ok) {
            setReport(res.data);
            setErrorMessage(null);
          } else {
            setErrorMessage(res.message);
            notify({
              id: "report-generation-error",
              kind: "error",
              title: "Report generation failed",
              message: res.message,
            });
          }
        }
      );
    }

    return () => {
      cancelled = true;
    };
  }, [initialBranchId, initialPeriod, initialReport, initialUseLlm, notify]);

  const viewingAllBranches = (report?.scope ?? scope) === "all";
  const availableModules = getVisibleModuleDefinitions(viewingAllBranches);
  const enabledCount = availableModules.filter(
    (def) => enabledModules[def.key] !== false
  ).length;
  const palette = getReportSheetPalette(reportTheme);

  const handleScopeChange = (nextScope: string) => {
    setScope(nextScope);
    void loadReport(nextScope, period, useLlm, false);
  };

  const handlePeriodChange = (nextPeriod: ReportPeriod) => {
    setPeriod(nextPeriod);
    void loadReport(scope, nextPeriod, useLlm, false);
  };

  const handleSummaryModeChange = (nextUseLlm: boolean) => {
    if (nextUseLlm === useLlm) return;
    setUseLlm(nextUseLlm);
    void loadReport(scope, period, nextUseLlm, false);
  };

  const handleToggleModule = (key: ReportModuleKey) => {
    setEnabledModules((prev) => ({
      ...prev,
      [key]: prev[key] === false,
    }));
  };

  const handleShowAllModules = () => {
    setEnabledModules({ ...DEFAULT_ENABLED_MODULES });
  };

  const handlePrint = () => {
    window.dispatchEvent(new CustomEvent("spinsense:prepare-print"));
    window.print();
  };

  const modalNode = (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-theme={reportTheme}
      tabIndex={-1}
      className="report-modal-root fixed inset-0 z-50 flex h-dvh w-screen flex-col overflow-hidden bg-canvas text-ink outline-none"
    >
      {/* Top Modal Header + Report Controls */}
      <header className="report-no-print shrink-0 border-b border-line bg-surface px-4 py-3 sm:px-6 xl:px-8">
        <div className="flex w-full max-w-none flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <Heading as="h2" preset="sectionTitle" id={titleId}>
              Report Generation
            </Heading>

            <Button
              variant="ghost"
              size="icon"
              onClick={onClose}
              aria-label="Close Report Generation"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
            <div className="grid grid-cols-1 gap-2 sm:flex sm:items-center">
              <div className="min-w-0">
                <label htmlFor="report-branch-scope" className="sr-only">
                  Report branch scope
                </label>
                <Select
                  id="report-branch-scope"
                  aria-label="Report branch scope"
                  size="sm"
                  tone="raised"
                  value={scope}
                  disabled={loading}
                  fullWidth={false}
                  onChange={(e) => handleScopeChange(e.target.value)}
                >
                  <option value="all">All branches</option>
                  {branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </Select>
              </div>

              <div className="min-w-0">
                <label htmlFor="report-timeframe" className="sr-only">
                  Report timeframe
                </label>
                <Select
                  id="report-timeframe"
                  aria-label="Report timeframe"
                  size="sm"
                  tone="raised"
                  value={period}
                  disabled={loading}
                  fullWidth={false}
                  onChange={(e) =>
                    handlePeriodChange(e.target.value as ReportPeriod)
                  }
                >
                  {REPORT_TIMEFRAME_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant={showSectionToggles ? "primary" : "subtle"}
                size="sm"
                aria-expanded={showSectionToggles}
                onClick={() => setShowSectionToggles((prev) => !prev)}
              >
                <SlidersHorizontal className="size-3.5" aria-hidden="true" />
                Sections ({enabledCount}/{availableModules.length})
              </Button>

              <div
                role="group"
                aria-label="Executive summary mode"
                className="inline-flex items-center gap-1 rounded-full border border-line bg-canvas p-0.5"
              >
                <Button
                  variant={!useLlm ? "primary" : "ghost"}
                  size="sm"
                  disabled={loading}
                  aria-pressed={!useLlm}
                  onClick={() => handleSummaryModeChange(false)}
                >
                  Standard
                </Button>
                <Button
                  variant={useLlm ? "primary" : "ghost"}
                  size="sm"
                  disabled={loading}
                  aria-pressed={useLlm}
                  onClick={() => handleSummaryModeChange(true)}
                >
                  <Sparkles className="size-3.5" aria-hidden="true" />
                  AI Summary
                </Button>
              </div>

              <div
                role="group"
                aria-label="Report theme"
                className="inline-flex items-center gap-1 rounded-full border border-line bg-canvas p-0.5"
              >
                <Button
                  variant={reportTheme === "dark" ? "primary" : "ghost"}
                  size="sm"
                  aria-pressed={reportTheme === "dark"}
                  onClick={() => setReportTheme("dark")}
                >
                  <Moon className="size-3.5" aria-hidden="true" />
                  Dark
                </Button>
                <Button
                  variant={reportTheme === "light" ? "primary" : "ghost"}
                  size="sm"
                  aria-pressed={reportTheme === "light"}
                  onClick={() => setReportTheme("light")}
                >
                  <Sun className="size-3.5" aria-hidden="true" />
                  Light
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={loading}
                onClick={() => void loadReport(scope, period, useLlm, true)}
              >
                <RefreshCw
                  className={`size-3.5 ${loading ? "animate-spin" : ""}`}
                  aria-hidden="true"
                />
                Regenerate
              </Button>

              <Button
                variant="primary"
                size="sm"
                disabled={!report || loading}
                onClick={handlePrint}
              >
                <Printer className="size-3.5" aria-hidden="true" />
                Print / PDF
              </Button>
            </div>
          </div>
        </div>

        {/* Collapsible Statistic Module Toggles */}
        {showSectionToggles && (
          <div className="mt-3 flex w-full max-w-none flex-wrap items-center gap-2 border-t border-rule pt-3">
            {availableModules.map((mod) => {
              const active = enabledModules[mod.key] !== false;
              return (
                <Button
                  key={mod.key}
                  variant={active ? "accent-subtle" : "subtle"}
                  size="sm"
                  aria-pressed={active}
                  onClick={() => handleToggleModule(mod.key)}
                >
                  {mod.label}
                </Button>
              );
            })}
            {enabledCount < availableModules.length && (
              <Button
                variant="ghost"
                size="sm"
                onClick={handleShowAllModules}
              >
                Show all
              </Button>
            )}
          </div>
        )}
      </header>

      {/* Scrollable Landscape A4 Sheet Container */}
      <div className="report-dialog-scroll min-h-0 flex-1 overflow-y-auto p-3 sm:p-6 xl:px-8">
        <div
          data-theme={reportTheme}
          data-report-theme={reportTheme}
          aria-busy={loading}
          className={`report-a4-sheet w-full max-w-none space-y-5 rounded-xl border p-4 shadow-xl transition-colors sm:p-6 print:w-full print:max-w-none print:space-y-4 print:rounded-none print:border-0 print:bg-transparent print:p-0 print:shadow-none ${palette.sheet}`}
        >
          {errorMessage && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/10 p-3.5 text-sm text-warning"
            >
              <span>{errorMessage}</span>
              <Button
                variant="warning-subtle"
                size="sm"
                disabled={loading}
                onClick={() => void loadReport(scope, period, useLlm, true)}
              >
                Retry
              </Button>
            </div>
          )}

          {loading && report && (
            <div
              role="status"
              className="report-no-print rounded-lg border border-rule bg-raised/60 px-3.5 py-2 text-xs font-medium text-muted"
            >
              Loading report for{" "}
              {scope === "all"
                ? "All Branches"
                : branches.find((b) => b.id === scope)?.name ?? "selected branch"}
              ...
            </div>
          )}

          {loading && !report ? (
            <div
              className="space-y-4"
              aria-busy="true"
              aria-label="Generating report"
            >
              <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
                <div
                  className={`h-56 animate-pulse rounded-xl border md:col-span-5 lg:col-span-4 xl:col-span-3 ${palette.card}`}
                />
                <div
                  className={`h-56 animate-pulse rounded-xl border md:col-span-7 lg:col-span-8 xl:col-span-9 ${palette.card}`}
                />
              </div>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div
                  className={`h-52 animate-pulse rounded-xl border lg:col-span-6 ${palette.card}`}
                />
                <div
                  className={`h-52 animate-pulse rounded-xl border lg:col-span-6 ${palette.card}`}
                />
              </div>
            </div>
          ) : report ? (
            <BranchReportSheet
              report={report}
              theme={reportTheme}
              organizationNameFallback={organizationName}
              enabledModules={enabledModules}
              loading={loading}
            />
          ) : null}
        </div>
      </div>
    </div>
  );

  if (typeof document !== "undefined") {
    return createPortal(modalNode, document.body);
  }
  return modalNode;
}
