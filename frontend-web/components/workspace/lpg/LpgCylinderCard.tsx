"use client";

import React from "react";
import { AlertTriangle, ArrowRight, SlidersHorizontal, Wrench } from "lucide-react";
import type {
  LpgAlertSettings,
  SafetyNodeDevice,
  SafetyNodeObservation,
  SafetyNodeValues,
} from "@/lib/auth/business";
import { formatMytDateTime } from "@/lib/formatDate";
import { Button, LinkButton, StatusBadge, type StatusBadgeTone } from "@/components/ui";

export interface LpgCylinderCardProps {
  device: SafetyNodeDevice;
  branchId?: string;
  alertSettings?: LpgAlertSettings | null;
  onOpenDetails?: (device: SafetyNodeDevice) => void;
}

function formatNumber(value: number | null | undefined, digits = 0): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return value.toLocaleString("en-GB", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

function formatLastSample(observation: SafetyNodeObservation | null): string {
  if (!observation) return "—";
  if (!observation.sample_at) return "Time unknown";
  return formatMytDateTime(observation.sample_at, "Time unknown");
}

function ProgressBarSvg({
  percent,
  weightKg,
  warnKg,
  critKg,
}: {
  percent: number;
  weightKg?: number | null;
  warnKg?: number | null;
  critKg?: number | null;
}) {
  const safePercent = Number.isFinite(percent) ? percent : 0;
  const clamped = Math.round(Math.max(0, Math.min(100, safePercent)));
  const hasWeightThresholds =
    (typeof warnKg === "number" && Number.isFinite(warnKg)) ||
    (typeof critKg === "number" && Number.isFinite(critKg));
  const hasWeight = typeof weightKg === "number" && Number.isFinite(weightKg);

  let fillClass: string;
  if (hasWeightThresholds && hasWeight) {
    if (typeof critKg === "number" && Number.isFinite(critKg) && weightKg <= critKg) {
      fillClass = "fill-negative";
    } else if (typeof warnKg === "number" && Number.isFinite(warnKg) && weightKg <= warnKg) {
      fillClass = "fill-warning";
    } else {
      fillClass = "fill-positive";
    }
  } else {
    fillClass =
      safePercent < 5
        ? "fill-negative"
        : safePercent < 15
          ? "fill-warning"
          : "fill-positive";
  }

  return (
    <svg
      viewBox="0 0 100 4"
      preserveAspectRatio="none"
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuetext={`${safePercent.toFixed(1)}%`}
      aria-label="Reported fuel level"
      className="block h-1.5 w-full overflow-hidden rounded-full"
    >
      <rect x="0" y="0" width="100" height="4" rx="2" className="fill-surface" />
      {clamped > 0 && (
        <rect x="0" y="0" width={clamped} height="4" rx="2" className={fillClass} />
      )}
    </svg>
  );
}

interface GasDisplayState {
  ppmText: string;
  ppmValueClass: string;
  statusText: string;
  statusClass: string;
}

function resolveGasDisplay(
  gasInfo: SafetyNodeDevice["gas_interpretation"],
  observation: SafetyNodeObservation | null,
  isFresh: boolean,
  estPpm: number | null,
): GasDisplayState {
  if (!isFresh) {
    return {
      ppmText: "—",
      ppmValueClass: "text-muted",
      statusText: observation ? "Offline" : "—",
      statusClass: "text-muted",
    };
  }

  if (!gasInfo?.ppm_calibrated) {
    if (gasInfo?.gas_condition === "out_of_range") {
      return {
        ppmText: "—",
        ppmValueClass: "text-muted",
        statusText: "Out of range",
        statusClass: "text-warning",
      };
    }
    return {
      ppmText: "Baseline needed",
      ppmValueClass: "text-warning",
      statusText: "Uncalibrated",
      statusClass: "text-muted",
    };
  }

  if (estPpm === null) {
    const outOfRange = gasInfo.gas_condition === "out_of_range";
    return {
      ppmText: "—",
      ppmValueClass: "text-muted",
      statusText: outOfRange ? "Out of range" : "Unavailable",
      statusClass: outOfRange ? "text-warning" : "text-muted",
    };
  }

  const ppmText = `${formatNumber(estPpm, estPpm < 100 ? 1 : 0)} ppm`;
  switch (gasInfo.gas_condition) {
    case "critical":
      return {
        ppmText,
        ppmValueClass: "text-negative",
        statusText: "Critical",
        statusClass: "text-negative",
      };
    case "warning":
      return {
        ppmText,
        ppmValueClass: "text-warning",
        statusText: "Elevated",
        statusClass: "text-warning",
      };
    case "normal":
      return {
        ppmText,
        ppmValueClass: "text-ink",
        statusText: "Normal",
        statusClass: "text-positive",
      };
    case "out_of_range":
      return {
        ppmText,
        ppmValueClass: "text-warning",
        statusText: "Out of range",
        statusClass: "text-warning",
      };
    default:
      return {
        ppmText,
        ppmValueClass: "text-ink",
        statusText: "Unavailable",
        statusClass: "text-muted",
      };
  }
}

function resolveStatusBadge(operatingMode: string): {
  label: string;
  tone: StatusBadgeTone;
  isMaintenance: boolean;
} {
  switch (operatingMode) {
    case "maintenance":
      return { label: "Maintenance", tone: "warning", isMaintenance: true };
    case "low":
      return { label: "Low — Replace soon", tone: "warning", isMaintenance: false };
    case "online":
      return { label: "Online", tone: "positive", isMaintenance: false };
    default:
      return { label: "Offline", tone: "neutral", isMaintenance: false };
  }
}

export function LpgCylinderCard({
  device,
  branchId,
  alertSettings,
  onOpenDetails,
}: LpgCylinderCardProps) {
  const observation = device.observation;
  const isFresh = observation?.freshness === "fresh";
  const isMaintenance = Boolean(
    device.operating_mode === "maintenance" ||
      device.maintenance_mode ||
      device.status === "maintenance",
  );
  const maintSession = device.maintenance_session ?? null;
  const isTankSwapSession =
    !maintSession?.session_kind || maintSession.session_kind === "tank_swap";

  const readMetric = (key: keyof SafetyNodeValues): number | null => {
    if (!isFresh || !observation) return null;
    const raw = observation.values[key];
    return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
  };

  const percent = readMetric("lpg_percent");
  const validPercent = percent !== null;

  const gasInfo = device.gas_interpretation;
  const estPpm =
    readMetric("estimated_ppm") ??
    (isFresh &&
    typeof gasInfo?.estimated_ppm === "number" &&
    Number.isFinite(gasInfo.estimated_ppm)
      ? gasInfo.estimated_ppm
      : null);

  const gasDisplay = resolveGasDisplay(gasInfo, observation, isFresh, estPpm);
  const tempVal = readMetric("temperature");
  const humVal = readMetric("humidity");

  const operatingMode =
    device.operating_mode ??
    (isMaintenance
      ? "maintenance"
      : isFresh && validPercent && percent < 15
        ? "low"
        : isFresh
          ? "online"
          : "offline");

  const activeIncidentsCount =
    typeof device.active_incidents_count === "number"
      ? device.active_incidents_count
      : 0;
  const incidentsHref = branchId
    ? `/branches/${encodeURIComponent(branchId)}/incidents`
    : null;

  const statusBadge = resolveStatusBadge(operatingMode);

  const renderMetricPair = (
    label: string,
    key: keyof SafetyNodeValues,
    unit: string,
    digits: number,
  ) => {
    const measured = readMetric(key);
    return (
      <div className="min-w-0">
        <dt className="truncate text-xs leading-normal text-muted">{label}</dt>
        <dd className="mt-1 text-sm font-semibold leading-normal tabular-nums text-ink">
          {formatNumber(measured, digits)}
          {measured === null ? "" : unit}
        </dd>
      </div>
    );
  };

  return (
    <article
      aria-label={`${device.label} (${statusBadge.label})`}
      className="group flex min-w-0 w-full flex-col gap-4 rounded-xl border border-line bg-surface p-4 sm:p-5 md:p-6"
    >
      {/* Tier 1: Node Identity & Status Badge */}
      <div className="flex min-w-0 flex-col gap-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <h3 className="min-w-0 break-words text-base font-semibold leading-normal text-ink">
            {device.label}
          </h3>
          <dl className="mt-1.5 grid grid-cols-1 gap-y-1 text-xs">
            <div className="min-w-0">
              <dt className="text-faint">Device ID</dt>
              <dd className="mt-0.5 break-all text-muted">{device.source_id}</dd>
            </div>
          </dl>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
          <StatusBadge
            tone={statusBadge.tone}
            dot={!statusBadge.isMaintenance}
            icon={
              statusBadge.isMaintenance ? (
                <Wrench className="size-3.5" aria-hidden="true" />
              ) : undefined
            }
            className="py-1"
          >
            {statusBadge.label}
          </StatusBadge>
        </div>
      </div>

      {activeIncidentsCount > 0 && (
        <div
          role="alert"
          className="flex flex-col gap-2.5 rounded-lg border border-negative/40 bg-negative/10 p-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 items-start gap-2 text-sm font-medium text-ink sm:items-center">
            <AlertTriangle
              className="mt-0.5 size-4 shrink-0 text-negative sm:mt-0"
              aria-hidden="true"
            />
            <span className="min-w-0 break-words tabular-nums">
              {`This device has ${activeIncidentsCount} active ${
                activeIncidentsCount === 1 ? "incident" : "incidents"
              }.`}
            </span>
          </div>
          {incidentsHref ? (
            <LinkButton
              href={incidentsHref}
              variant="destructive-subtle"
              size="sm"
              fullWidthOnMobile
              className="shrink-0"
            >
              <span>View incidents</span>
              <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
            </LinkButton>
          ) : null}
        </div>
      )}

      {/* Tier 2: Telemetry & Environment Grid */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {/* Box 1: Fuel Mass & Reported Level (or Tank-Swap Paused State) */}
        <div className="flex flex-col justify-between gap-2.5 rounded-lg border border-line bg-raised/40 p-3.5 sm:col-span-2 md:p-4 lg:col-span-1">
          {isMaintenance ? (
            <>
              <dl className="flex flex-wrap items-baseline justify-between gap-2">
                <dt className="text-xs leading-normal text-muted">Fuel level</dt>
                <dd className="text-sm font-semibold leading-normal text-warning">
                  {isTankSwapSession ? "Paused (Tank swap)" : "Paused (Maintenance)"}
                </dd>
              </dl>
              <dl className="grid grid-cols-2 gap-3 border-t border-rule/60 pt-2.5">
                {renderMetricPair("Live scale", "gross_weight_kg", " kg", 2)}
                <div className="min-w-0">
                  <dt className="truncate text-xs leading-normal text-muted">
                    Started by
                  </dt>
                  <dd className="mt-1 truncate text-sm font-semibold leading-normal text-ink">
                    {maintSession?.started_by || "Local staff"}
                  </dd>
                </div>
              </dl>
              {maintSession?.service_note && (
                <p className="break-words text-xs text-faint">
                  {maintSession.service_note}
                </p>
              )}
            </>
          ) : (
            <>
              <dl className="flex items-baseline justify-between gap-2">
                <dt className="text-xs leading-normal text-muted">
                  Reported level
                </dt>
                <dd className="text-base font-bold leading-none tabular-nums text-ink">
                  {formatNumber(percent, 1)}
                  {validPercent ? "%" : ""}
                </dd>
              </dl>

              {validPercent && (
                <ProgressBarSvg
                  percent={percent}
                  weightKg={observation?.values.lpg_weight_kg ?? null}
                  warnKg={alertSettings?.low_lpg_warn_kg ?? device.lpg_config?.low_lpg_warn_kg ?? null}
                  critKg={alertSettings?.low_lpg_crit_kg ?? device.lpg_config?.low_lpg_crit_kg ?? null}
                />
              )}

              <dl className="grid grid-cols-2 gap-3 border-t border-rule/60 pt-2.5">
                {renderMetricPair("Gross mass", "gross_weight_kg", " kg", 2)}
                {renderMetricPair("Reported fuel", "lpg_weight_kg", " kg", 2)}
              </dl>
            </>
          )}
        </div>

        {/* Box 2: Gas Status & Estimated LPG PPM */}
        <dl className="flex flex-col justify-between gap-2.5 rounded-lg border border-line bg-raised/40 p-3.5 md:p-4">
          <div className="min-w-0">
            <dt className="truncate text-xs leading-normal text-muted">
              Gas status
            </dt>
            <dd
              className={`mt-1 min-w-0 break-words text-sm font-semibold leading-normal tabular-nums ${gasDisplay.statusClass}`}
            >
              {gasDisplay.statusText}
            </dd>
          </div>
          <div className="min-w-0 border-t border-rule/60 pt-2.5">
            <dt className="truncate text-xs leading-normal text-muted">
              Est. LPG
            </dt>
            <dd
              className={`mt-1 min-w-0 break-words text-sm font-semibold leading-normal tabular-nums ${gasDisplay.ppmValueClass}`}
            >
              {gasDisplay.ppmText}
            </dd>
          </div>
        </dl>

        {/* Box 3: Temperature & Humidity */}
        <dl className="flex flex-col justify-between gap-2.5 rounded-lg border border-line bg-raised/40 p-3.5 md:p-4">
          <div className="min-w-0">
            <dt className="truncate text-xs leading-normal text-muted">
              Temperature
            </dt>
            <dd className="mt-1 min-w-0 break-words text-sm font-semibold leading-normal tabular-nums text-ink">
              {formatNumber(tempVal, 1)}
              {tempVal === null ? "" : " °C"}
            </dd>
          </div>
          <div className="min-w-0 border-t border-rule/60 pt-2.5">
            <dt className="truncate text-xs leading-normal text-muted">
              Humidity
            </dt>
            <dd className="mt-1 min-w-0 break-words text-sm font-semibold leading-normal tabular-nums text-ink">
              {formatNumber(humVal, 1)}
              {humVal === null ? "" : "%"}
            </dd>
          </div>
        </dl>
      </div>

      {/* Tier 3: Last Sample Provenance & Detail Modal Trigger */}
      <div className="flex flex-col gap-3 border-t border-rule pt-3 sm:flex-row sm:items-center sm:justify-between">
        <dl className="grid grid-cols-1 gap-y-1 text-xs">
          <div className="min-w-0">
            <dt className="text-faint">Last sample</dt>
            <dd
              className="mt-0.5 tabular-nums text-muted"
              suppressHydrationWarning
            >
              {formatLastSample(observation)}
            </dd>
          </div>
        </dl>

        {branchId && onOpenDetails && (
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <Button
              variant="secondary"
              size="sm"
              fullWidthOnMobile
              onClick={() => onOpenDetails(device)}
            >
              <SlidersHorizontal className="size-4 shrink-0 text-muted" aria-hidden="true" />
              <span>Details &amp; readings</span>
            </Button>
          </div>
        )}
      </div>
    </article>
  );
}
