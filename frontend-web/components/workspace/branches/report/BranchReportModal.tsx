"use client";

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronDown,
  Mail,
  Moon,
  Printer,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Sun,
  X,
} from "lucide-react";
import {
  fetchReportEmailScheduleAction,
  generateBranchesReportAction,
  saveReportEmailScheduleAction,
  sendReportEmailNowAction,
} from "@/app/branches/actions";
import type {
  BranchReportPayload,
  OverviewAnalyticsPeriod,
  ReportEmailSchedule,
  ReportEmailScheduleInterval,
  ReportPeriod,
  WorkspaceBranch,
} from "@/lib/auth/business";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import { Button, ConfirmDialog, Heading, Select } from "@/components/ui";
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
  allowEmailSchedule?: boolean;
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

const EMAIL_SCHEDULE_INTERVALS: readonly ReportEmailScheduleInterval[] = [7, 14, 30];

type EmailPdfConfirmAction =
  | { kind: "schedule"; intervalDays: ReportEmailScheduleInterval }
  | { kind: "disable" }
  | { kind: "send_now"; intervalDays: ReportEmailScheduleInterval };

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
  allowEmailSchedule = initialBranchId === "all",
  initialReport = null,
}: BranchReportModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const emailMenuRef = useRef<HTMLDivElement>(null);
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
  const [emailSchedule, setEmailSchedule] = useState<ReportEmailSchedule | null>(null);
  const [emailMenuOpen, setEmailMenuOpen] = useState(false);
  const [emailConfirmAction, setEmailConfirmAction] =
    useState<EmailPdfConfirmAction | null>(null);
  const [emailSubmitting, setEmailSubmitting] = useState(false);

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
        if (emailConfirmAction) {
          return;
        }
        event.preventDefault();
        if (emailMenuOpen) {
          setEmailMenuOpen(false);
          return;
        }
        onCloseRef.current();
        return;
      }
      if (event.key === "Tab" && !emailConfirmAction && dialogRef.current) {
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
    const handlePointerDown = (event: MouseEvent) => {
      if (
        emailMenuOpen &&
        emailMenuRef.current &&
        event.target instanceof Node &&
        !emailMenuRef.current.contains(event.target)
      ) {
        setEmailMenuOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("mousedown", handlePointerDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("mousedown", handlePointerDown);
    };
  }, [emailConfirmAction, emailMenuOpen]);

  useEffect(() => {
    let cancelled = false;
    if (allowEmailSchedule) {
      void fetchReportEmailScheduleAction().then((res) => {
        if (!cancelled && res.ok) {
          setEmailSchedule(res.data);
        }
      });
    }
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
  }, [allowEmailSchedule, initialBranchId, initialPeriod, initialReport, initialUseLlm, notify]);

  const viewingAllBranches = (report?.scope ?? scope) === "all";
  const showEmailPdfControls = allowEmailSchedule && viewingAllBranches;
  const availableModules = getVisibleModuleDefinitions(viewingAllBranches);
  const enabledCount = availableModules.filter(
    (def) => enabledModules[def.key] !== false
  ).length;
  const palette = getReportSheetPalette(reportTheme);

  const handleScopeChange = (nextScope: string) => {
    setScope(nextScope);
    if (nextScope !== "all") {
      setEmailMenuOpen(false);
    }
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

  const activeSendNowInterval: ReportEmailScheduleInterval =
    period === "biweek"
      ? 14
      : period === "month"
        ? 30
        : period === "week"
          ? 7
          : emailSchedule?.interval_days ?? 7;

  const handleConfirmEmailAction = async () => {
    if (!emailConfirmAction || emailSubmitting) return;
    setEmailSubmitting(true);
    try {
      if (emailConfirmAction.kind === "schedule") {
        const res = await saveReportEmailScheduleAction({
          enabled: true,
          intervalDays: emailConfirmAction.intervalDays,
          reportTheme,
        });
        if (!res.ok) {
          notify({
            id: "report-email-schedule",
            kind: "error",
            title: "Could not save email schedule",
            message: res.message,
          });
          return;
        }
        setEmailSchedule(res.data);
        setEmailConfirmAction(null);
        notify({
          id: "report-email-schedule",
          kind: "success",
          title: "Automated report emails enabled",
          message: `All Branches PDF reports will be emailed every ${res.data.interval_days} days to ${res.data.recipient_email || "your owner email"}.`,
        });
      } else if (emailConfirmAction.kind === "disable") {
        const res = await saveReportEmailScheduleAction({
          enabled: false,
          intervalDays: emailSchedule?.interval_days ?? 7,
          reportTheme,
        });
        if (!res.ok) {
          notify({
            id: "report-email-schedule",
            kind: "error",
            title: "Could not disable email schedule",
            message: res.message,
          });
          return;
        }
        setEmailSchedule(res.data);
        setEmailConfirmAction(null);
        notify({
          id: "report-email-schedule",
          kind: "success",
          title: "Automated report emails turned off",
          message: "Recurring PDF report emails have been disabled.",
        });
      } else {
        const res = await sendReportEmailNowAction({
          intervalDays: emailConfirmAction.intervalDays,
          reportTheme,
        });
        if (!res.ok) {
          notify({
            id: "report-email-send-now",
            kind: "error",
            title: "Could not queue PDF report email",
            message: res.message,
          });
          return;
        }
        setEmailConfirmAction(null);
        notify({
          id: "report-email-send-now",
          kind: "success",
          title: "PDF report email queued",
          message: `Generating past ${res.data.interval_days}-day All Branches PDF for ${res.data.recipient_email}.`,
        });
      }
    } finally {
      setEmailSubmitting(false);
    }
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

              {showEmailPdfControls && (
                <div ref={emailMenuRef} className="relative">
                <Button
                  variant={emailSchedule?.enabled ? "accent-subtle" : "secondary"}
                  size="sm"
                  aria-haspopup="menu"
                  aria-expanded={emailMenuOpen}
                  disabled={emailSubmitting}
                  onClick={() => setEmailMenuOpen((prev) => !prev)}
                >
                  <Mail className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {emailSchedule?.enabled
                      ? `Email PDF (${emailSchedule.interval_days}d)`
                      : "Email PDF"}
                  </span>
                  <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
                </Button>

                {emailMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Email PDF report options"
                    className="fixed inset-x-4 top-auto z-30 mt-2 w-auto rounded-xl border border-line bg-surface p-1.5 shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:w-72"
                  >
                    <div className="px-3 py-1.5 text-xs font-semibold text-muted">
                      Automated All-Branches PDF
                    </div>

                    {EMAIL_SCHEDULE_INTERVALS.map((days) => {
                      const active =
                        Boolean(emailSchedule?.enabled) &&
                        emailSchedule?.interval_days === days;
                      return (
                        <button
                          key={days}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setEmailMenuOpen(false);
                            setEmailConfirmAction({ kind: "schedule", intervalDays: days });
                          }}
                          className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-ink transition-colors hover:bg-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        >
                          <span>Every {days} days (Past {days} days)</span>
                          {active && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-positive/40 bg-positive/12 px-2 py-0.5 text-xs font-medium text-positive">
                              <Check className="size-3" aria-hidden="true" />
                              Active
                            </span>
                          )}
                        </button>
                      );
                    })}

                    <div className="my-1 border-t border-rule" />

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setEmailMenuOpen(false);
                        setEmailConfirmAction({
                          kind: "send_now",
                          intervalDays: activeSendNowInterval,
                        });
                      }}
                      className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-ink transition-colors hover:bg-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                    >
                      <Send className="size-3.5 shrink-0 text-accent" aria-hidden="true" />
                      <span>Send past {activeSendNowInterval}d PDF now</span>
                    </button>

                    {emailSchedule?.enabled && (
                      <>
                        <div className="my-1 border-t border-rule" />
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setEmailMenuOpen(false);
                            setEmailConfirmAction({ kind: "disable" });
                          }}
                          className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-warning transition-colors hover:bg-warning/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                        >
                          <span>Turn off automated emails</span>
                        </button>
                      </>
                    )}
                  </div>
                )}
                </div>
              )}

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

      {showEmailPdfControls && (
        <ConfirmDialog
          open={emailConfirmAction !== null}
          title={
            emailConfirmAction?.kind === "disable"
              ? "Turn Off Automated Report Emails"
              : emailConfirmAction?.kind === "send_now"
                ? "Send Report PDF Now"
                : emailSchedule?.enabled
                  ? "Update Report Email Schedule"
                  : `Enable ${emailConfirmAction?.intervalDays ?? 7}-Day Report Emails`
          }
          description={
            emailConfirmAction?.kind === "disable"
              ? "SpinSense will stop sending scheduled All Branches PDF performance reports by email. You can re-enable automated emails here anytime."
              : emailConfirmAction?.kind === "send_now"
                ? `SpinSense will generate an All Branches Landscape PDF report for the past ${emailConfirmAction.intervalDays} days and email it to your owner account (~20-35 seconds).`
                : `SpinSense will generate an All Branches Landscape PDF report covering the past ${emailConfirmAction?.intervalDays ?? 7} days and email it automatically every ${emailConfirmAction?.intervalDays ?? 7} days.`
          }
          tone={emailConfirmAction?.kind === "disable" ? "warning" : "accent"}
          confirmLabel={
            emailConfirmAction?.kind === "disable"
              ? "Turn off"
              : emailConfirmAction?.kind === "send_now"
                ? "Send PDF now"
                : "Confirm schedule"
          }
          loadingLabel={emailConfirmAction?.kind === "send_now" ? "Queuing…" : "Saving…"}
          loading={emailSubmitting}
          details={
            emailConfirmAction?.kind === "disable"
              ? [
                  {
                    label: "Recipient",
                    value: emailSchedule?.recipient_email || "Confirmed owner email",
                  },
                ]
              : emailConfirmAction
                ? [
                    { label: "Scope", value: "All Branches" },
                    {
                      label: "Report window",
                      value: `Last ${emailConfirmAction.intervalDays} Days`,
                    },
                    {
                      label: "First delivery",
                      value:
                        emailConfirmAction.kind === "send_now"
                          ? "Queued immediately"
                          : `In ${emailConfirmAction.intervalDays} days`,
                    },
                    { label: "Summary mode", value: "Standard" },
                    {
                      label: "PDF theme",
                      value: reportTheme === "light" ? "Light sheet" : "Dark sheet",
                    },
                    {
                      label: "Recipient",
                      value: emailSchedule?.recipient_email || "Confirmed owner email",
                    },
                  ]
                : undefined
          }
          onConfirm={() => void handleConfirmEmailAction()}
          onCancel={() => {
            if (!emailSubmitting) {
              setEmailConfirmAction(null);
            }
          }}
        />
      )}
    </div>
  );

  if (typeof document !== "undefined") {
    return createPortal(modalNode, document.body);
  }
  return modalNode;
}
