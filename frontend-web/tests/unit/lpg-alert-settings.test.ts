import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

const updateLpgAlertSettingsMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/business", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth/business")>();
  return {
    ...actual,
    updateLpgAlertSettings: updateLpgAlertSettingsMock,
  };
});
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { updateBranchLpgAlertSettings } from "@/app/branches/[branchId]/lpg/actions";
import { validateAlertSettingsDraft } from "@/components/workspace/lpg/LpgAlertSettingsSection";

describe("LPG Warning Alert Settings", () => {
  it("validates ppm and kg thresholds cleanly with warning < critical (ppm) and critical < warning (kg)", () => {
    const valid = validateAlertSettingsDraft(
      {
        gasWarnPpm: "35",
        gasCritPpm: "140",
        lowWarnKg: "3.25",
        lowCritKg: "1.1",
      },
      14.0,
    );
    expect(valid).toEqual({
      ok: true,
      values: {
        gas_warn_ppm: 35,
        gas_crit_ppm: 140,
        low_lpg_warn_kg: 3.25,
        low_lpg_crit_kg: 1.1,
      },
    });

    const invalidComparison = validateAlertSettingsDraft(
      {
        gasWarnPpm: "120",
        gasCritPpm: "80",
        lowWarnKg: "2.0",
        lowCritKg: "2.5",
      },
      14.0,
    );
    expect(invalidComparison.ok).toBe(false);
    if (!invalidComparison.ok) {
      expect(invalidComparison.errors.gasCritPpm).toBeTruthy();
      expect(invalidComparison.errors.lowCritKg).toBeTruthy();
    }

    const overCapacity = validateAlertSettingsDraft(
      {
        gasWarnPpm: "20",
        gasCritPpm: "80",
        lowWarnKg: "15.5",
        lowCritKg: "1.0",
      },
      14.0,
    );
    expect(overCapacity.ok).toBe(false);
    if (!overCapacity.ok) {
      expect(overCapacity.errors.lowWarnKg).toContain("14.00 kg");
    }
  });

  it("places Warning alert settings directly under LpgSafetyPanel and removes alert limits from calibration module", () => {
    const workspaceSrc = fs.readFileSync(
      path.resolve(process.cwd(), "components/workspace/lpg/LpgWorkspaceView.tsx"),
      "utf8",
    );
    const panelIdx = workspaceSrc.indexOf("<LpgSafetyPanel");
    const settingsIdx = workspaceSrc.indexOf("<LpgAlertSettingsSection");
    const detailModalIdx = workspaceSrc.indexOf("<LpgDetailModal");
    const serviceModalIdx = workspaceSrc.indexOf("<ServiceAndIncidentModal");

    expect(panelIdx).toBeGreaterThan(-1);
    expect(settingsIdx).toBeGreaterThan(panelIdx);
    expect(detailModalIdx).toBeGreaterThan(settingsIdx);
    expect(serviceModalIdx).toBeGreaterThan(detailModalIdx);

    const calibrationSrc = fs.readFileSync(
      path.resolve(process.cwd(), "components/workspace/lpg/LpgGasCalibrationModule.tsx"),
      "utf8",
    );
    expect(calibrationSrc).not.toContain("Warning alert (ppm)");
    expect(calibrationSrc).not.toContain("Critical alert (ppm)");
    expect(calibrationSrc).not.toContain("Save alert limits");
    expect(calibrationSrc).not.toContain("gas_warn_ppm");
    expect(calibrationSrc).not.toContain("gas_crit_ppm");
  });

  it("validates identifiers before invoking updateLpgAlertSettings server action", async () => {
    const badResult = await updateBranchLpgAlertSettings("not-a-uuid", "lpg-01", {
      gas_warn_ppm: 25,
      gas_crit_ppm: 90,
      low_lpg_warn_kg: 3.0,
      low_lpg_crit_kg: 1.0,
    });
    expect(badResult.ok).toBe(false);
    expect(updateLpgAlertSettingsMock).not.toHaveBeenCalled();

    updateLpgAlertSettingsMock.mockResolvedValueOnce({
      ok: true,
      value: {
        source_id: "lpg-01",
        lpg_config: {
          mq6_vcc_v: 5,
          mq6_rl_kohm: 20,
          mq6_divider_ratio: 1,
          mq6_ro_kohm: 10,
          mq6_baseline_v: 0.4,
          gas_warn_ppm: 30,
          gas_crit_ppm: 120,
          low_lpg_warn_kg: 3.5,
          low_lpg_crit_kg: 1.2,
          cylinder_tare_kg: 16.5,
          rated_capacity_kg: 14,
          stability_tolerance_kg: 0.25,
        },
      },
    });

    const branchId = "44444444-4444-4444-4444-444444444444";
    const okResult = await updateBranchLpgAlertSettings(branchId, "lpg-01", {
      gas_warn_ppm: 30,
      gas_crit_ppm: 120,
      low_lpg_warn_kg: 3.5,
      low_lpg_crit_kg: 1.2,
      updated_by: "Owner",
    });
    expect(okResult.ok).toBe(true);
    expect(updateLpgAlertSettingsMock).toHaveBeenCalledWith(branchId, "lpg-01", {
      gas_warn_ppm: 30,
      gas_crit_ppm: 120,
      low_lpg_warn_kg: 3.5,
      low_lpg_crit_kg: 1.2,
      updated_by: "Owner",
    });
  });
});
