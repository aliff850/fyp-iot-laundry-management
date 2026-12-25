"use client";

import React, { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Mail, Moon, Send, Sun } from "lucide-react";
import {
  fetchReportEmailScheduleAction,
  saveReportEmailScheduleAction,
  sendReportEmailNowAction,
} from "@/app/branches/actions";
import type {
  OverviewAnalyticsPeriod,
  ReportEmailSchedule,
  ReportEmailScheduleInterval,
} from "@/lib/auth/business";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import { Button, ConfirmDialog } from "@/components/ui";
import type { ReportThemeMode } from "@/components/workspace/branches/report/reportTheme";

export const EMAIL_SCHEDULE_INTERVALS: readonly ReportEmailScheduleInterval[] = [
  7, 14, 30,
];

type EmailPdfConfirmAction =
  | { kind: "schedule"; intervalDays: ReportEmailScheduleInterval }
  | { kind: "disable" }
  | { kind: "send_now"; intervalDays: ReportEmailScheduleInterval };

export interface ReportEmailMenuProps {
  activePeriod: OverviewAnalyticsPeriod;
}

/** Organization-level automated All-Branches PDF email menu for the Organization Analytics toolbar. */
export function ReportEmailMenu({ activePeriod }: ReportEmailMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const { notify } = useActionToast();

  const [emailSchedule, setEmailSchedule] = useState<ReportEmailSchedule | null>(
    null
  );
  const [pdfTheme, setPdfTheme] = useState<ReportThemeMode>("light");
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmAction, setConfirmAction] =
    useState<EmailPdfConfirmAction | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetchReportEmailScheduleAction().then((res) => {
      if (!cancelled && res.ok) {
        setEmailSchedule(res.data);
        if (res.data.report_theme === "dark" || res.data.report_theme === "light") {
          setPdfTheme(res.data.report_theme);
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !confirmAction) {
        event.preventDefault();
        setMenuOpen(false);
      }
    };
    const handlePointerDown = (event: MouseEvent) => {
      if (
        menuRef.current &&
        event.target instanceof Node &&
        !menuRef.current.contains(event.target)
      ) {
        setMenuOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("mousedown", handlePointerDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("mousedown", handlePointerDown);
    };
  }, [confirmAction, menuOpen]);

  const activeSendNowInterval: ReportEmailScheduleInterval =
    activePeriod === "biweek"
      ? 14
      : activePeriod === "month"
        ? 30
        : activePeriod === "week"
          ? 7
          : emailSchedule?.interval_days ?? 7;

  const handleConfirmEmailAction = async () => {
    if (!confirmAction || submitting) return;
    setSubmitting(true);
    try {
      if (confirmAction.kind === "schedule") {
        const res = await saveReportEmailScheduleAction({
          enabled: true,
          intervalDays: confirmAction.intervalDays,
          reportTheme: pdfTheme,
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
        setConfirmAction(null);
        notify({
          id: "report-email-schedule",
          kind: "success",
          title: "Automated report emails enabled",
          message: `All Branches PDF reports will be emailed every ${res.data.interval_days} days to ${res.data.recipient_email || "your owner email"}.`,
        });
      } else if (confirmAction.kind === "disable") {
        const res = await saveReportEmailScheduleAction({
          enabled: false,
          intervalDays: emailSchedule?.interval_days ?? 7,
          reportTheme: pdfTheme,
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
        setConfirmAction(null);
        notify({
          id: "report-email-schedule",
          kind: "success",
          title: "Automated report emails turned off",
          message: "Recurring PDF report emails have been disabled.",
        });
      } else {
        const res = await sendReportEmailNowAction({
          intervalDays: confirmAction.intervalDays,
          reportTheme: pdfTheme,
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
        setConfirmAction(null);
        notify({
          id: "report-email-send-now",
          kind: "success",
          title: "PDF report email queued",
          message: `Generating past ${res.data.interval_days}-day All Branches PDF for ${res.data.recipient_email}.`,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div ref={menuRef} className="relative">
      <Button
        variant={emailSchedule?.enabled ? "accent-subtle" : "secondary"}
        size="md"
        fullWidthOnMobile
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        disabled={submitting}
        onClick={() => setMenuOpen((prev) => !prev)}
      >
        <Mail className="size-4 shrink-0" aria-hidden="true" />
        <span>
          {emailSchedule?.enabled
            ? `Email PDF (${emailSchedule.interval_days}d)`
            : "Email PDF"}
        </span>
        <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
      </Button>

      {menuOpen && (
        <div
          role="menu"
          aria-label="Email PDF report options"
          className="fixed inset-x-4 top-auto z-30 mt-2 w-auto rounded-xl border border-line bg-surface p-1.5 shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:w-72"
        >
          <div className="px-3 py-1.5 text-xs font-semibold text-muted">
            Automated All-Branches PDF
          </div>

          <div className="mb-1 flex items-center justify-between gap-2 px-3 py-1">
            <span className="text-xs font-medium text-muted">PDF theme</span>
            <div
              role="group"
              aria-label="Emailed PDF theme"
              className="inline-flex items-center gap-1 rounded-full border border-line bg-canvas p-0.5"
            >
              <Button
                variant={pdfTheme === "light" ? "primary" : "ghost"}
                size="sm"
                aria-pressed={pdfTheme === "light"}
                onClick={() => setPdfTheme("light")}
              >
                <Sun className="size-3" aria-hidden="true" />
                Light
              </Button>
              <Button
                variant={pdfTheme === "dark" ? "primary" : "ghost"}
                size="sm"
                aria-pressed={pdfTheme === "dark"}
                onClick={() => setPdfTheme("dark")}
              >
                <Moon className="size-3" aria-hidden="true" />
                Dark
              </Button>
            </div>
          </div>

          <div className="my-1 border-t border-rule" />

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
                  setMenuOpen(false);
                  setConfirmAction({ kind: "schedule", intervalDays: days });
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
              setMenuOpen(false);
              setConfirmAction({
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
                  setMenuOpen(false);
                  setConfirmAction({ kind: "disable" });
                }}
                className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-warning transition-colors hover:bg-warning/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                <span>Turn off automated emails</span>
              </button>
            </>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmAction !== null}
        title={
          confirmAction?.kind === "disable"
            ? "Turn Off Automated Report Emails"
            : confirmAction?.kind === "send_now"
              ? "Send Report PDF Now"
              : emailSchedule?.enabled
                ? "Update Report Email Schedule"
                : `Enable ${confirmAction?.intervalDays ?? 7}-Day Report Emails`
        }
        description={
          confirmAction?.kind === "disable"
            ? "SpinSense will stop sending scheduled All Branches PDF performance reports by email. You can re-enable automated emails here anytime."
            : confirmAction?.kind === "send_now"
              ? `SpinSense will generate an All Branches Landscape PDF report for the past ${confirmAction.intervalDays} days and email it to your owner account (~20-35 seconds).`
              : `SpinSense will generate an All Branches Landscape PDF report covering the past ${confirmAction?.intervalDays ?? 7} days and email it automatically every ${confirmAction?.intervalDays ?? 7} days.`
        }
        tone={confirmAction?.kind === "disable" ? "warning" : "accent"}
        confirmLabel={
          confirmAction?.kind === "disable"
            ? "Turn off"
            : confirmAction?.kind === "send_now"
              ? "Send PDF now"
              : "Confirm schedule"
        }
        loadingLabel={confirmAction?.kind === "send_now" ? "Queuing…" : "Saving…"}
        loading={submitting}
        details={
          confirmAction?.kind === "disable"
            ? [
                {
                  label: "Recipient",
                  value: emailSchedule?.recipient_email || "Confirmed owner email",
                },
              ]
            : confirmAction
              ? [
                  { label: "Scope", value: "All Branches" },
                  {
                    label: "Report window",
                    value: `Last ${confirmAction.intervalDays} Days`,
                  },
                  {
                    label: "First delivery",
                    value:
                      confirmAction.kind === "send_now"
                        ? "Queued immediately"
                        : `In ${confirmAction.intervalDays} days`,
                  },
                  { label: "Summary mode", value: "Standard" },
                  {
                    label: "PDF theme",
                    value: pdfTheme === "light" ? "Light sheet" : "Dark sheet",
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
          if (!submitting) {
            setConfirmAction(null);
          }
        }}
      />
    </div>
  );
}
