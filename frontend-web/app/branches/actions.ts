"use server";

import { revalidatePath } from "next/cache";
import {
  businessRequest,
  generateBranchReport,
  geocodeBranchAddress,
  getBranchOverviewAnalytics,
  getOrganizationAnalytics,
  getReportEmailSchedule,
  sendReportEmailNow,
  updateReportEmailSchedule,
  type BranchReportPayload,
  type GeocodeResult,
  type OverviewAnalyticsPeriod,
  type ReportEmailSchedule,
  type ReportEmailScheduleInterval,
  type ReportEmailSendNowResponse,
  type ReportPeriod,
  type ReportThemePreference,
} from "@/lib/auth/business";
import type { FetchOverviewAnalyticsResult } from "@/app/branches/[branchId]/overview/actions";

export type DeleteBranchState = { message?: string; success?: boolean };
export type GeocodeActionResult = {
  ok: boolean;
  status?: number;
  results?: GeocodeResult[];
  attribution?: string;
  cached?: boolean;
  message?: string;
};

export async function lookupBranchAddressAction(query: string): Promise<GeocodeActionResult> {
  const cleaned = query.replace(/\s+/g, " ").trim();
  if (cleaned.length < 3 || cleaned.length > 200) {
    return {
      ok: false,
      status: 422,
      message: "Enter 3 to 200 characters of a public branch address, street, or city.",
    };
  }
  if (cleaned.includes("@")) {
    return {
      ok: false,
      status: 422,
      message: "Do not enter email addresses or personal identifiers in map search.",
    };
  }
  const result = await geocodeBranchAddress(cleaned, 5);
  if (!result.ok) {
    return {
      ok: false,
      status: result.status,
      message: result.message,
    };
  }
  return {
    ok: true,
    results: result.value.results,
    attribution: result.value.attribution,
    cached: result.value.cached,
  };
}

export async function fetchBranchesAnalytics(
  selectionId: string,
  period: OverviewAnalyticsPeriod,
  useLlm = false
): Promise<FetchOverviewAnalyticsResult> {
  if (
    period !== "day" &&
    period !== "week" &&
    period !== "biweek" &&
    period !== "month" &&
    period !== "all"
  ) {
    return { ok: false, status: 400, message: "Invalid analytics timeframe." };
  }
  if (selectionId === "all") {
    const result = await getOrganizationAnalytics(period, useLlm);
    if (!result.ok) {
      return { ok: false, status: result.status, message: result.message };
    }
    return { ok: true, data: result.value };
  }
  if (!/^[0-9a-fA-F-]{36}$/.test(selectionId)) {
    return { ok: false, status: 400, message: "Invalid branch identifier." };
  }
  const result = await getBranchOverviewAnalytics(selectionId, period, useLlm);
  if (!result.ok) {
    return { ok: false, status: result.status, message: result.message };
  }
  return { ok: true, data: result.value };
}

export type GenerateBranchesReportResult =
  | { ok: true; data: BranchReportPayload }
  | { ok: false; status: number; message: string };

export async function generateBranchesReportAction(
  selectionId: string,
  period: ReportPeriod,
  useLlm: boolean = false
): Promise<GenerateBranchesReportResult> {
  if (period !== "week" && period !== "biweek" && period !== "month" && period !== "all") {
    return {
      ok: false,
      status: 400,
      message: "Report timeframe must be 7 days, 14 days, 30 days, or All-Time.",
    };
  }
  const normalizedScope = (selectionId || "").trim() || "all";
  if (normalizedScope !== "all" && !/^[0-9a-fA-F-]{36}$/.test(normalizedScope)) {
    return { ok: false, status: 400, message: "Invalid branch identifier." };
  }
  const result = await generateBranchReport(normalizedScope, period, useLlm);
  if (!result.ok) {
    return { ok: false, status: result.status, message: result.message };
  }
  return { ok: true, data: result.value };
}

export type FetchReportEmailScheduleResult =
  | { ok: true; data: ReportEmailSchedule }
  | { ok: false; status: number; message: string };

export async function fetchReportEmailScheduleAction(): Promise<FetchReportEmailScheduleResult> {
  const result = await getReportEmailSchedule();
  if (!result.ok) {
    return { ok: false, status: result.status, message: result.message };
  }
  return { ok: true, data: result.value };
}

export async function saveReportEmailScheduleAction(input: {
  enabled: boolean;
  intervalDays: ReportEmailScheduleInterval;
  reportTheme: ReportThemePreference;
}): Promise<FetchReportEmailScheduleResult> {
  const safeInterval: ReportEmailScheduleInterval =
    input.intervalDays === 14 || input.intervalDays === 30 ? input.intervalDays : 7;
  const safeTheme: ReportThemePreference = input.reportTheme === "light" ? "light" : "dark";
  const result = await updateReportEmailSchedule({
    enabled: Boolean(input.enabled),
    interval_days: safeInterval,
    report_theme: safeTheme,
  });
  if (!result.ok) {
    return { ok: false, status: result.status, message: result.message };
  }
  return { ok: true, data: result.value };
}

export type SendReportEmailNowResult =
  | { ok: true; data: ReportEmailSendNowResponse }
  | { ok: false; status: number; message: string };

export async function sendReportEmailNowAction(input: {
  intervalDays: ReportEmailScheduleInterval;
  reportTheme: ReportThemePreference;
}): Promise<SendReportEmailNowResult> {
  const safeInterval: ReportEmailScheduleInterval =
    input.intervalDays === 14 || input.intervalDays === 30 ? input.intervalDays : 7;
  const safeTheme: ReportThemePreference = input.reportTheme === "light" ? "light" : "dark";
  const result = await sendReportEmailNow({
    interval_days: safeInterval,
    report_theme: safeTheme,
  });
  if (!result.ok) {
    return { ok: false, status: result.status, message: result.message };
  }
  return { ok: true, data: result.value };
}

export async function deleteWorkspaceBranch(branchId: string): Promise<DeleteBranchState> {
  if (!/^[0-9a-fA-F-]{36}$/.test(branchId)) {
    return { success: false, message: "Invalid branch identifier." };
  }
  const result = await businessRequest<{ success: boolean; message: string }>(`/branches/${branchId}`, "DELETE");
  if (!result.ok) {
    return { success: false, message: result.message };
  }
  revalidatePath("/branches");
  return { success: true, message: "Branch deleted." };
}
