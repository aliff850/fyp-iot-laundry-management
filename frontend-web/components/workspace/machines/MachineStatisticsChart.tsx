"use client";

import React, { useEffect, useRef } from "react";
import Chart from "chart.js/auto";
import type { ChartConfiguration } from "chart.js";
import { buildTheme } from "@/components/workspace/branches/ChartCanvas";

Chart.defaults.font.family = '"Manrope", sans-serif';

export type ChartTokenName =
  | "accent"
  | "positive"
  | "warning"
  | "navy-selected"
  | "muted"
  | "control";

export interface ChartDataset {
  label: string;
  data: (number | null)[];
  token?: ChartTokenName;
  color?: string;
  fill?: boolean;
  backgroundColor?: string;
  borderColor?: string;
  yAxisID?: string;
  spanGaps?: boolean;
}

export interface ChartYAxisConfig {
  id: string;
  position: "left" | "right";
  unit: string;
  title?: string;
  precision?: number;
  beginAtZero?: boolean;
  suggestedMax?: number;
}

export interface MachineStatisticsChartProps {
  title: string;
  subtitle?: string;
  unit: string;
  type?: "line" | "bar";
  stacked?: boolean;
  showLegend?: boolean;
  precision?: number;
  labels: string[];
  datasets: ChartDataset[];
  yAxes?: ChartYAxisConfig[];
  height?: number;
  footerNote?: string;
  ariaLabel?: string;
}

function resolveThemeColor(token: string): string {
  const theme = buildTheme();
  const map: Record<string, string> = {
    accent: theme.accent,
    positive: theme.positive,
    warning: theme.warning,
    "navy-selected": theme.navySelected,
    muted: theme.muted,
    control: theme.control,
    ink: theme.ink,
    line: theme.line,
    surface: theme.surface,
  };
  return map[token] ?? theme.ink;
}

export function MachineStatisticsChart({
  title,
  subtitle,
  unit,
  type = "line",
  stacked = false,
  showLegend,
  precision,
  labels,
  datasets,
  yAxes,
  footerNote = "Exact values are available in the table below.",
  ariaLabel,
}: MachineStatisticsChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const chartInstanceRef = useRef<Chart | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (chartInstanceRef.current) {
      chartInstanceRef.current.destroy();
      chartInstanceRef.current = null;
    }

    const inkColor = resolveThemeColor("ink");
    const mutedColor = resolveThemeColor("muted");
    const lineColor = resolveThemeColor("line");
    const surfaceColor = resolveThemeColor("surface");

    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    const isBar = type === "bar";

    const chartDatasets = datasets.map((ds) => {
      const resolvedColor =
        ds.color ?? (ds.token ? resolveThemeColor(ds.token) : resolveThemeColor("accent"));
      const bg =
        ds.backgroundColor ??
        (isBar ? resolvedColor : ds.fill ? `${resolvedColor}20` : resolvedColor);

      return {
        label: ds.label,
        data: ds.data,
        borderColor: ds.borderColor ?? resolvedColor,
        backgroundColor: bg,
        borderWidth: isBar ? 0 : 2,
        tension: 0.2,
        fill: ds.fill ?? false,
        borderRadius: isBar ? 3 : 0,
        pointRadius: isBar ? 0 : 3.5,
        pointHoverRadius: isBar ? 0 : 5.5,
        spanGaps: isBar ? false : (ds.spanGaps ?? true),
        ...(ds.yAxisID ? { yAxisID: ds.yAxisID } : {}),
      };
    });

    const displayLegend = showLegend ?? (isBar || datasets.length > 1);

    const buildAxisTicksAndGrid = (
      axisUnit: string,
      axisPrecision: number | undefined,
      drawGrid = true,
    ) => ({
      ticks: {
        color: mutedColor,
        precision: axisPrecision ?? (isBar ? 0 : 1),
        font: {
          family: "Manrope, ui-sans-serif, system-ui, sans-serif",
          size: 11,
        },
        callback: (value: string | number) => {
          if (axisUnit === "MYR") return `RM ${value}`;
          return `${value}`;
        },
      },
      grid: {
        display: drawGrid,
        color: lineColor,
      },
    });

    const scales: NonNullable<ChartConfiguration<"line" | "bar">["options"]>["scales"] = {
      x: {
        stacked: isBar && stacked,
        ticks: {
          color: mutedColor,
          maxRotation: 0,
          autoSkip: true,
          maxTicksLimit: 10,
          font: {
            family: "Manrope, ui-sans-serif, system-ui, sans-serif",
            size: 11,
          },
        },
        grid: {
          display: false,
        },
      },
    };

    if (yAxes && yAxes.length > 0) {
      for (const axis of yAxes) {
        const axisOptions = buildAxisTicksAndGrid(
          axis.unit,
          axis.precision ?? precision,
          axis.position === "left",
        );
        scales[axis.id] = {
          type: "linear",
          position: axis.position,
          beginAtZero: axis.beginAtZero ?? false,
          ...(axis.suggestedMax !== undefined ? { suggestedMax: axis.suggestedMax } : {}),
          ...(axis.title
            ? {
                title: {
                  display: true,
                  text: axis.title,
                  color: mutedColor,
                  font: {
                    family: "Manrope, ui-sans-serif, system-ui, sans-serif",
                    size: 11,
                  },
                },
              }
            : {}),
          ...axisOptions,
        };
      }
    } else {
      scales.y = {
        stacked: isBar && stacked,
        beginAtZero: true,
        ...buildAxisTicksAndGrid(unit, precision, true),
      };
    }

    const config: ChartConfiguration<"line" | "bar"> = {
      type,
      data: {
        labels,
        datasets: chartDatasets,
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: reduceMotion ? false : { duration: 250 },
        scales,
        plugins: {
          legend: {
            display: displayLegend,
            labels: {
              color: inkColor,
              font: {
                family: "Manrope, ui-sans-serif, system-ui, sans-serif",
                size: 11,
              },
            },
          },
          tooltip: {
            enabled: true,
            backgroundColor: surfaceColor,
            borderColor: lineColor,
            borderWidth: 1,
            titleColor: inkColor,
            bodyColor: mutedColor,
            padding: 10,
            cornerRadius: 4,
            callbacks: {
              label: (context) => {
                const val = context.parsed.y;
                if (val === null || val === undefined || !Number.isFinite(val)) {
                  return `${context.dataset.label}: —`;
                }
                const dsMeta = datasets[context.datasetIndex];
                const axisUnit =
                  (dsMeta?.yAxisID && yAxes?.find((a) => a.id === dsMeta.yAxisID)?.unit) ||
                  unit;
                if (axisUnit === "MYR") {
                  return `${context.dataset.label}: RM ${val.toFixed(2)}`;
                }
                if (axisUnit === "min") {
                  return `${context.dataset.label}: ${val.toFixed(1)} min`;
                }
                if (axisUnit === "%") {
                  return `${context.dataset.label}: ${val.toFixed(1)}%`;
                }
                return `${context.dataset.label}: ${val}${axisUnit ? ` ${axisUnit}` : ""}`;
              },
            },
          },
        },
      },
    };

    chartInstanceRef.current = new Chart(canvas, config);

    return () => {
      if (chartInstanceRef.current) {
        chartInstanceRef.current.destroy();
        chartInstanceRef.current = null;
      }
    };
  }, [type, stacked, showLegend, precision, labels, datasets, yAxes, unit]);

  return (
    <figure className="space-y-4 rounded-lg border border-rule bg-raised p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-ink">{title}</h3>
        {subtitle && <span className="text-xs text-muted">{subtitle}</span>}
      </div>

      <div className="relative h-56 w-full sm:h-64">
        <canvas
          ref={canvasRef}
          className="h-full w-full"
          role="img"
          aria-label={ariaLabel || `${title} visualization`}
        />
        <div className="sr-only">
          <p>{title}</p>
          <table>
            <thead>
              <tr>
                <th>Date</th>
                {datasets.map((ds) => (
                  <th key={ds.label}>{ds.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {labels.map((lbl, idx) => (
                <tr key={lbl}>
                  <td>{lbl}</td>
                  {datasets.map((ds) => {
                    const axisUnit =
                      (ds.yAxisID && yAxes?.find((a) => a.id === ds.yAxisID)?.unit) || unit;
                    const cell = ds.data[idx];
                    return (
                      <td key={ds.label}>
                        {cell === null || cell === undefined ? "—" : `${cell} ${axisUnit}`.trim()}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {footerNote && <figcaption className="text-xs text-muted">{footerNote}</figcaption>}
    </figure>
  );
}
