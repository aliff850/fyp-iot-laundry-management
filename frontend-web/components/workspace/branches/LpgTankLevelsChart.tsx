"use client";

import React, { useEffect, useMemo, useState } from "react";
import type { ChartConfiguration } from "chart.js/auto";
import type { LpgSafetySnapshot, SafetyNodeDevice } from "@/lib/auth/business";
import {
  ChartCanvas,
  type ResolvedTheme,
} from "@/components/workspace/branches/ChartCanvas";

export interface LpgTankEntry {
  source_id: string;
  label: string;
  percent: number | null;
  weightKg: number | null;
  stateLabel: string;
  tone: "positive" | "warning" | "negative" | "neutral";
  gasPpm: number | null;
  gasPpmText: string;
  gasStatusLabel: string;
  gasTone: "positive" | "warning" | "negative" | "neutral";
}

export interface LpgTankLevelsChartProps {
  branchId: string;
  initialSnapshot: LpgSafetySnapshot | null;
  initialError?: string | null;
}

const POLL_INTERVAL_MS = 12000;

export function deriveLpgTankEntries(devices: SafetyNodeDevice[]): LpgTankEntry[] {
  return devices.map((device) => {
    const label = device.label || device.source_id;
    const obs = device.observation;
    const quality = (obs?.quality && typeof obs.quality === "object" ? obs.quality : {}) as Record<
      string,
      unknown
    >;
    const maintenance = Boolean(
      quality.maintenance_mode === true || quality.weight_evaluation_paused === true
    );
    const rawPercent = obs?.values?.lpg_percent;
    const validPercent =
      typeof rawPercent === "number" &&
      Number.isFinite(rawPercent) &&
      rawPercent >= 0 &&
      rawPercent <= 100
        ? rawPercent
        : null;

    let percent: number | null = null;
    let stateLabel = "No reading";
    let tone: LpgTankEntry["tone"] = "neutral";

    if (maintenance) {
      stateLabel = "Maintenance";
      tone = "warning";
    } else if (!obs || obs.freshness === "unknown") {
      stateLabel = "No reading";
    } else if (obs.freshness === "offline" || obs.freshness === "stale") {
      stateLabel = "Offline";
      tone = "negative";
    } else if (quality.weight_valid === false) {
      stateLabel = "Scale fault";
      tone = "negative";
    } else if (validPercent === null) {
      stateLabel = "Calibrate tank";
      tone = "warning";
    } else {
      percent = validPercent;
      stateLabel = `${validPercent.toFixed(1)}%`;
      if (validPercent < 5) {
        tone = "negative";
      } else if (validPercent < 15) {
        tone = "warning";
      } else {
        tone = "positive";
      }
    }

    const rawWeight = obs?.values?.lpg_weight_kg;
    const weightKg =
      percent !== null && typeof rawWeight === "number" && Number.isFinite(rawWeight)
        ? rawWeight
        : null;

    const isFresh = obs?.freshness === "fresh";
    const gasInfo = device.gas_interpretation;
    const rawGasPpm =
      obs?.values?.estimated_ppm ?? gasInfo?.estimated_ppm ?? null;
    const validGasPpm =
      isFresh &&
      typeof rawGasPpm === "number" &&
      Number.isFinite(rawGasPpm) &&
      rawGasPpm >= 0
        ? rawGasPpm
        : null;

    let gasPpm: number | null = null;
    let gasPpmText = "—";
    let gasStatusLabel = isFresh ? "Uncalibrated" : "Offline";
    let gasTone: LpgTankEntry["gasTone"] = "neutral";

    if (isFresh && gasInfo?.ppm_calibrated) {
      if (gasInfo.gas_condition === "out_of_range") {
        gasStatusLabel = "Out of range";
        gasTone = "warning";
      } else if (validGasPpm !== null) {
        gasPpm = validGasPpm;
        gasPpmText = `${validGasPpm.toFixed(validGasPpm < 100 ? 1 : 0)} ppm`;
        if (gasInfo.gas_condition === "critical") {
          gasStatusLabel = "Critical";
          gasTone = "negative";
        } else if (gasInfo.gas_condition === "warning") {
          gasStatusLabel = "Elevated";
          gasTone = "warning";
        } else if (gasInfo.gas_condition === "normal") {
          gasStatusLabel = "Normal";
          gasTone = "positive";
        } else {
          gasStatusLabel = "Unavailable";
        }
      } else {
        gasStatusLabel = "Unavailable";
      }
    } else if (isFresh) {
      if (gasInfo?.gas_condition === "out_of_range") {
        gasStatusLabel = "Out of range";
        gasTone = "warning";
      } else {
        gasPpmText = "Baseline needed";
        gasStatusLabel = "Uncalibrated";
        gasTone = "warning";
      }
    }

    return {
      source_id: device.source_id,
      label,
      percent,
      weightKg,
      stateLabel,
      tone,
      gasPpm,
      gasPpmText,
      gasStatusLabel,
      gasTone,
    };
  });
}

function toneTextClass(tone: LpgTankEntry["tone"]): string {
  switch (tone) {
    case "positive":
      return "text-positive";
    case "warning":
      return "text-warning";
    case "negative":
      return "text-negative";
    default:
      return "text-muted";
  }
}

function barColorForTone(tone: LpgTankEntry["tone"], theme: ResolvedTheme): string {
  switch (tone) {
    case "negative":
      return theme.negative;
    case "warning":
      return theme.warning;
    case "positive":
      return theme.positive;
    default:
      return theme.muted;
  }
}

/** Real-time per-node LPG tank level Chart.js bar section for branch overview. */
export function LpgTankLevelsChart({
  branchId,
  initialSnapshot,
  initialError = null,
}: LpgTankLevelsChartProps) {
  const [snapshot, setSnapshot] = useState<LpgSafetySnapshot | null>(initialSnapshot);
  const [errorMessage, setErrorMessage] = useState<string | null>(initialError);

  useEffect(() => {
    let active = true;
    let inFlight = false;
    let activeController: AbortController | null = null;

    async function poll() {
      if (!active || inFlight) return;
      if (document.visibilityState !== "visible") return;
      inFlight = true;
      const controller = new AbortController();
      activeController = controller;
      try {
        const res = await fetch(
          `/api/workspace/branches/${encodeURIComponent(branchId)}/lpg-safety`,
          { method: "GET", cache: "no-store", signal: controller.signal },
        );
        const result = (await res.json()) as
          | { ok: true; value: LpgSafetySnapshot }
          | { ok: false; message: string };
        if (!active) return;
        if (result.ok) {
          setSnapshot(result.value);
          setErrorMessage(null);
        } else {
          setErrorMessage(result.message);
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        if (active) {
          setErrorMessage("The business service is unavailable. Please retry.");
        }
      } finally {
        if (activeController === controller) {
          activeController = null;
        }
        inFlight = false;
      }
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void poll();
      }
    };
    const timer = window.setInterval(poll, POLL_INTERVAL_MS);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      active = false;
      activeController?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [branchId]);

  const entries = useMemo(
    () => deriveLpgTankEntries(snapshot?.devices ?? []),
    [snapshot]
  );

  const liveCount = entries.filter((entry) => entry.percent !== null).length;
  const headerStatus =
    entries.length === 0
      ? "No LPG nodes"
      : liveCount === entries.length
        ? `${liveCount} live ${liveCount === 1 ? "node" : "nodes"}`
        : `${liveCount} of ${entries.length} live`;

  const chartConfig = useMemo(() => {
    const horizontal = entries.length > 4;
    return (theme: ResolvedTheme): ChartConfiguration => {
      const categoryAxis = {
        ticks: { color: theme.muted, font: { size: 11 } },
        grid: { display: false },
      };
      const percentAxis = {
        min: 0,
        max: 100,
        title: {
          display: true,
          text: "Tank level (%)",
          color: theme.muted,
          font: { size: 11 },
        },
        ticks: {
          color: theme.muted,
          font: { size: 11 },
          callback: (value: string | number) => `${value}%`,
        },
        grid: { color: theme.rule },
      };

      return {
        type: "bar",
        data: {
          labels: entries.map((entry) => entry.label),
          datasets: [
            {
              label: "Gas tank level (%)",
              data: entries.map((entry) => entry.percent),
              backgroundColor: entries.map((entry) => barColorForTone(entry.tone, theme)),
              borderRadius: 4,
              maxBarThickness: 48,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          indexAxis: horizontal ? "y" : "x",
          animation: { duration: theme.reducedMotion ? 0 : 220 },
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: (ctx) => {
                  const entry = entries[ctx.dataIndex];
                  if (!entry) return "";
                  return entry.weightKg !== null
                    ? `${entry.stateLabel} (${entry.weightKg.toFixed(2)} kg)`
                    : entry.stateLabel;
                },
              },
            },
          },
          scales: horizontal
            ? { x: percentAxis, y: categoryAxis }
            : { x: categoryAxis, y: percentAxis },
        },
      };
    };
  }, [entries]);

  return (
    <section
      aria-labelledby="overview-lpg-tank-heading"
      className="rounded-xl border border-line bg-surface p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="overview-lpg-tank-heading" className="text-base font-bold text-ink">
          LPG gas tank levels
        </h2>
        <span className="text-xs font-medium text-muted">{headerStatus}</span>
      </div>

      {errorMessage && (
        <div
          role="status"
          className="mt-3 rounded-lg border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-xs text-warning"
        >
          {errorMessage}
        </div>
      )}

      <div className="mt-4 h-60 w-full min-w-0 sm:h-64">
        {entries.length === 0 ? (
          <div className="flex h-full items-center justify-center rounded-lg border border-rule bg-canvas/50 p-4 text-center text-sm text-muted">
            No approved LPG edge nodes in this branch.
          </div>
        ) : (
          <ChartCanvas
            ariaLabel="Real-time LPG gas tank levels bar chart"
            buildConfig={chartConfig}
          />
        )}
      </div>

      {entries.length > 0 && (
        <ul className="mt-4 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
          {entries.map((entry) => (
            <li
              key={entry.source_id}
              className="min-w-0 rounded-lg border border-rule bg-raised p-3.5"
            >
              <p className="truncate text-sm font-semibold text-ink">{entry.label}</p>
              <dl className="mt-2.5 grid grid-cols-2 gap-3 border-t border-rule/60 pt-2.5">
                <div className="min-w-0">
                  <dt className="text-faint">Tank level</dt>
                  <dd className={`mt-0.5 font-semibold tabular-nums ${toneTextClass(entry.tone)}`}>
                    {entry.stateLabel}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-faint">Fuel mass</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums text-ink">
                    {entry.weightKg !== null ? `${entry.weightKg.toFixed(2)} kg` : "—"}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-faint">Live gas</dt>
                  <dd className={`mt-0.5 font-semibold tabular-nums ${toneTextClass(entry.gasTone)}`}>
                    {entry.gasPpmText}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-faint">Gas status</dt>
                  <dd className={`mt-0.5 font-semibold ${toneTextClass(entry.gasTone)}`}>
                    {entry.gasStatusLabel}
                  </dd>
                </div>
              </dl>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
