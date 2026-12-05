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
import { HealthScoreMeter } from "@/components/workspace/branches/report/HealthScoreMeter";
import {
  DEFAULT_ENABLED_MODULES,
  getVisibleModuleDefinitions,
  ReportModuleGrid,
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
  initialReport?: BranchReportPayload | null;
}

const REPORT_TIMEFRAME_OPTIONS: ReadonlyArray<{
  value: ReportPeriod;
  label: string;
}> = [
  { value: "week", label: "7 days" },
  { value: "month", label: "30 days" },
  { value: "all", label: "All-Time" },
];

export function resolveInitialReportPeriod(
  period: OverviewAnalyticsPeriod
): ReportPeriod {
  if (period === "week" || period === "month" || period === "all") {
    return period;
  }
  return "week";
}

function formatGeneratedTimestamp(isoValue: string): string {
  const parsed = new Date(isoValue);
  if (Number.isNaN(parsed.getTime())) return isoValue;
  try {
    return new Intl.DateTimeFormat("en-MY", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Kuala_Lumpur",
    }).format(parsed);
  } catch {
    return parsed.toISOString();
  }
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
  const [useLlm, setUseLlm] = useState<boolean>(false);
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
      void generateBranchesReportAction(targetScope, targetPeriod, false).then(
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
  }, [initialBranchId, initialPeriod, initialReport, notify]);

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
      tabIndex={-1}
      className="report-modal-root fixed inset-0 z-50 flex h-dvh w-screen flex-col overflow-hidden bg-canvas text-ink outline-none"
    >
      {/* Top Modal Header + Report Controls */}
      <header className="report-no-print shrink-0 border-b border-line bg-surface px-4 py-3 sm:px-6">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex items-center justify-between gap-3">
            <Heading as="h2" preset="sectionTitle" id={titleId}>
              Report Generation
            </Heading>

            <Button
              variant="ghost"
              size="icon"
              onClick={onClose}
              aria-label="Close Report Generation"
              className="xl:hidden"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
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

              <Button
                variant="ghost"
                size="icon"
                onClick={onClose}
                aria-label="Close Report Generation"
                className="hidden xl:inline-flex"
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            </div>
          </div>
        </div>

        {/* Collapsible Statistic Module Toggles */}
        {showSectionToggles && (
          <div className="mx-auto mt-3 flex w-full max-w-6xl flex-wrap items-center gap-2 border-t border-rule pt-3">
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
      <div className="report-dialog-scroll min-h-0 flex-1 overflow-y-auto p-3 sm:p-6">
        <div
          data-report-theme={reportTheme}
          aria-busy={loading}
          className={`report-a4-sheet mx-auto w-full max-w-6xl space-y-5 rounded-xl border p-4 shadow-xl transition-colors sm:p-6 print:w-full print:max-w-none print:space-y-4 print:rounded-none print:border-0 print:bg-transparent print:p-0 print:shadow-none ${palette.sheet}`}
        >
          {/* Sheet Document Header */}
          <div
            className={`report-card-avoid-break border-b pb-4 ${palette.headerDivider} print:rounded-xl print:border print:p-4 ${
              reportTheme === "dark"
                ? "print:border-line print:bg-surface"
                : "print:border-slate-300 print:bg-white"
            }`}
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between print:flex-row print:items-end print:justify-between">
              <h1
                className={`text-xl font-bold tracking-tight sm:text-2xl ${palette.ink}`}
              >
                {report?.organization_name || organizationName}
              </h1>
              <span className={`text-xs font-semibold ${palette.accentText}`}>
                Operational Performance Report
              </span>
            </div>

            <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 print:grid-cols-4">
              <div className="min-w-0">
                <dt className={`text-xs font-medium ${palette.faint}`}>Scope</dt>
                <dd className={`mt-0.5 text-sm font-semibold ${palette.ink}`}>
                  {report?.scope_label ??
                    (scope === "all"
                      ? "All Branches"
                      : branches.find((b) => b.id === scope)?.name ?? "Branch")}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className={`text-xs font-medium ${palette.faint}`}>
                  Timeframe
                </dt>
                <dd className={`mt-0.5 text-sm font-semibold ${palette.ink}`}>
                  {report?.period_label ??
                    REPORT_TIMEFRAME_OPTIONS.find((o) => o.value === period)
                      ?.label}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className={`text-xs font-medium ${palette.faint}`}>
                  Generated (MYT)
                </dt>
                <dd
                  className={`mt-0.5 text-sm font-semibold tabular-nums ${palette.ink}`}
                >
                  {report?.generated_at
                    ? formatGeneratedTimestamp(report.generated_at)
                    : "—"}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className={`text-xs font-medium ${palette.faint}`}>
                  Data basis
                </dt>
                <dd className={`mt-0.5 text-sm font-semibold ${palette.ink}`}>
                  Estimated from recorded cycles
                </dd>
              </div>
            </dl>
          </div>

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
                  className={`h-56 animate-pulse rounded-xl border md:col-span-4 ${palette.card}`}
                />
                <div
                  className={`h-56 animate-pulse rounded-xl border md:col-span-8 ${palette.card}`}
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
            <>
              {/* Executive Band: Left Health Meter + Right Single-Paragraph Inference */}
              <div className="report-card-avoid-break grid grid-cols-1 gap-4 md:grid-cols-12 print:grid-cols-12 print:gap-4">
                <div className="md:col-span-4 print:col-span-4">
                  <HealthScoreMeter
                    health={report.health}
                    theme={reportTheme}
                  />
                </div>

                <section
                  aria-label="Executive health inference"
                  className={`report-card-avoid-break flex flex-col justify-between rounded-xl border p-4 sm:p-5 md:col-span-8 print:col-span-8 ${palette.card}`}
                >
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className={`text-sm font-semibold ${palette.ink}`}>
                        Executive Breakdown
                      </h3>
                      {report.narrative.source === "llm" && (
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${palette.badgePositive}`}
                        >
                          {report.narrative.model || "Open-source LLM"}
                        </span>
                      )}
                    </div>

                    <p
                      className={`mt-3 text-sm leading-relaxed transition-opacity duration-150 sm:text-base ${
                        loading ? "opacity-60" : ""
                      } ${palette.ink}`}
                    >
                      {report.narrative.summary}
                    </p>
                  </div>

                  <dl
                    className={`mt-4 grid grid-cols-1 gap-3 border-t pt-3 sm:grid-cols-2 print:grid-cols-2 ${palette.borderRule}`}
                  >
                    <div className="min-w-0">
                      <dt className={`text-xs font-medium ${palette.faint}`}>
                        Scoring model
                      </dt>
                      <dd className={`mt-0.5 text-xs ${palette.muted}`}>
                        {report.health.formula_summary}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className={`text-xs font-medium ${palette.faint}`}>
                        Summary engine
                      </dt>
                      <dd className={`mt-0.5 text-xs ${palette.muted}`}>
                        {report.narrative.source === "llm"
                          ? `Synthesized via ${report.narrative.model || "configured LLM"}`
                          : report.narrative.source === "rule_based"
                            ? "Standard deterministic telemetry summary"
                            : "Deterministic fallback (AI summary unavailable)"}
                      </dd>
                    </div>
                  </dl>
                </section>
              </div>

              {/* Neatly Arranged Toggleable Statistics Grid */}
              <ReportModuleGrid
                analytics={report.analytics}
                viewingAllBranches={viewingAllBranches}
                enabledModules={enabledModules}
                theme={reportTheme}
              />
            </>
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
