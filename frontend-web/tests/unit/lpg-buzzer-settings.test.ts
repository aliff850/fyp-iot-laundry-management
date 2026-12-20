import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { SafetyNodeDevice } from "@/lib/auth/business";

vi.mock("@/components/workspace/common/ActionToastContext", () => ({
  useActionToast: () => ({ notify: vi.fn(), dismiss: vi.fn() }),
}));

vi.mock("@/app/branches/[branchId]/lpg/actions", () => ({
  fetchLpgCommandStatus: vi.fn(),
  testBranchLpgBuzzer: vi.fn(),
  updateBranchLpgBuzzerSettings: vi.fn(),
}));

import {
  LpgBuzzerSettingsSection,
  validateBuzzerDraft,
} from "@/components/workspace/lpg/LpgBuzzerSettingsSection";

function makeDevice(overrides: Partial<SafetyNodeDevice> = {}): SafetyNodeDevice {
  return {
    id: "dev-1",
    source_id: "lpg-node-01",
    type: "lpg_edge_node",
    source_kind: "physical",
    label: "Main LPG Room",
    capacity_kg: 14,
    status: "active",
    operating_mode: "online",
    lpg_config: {
      mq6_vcc_v: 5,
      mq6_rl_kohm: 20,
      mq6_divider_ratio: 1,
      mq6_ro_kohm: 10,
      mq6_baseline_v: 0.85,
      gas_warn_ppm: 20,
      gas_crit_ppm: 80,
      cylinder_tare_kg: 15.2,
      rated_capacity_kg: 14,
      stability_tolerance_kg: 0.25,
      buzzer_enabled: true,
      buzzer_match_branch: true,
      buzzer_warn_ppm: null,
      buzzer_crit_ppm: null,
      buzzer_warn_v: 1.42,
      buzzer_alarm_v: 2.07,
    },
    buzzer_status: {
      enabled: true,
      warn_v: 1.42,
      alarm_v: 2.07,
      state: "off",
    },
    observation: {
      record_id: "rec-1",
      source_id: "lpg-node-01",
      sample_at: "2026-12-21T00:00:00Z",
      received_at: "2026-12-21T00:00:01Z",
      cloud_received_at: "2026-12-21T00:00:02Z",
      source_time_quality: "device_reported",
      freshness: "fresh",
      source_kind: "physical",
      sync_state: "synced",
      quality: {},
      values: {
        mq6_raw_adc: 1024,
        voltage: 0.85,
        temperature: 28,
        humidity: 60,
        lpg_weight_kg: 10,
        gross_weight_kg: 25.2,
        lpg_percent: 71.4,
      },
    },
    ...overrides,
  };
}

describe("LPG Buzzer Settings", () => {
  it("validates custom PPM thresholds and skips validation when matching branch or muted", () => {
    expect(
      validateBuzzerDraft({ enabled: true, matchBranch: true, warnPpm: "", critPpm: "" }),
    ).toEqual({ ok: true, warn_ppm: null, crit_ppm: null });

    expect(
      validateBuzzerDraft({ enabled: false, matchBranch: false, warnPpm: "", critPpm: "" }),
    ).toEqual({ ok: true, warn_ppm: null, crit_ppm: null });

    const invalid = validateBuzzerDraft({
      enabled: true,
      matchBranch: false,
      warnPpm: "80",
      critPpm: "60",
    });
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.errors.critPpm).toBeDefined();
    }

    const valid = validateBuzzerDraft({
      enabled: true,
      matchBranch: false,
      warnPpm: "30",
      critPpm: "95",
    });
    expect(valid).toEqual({ ok: true, warn_ppm: 30, crit_ppm: 95 });
  });

  it("renders branch-matched read-only thresholds, live voltage, and mute/test controls", () => {
    const html = renderToStaticMarkup(
      React.createElement(LpgBuzzerSettingsSection, {
        branchId: "branch-1",
        device: makeDevice(),
        alertSettings: {
          gas_warn_ppm: 25,
          gas_crit_ppm: 90,
          low_lpg_warn_kg: 3,
          low_lpg_crit_kg: 1,
        },
      }),
    );
    expect(html).toContain("Local buzzer alarm");
    expect(html).toContain("Match branch-wide thresholds");
    expect(html).toContain("25 ppm");
    expect(html).toContain("90 ppm");
    expect(html).toContain("1.42 V");
    expect(html).toContain("Test chirp");
    expect(html).toContain("Test alarm");
    expect(html).toContain("Stop");
    expect(html).toContain("Save buzzer settings");
  });

  it("prompts for MQ-6 gas calibration when uncalibrated", () => {
    const uncal = makeDevice({
      lpg_config: {
        ...makeDevice().lpg_config!,
        mq6_ro_kohm: null,
        buzzer_warn_v: null,
        buzzer_alarm_v: null,
      },
      gas_interpretation: {
        estimated_ppm: null,
        ppm_calibrated: false,
        gas_condition: "unconfigured",
      },
    });
    const html = renderToStaticMarkup(
      React.createElement(LpgBuzzerSettingsSection, {
        branchId: "branch-1",
        device: uncal,
        onOpenGasCalibration: vi.fn(),
      }),
    );
    expect(html).toContain("MQ-6 baseline calibration is required");
    expect(html).toContain("Gas calibration");
  });

  it("lives directly inside LpgDetailModal rather than ServiceAndIncidentModal", () => {
    const modalSrc = fs.readFileSync(
      path.join(process.cwd(), "components/workspace/machines/MachineDetailModal.tsx"),
      "utf8",
    );
    expect(modalSrc).toContain("<LpgBuzzerSettingsSection");

    const serviceSrc = fs.readFileSync(
      path.join(process.cwd(), "components/workspace/common/ServiceAndIncidentModal.tsx"),
      "utf8",
    );
    expect(serviceSrc).not.toContain("LpgBuzzerSettingsSection");
  });
});
