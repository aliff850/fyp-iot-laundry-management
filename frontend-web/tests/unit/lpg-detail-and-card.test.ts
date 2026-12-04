import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { LpgCylinderCard } from "@/components/workspace/lpg/LpgCylinderCard";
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
  });
});
