"use client";

import React, { useEffect } from "react";
import { AlertTriangle, ArrowRight } from "lucide-react";
import type { BranchOverviewIncident } from "@/lib/auth/business";
import { LinkButton } from "@/components/ui";

const INCIDENTS_BANNER_EVENT = "spinsense-incidents-banner-change";

export interface ActiveIncidentsBannerProps {
  branchId: string;
  incidents?: BranchOverviewIncident[];
  totalCount?: number;
}

/**
 * Compact sticky indicator positioned above the branch workspace header when active incidents exist.
 */
export function ActiveIncidentsBanner({
  branchId,
  incidents = [],
  totalCount,
}: ActiveIncidentsBannerProps) {
  const effectiveTotal =
    typeof totalCount === "number" ? totalCount : incidents.length;

  useEffect(() => {
    if (effectiveTotal <= 0) return;
    window.dispatchEvent(new Event(INCIDENTS_BANNER_EVENT));
    return () => {
      window.dispatchEvent(new Event(INCIDENTS_BANNER_EVENT));
    };
  }, [effectiveTotal]);

  if (effectiveTotal <= 0) return null;

  const hasCritical = incidents.some((inc) => inc.severity === "critical");
  const containerTone = hasCritical
    ? "border-negative/50"
    : "border-warning/50";
  const washTone = hasCritical ? "bg-negative/10" : "bg-warning/10";
  const iconTone = hasCritical ? "text-negative" : "text-warning";
  const countLabel =
    effectiveTotal === 1
      ? "1 active incident"
      : `${effectiveTotal} active incidents`;

  return (
    <div
      role="alert"
      data-active-incidents-banner="true"
      aria-label="Active branch incidents"
      className={`sticky top-18 z-20 w-full rounded-xl border bg-surface shadow-lg md:top-21 ${containerTone}`}
    >
      <div
        className={`flex flex-col gap-2.5 rounded-xl px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between ${washTone}`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <AlertTriangle
            className={`size-4 shrink-0 ${iconTone}`}
            aria-hidden="true"
          />
          <span className="truncate text-sm font-semibold tabular-nums text-ink">
            {countLabel}
          </span>
        </div>

        <LinkButton
          href={`/branches/${branchId}/incidents`}
          variant="primary"
          size="sm"
          fullWidthOnMobile
          className="shrink-0"
        >
          <span>View All Incidents</span>
          <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
        </LinkButton>
      </div>
    </div>
  );
}
