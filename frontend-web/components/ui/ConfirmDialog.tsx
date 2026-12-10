"use client";

import React, { useEffect, useId, useRef } from "react";
import { AlertTriangle, CheckCircle2, X } from "lucide-react";
import { Button, type ButtonVariant } from "./Button";
import { Heading } from "./Typography";

export type ConfirmDialogTone = "accent" | "warning" | "destructive";

export interface ConfirmDialogDetail {
  label: string;
  value: string;
  mono?: boolean;
}

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: ConfirmDialogTone;
  icon?: React.ReactNode;
  details?: ConfirmDialogDetail[];
  loading?: boolean;
  loadingLabel?: string;
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

const TONE_STYLES: Record<
  ConfirmDialogTone,
  {
    dialogBorderClass: string;
    iconWrapClass: string;
    confirmVariant: ButtonVariant;
  }
> = {
  accent: {
    dialogBorderClass: "border-line",
    iconWrapClass: "border-accent/40 bg-accent/10 text-accent",
    confirmVariant: "primary",
  },
  warning: {
    dialogBorderClass: "border-warning/40",
    iconWrapClass: "border-warning/40 bg-warning/10 text-warning",
    confirmVariant: "primary",
  },
  destructive: {
    dialogBorderClass: "border-negative/40",
    iconWrapClass: "border-negative/40 bg-negative/10 text-negative",
    confirmVariant: "destructive",
  },
};

/**
 * Reusable Top-Layer confirmation dialog replacing browser confirm popups.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = "Cancel",
  tone = "accent",
  icon,
  details,
  loading = false,
  loadingLabel,
  confirmDisabled = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!dialog.open && typeof dialog.showModal === "function") {
        dialog.showModal();
      }
    } else if (dialog.open && typeof dialog.close === "function") {
      dialog.close();
    }
  }, [open]);

  if (!open) return null;

  const toneStyle = TONE_STYLES[tone];
  const renderedIcon =
    icon ??
    (tone === "accent" ? (
      <CheckCircle2 className="size-5 shrink-0" aria-hidden="true" />
    ) : (
      <AlertTriangle className="size-5 shrink-0" aria-hidden="true" />
    ));

  return (
    <dialog
      ref={dialogRef}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!loading) {
          onCancel();
        }
      }}
      onClick={(event) => {
        event.stopPropagation();
        if (!loading && event.target === dialogRef.current) {
          onCancel();
        }
      }}
      className={`fixed inset-0 z-50 m-auto flex max-h-dvh w-11/12 max-w-md flex-col overflow-hidden rounded-xl border ${toneStyle.dialogBorderClass} bg-surface p-0 text-ink shadow-2xl backdrop:bg-canvas/85`}
    >
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-rule px-5 py-4">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <div
            className={`flex size-10 shrink-0 items-center justify-center rounded-lg border ${toneStyle.iconWrapClass}`}
          >
            {renderedIcon}
          </div>
          <Heading
            as="h3"
            preset="sectionTitle"
            id={titleId}
            className="min-w-0 flex-1 break-words"
          >
            {title}
          </Heading>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={loading}
          onClick={onCancel}
          aria-label={`Close ${title}`}
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
        <p id={descId} className="break-words text-sm leading-relaxed text-muted">
          {description}
        </p>

        {details && details.length > 0 && (
          <dl className="grid grid-cols-1 gap-x-4 gap-y-2.5 rounded-lg border border-rule bg-raised/40 p-3.5 sm:grid-cols-2">
            {details.map((item) => (
              <div key={item.label} className="min-w-0">
                <dt className="text-xs text-muted">{item.label}</dt>
                <dd
                  className={`mt-0.5 break-words text-sm font-semibold text-ink ${
                    item.mono ? "font-mono tabular-nums" : "tabular-nums"
                  }`}
                >
                  {item.value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </div>

      <div className="flex shrink-0 flex-col-reverse gap-2.5 border-t border-rule px-5 py-4 sm:flex-row sm:justify-end">
        <Button
          type="button"
          variant="subtle"
          size="sm"
          fullWidthOnMobile
          disabled={loading}
          onClick={onCancel}
        >
          {cancelLabel}
        </Button>
        <Button
          type="button"
          variant={toneStyle.confirmVariant}
          size="sm"
          fullWidthOnMobile
          loading={loading}
          loadingLabel={loadingLabel}
          disabled={confirmDisabled || loading}
          onClick={onConfirm}
        >
          {confirmLabel}
        </Button>
      </div>
    </dialog>
  );
}
