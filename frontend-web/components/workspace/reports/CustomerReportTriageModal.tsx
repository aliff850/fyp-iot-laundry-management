"use client";

import React, { useEffect, useState, useTransition } from "react";
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  Mail,
  MessageSquare,
  Phone,
  Search,
  User,
  X,
  XCircle,
} from "lucide-react";
import type {
  CustomerReportItem,
  CustomerReportsSummary,
} from "@/lib/auth/business";
import {
  executeInvestigateReport,
  executeResolveReport,
} from "@/app/branches/[branchId]/customer-reports/actions";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import { formatMytDateTime } from "@/lib/formatDate";
import {
  buildCustomerReportFollowUpMessage,
  buildWhatsAppChatUrl,
} from "@/lib/whatsapp";
import { Button, Input, Textarea, buttonClasses } from "@/components/ui";

export type ReportsOperatorRole =
  | "owner"
  | "branch_manager"
  | "machine_maintenance";

interface CustomerReportTriageModalProps {
  report: CustomerReportItem;
  branchId: string;
  userRole?: ReportsOperatorRole;
  onClose: () => void;
  onReportUpdated: (
    updatedReport: CustomerReportItem,
    updatedSummary: CustomerReportsSummary
  ) => void;
}

export function resolveReporterContactKind(
  report: Pick<CustomerReportItem, "reporter_contact" | "reporter_contact_type">,
): "email" | "phone" | null {
  const value = (report.reporter_contact ?? "").trim();
  if (!value) return null;
  if (report.reporter_contact_type === "email") return "email";
  if (report.reporter_contact_type === "phone") return "phone";
  return value.includes("@") ? "email" : "phone";
}

export function CustomerReportTriageModal({
  report,
  branchId,
  userRole = "owner",
  onClose,
  onReportUpdated,
}: CustomerReportTriageModalProps) {
  const { notify } = useActionToast();
  const [isPending, startTransition] = useTransition();
  const [notes, setNotes] = useState(report.investigation_notes ?? "");
  const [resolutionReason, setResolutionReason] = useState(
    report.resolution_reason ?? ""
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isPending) onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose, isPending]);

  const isClosed = report.status === "resolved" || report.status === "dismissed";

  const formatActorRole = (role: string) => {
    if (role === "owner") return "Owner";
    if (role === "branch_manager") return "Branch Manager";
    if (role === "machine_maintenance") return "Machine Maintenance";
    if (role === "lpg_maintenance") return "LPG Maintenance";
    if (role === "customer") return "Customer";
    return role.replace("_", " ");
  };

  const getStatusBadge = (status: CustomerReportItem["status"]) => {
    if (status === "received") {
      return {
        wrapper: "border-warning/40 bg-warning/10 text-warning",
        dot: "bg-warning",
        label: "Needs Triage",
      };
    }
    if (status === "investigating") {
      return {
        wrapper: "border-accent/40 bg-accent/15 text-ink",
        dot: "bg-accent",
        label: "Investigating",
      };
    }
    if (status === "resolved") {
      return {
        wrapper: "border-positive/30 bg-positive/10 text-positive",
        dot: "bg-positive",
        label: "Resolved",
      };
    }
    return {
      wrapper: "border-rule bg-raised text-muted",
      dot: "bg-muted",
      label: "Dismissed",
    };
  };

  const statusBadge = getStatusBadge(report.status);
  const contactKind = resolveReporterContactKind(report);
  const whatsAppUrl =
    contactKind === "phone"
      ? buildWhatsAppChatUrl(
          report.reporter_contact,
          buildCustomerReportFollowUpMessage({
            id: report.id,
            reference_code: report.reference_code,
            asset_name: report.asset_name,
            status: report.status,
            resolution_reason:
              resolutionReason.trim() || report.resolution_reason,
          }),
        )
      : null;

  const toastId = `customer-report-${report.id}`;

  const handleInvestigateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    notify({
      id: toastId,
      kind: "info",
      title: "Saving triage notes",
      message: `Updating ticket #${report.id}…`,
    });

    startTransition(async () => {
      const res = await executeInvestigateReport(
        branchId,
        report.id,
        notes
      );
      if (!res.success) {
        notify({
          id: toastId,
          kind: "error",
          title: "Triage update failed",
          message: res.message || "Unable to save investigation details.",
        });
      } else if (res.report && res.summary) {
        notify({
          id: toastId,
          kind: "success",
          title: "Investigation updated",
          message: "Investigation notes saved and ticket marked as investigating.",
        });
        onReportUpdated(res.report, res.summary);
      }
    });
  };

  const handleResolveAction = (action: "resolve" | "dismiss") => {
    notify({
      id: toastId,
      kind: "info",
      title: action === "dismiss" ? "Dismissing ticket" : "Resolving ticket",
      message: `Closing ticket #${report.id}…`,
    });

    startTransition(async () => {
      const res = await executeResolveReport(
        branchId,
        report.id,
        action,
        resolutionReason
      );
      if (!res.success) {
        notify({
          id: toastId,
          kind: "error",
          title: action === "dismiss" ? "Dismiss failed" : "Resolve failed",
          message: res.message || `Unable to ${action} report.`,
        });
      } else if (res.report && res.summary) {
        const notif = res.customer_notification;
        const baseMessage = `Customer report ${report.reference_code || `#${report.id}`} has been ${action === "dismiss" ? "dismissed" : "resolved"}.`;
        const notifSuffix =
          notif && notif.status !== "skipped_no_contact"
            ? ` ${notif.detail}`
            : "";
        notify({
          id: toastId,
          kind: notif?.status === "failed" ? "info" : "success",
          title: action === "dismiss" ? "Ticket dismissed" : "Ticket resolved",
          message: `${baseMessage}${notifSuffix}`,
        });
        onReportUpdated(res.report, res.summary);
        onClose();
      }
    });
  };

  const formatTimestamp = (iso: string) => {
    return formatMytDateTime(iso, iso);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-canvas/80 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="triage-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isPending) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-2xl">
        {/* Top Modal Header */}
        <div className="flex items-start justify-between gap-4 border-b border-rule px-5 py-4 sm:px-6">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-lg border border-rule bg-raised/80 px-2 py-0.5 text-xs font-semibold text-ink tabular-nums">
                #{report.id}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-xs font-medium ${statusBadge.wrapper}`}
              >
                <span
                  className={`size-1.5 rounded-full ${statusBadge.dot}`}
                  aria-hidden="true"
                />
                <span>{statusBadge.label}</span>
              </span>
              <span className="rounded-lg border border-rule bg-raised px-2 py-0.5 text-xs font-medium text-muted">
                Acting as: {formatActorRole(userRole)}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <h2
                id="triage-modal-title"
                className="text-base font-semibold leading-snug text-ink"
              >
                {report.asset_name}
              </h2>
              <span className="inline-flex items-center gap-1 rounded-lg border border-warning/30 bg-warning/10 px-2 py-0.5 text-xs font-semibold text-warning">
                <AlertCircle className="size-3 shrink-0 text-warning" aria-hidden="true" />
                <span>{report.category}</span>
              </span>
            </div>
          </div>

          <Button
            variant="ghost"
            size="icon"
            disabled={isPending}
            onClick={onClose}
            aria-label="Close support ticket modal"
          >
            <X className="size-4" aria-hidden="true" />
          </Button>
        </div>

        {/* Scrollable Modal Body */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5 sm:px-6">
          {/* Customer Report Observation Summary */}
          <div className="space-y-3.5 rounded-lg border border-rule bg-raised/35 p-4">
            {/* Complaint header and timestamp */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule pb-2.5">
              <span className="flex items-center gap-1.5 text-sm font-semibold leading-snug text-ink">
                <MessageSquare className="size-4 text-accent" aria-hidden="true" />
                <span>Customer Complaint</span>
              </span>
              <div className="flex items-center gap-1.5 text-xs text-muted">
                <Calendar className="size-3.5 text-faint" aria-hidden="true" />
                <span>Reported:</span>
                <span className="font-medium text-ink tabular-nums">
                  {formatTimestamp(report.created_at)}
                </span>
              </div>
            </div>

            {/* Complaint quote */}
            <p className="text-sm leading-normal text-ink">
              &ldquo;{report.description}&rdquo;
            </p>

            {/* Reporter Contact Info */}
            <div className="flex flex-col gap-2.5 border-t border-rule pt-2.5 text-xs text-muted sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5">
                <div className="flex items-center gap-1.5">
                  <User className="size-3.5 text-faint" aria-hidden="true" />
                  <span>Reporter:</span>
                  <span className="font-medium text-ink">
                    {report.reporter_name?.trim() || "Anonymous"}
                  </span>
                </div>
                {contactKind === "email" ? (
                  <div className="flex items-center gap-1.5">
                    <Mail className="size-3.5 text-faint" aria-hidden="true" />
                    <span>Email:</span>
                    <span className="font-medium text-ink">{report.reporter_contact}</span>
                  </div>
                ) : contactKind === "phone" ? (
                  <div className="flex items-center gap-1.5">
                    <Phone className="size-3.5 text-faint" aria-hidden="true" />
                    <span>Phone:</span>
                    <span className="font-medium text-ink tabular-nums">
                      {report.reporter_contact}
                    </span>
                  </div>
                ) : null}
              </div>

              {whatsAppUrl ? (
                <a
                  href={whatsAppUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={buttonClasses({
                    variant: "positive-subtle",
                    size: "sm",
                    fullWidthOnMobile: true,
                    asLink: true,
                  })}
                >
                  <MessageSquare className="size-3.5" aria-hidden="true" />
                  <span>Message on WhatsApp</span>
                </a>
              ) : null}
            </div>
          </div>

          {/* Step 1: Investigation Notes */}
          <form onSubmit={handleInvestigateSubmit} className="space-y-3 rounded-xl border border-line bg-surface p-4">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold leading-snug text-ink">
                <Search className="size-4 text-accent" aria-hidden="true" />
                <span>1. Investigation &amp; Maintenance Triage</span>
              </h3>
            </div>

            <Textarea
              id="investigation-notes"
              aria-label="Investigation notes"
              rows={3}
              disabled={isPending}
              value={notes}
              onChange={e => setNotes(e.target.value)}
              placeholder="Record inspection findings, customer follow-up, or corrective steps..."
            />

            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button variant="secondary" size="sm" fullWidthOnMobile className="shrink-0"
                type="submit"
                disabled={isPending}
              >
                <span>Save &amp; Mark Investigating</span>
              </Button>
            </div>
          </form>

          {/* Step 2: Resolution or Dismissal with Reason */}
          <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold leading-snug text-ink">
                <CheckCircle2
                  className="size-4 text-positive"
                  aria-hidden="true"
                />
                <span>2. Close Support Ticket (Resolve or Dismiss)</span>
              </h3>
            </div>

            <div className="space-y-1.5">
              <Input
                id="resolution-reason"
                aria-label="Resolution or dismissal reason"
                type="text"
                disabled={isPending}
                value={resolutionReason}
                onChange={e => setResolutionReason(e.target.value)}
                placeholder="Resolution or dismissal reason (required to close)..."
              />
              <p className="text-xs leading-normal text-faint">
                Closing a customer report records the support outcome and does not override active edge hardware telemetry.
              </p>
              {report.can_notify_customer && contactKind === "email" && (
                <p className="text-xs leading-normal text-accent">
                  Closing this ticket will send a SpinSense email update to the customer.
                </p>
              )}
              {report.can_notify_customer && contactKind === "phone" && (
                <p className="text-xs leading-normal text-accent">
                  Phone follow-up is manual — use Message on WhatsApp above to notify the customer.
                </p>
              )}
            </div>

            <div className="flex flex-col-reverse gap-2.5 pt-1 sm:flex-row sm:items-center sm:justify-end">
              <Button
                variant="subtle"
                size="sm"
                fullWidthOnMobile
                disabled={isPending}
                onClick={() => handleResolveAction("dismiss")}
              >
                <XCircle className="size-3.5" aria-hidden="true" />
                <span>Dismiss Report</span>
              </Button>

              <Button
                variant="primary"
                size="sm"
                fullWidthOnMobile
                disabled={isPending}
                onClick={() => handleResolveAction("resolve")}
              >
                <CheckCircle2 className="size-3.5" aria-hidden="true" />
                <span>{isClosed && report.status === "resolved" ? "Update Resolution" : "Resolve Issue"}</span>
              </Button>
            </div>
          </div>

          {/* Audit History Timeline */}
          <div className="space-y-2.5 rounded-lg border border-rule bg-raised/20 p-4">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold leading-snug text-ink">
              <Clock className="size-4 text-faint" aria-hidden="true" />
              <span>Ticket Activity History</span>
            </h3>

            <ol className="space-y-2.5 border-l border-line pl-3.5">
              {report.history.map(item => (
                <li key={item.id} className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold capitalize text-ink">
                        {item.action}
                      </span>
                      <span className="rounded-lg border border-rule bg-surface px-1.5 py-0.5 text-xs font-normal text-muted">
                        {formatActorRole(item.actor_role)}
                      </span>
                    </div>
                    <span className="text-xs text-faint tabular-nums">
                      {formatTimestamp(item.timestamp)}
                    </span>
                  </div>
                  <p className="text-sm leading-normal text-muted">{item.note}</p>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}
