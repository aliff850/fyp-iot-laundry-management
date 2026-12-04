"use client";

import React from "react";
import { AlertTriangle, ArrowRight, SlidersHorizontal, Wrench } from "lucide-react";
import type {
  SafetyNodeDevice,
  SafetyNodeObservation,
  SafetyNodeValues,
} from "@/lib/auth/business";
import { Button, LinkButton } from "@/components/ui";

export interface LpgCylinderCardProps {
  device: SafetyNodeDevice;
  branchId?: string;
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
  const parsed = new Date(observation.sample_at);
  if (Number.isNaN(parsed.getTime())) return "Time unknown";
  return parsed.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function ProgressBarSvg({ percent }: { percent: number }) {
  const clamped = Math.round(Math.max(2, Math.min(100, Number.isFinite(percent) ? percent : 0)));

  return (
    <svg
      viewBox="0 0 100 4"
      preserveAspectRatio="none"
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label="Reported fuel level"
      className="h-1.5 w-full overflow-hidden rounded-full bg-surface"
    >
      <rect x="0" y="0" width={clamped} height="4" className="fill-accent" />
    </svg>
  );
}

export function LpgCylinderCard({
  device,
  branchId,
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
  const validEstPpm = estPpm !== null;

  let ppmText = "Baseline needed";
  let ppmValueClass = "text-warning";
  let gasStatusText = "Uncalibrated";
  let gasStatusClass = "text-muted";

  if (gasInfo?.ppm_calibrated) {
    if (isFresh && validEstPpm) {
      ppmText = `${formatNumber(estPpm, estPpm < 100 ? 1 : 0)} ppm`;
      ppmValueClass =
        gasInfo.gas_condition === "critical"
          ? "text-negative"
          : gasInfo.gas_condition === "warning"
            ? "text-warning"
            : "text-ink";

      if (gasInfo.gas_condition === "critical") {
        gasStatusText = "Critical";
        gasStatusClass = "text-negative";
      } else if (gasInfo.gas_condition === "warning") {
        gasStatusText = "Elevated";
        gasStatusClass = "text-warning";
      } else if (gasInfo.gas_condition === "normal") {
        gasStatusText = "Normal";
        gasStatusClass = "text-positive";
      } else if (gasInfo.gas_condition === "out_of_range") {
        gasStatusText = "Out of range";
        gasStatusClass = "text-warning";
      } else {
        gasStatusText = "Unavailable";
      }
    } else {
      ppmText = "—";
      ppmValueClass = "text-muted";
      const outOfRange = isFresh && gasInfo.gas_condition === "out_of_range";
      gasStatusText = outOfRange ? "Out of range" : "—";
      if (outOfRange) {
        gasStatusClass = "text-warning";
      }
    }
  } else if (isFresh && gasInfo?.gas_condition === "out_of_range") {
    ppmText = "—";
    ppmValueClass = "text-muted";
    gasStatusText = "Out of range";
    gasStatusClass = "text-warning";
  }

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

  const statusBadge =
    operatingMode === "maintenance"
      ? {
          label: "Maintenance",
          className: "border-warning/30 bg-raised text-warning",
          showWrench: true,
        }
      : operatingMode === "low"
        ? {
            label: "Low — Replace soon",
            className: "border-warning/40 bg-warning/10 text-warning",
            showWrench: false,
          }
        : operatingMode === "online"
          ? {
              label: "Online",
              className: "border-positive/30 bg-positive/10 text-positive",
              showWrench: false,
            }
          : {
              label: "Offline",
              className: "border-line bg-raised text-muted",
              showWrench: false,
            };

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
      <div className="flex min-w-0 flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <h3 className="min-w-0 truncate text-base font-semibold leading-normal text-ink">
            {device.label}
          </h3>
          <dl className="mt-2 grid grid-cols-1 gap-y-1 text-xs">
            <div className="min-w-0">
              <dt className="text-faint">Device ID</dt>
              <dd className="mt-0.5 break-all text-muted">{device.source_id}</dd>
            </div>
          </dl>
        </div>

        <div className="flex shrink-0 items-center sm:justify-end">
          <span
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-medium ${statusBadge.className}`}
          >
            {statusBadge.showWrench && (
              <Wrench className="size-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{statusBadge.label}</span>
          </span>
        </div>
      </div>

      {activeIncidentsCount > 0 && (
        <div
          role="alert"
          className="flex flex-col gap-2.5 rounded-lg border border-negative/40 bg-negative/10 p-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex min-w-0 items-center gap-2 text-sm font-medium text-ink">
            <AlertTriangle
              className="size-4 shrink-0 text-negative"
              aria-hidden="true"
            />
            <span className="tabular-nums">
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

      {/* Tier 2: Horizontal Telemetry & Provenance Reading Grid */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {/* Box 1: Fuel Mass & Reported Level (or Tank-Swap Paused State) */}
        <div className="flex flex-col justify-between gap-2.5 rounded-lg border border-line bg-raised/40 p-3.5 md:p-4">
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
                <p className="truncate text-xs text-faint">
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
                <dd className="text-sm font-semibold leading-normal tabular-nums text-ink">
                  {formatNumber(percent, 1)}
                  {validPercent ? "%" : ""}
                </dd>
              </dl>

              {validPercent && <ProgressBarSvg percent={percent} />}

              <dl className="grid grid-cols-2 gap-3 border-t border-rule/60 pt-2.5">
                {renderMetricPair("Gross mass", "gross_weight_kg", " kg", 2)}
                {renderMetricPair("Reported fuel", "lpg_weight_kg", " kg", 2)}
              </dl>
            </>
          )}
        </div>

        {/* Box 2: Gas Status (top) & Estimated LPG PPM (bottom) */}
        <dl className="flex flex-col justify-between gap-2.5 rounded-lg border border-line bg-raised/40 p-3.5 md:p-4">
          <div className="min-w-0">
            <dt className="truncate text-xs leading-normal text-muted">
              Gas status
            </dt>
            <dd
              className={`mt-1 min-w-0 break-words text-sm font-semibold leading-normal tabular-nums ${gasStatusClass}`}
            >
              {gasStatusText}
            </dd>
          </div>
          <div className="min-w-0 border-t border-rule/60 pt-2.5">
            <dt className="truncate text-xs leading-normal text-muted">
              Est. LPG
            </dt>
            <dd
              className={`mt-1 min-w-0 break-words text-sm font-semibold leading-normal tabular-nums ${ppmValueClass}`}
            >
              {ppmText}
            </dd>
          </div>
        </dl>

        {/* Box 3: Temperature (top) & Humidity (bottom) */}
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
            <dd className="mt-0.5 text-muted" suppressHydrationWarning>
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
