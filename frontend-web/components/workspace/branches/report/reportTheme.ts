import type { ResolvedTheme } from "@/components/workspace/branches/ChartCanvas";

export type ReportThemeMode = "dark" | "light";

export const REPORT_DARK_CHART_THEME: Partial<ResolvedTheme> = {
  surface: "#181a20",
  canvasBg: "#22252e",
  ink: "#ffffff",
  muted: "#ffffff",
  faint: "#ffffff",
  line: "#2a2e39",
  rule: "#222630",
  accent: "#d62d4c",
  positive: "#68c9a3",
  idle: "#9ea7b8",
  warning: "#e2b763",
  negative: "#ff8a80",
  control: "#8b90a0",
  navySelected: "#8c2038",
};

export const REPORT_LIGHT_CHART_THEME: Partial<ResolvedTheme> = {
  surface: "#ffffff",
  canvasBg: "#f8fafc",
  ink: "#0f172a",
  muted: "#334155",
  faint: "#475569",
  line: "#cbd5e1",
  rule: "#e2e8f0",
  accent: "#be123c",
  positive: "#0f766e",
  idle: "#64748b",
  warning: "#b45309",
  negative: "#dc2626",
  control: "#475569",
  navySelected: "#9f1239",
};

export interface ReportSheetPalette {
  sheet: string;
  headerDivider: string;
  card: string;
  well: string;
  emptyBox: string;
  ink: string;
  muted: string;
  faint: string;
  borderRule: string;
  accentText: string;
  positiveText: string;
  warningText: string;
  negativeText: string;
  badgePositive: string;
  badgeWarning: string;
  badgeNegative: string;
  badgeNeutral: string;
  trackBg: string;
  meterArcTrack: string;
  meterArcPositive: string;
  meterArcWarning: string;
  meterArcNegative: string;
  meterArcNeutral: string;
  tableHead: string;
  tableBody: string;
}

const DARK_PALETTE: ReportSheetPalette = {
  sheet: "border-line bg-surface text-ink",
  headerDivider: "border-rule",
  card: "border-rule bg-raised text-ink",
  well: "border-rule bg-surface text-ink",
  emptyBox: "border-rule bg-canvas/50 text-muted",
  ink: "text-ink",
  muted: "text-muted",
  faint: "text-faint",
  borderRule: "border-rule",
  accentText: "text-accent",
  positiveText: "text-positive",
  warningText: "text-warning",
  negativeText: "text-negative",
  badgePositive: "border-positive/40 bg-positive/12 text-positive",
  badgeWarning: "border-warning/40 bg-warning/12 text-warning",
  badgeNegative: "border-negative/40 bg-negative/12 text-negative",
  badgeNeutral: "border-line bg-surface text-muted",
  trackBg: "bg-canvas",
  meterArcTrack: "#222630",
  meterArcPositive: "#68c9a3",
  meterArcWarning: "#e2b763",
  meterArcNegative: "#ff8a80",
  meterArcNeutral: "#8b90a0",
  tableHead: "bg-surface/80 text-muted",
  tableBody: "bg-surface divide-rule text-ink",
};

const LIGHT_PALETTE: ReportSheetPalette = {
  sheet: "border-slate-300 bg-white text-slate-900",
  headerDivider: "border-slate-200",
  card: "border-slate-200 bg-slate-50 text-slate-900",
  well: "border-slate-200 bg-white text-slate-900",
  emptyBox: "border-slate-200 bg-white text-slate-600",
  ink: "text-slate-900",
  muted: "text-slate-700",
  faint: "text-slate-600",
  borderRule: "border-slate-200",
  accentText: "text-rose-700",
  positiveText: "text-teal-700",
  warningText: "text-amber-700",
  negativeText: "text-red-700",
  badgePositive: "border-teal-300 bg-teal-50 text-teal-800",
  badgeWarning: "border-amber-300 bg-amber-50 text-amber-800",
  badgeNegative: "border-red-300 bg-red-50 text-red-800",
  badgeNeutral: "border-slate-300 bg-slate-100 text-slate-700",
  trackBg: "bg-slate-200",
  meterArcTrack: "#e2e8f0",
  meterArcPositive: "#0f766e",
  meterArcWarning: "#b45309",
  meterArcNegative: "#dc2626",
  meterArcNeutral: "#64748b",
  tableHead: "bg-slate-100 text-slate-700",
  tableBody: "bg-white divide-slate-200 text-slate-900",
};

export function getReportSheetPalette(theme: ReportThemeMode): ReportSheetPalette {
  return theme === "light" ? LIGHT_PALETTE : DARK_PALETTE;
}
