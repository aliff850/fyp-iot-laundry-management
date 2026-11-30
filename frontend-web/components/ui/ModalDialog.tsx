"use client";

import React, { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import { Button } from "./Button";
import { Heading } from "./Typography";

export type ModalDialogSize = "md" | "lg" | "xl" | "2xl";

const SIZE_CLASSES: Record<ModalDialogSize, string> = {
  md: "max-w-lg",
  lg: "max-w-xl",
  xl: "max-w-3xl",
  "2xl": "max-w-5xl",
};

export interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  size?: ModalDialogSize;
  hideCloseButton?: boolean;
  headerActions?: React.ReactNode;
  footer?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}

export function ModalDialog({
  open,
  onClose,
  title,
  size = "lg",
  hideCloseButton = false,
  headerActions,
  footer,
  children,
  className = "",
}: ModalDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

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

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          onClose();
        }
      }}
      className={`fixed inset-0 z-50 m-auto flex max-h-dvh w-11/12 ${SIZE_CLASSES[size]} flex-col overflow-hidden rounded-xl border border-line bg-surface p-0 text-ink shadow-2xl backdrop:bg-canvas/80 ${className}`.trim()}
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-rule px-5 py-4 sm:px-6">
        <Heading as="h2" preset="sectionTitle" id={titleId} className="truncate">
          {title}
        </Heading>
        <div className="flex shrink-0 items-center gap-2">
          {headerActions}
          {!hideCloseButton && (
            <Button
              variant="ghost"
              size="icon"
              onClick={onClose}
              aria-label={`Close ${title}`}
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6 sm:py-5">
        {children}
      </div>

      {footer && (
        <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-rule px-5 py-4 sm:flex-row sm:items-center sm:justify-end sm:px-6">
          {footer}
        </div>
      )}
    </dialog>
  );
}
