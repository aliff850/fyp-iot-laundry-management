"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Clock, RefreshCw, WashingMachine, XCircle } from "lucide-react";
import {
  confirmPublicDemoCheckoutAction,
  fetchPublicDemoCheckoutAction,
} from "@/app/demo/checkout/[token]/actions";
import { Button, StatusBadge, type StatusBadgeTone } from "@/components/ui";
import { useActionToast } from "@/components/workspace/common/ActionToastContext";
import type { PublicDemoCheckout } from "@/lib/demo-checkout";

export interface PublicDemoCheckoutClientProps {
  token: string;
  initialCheckout: PublicDemoCheckout;
}

function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.floor(remainingMs / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function resolveStatusDisplay(
  checkout: PublicDemoCheckout,
  locallyExpired: boolean,
): { label: string; tone: StatusBadgeTone } {
  if (checkout.status === "confirmed") {
    if (checkout.command_status === "succeeded") {
      return {
        label: checkout.machine_state === "running" ? "Wash in progress" : "Washer started",
        tone: "positive",
      };
    }
    if (
      checkout.command_status === "failed" ||
      checkout.command_status === "expired" ||
      checkout.command_status === "unknown"
    ) {
      return { label: `Start ${checkout.command_status}`, tone: "negative" };
    }
    return { label: "Starting washer", tone: "warning" };
  }
  if (checkout.status === "cancelled") {
    return { label: "Cancelled", tone: "neutral" };
  }
  if (checkout.status === "expired" || locallyExpired) {
    return { label: "Expired", tone: "negative" };
  }
  return { label: "Awaiting confirmation", tone: "warning" };
}

function startStatusDescription(checkout: PublicDemoCheckout): string {
  if (checkout.command_status === "succeeded") {
    if (checkout.machine_state === "running" && checkout.remaining_seconds !== null) {
      return `Running (${checkout.remaining_seconds}s remaining)`;
    }
    return "Started on machine";
  }
  if (
    checkout.command_status === "failed" ||
    checkout.command_status === "expired" ||
    checkout.command_status === "unknown"
  ) {
    return checkout.command_reason
      ? `${checkout.command_status} (${checkout.command_reason})`
      : checkout.command_status;
  }
  if (checkout.command_status === "dispatched") {
    return "Sent to branch gateway";
  }
  return "Queued for branch gateway";
}

export function PublicDemoCheckoutClient({
  token,
  initialCheckout,
}: PublicDemoCheckoutClientProps) {
  const { notify } = useActionToast();
  const [checkout, setCheckout] = useState<PublicDemoCheckout>(initialCheckout);
  const [submitting, setSubmitting] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const toastId = `public-demo-checkout-${token.slice(0, 12)}`;

  const expiresAtMs = useMemo(() => Date.parse(checkout.expires_at), [checkout.expires_at]);
  const remainingMs = Number.isFinite(expiresAtMs) ? Math.max(0, expiresAtMs - nowMs) : 0;
  const locallyExpired =
    checkout.status === "awaiting_demo_payment" &&
    Number.isFinite(expiresAtMs) &&
    remainingMs <= 0;

  useEffect(() => {
    if (checkout.status !== "awaiting_demo_payment" || !Number.isFinite(expiresAtMs)) {
      return;
    }
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [checkout.status, expiresAtMs]);

  const shouldPoll =
    (checkout.status === "awaiting_demo_payment" && !locallyExpired) ||
    (checkout.status === "confirmed" &&
      (checkout.command_status === null ||
        checkout.command_status === "queued" ||
        checkout.command_status === "dispatched" ||
        checkout.machine_state === "running"));

  useEffect(() => {
    if (!shouldPoll) return;
    const intervalMs = checkout.status === "confirmed" && checkout.command_status !== "succeeded" ? 1500 : 3000;
    const timer = window.setInterval(async () => {
      const res = await fetchPublicDemoCheckoutAction(token);
      if (res.kind === "ready") {
        setCheckout(res.checkout);
      }
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [shouldPoll, checkout.status, checkout.command_status, token]);

  async function handleConfirm() {
    if (submitting || checkout.status !== "awaiting_demo_payment" || locallyExpired) {
      return;
    }
    setSubmitting(true);
    notify({
      id: toastId,
      kind: "info",
      title: "Confirming checkout",
      message: `Sending start request to ${checkout.machine_label}…`,
    });

    try {
      const res = await confirmPublicDemoCheckoutAction(token);
      if (res.kind === "ready") {
        setCheckout(res.checkout);
        notify({
          id: toastId,
          kind: "success",
          title: "Payment simulated",
          message: `Start command queued for ${res.checkout.machine_label}.`,
        });
        return;
      }
      if (res.kind === "rejected" || res.kind === "unavailable") {
        const refreshed = await fetchPublicDemoCheckoutAction(token);
        if (refreshed.kind === "ready") {
          setCheckout(refreshed.checkout);
        }
        notify({
          id: toastId,
          kind: "error",
          title: "Could not start washer",
          message: res.message,
        });
        return;
      }
      notify({
        id: toastId,
        kind: "error",
        title: "Checkout unavailable",
        message: "This checkout link is no longer valid.",
      });
    } finally {
      setSubmitting(false);
    }
  }

  const statusDisplay = resolveStatusDisplay(checkout, locallyExpired);

  return (
    <main className="flex min-h-screen w-full items-center justify-center bg-canvas px-4 py-6 sm:py-10">
      <section className="w-full max-w-md space-y-5 rounded-xl border border-line bg-surface p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule pb-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-rule bg-raised text-accent">
              <WashingMachine className="size-5" aria-hidden="true" />
            </span>
            <h1 className="truncate text-lg font-extrabold tracking-tight text-ink sm:text-xl">
              Washer Checkout
            </h1>
          </div>
          <StatusBadge tone={statusDisplay.tone}>{statusDisplay.label}</StatusBadge>
        </div>

        <div
          role="note"
          className="rounded-lg border border-rule bg-raised px-3.5 py-2.5 text-xs leading-relaxed text-muted"
        >
          Demo checkout only — no bank, card, or e-wallet funds are collected.
        </div>

        <dl className="grid grid-cols-1 gap-3.5 rounded-xl border border-rule bg-canvas p-4 sm:grid-cols-2">
          <div className="min-w-0">
            <dt className="text-xs text-faint">Branch</dt>
            <dd className="mt-0.5 truncate text-sm font-semibold text-ink">
              {checkout.branch_name}
            </dd>
          </div>

          <div className="min-w-0">
            <dt className="text-xs text-faint">Machine</dt>
            <dd className="mt-0.5 truncate text-sm font-semibold text-ink">
              {checkout.machine_label}
            </dd>
          </div>

          <div className="min-w-0">
            <dt className="text-xs text-faint">Selected program</dt>
            <dd className="mt-0.5 truncate text-sm font-semibold text-ink">
              {checkout.program_name}
            </dd>
          </div>

          <div className="min-w-0">
            <dt className="text-xs text-faint">Simulated amount</dt>
            <dd className="mt-0.5 text-lg font-bold text-ink tabular-nums">
              RM {checkout.price_myr}
            </dd>
          </div>

          {checkout.status === "awaiting_demo_payment" && !locallyExpired && (
            <div className="min-w-0 sm:col-span-2">
              <dt className="text-xs text-faint">Session expires in</dt>
              <dd className="mt-0.5 inline-flex items-center gap-1.5 text-sm font-medium text-warning tabular-nums">
                <Clock className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{formatCountdown(remainingMs)}</span>
              </dd>
            </div>
          )}

          {checkout.status === "confirmed" && (
            <div className="min-w-0 sm:col-span-2">
              <dt className="text-xs text-faint">Machine start status</dt>
              <dd className="mt-0.5 flex items-center gap-2 text-sm font-medium text-ink tabular-nums">
                {checkout.command_status === "succeeded" ? (
                  <CheckCircle2 className="size-4 shrink-0 text-positive" aria-hidden="true" />
                ) : checkout.command_status === "failed" ||
                  checkout.command_status === "expired" ||
                  checkout.command_status === "unknown" ? (
                  <XCircle className="size-4 shrink-0 text-negative" aria-hidden="true" />
                ) : (
                  <RefreshCw className="size-4 shrink-0 animate-spin text-warning" aria-hidden="true" />
                )}
                <span className="min-w-0 break-words">{startStatusDescription(checkout)}</span>
              </dd>
            </div>
          )}
        </dl>

        {checkout.status === "awaiting_demo_payment" && !locallyExpired ? (
          <Button
            type="button"
            variant="primary"
            size="md"
            disabled={submitting}
            onClick={() => void handleConfirm()}
            className="min-h-11 w-full"
          >
            {submitting ? "Starting washer…" : "Simulate Payment & Start Washer"}
          </Button>
        ) : checkout.status === "confirmed" ? (
          <div className="rounded-lg border border-rule bg-raised px-4 py-3 text-center text-xs text-muted">
            {checkout.command_status === "succeeded"
              ? "Your wash cycle is underway. You can check progress on the machine display."
              : "Waiting for the branch gateway to start the machine."}
          </div>
        ) : (
          <div className="rounded-lg border border-rule bg-raised px-4 py-3 text-center text-xs text-muted">
            Select a program on the machine screen to generate a fresh checkout QR code.
          </div>
        )}
      </section>
    </main>
  );
}
