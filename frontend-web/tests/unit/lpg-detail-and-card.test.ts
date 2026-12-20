import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LpgCylinderCard } from "@/components/workspace/lpg/LpgCylinderCard";
import { LpgTareWeightModule } from "@/components/workspace/lpg/LpgTareWeightModule";
import { LpgZeroScaleModule } from "@/components/workspace/lpg/LpgZeroScaleModule";
import { LpgDetailModal } from "@/components/workspace/machines/MachineDetailModal";
import type { SafetyNodeDevice } from "@/lib/auth/business";

const BRANCH_ID = "44444444-4444-4444-4444-444444444444";

function makeLpgDevice(
  overrides: Partial<SafetyNodeDevice> = {},
): SafetyNodeDevice {
  return {
    id: "dev-1",
    source_id: "lpg-node-02",
    type: "lpg_edge_node",
    source_kind: "physical",
    label: "Main LPG Bank",
    capacity_kg: 14,
    status: "active",
    operating_mode: "online",
    low_fuel_reminder: false,
    maintenance_mode: false,
    maintenance_session: null,
    gas_interpretation: {
      ppm_calibrated: true,
      gas_condition: "normal",
      estimated_ppm: 12.4,
    },
    lpg_config: {
      mq6_vcc_v: 5,
      mq6_rl_kohm: 20,
      mq6_divider_ratio: 1,
      mq6_ro_kohm: 10,
      mq6_baseline_v: 0.45,
      gas_warn_ppm: 20,
      gas_crit_ppm: 80,
      cylinder_tare_kg: 15.2,
      rated_capacity_kg: 14,
      stability_tolerance_kg: 0.25,
    },
    pending_command: null,
    active_incidents_count: 0,
    observation: {
      record_id: "rec-1",
      source_id: "lpg-node-02",
      sample_at: "2026-12-04T14:00:00Z",
      received_at: "2026-12-04T14:00:01Z",
      cloud_received_at: "2026-12-04T14:00:02Z",
      source_time_quality: "gateway_receipt_only",
      freshness: "fresh",
      source_kind: "physical",
      sync_state: "synced",
      quality: {
        ppm_calibrated: true,
        gas_condition: "normal",
      },
      values: {
        lpg_weight_kg: 10.5,
        gross_weight_kg: 25.7,
        lpg_percent: 75,
        mq6_raw_adc: 420,
        voltage: 0.48,
        estimated_ppm: 12.4,
        temperature: 29.4,
        humidity: 68.0,
      },
    },
    ...overrides,
  };
}

describe("LpgCylinderCard streamlined display and actions", () => {
  it("omits tank SVG icon, Fresh badge, Cloud delivery tag, and Maintenance button while showing single status badge", () => {
    const html = renderToStaticMarkup(
      React.createElement(LpgCylinderCard, {
        device: makeLpgDevice(),
        branchId: BRANCH_ID,
        onOpenDetails: vi.fn(),
      }),
    );

    expect(html).toContain("Main LPG Bank");
    expect(html).toContain("lpg-node-02");
    expect(html).toContain("Online");
    expect(html).toContain("Details &amp; readings");
    expect(html).not.toContain("LPG Cylinder level");
    expect(html).not.toContain(">Fresh<");
    expect(html).not.toContain("Cloud delivery");
    expect(html).not.toContain("Maintenance / Log service");
    expect(html).not.toContain("Complete maintenance &amp; log");
  });

  it("maps stale or offline nodes to Offline rather than Stale", () => {
    const base = makeLpgDevice();
    const staleHtml = renderToStaticMarkup(
      React.createElement(LpgCylinderCard, {
        device: makeLpgDevice({
          operating_mode: "stale",
          observation: {
            ...base.observation!,
            freshness: "stale",
          },
        }),
        branchId: BRANCH_ID,
        onOpenDetails: vi.fn(),
      }),
    );

    expect(staleHtml).toContain("Offline");
    expect(staleHtml).not.toContain("Stale");
  });

  it("avoids false Baseline needed warnings when offline, formats Last sample in MYT, and uses semantic fuel bar colors", () => {
    const base = makeLpgDevice();
    const uncalibratedOfflineHtml = renderToStaticMarkup(
      React.createElement(LpgCylinderCard, {
        device: makeLpgDevice({
          operating_mode: "offline",
          gas_interpretation: {
            ppm_calibrated: false,
            gas_condition: "unknown",
            estimated_ppm: null,
          },
          observation: {
            ...base.observation!,
            freshness: "offline",
          },
        }),
        branchId: BRANCH_ID,
      }),
    );

    expect(uncalibratedOfflineHtml).toContain("Offline");
    expect(uncalibratedOfflineHtml).not.toContain("Baseline needed");
    expect(uncalibratedOfflineHtml).toContain("MYT");

    const healthyHtml = renderToStaticMarkup(
      React.createElement(LpgCylinderCard, {
        device: makeLpgDevice(),
        branchId: BRANCH_ID,
      }),
    );
    expect(healthyHtml).toContain("fill-positive");

    const lowHtml = renderToStaticMarkup(
      React.createElement(LpgCylinderCard, {
        device: makeLpgDevice({
          operating_mode: "low",
          observation: {
            ...base.observation!,
            values: { ...base.observation!.values, lpg_percent: 10 },
          },
        }),
        branchId: BRANCH_ID,
      }),
    );
    expect(lowHtml).toContain("fill-warning");
    expect(lowHtml).toContain("Low — Replace soon");
  });
});

describe("LpgDetailModal & MachineDetailModal persistent modal integration", () => {
  it("renders live KPIs, metric/timeframe dropdown options through All time, and Maintenance / Log Service actions", () => {
    const html = renderToStaticMarkup(
      React.createElement(LpgDetailModal, {
        device: makeLpgDevice(),
        branchId: BRANCH_ID,
        onOpenServiceModal: vi.fn(),
        onClose: vi.fn(),
      }),
    );

    expect(html).toContain("Main LPG Bank");
    expect(html).toContain('aria-label="Edit device name"');
    expect(html).toContain("12.4 ppm");
    expect(html).toContain("10.50 kg");
    expect(html).toContain("29.4 °C");
    expect(html).toContain("68.0%");
    expect(html).toContain("Gas Concentration (PPM)");
    expect(html).toContain('<option value="fuel_kg" selected="">Gas Level (kg)</option>');
    expect(html).toContain("Temperature &amp; Humidity");
    expect(html).toContain("Today");
    expect(html).toContain("Past 7 days");
    expect(html).toContain("Past 30 days");
    expect(html).toContain("All time");
    expect(html).toContain("Maintenance / Log Service");
    expect(html).toContain("Tank swap");
    expect(html).toContain("Gas calibration");
    expect(html).toContain("Set tare weight");
  });

  it("keeps detail modals open underneath ServiceAndIncidentModal and adds all-time range to MachineDetailModal", () => {
    const fleetPath = path.resolve(
      process.cwd(),
      "components/workspace/machines/RemoteMachineFleet.tsx",
    );
    const fleetSrc = fs.readFileSync(fleetPath, "utf8");
    const openServiceBlock = fleetSrc.slice(
      fleetSrc.indexOf("onOpenServiceModal="),
      fleetSrc.indexOf("onClose={() => setSelectedId(null)}"),
    );
    expect(openServiceBlock).toContain("setServiceSourceId(machine.source_id)");
    expect(openServiceBlock).not.toContain("setSelectedId(null)");

    const modalPath = path.resolve(
      process.cwd(),
      "components/workspace/machines/MachineDetailModal.tsx",
    );
    const modalSrc = fs.readFileSync(modalPath, "utf8");
    const statsPeriodIdx = modalSrc.indexOf('aria-label="Chart period"');
    const statsPeriodEnd = modalSrc.indexOf("</Select>", statsPeriodIdx);
    const statsPeriodSelect = modalSrc.slice(statsPeriodIdx, statsPeriodEnd);
    expect(statsPeriodSelect).toContain('<option value="all">All time</option>');

    const lpgViewPath = path.resolve(
      process.cwd(),
      "components/workspace/lpg/LpgWorkspaceView.tsx",
    );
    const lpgViewSrc = fs.readFileSync(lpgViewPath, "utf8");
    const lpgServiceHandler = lpgViewSrc.slice(
      lpgViewSrc.indexOf("onOpenServiceModal="),
      lpgViewSrc.indexOf("onClose={() => setSelectedSourceId(null)}"),
    );
    expect(lpgServiceHandler).toContain("setServiceRequest");
    expect(lpgServiceHandler).not.toContain("setSelectedSourceId(null)");
    expect(lpgViewSrc).toContain("onDeviceRenamed=");
    expect(modalSrc).toContain("saveLpgNodeLabel(branchId, device.source_id, cleaned)");

    const asideIdx = modalSrc.indexOf('aria-label="Machine summary and photo"');
    const tablistIdx = modalSrc.indexOf('aria-label="Machine detail sections"');
    const statusIdx = modalSrc.indexOf("Machine status");
    const estimateIdx = modalSrc.indexOf("Remaining estimate");
    const maintIdx = modalSrc.indexOf('aria-label="Maintenance & Service"');
    const rightScrollIdx = modalSrc.indexOf("lg:overflow-y-auto lg:pr-1");
    const hwIdx = modalSrc.indexOf("Hardware Identity");
    const sensorIdx = modalSrc.indexOf("Water level");
    const testingIdx = modalSrc.indexOf("Machine Testing");

    expect(asideIdx).toBeGreaterThan(-1);
    expect(statusIdx).toBeGreaterThan(asideIdx);
    expect(estimateIdx).toBeGreaterThan(statusIdx);
    expect(maintIdx).toBeGreaterThan(estimateIdx);
    expect(tablistIdx).toBeGreaterThan(maintIdx);
    expect(rightScrollIdx).toBeGreaterThan(tablistIdx);
    expect(hwIdx).toBeGreaterThan(rightScrollIdx);
    expect(sensorIdx).toBeGreaterThan(hwIdx);
    expect(testingIdx).toBeGreaterThan(sensorIdx);
    expect(modalSrc).toContain("min-h-11 w-full justify-center text-sm font-semibold");
    expect(modalSrc).toContain("Log Maintenance / Service");
    expect(modalSrc.indexOf("Maintenance &amp; Service", rightScrollIdx)).toBe(-1);

    const asideBlock = modalSrc.slice(asideIdx, tablistIdx);
    expect(asideBlock).toContain("lg:w-80 lg:overflow-y-auto xl:w-96");
    expect(asideBlock).toContain("formatScheduleDateLabel(dueDate)");
    expect(asideBlock).not.toContain("{dueDate}");
  });

  it("offsets sticky WorkspaceVerticalNav cleanly below the fixed WorkspaceShell header", () => {
    const navPath = path.resolve(
      process.cwd(),
      "components/workspace/layout/WorkspaceVerticalNav.tsx",
    );
    const navSrc = fs.readFileSync(navPath, "utf8");
    expect(navSrc).toContain("md:sticky md:top-24");
    expect(navSrc).toContain("md:max-h-[calc(100dvh-7rem)] md:overflow-y-auto");
    expect(navSrc).not.toContain("md:top-6");
  });

  it("separates Empty scale zeroing out of LpgTareWeightModule and polishes ServiceAndIncidentModal sections", () => {
    const device = makeLpgDevice();
    const tareHtml = renderToStaticMarkup(
      React.createElement(LpgTareWeightModule, {
        branchId: BRANCH_ID,
        sourceId: device.source_id,
        assetLabel: device.label,
        device,
        lpgConfig: device.lpg_config ?? null,
        maintenanceActive: true,
        actorName: "Aina",
      }),
    );
    expect(tareHtml).toContain("Tare Weight &amp; Capacity");
    expect(tareHtml).toContain("rounded-xl");
    expect(tareHtml).not.toContain("Zero empty scale");
    expect(tareHtml).not.toContain("Platform is empty");

    const zeroHtml = renderToStaticMarkup(
      React.createElement(LpgZeroScaleModule, {
        branchId: BRANCH_ID,
        sourceId: device.source_id,
        assetLabel: device.label,
        device,
        maintenanceActive: false,
        actorName: "Aina",
      }),
    );
    expect(zeroHtml).toContain("Empty scale zeroing");
    expect(zeroHtml).toContain("Platform is empty (base plate only)");
    expect(zeroHtml).toContain("Zero empty scale");
    expect(zeroHtml).toMatch(/<input[^>]*disabled=""/);

    const serviceModalSrc = fs.readFileSync(
      path.resolve(
        process.cwd(),
        "components/workspace/common/ServiceAndIncidentModal.tsx",
      ),
      "utf8",
    );
    expect(serviceModalSrc).toContain("max-w-3xl");
    expect(serviceModalSrc).toContain("<LpgZeroScaleModule");
    expect(serviceModalSrc).not.toContain("opacity-75");
    expect(serviceModalSrc.indexOf("<LpgZeroScaleModule")).toBeGreaterThan(
      serviceModalSrc.indexOf("<LpgTareWeightModule"),
    );
    expect(serviceModalSrc.indexOf("Maintenance &amp; Resolution Log")).toBeGreaterThan(
      serviceModalSrc.indexOf("<LpgZeroScaleModule"),
    );
  });
});
