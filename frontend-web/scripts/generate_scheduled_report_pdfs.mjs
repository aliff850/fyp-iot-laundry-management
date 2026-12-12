import { chromium } from "@playwright/test";

function requireEnv(name) {
  const value = (process.env[name] || "").trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value.replace(/\/+$/, "");
}

function buildFilename(intervalDays) {
  const datePart = new Date().toISOString().slice(0, 10);
  return `SpinSense-All-Branches-${intervalDays}d-${datePart}.pdf`;
}

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }
  if (!response.ok) {
    const detail = data?.detail || response.statusText || text || `HTTP ${response.status}`;
    throw new Error(`${options?.method || "GET"} ${url} failed (${response.status}): ${detail}`);
  }
  return data;
}

async function resolveJobs(backendUrl, cronSecret) {
  const manualOrgId = (process.env.REPORT_ORG_ID || "").trim();
  if (manualOrgId) {
    const rawInterval = Number.parseInt(process.env.REPORT_INTERVAL_DAYS || "7", 10);
    const intervalDays = rawInterval === 14 || rawInterval === 30 ? rawInterval : 7;
    const rawTheme = (process.env.REPORT_THEME || "dark").trim().toLowerCase();
    const reportTheme = rawTheme === "light" ? "light" : "dark";
    const rawMode = (process.env.REPORT_SEND_MODE || "manual").trim().toLowerCase();
    const sendMode = rawMode === "scheduled" ? "scheduled" : "manual";
    return [
      {
        organization_id: manualOrgId,
        interval_days: intervalDays,
        report_theme: reportTheme,
        send_mode: sendMode,
      },
    ];
  }

  const payload = await fetchJson(`${backendUrl}/internal/scheduled-reports/due`, {
    method: "GET",
    headers: {
      Accept: "application/json",
      "X-Cron-Secret": cronSecret,
    },
  });
  const due = Array.isArray(payload?.due) ? payload.due : [];
  return due.map((item) => ({
    organization_id: String(item.organization_id || "").trim(),
    interval_days: item.interval_days === 14 || item.interval_days === 30 ? item.interval_days : 7,
    report_theme: item.report_theme === "light" ? "light" : "dark",
    send_mode: "scheduled",
  }));
}

async function renderPdfBuffer(context, frontendUrl, cronSecret, job) {
  const page = await context.newPage();
  const printUrl = new URL(`${frontendUrl}/reports/print`);
  printUrl.searchParams.set("orgId", job.organization_id);
  printUrl.searchParams.set("intervalDays", String(job.interval_days));
  printUrl.searchParams.set("theme", job.report_theme);

  await page.setExtraHTTPHeaders({
    "x-report-render-secret": cronSecret,
  });

  try {
    await page.goto(printUrl.toString(), {
      waitUntil: "networkidle",
      timeout: 60000,
    });
    await page.waitForSelector('[data-report-ready="true"]', {
      state: "attached",
      timeout: 30000,
    });
    await page.emulateMedia({ media: "print", reducedMotion: "reduce" });
    await page.waitForTimeout(250);
    const pdfBuffer = await page.pdf({
      format: "A4",
      landscape: true,
      printBackground: true,
    });
    return pdfBuffer;
  } finally {
    await page.close();
  }
}

async function main() {
  const backendUrl = requireEnv("BACKEND_API_URL");
  const frontendUrl = requireEnv("FRONTEND_SITE_URL");
  const cronSecret = requireEnv("SCHEDULED_REPORTS_CRON_SECRET");

  const jobs = await resolveJobs(backendUrl, cronSecret);
  if (jobs.length === 0) {
    console.log("No scheduled PDF reports are due right now.");
    return;
  }

  console.log(`Processing ${jobs.length} report PDF job(s)...`);

  const browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });

  const failures = [];
  try {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 2,
    });

    for (const job of jobs) {
      if (!job.organization_id) {
        continue;
      }
      const label = `${job.organization_id} (${job.interval_days}d, ${job.report_theme}, ${job.send_mode})`;
      try {
        console.log(`Rendering PDF for ${label}...`);
        const pdfBuffer = await renderPdfBuffer(context, frontendUrl, cronSecret, job);
        const filename = buildFilename(job.interval_days);
        const result = await fetchJson(`${backendUrl}/internal/scheduled-reports/deliver`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "X-Cron-Secret": cronSecret,
          },
          body: JSON.stringify({
            organization_id: job.organization_id,
            interval_days: job.interval_days,
            send_mode: job.send_mode,
            pdf_base64: pdfBuffer.toString("base64"),
            filename,
          }),
        });
        console.log(`Delivered ${filename} for ${label}: status=${result?.status || "sent"}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error(`Failed ${label}: ${message}`);
        failures.push({ label, message });
      }
    }
  } finally {
    await browser.close();
  }

  if (failures.length > 0) {
    throw new Error(`${failures.length} scheduled report job(s) failed: ${JSON.stringify(failures)}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
