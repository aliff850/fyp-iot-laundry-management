import crypto from "node:crypto";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { ReportPrintClient } from "@/components/workspace/branches/report/ReportPrintClient";
import type { ReportThemeMode } from "@/components/workspace/branches/report/reportTheme";
import type { BranchReportPayload } from "@/lib/auth/business";

export const dynamic = "force-dynamic";

function timingSafeMatch(actual: string | null, expected: string): boolean {
  if (!actual || !expected) return false;
  const a = Buffer.from(actual.trim(), "utf8");
  const b = Buffer.from(expected.trim(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function resolveApiBase(): string | null {
  const raw = process.env.NEXT_PUBLIC_API_URL || "";
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (
      parsed.protocol !== "https:" &&
      !(parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname))
    ) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export default async function ReportPrintPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const cronSecret = (process.env.SCHEDULED_REPORTS_CRON_SECRET || "").trim();
  const reqHeaders = await headers();
  const providedSecret = reqHeaders.get("x-report-render-secret");
  if (!cronSecret || !timingSafeMatch(providedSecret, cronSecret)) {
    notFound();
  }

  const params = await searchParams;
  const rawOrgId = Array.isArray(params.orgId) ? params.orgId[0] : params.orgId;
  const rawInterval = Array.isArray(params.intervalDays)
    ? params.intervalDays[0]
    : params.intervalDays;
  const rawTheme = Array.isArray(params.theme) ? params.theme[0] : params.theme;

  const orgId = (rawOrgId || "").trim();
  if (!/^[0-9a-fA-F-]{36}$/.test(orgId)) {
    notFound();
  }

  const intervalNum = Number(rawInterval);
  const intervalDays = intervalNum === 14 || intervalNum === 30 ? intervalNum : 7;
  const theme: ReportThemeMode = rawTheme === "light" ? "light" : "dark";

  const apiBase = resolveApiBase();
  if (!apiBase) {
    throw new Error("NEXT_PUBLIC_API_URL is not configured");
  }

  const response = await fetch(`${apiBase}/internal/scheduled-reports/render-payload`, {
    method: "POST",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      "X-Cron-Secret": cronSecret,
    },
    body: JSON.stringify({
      organization_id: orgId,
      interval_days: intervalDays,
    }),
  });

  if (!response.ok) {
    notFound();
  }

  const report = (await response.json()) as BranchReportPayload;
  return <ReportPrintClient report={report} theme={theme} />;
}
